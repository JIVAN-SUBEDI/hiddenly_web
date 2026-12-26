import { useEffect, useState } from 'react'
import { MdCall, MdChat, MdClose, MdNotificationsNone, MdOutlineCall, MdOutlineChat, MdOutlinePeopleAlt, MdPeopleAlt } from 'react-icons/md'
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router'
import { errorMessage } from '../lib/api'
import { summary } from '../lib/format'
import { CallsList, ChatsList, NewChat, NewGroup, PeopleList } from '../pages/Lists'
import { ChatView } from '../pages/ChatView'
import { isMePage, MeList, MePage } from '../pages/Me'
import { startCallStore, useCalls } from '../stores/calls'
import { isUnread, lookupPhone, setIncomingHandler, startChat, startChatStore, useChat } from '../stores/chat'
import { useProfile } from '../stores/profile'
import { toast } from '../stores/ui'
import { callMissed } from '../types'
import { CallLayer } from './CallView'
import { Avatar, Badge, Empty, Loading, Spinner } from './ui'

const canNotify = 'Notification' in window

function notify(title: string, body: string, tag: string, icon: string, open: () => void): Notification | null {
  if (!canNotify || Notification.permission !== 'granted' || (document.visibilityState === 'visible' && document.hasFocus())) return null
  try {
    const n = new Notification(title, { body, tag, icon: icon || '/favicon.png' })
    n.onclick = () => { window.focus(); open(); n.close() }
    return n
  } catch {
    return null // phones only allow notifications from a service worker
  }
}

export function Shell() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const [, section = 'chats', sub] = pathname.split('/')
  const profile = useProfile((s) => s.profile)
  const unread = useChat((s) => Object.keys(s.chats).filter((id) => !s.prefs.blocked.includes(id) && isUnread(s, id)).length)
  const [seenCalls, setSeenCalls] = useState(() => Number(localStorage.getItem(`hiddenly_calls_seen:${useChat.getState().meId}`)) || 0)
  const missed = useChat((s) => s.calls.filter((c) => callMissed(c) && c.time > seenCalls).length)
  const newest = useChat((s) => s.calls[0]?.time ?? 0)

  useEffect(() => {
    const stopCalls = startCallStore()
    const stopChat = startChatStore()
    void useProfile.getState().load()
    return () => { stopCalls(); stopChat() }
  }, [])

  useEffect(() => {
    setIncomingHandler((chat, m) => {
      const who = chat.isGroup && m.sender ? `${m.sender}: ` : ''
      notify(chat.name, who + summary(m), `chat-${chat.id}`, chat.avatar, () => nav(`/chats/${chat.id}`))
    })
    return () => setIncomingHandler(null)
  }, [nav])

  const phase = useCalls((s) => s.call?.phase)
  useEffect(() => {
    if (phase !== 'incoming') return
    const c = useCalls.getState().call!
    const n = notify(c.title, c.status, 'call', c.avatar, () => {})
    return () => n?.close()
  }, [phase])

  useEffect(() => {
    document.title = phase === 'incoming' ? '📞 Incoming call – Hiddenly' : unread ? `(${unread}) Hiddenly` : 'Hiddenly'
  }, [unread, phase])

  useEffect(() => {
    if (section !== 'calls' || !newest) return
    setSeenCalls(newest)
    localStorage.setItem(`hiddenly_calls_seen:${useChat.getState().meId}`, String(newest))
  }, [section, newest])

  const mePage = section === 'me' && isMePage(sub) ? sub : undefined
  const chatId = section === 'chats' ? sub : undefined
  const tab = section === 'new-call' ? 'calls' : section === 'new-chat' || section === 'new-group' ? 'chats' : section
  const Tab = ({ to, name, icon, on, n }: { to: string; name: string; icon: React.ReactNode; on: React.ReactNode; n?: number }) => (
    <NavLink to={to} className={tab === to.slice(1) ? 'active' : ''} aria-label={n ? `${name}, ${n} new` : name}>
      <span className="center" style={{ fontSize: 24 }}>{tab === to.slice(1) ? on : icon}</span>{name}<Badge n={n ?? 0} />
    </NavLink>
  )

  return (
    <div className={`shell${chatId || mePage || section === 'u' ? ' detail' : ''}`}>
      <nav className="rail" aria-label="Main">
        <img className="rail-logo" src="/logo.png" alt="Hiddenly" />
        {Tab({ to: '/chats', name: 'Chats', icon: <MdOutlineChat />, on: <MdChat />, n: unread })}
        {Tab({ to: '/calls', name: 'Calls', icon: <MdOutlineCall />, on: <MdCall />, n: missed })}
        {Tab({ to: '/people', name: 'People', icon: <MdOutlinePeopleAlt />, on: <MdPeopleAlt /> })}
        <NavLink to="/me" className={`rail-me${tab === 'me' ? ' active' : ''}`}><Avatar name={profile.name || '?'} src={profile.avatar} size={28} />Me</NavLink>
      </nav>
      <div className="list-pane">
        <Connection />
        <AskNotifications />
        {section === 'calls' ? <CallsList /> : section === 'people' ? <PeopleList /> : section === 'me' ? <MeList />
          : section === 'new-chat' ? <NewChat key="chat" /> : section === 'new-call' ? <NewChat key="call" call /> : section === 'new-group' ? <NewGroup />
          : <ChatsList activeId={chatId} />}
      </div>
      <main className="main-pane">
        {chatId ? <ChatView id={chatId} /> : mePage ? <MePage key={mePage} page={mePage} /> : section === 'u' ? <ProfileLink />
          : <Empty fill title="Hiddenly on the web" text="Pick a chat on the left to read and reply. Messages and calls stay in sync with your phone." />}
      </main>
      <CallLayer />
    </div>
  )
}

