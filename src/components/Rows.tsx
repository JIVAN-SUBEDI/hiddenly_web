import { useState, type ReactNode } from 'react'
import { MdBlock, MdCall, MdCallMade, MdCallMissed, MdCallReceived, MdDone, MdDoneAll, MdErrorOutline, MdExpandMore, MdMarkChatRead, MdMarkChatUnread, MdNotificationsOff, MdOutlineDeleteSweep, MdOutlineNotifications, MdPushPin, MdSchedule, MdVideocam } from 'react-icons/md'
import { Link, useNavigate } from 'react-router'
import { fmtCallDur, fmtListTime, fmtTime, preview } from '../lib/format'
import { contactMatches, usePresence } from '../lib/people'
import { startCall, useCalls } from '../stores/calls'
import { clearChat, isUnread, lastMsg, markRead, markUnread, setBlocked, toggleMute, togglePin, useChat } from '../stores/chat'
import { ask, toast } from '../stores/ui'
import { callActive, callAnswered, callMissed, type CallRec, type Chat, type Contact, type Msg } from '../types'
import { errorMessage } from '../lib/api'
import { Avatar, Badge, Mark, Menu, menuBelow, type MenuAt } from './ui'

export function Ticks({ m }: { m: Msg }) {
  if (m.status === 'sending') return <MdSchedule aria-label="Sending" />
  if (m.status === 'failed') return <MdErrorOutline className="danger" aria-label="Not sent" />
  if (m.status === 'sent') return <MdDone aria-label="Sent" />
  return <MdDoneAll className={m.status === 'read' ? 'read' : ''} style={m.status === 'read' ? { color: 'var(--tick)' } : undefined} aria-label={m.status === 'read' ? 'Read' : 'Delivered'} />
}

export function useChatMenu(chat: Chat) {
  const nav = useNavigate()
  const pinned = useChat((s) => s.prefs.pinned.includes(chat.id))
  const muted = useChat((s) => s.prefs.muted.includes(chat.id))
  const unread = useChat((s) => isUnread(s, chat.id))
  const clear = async () => {
    if (await ask('Clear this chat?', 'Messages are removed from this browser only. The other side still has them.', 'Clear chat')) clearChat(chat.id)
  }
  const block = async () => {
    if (!(await ask(`Block ${chat.name}?`, 'They can no longer call you or send you messages. You can unblock them in Me → Blocked users.', 'Block'))) return
    try {
      await setBlocked(chat.id, true)
      toast(`${chat.name} blocked`)
      nav('/chats')
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  return {
    clear, block, muted,
    items: [
      { icon: <MdPushPin />, label: pinned ? 'Unpin' : 'Pin to top', run: () => togglePin(chat.id) },
      unread
        ? { icon: <MdMarkChatRead />, label: 'Mark as read', run: () => markRead(chat.id) }
        : { icon: <MdMarkChatUnread />, label: 'Mark as unread', run: () => markUnread(chat.id) },
      { icon: muted ? <MdOutlineNotifications /> : <MdNotificationsOff />, label: muted ? 'Unmute' : 'Mute', run: () => toggleMute(chat.id) },
      { icon: <MdOutlineDeleteSweep />, label: 'Clear chat', run: () => void clear() },
      ...(chat.isGroup ? [] : [{ icon: <MdBlock />, label: 'Block', danger: true, run: () => void block() }]),
    ],
  }
}

export function ChatRow({ chat, q, active }: { chat: Chat; q: string; active: boolean }) {
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const last = useChat((s) => lastMsg(s, chat.id))
  const unread = useChat((s) => isUnread(s, chat.id)) && !active
  const typing = useChat((s) => !!s.typing[chat.id])
  const draft = useChat((s) => s.prefs.drafts[chat.id])
  const pinned = useChat((s) => s.prefs.pinned.includes(chat.id))
  const presence = usePresence(chat.peerId)
  const { items, muted } = useChatMenu(chat)
  const line = preview(chat, last)
  return (
    <div className="row-wrap" onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) }}>
      <Link to={`/chats/${chat.id}`} className={`row${active ? ' on' : ''}${unread ? ' unread' : ''}`} aria-current={active ? 'page' : undefined}>
        <Avatar name={chat.name} src={chat.avatar} size={52} group={chat.isGroup} online={presence.online} seen={presence.seen} />
        <div className="grow">
          <div className="line">
            <b className="grow ellipsis"><Mark text={chat.name} q={q} /></b>
            {last && <span className="when">{fmtListTime(last.time)}</span>}
          </div>
          <div className="line">
            <span className="grow prev">
              {typing ? <span className="typing-text">typing…</span> : draft && !active ? (
                <span className="ellipsis"><span className="danger">Draft: </span>{draft}</span>
              ) : <>
                {last?.mine && !last.deleted && <span className="center" style={{ fontSize: 16 }}><Ticks m={last} /></span>}
                <span className="ellipsis">{line || (chat.isGroup ? 'New group' : 'Say hi 👋')}</span>
              </>}
            </span>
            {muted && <MdNotificationsOff aria-label="Muted" />}
            {pinned && <MdPushPin aria-label="Pinned" />}
            {unread && (chat.unread > 0 ? <Badge n={chat.unread} /> : <span className="dot" aria-label="Unread" />)}
          </div>
        </div>
      </Link>
      <button className="row-menu" aria-label={`Options for ${chat.name}`} onClick={(e) => setMenu(menuBelow(e.currentTarget))}><MdExpandMore /></button>
      {menu && <Menu at={menu} items={items} onClose={() => setMenu(null)} />}
    </div>
  )
}

export function callText(r: CallRec): string {
  if (r.result === 'ringing') return 'Ringing now'
  if (r.result === 'ongoing') return 'Call in progress'
  if (callAnswered(r)) return fmtCallDur(r.seconds) || 'Answered'
  if (r.result === 'declined') return 'Declined'
  if (r.result === 'missed') return r.outgoing ? 'No answer' : 'Missed'
  if (r.result === 'cancelled') return r.outgoing ? 'Cancelled' : 'Missed'
  return r.outgoing ? 'Outgoing' : 'Incoming'
}

export function CallRow({ r, q, active }: { r: CallRec; q: string; active?: boolean }) {
  const nav = useNavigate()
  const chat = useChat((s) => s.chats[r.chatId])
  const inCall = useCalls((s) => !!s.call && s.call.phase !== 'ended')
  const missed = callMissed(r)
  const running = callActive(r)
  const Icon = missed ? MdCallMissed : r.outgoing ? MdCallMade : MdCallReceived
  return (
    <div className={`row${active ? ' on' : ''}`} role="button" tabIndex={0} onClick={() => chat && nav(`/chats/${r.chatId}`)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && chat && nav(`/chats/${r.chatId}`)} style={{ cursor: 'pointer' }}>
      <Avatar name={r.title} src={r.avatar || chat?.avatar} size={50} group={r.isGroup} />
      <div className="grow">
        <div className="line"><b className={`grow ellipsis${missed ? ' danger' : ''}`}><Mark text={r.title} q={q} /></b></div>
        <div className="line">
          <span className="prev grow"><Icon className={missed ? 'danger' : ''} style={{ color: 'var(--green-text)', flex: 'none' }} />
            <span className="ellipsis">{callText(r)} · {fmtListTime(r.time)}{fmtListTime(r.time) !== fmtTime(r.time) && `, ${fmtTime(r.time)}`}</span></span>
        </div>
      </div>
      {running && !inCall ? (
        <button className="btn small" onClick={(e) => { e.stopPropagation(); void startCall(r.chatId, r.video) }}>Join</button>
      ) : (
        <button className="icon-btn green" aria-label={`${r.video ? 'Video' : 'Voice'} call ${r.title}`} disabled={!chat} onClick={(e) => { e.stopPropagation(); void startCall(r.chatId, r.video) }}>
          {r.video ? <MdVideocam /> : <MdCall />}
        </button>
      )}
    </div>
  )
}

export function ContactRow({ c, q = '', onClick, children, busy }: { c: Contact; q?: string; onClick: () => void; children?: ReactNode; busy?: boolean }) {
  const p = usePresence(c.id)
  const chat = useChat((s) => Object.values(s.chats).find((x) => x.peerId === c.id)?.id)
  const text = p.text || (c.id.startsWith('u_') ? 'Not on Hiddenly yet' : c.phone)
  return (
    <div className="row">
      <button className="grow" style={{ display: 'flex', alignItems: 'center', gap: 12 }} disabled={busy} onClick={onClick} data-chat={chat}>
        <Avatar name={c.name} src={c.avatar} online={p.online} seen={p.seen} />
        <span className="grow">
          <b className="ellipsis" style={{ display: 'block' }}><Mark text={c.name} q={contactMatches(c, q) ? q : ''} /></b>
          <span className="muted ellipsis" style={{ display: 'block', fontSize: 13 }}>{text}</span>
        </span>
      </button>
      {children}
    </div>
  )
}