function Connection() {
  const status = useChat((s) => s.socketStatus)
  const [level, setLevel] = useState(0)
  useEffect(() => {
    if (status === 'connected') return setLevel(0)
    // "connecting" and "disconnected" alternate while it retries: one clock for both.
    const a = window.setTimeout(() => setLevel((l) => Math.max(l, 1)), 1500)
    const b = window.setTimeout(() => setLevel(2), 30_000)
    return () => { window.clearTimeout(a); window.clearTimeout(b) }
  }, [status === 'connected'])
  if (!level) return null
  return <div className="strip" role="status"><Spinner />{!navigator.onLine ? 'You are offline' : level === 1 ? 'Connecting…' : "Still can't connect. Trying again…"}</div>
}

function AskNotifications() {
  const [show, setShow] = useState(() => canNotify && matchMedia('(pointer: fine)').matches && Notification.permission === 'default' && !localStorage.getItem('hiddenly_no_notify'))
  if (!show) return null
  return (
    <div className="strip" style={{ justifyContent: 'flex-start' }}>
      <MdNotificationsNone />
      <button className="grow" onClick={() => void Notification.requestPermission().then(() => setShow(false))}>Turn on notifications for messages and calls</button>
      <button className="icon-btn" aria-label="Not now" onClick={() => { localStorage.setItem('hiddenly_no_notify', '1'); setShow(false) }}><MdClose /></button>
    </div>
  )
}

/** /u?id=… or /u?p=…: opens the chat with the person behind a profile link. */
function ProfileLink() {
  const nav = useNavigate()
  const [q] = useSearchParams()
  const id = q.get('id')?.trim() ?? ''
  const phone = q.get('p')?.trim() ?? ''
  const [error, setError] = useState('')
  useEffect(() => {
    let on = true
    const open = async () => {
      let user = /^\d+$/.test(id) ? id : ''
      if (user && user === useChat.getState().meId) {
        toast("That's your own profile link")
        return nav('/me/qr', { replace: true })
      }
      if (!user && phone) user = (await lookupPhone(phone))?.id ?? ''
      if (!user) throw new Error(phone ? `No Hiddenly account for ${phone}` : 'This profile link is not valid.')
      const chat = await startChat(user)
      if (on) nav(`/chats/${chat}`, { replace: true })
    }
    open().catch((e) => on && setError(errorMessage(e)))
    return () => { on = false }
  }, [id, phone, nav])
  return error ? <Empty fill title="Could not open the chat" text={error}><button className="btn small" onClick={() => nav('/chats')}>Go to chats</button></Empty> : <Loading />
}
