import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { MdAddReaction, MdArrowBack, MdCall, MdCallMade, MdCallMissed, MdCallReceived, MdContentCopy, MdDeleteOutline, MdExpandMore, MdInfoOutline, MdMoreVert, MdOutlineFileDownload, MdReply, MdSearch, MdUploadFile, MdVideocam } from 'react-icons/md'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { Bubble } from '../components/Bubble'
import { Composer, EmojiGrid, Review, usable } from '../components/Composer'
import { Forest } from '../components/Forest'
import { download } from '../components/Overlays'
import { callText, useChatMenu } from '../components/Rows'
import { SidePanel, type Panel } from '../components/SidePanel'
import { Avatar, Badge, Dialog, Empty, Loading, Menu, menuBelow, Search, Spinner, type MenuAt, type MenuItem } from '../components/ui'
import { errorMessage } from '../lib/api'
import { fmtDay, fmtTime, summary } from '../lib/format'
import { usePresence } from '../lib/people'
import { copy } from '../lib/share'
import { sfx } from '../lib/sounds'
import { startCall, useCalls } from '../stores/calls'
import { closeChat, deleteForEveryone, deleteForMe, forward, lastMsg, loadHistory, loadOlder, openChat, react, sendMsg, useChat } from '../stores/chat'
import { toast } from '../stores/ui'
import { callActive, callMissed, type CallRec, type Chat, type Msg } from '../types'

const none: Msg[] = []
const quick = ['❤️', '👍', '😂', '😮', '😢', '🎉']

export function ChatView({ id }: { id: string }) {
  const chat = useChat((s) => s.chats[id])
  const loaded = useChat((s) => s.loadedOnce)
  const failed = useChat((s) => s.loadError)
  const nav = useNavigate()
  if (chat) return <ChatScreen key={id} chat={chat} />
  if (!loaded) return <Loading />
  return <Empty fill title={failed ? 'Could not load this chat' : 'Chat not found'} text={failed ? 'Check your internet connection.' : 'It may have been deleted, or it belongs to another account.'}><button className="btn small" onClick={() => nav('/chats')}>Back to chats</button></Empty>
}

function ChatScreen({ chat }: { chat: Chat }) {
  const id = chat.id
  const nav = useNavigate()
  const loc = useLocation()
  const [params, setParams] = useSearchParams()
  const panel = (['info', 'media', 'search'] as Panel[]).find((p) => p === params.get('panel'))
  const go = (p: Panel | null) => setParams(p ? { panel: p } : {}, { replace: true })

  const msgs = useChat((s) => s.messages[id] ?? none)
  const hist = useChat((s) => s.history[id])
  const typing = useChat((s) => !!s.typing[id])
  const calls = useChat((s) => s.calls)
  const cleared = useChat((s) => s.prefs.clearedAt[id] ?? 0)
  const blocked = useChat((s) => s.prefs.blocked.includes(id))
  const presence = usePresence(chat.peerId)
  const { items: chatItems } = useChatMenu(chat)

  const [replyTo, setReplyTo] = useState<Msg | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [headMenu, setHeadMenu] = useState<MenuAt | null>(null)
  const [menu, setMenu] = useState<{ m: Msg; at: MenuAt } | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'forward' | 'delete' | 'emoji' | 'reactions'; m: Msg } | null>(null)
  const [flash, setFlash] = useState('')
  const [drag, setDrag] = useState(false)
  const [away, setAway] = useState(false)
  const [missed, setMissed] = useState(0)

  useEffect(() => {
    openChat(id)
    return () => closeChat(id)
  }, [id])

  // ── timeline: messages, day chips and calls, in time order ──
  const rows = useMemo(() => {
    const from = hist?.complete ? 0 : (msgs[0]?.time ?? Infinity)
    const all: (Msg | CallRec)[] = [...msgs, ...calls.filter((c) => c.chatId === id && c.time > cleared && c.time >= from)]
    return all.sort((a, b) => a.time - b.time)
  }, [msgs, calls, id, cleared, hist?.complete])

  // ── scrolling ──
  const box = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const lastKey = useRef('')
  // The message at the top of the view. It stays where it is when anything above it changes.
  const anchor = useRef<{ el: HTMLElement; top: number } | null>(null)
  const born = useRef(Date.now())

  const toBottom = useCallback((smooth = false) => {
    const el = box.current
    if (!el) return
    stick.current = true
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    setAway(false)
    setMissed(0)
  }, [])

  const hold = useCallback(() => {
    const el = box.current
    if (!el) return
    if (stick.current) el.scrollTop = el.scrollHeight
    const a = anchor.current
    if (!a?.el.isConnected) return
    const top = a.el.offsetTop
    if (!stick.current && top !== a.top) el.scrollTop += top - a.top
    a.top = top
  }, [])
  const setAnchor = () => {
    const el = box.current!
    for (const m of el.querySelectorAll<HTMLElement>('.msg'))
      if (m.offsetTop + m.offsetHeight > el.scrollTop) return void (anchor.current = { el: m, top: m.offsetTop })
  }

  useLayoutEffect(hold)
  useEffect(() => {
    const last = msgs[msgs.length - 1]
    if (last && lastKey.current && last.key !== lastKey.current && !stick.current && !last.mine && last.time > born.current) setMissed((n) => n + 1)
    lastKey.current = last?.key ?? ''
  }, [msgs])

  // Photos that finish loading and the keyboard change the height too.
  useEffect(() => {
    const ro = new ResizeObserver(hold)
    ro.observe(inner.current!)
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [hold])

  const onScroll = () => {
    const el = box.current!
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    stick.current = gap < 60
    setAnchor()
    setAway(gap > 260)
    if (gap < 60) setMissed(0)
    if (el.scrollTop < 300) void loadOlder(id)
  }
  // A short first page does not fill the window: there is nothing to scroll.
  useEffect(() => {
    const el = box.current!
    if (hist?.loaded && !hist.complete && !hist.older && el.scrollHeight <= el.clientHeight + 300) void loadOlder(id)
  }, [hist, id, msgs])

  const jump = useCallback(async (mid: string) => {
    const find = () => box.current?.querySelector(`[data-id="${CSS.escape(mid)}"]`)
    while (!find()) {
      const h = useChat.getState().history[id]
      if (h?.older || h?.loading) {
        await new Promise((r) => setTimeout(r, 120))
        if (!box.current) return
        continue
      }
      if (!(await loadOlder(id))) return toast('That message is not available any more')
      await new Promise((r) => setTimeout(r, 30))
      if (!box.current) return
    }
    stick.current = false
    find()!.scrollIntoView({ block: 'center' })
    setFlash(mid)
    window.setTimeout(() => setFlash((f) => (f === mid ? '' : f)), 1600)
  }, [id])

  const wanted = (loc.state as { jump?: string } | null)?.jump
  useEffect(() => {
    if (!wanted || !hist?.loaded) return
    nav(loc.pathname, { replace: true, state: null })
    void jump(wanted)
  }, [wanted, hist?.loaded, jump, nav, loc.pathname])

  // ── message menu ──
  const onMenu = useCallback((m: Msg, at: MenuAt) => setMenu({ m, at }), [])
  const onReactions = useCallback((m: Msg) => setDialog({ kind: 'reactions', m }), [])
  const canReact = !!menu?.m.id && !menu.m.deleted
  const itemsFor = (m: Msg): MenuItem[] => [
    ...(m.id && !m.deleted ? [
      { icon: <MdReply />, label: 'Reply', run: () => setReplyTo(m) },
      { icon: <MdReply style={{ transform: 'scaleX(-1)' }} />, label: 'Forward', run: () => setDialog({ kind: 'forward', m }) },
    ] : []),
    ...(m.text && !m.deleted ? [{ icon: <MdContentCopy />, label: 'Copy', run: () => void copy(m.text, 'Copied') }] : []),
    ...(m.url && !m.deleted ? [{ icon: <MdOutlineFileDownload />, label: 'Save', run: () => void download(m.url!, m.fileName) }] : []),
    { icon: <MdDeleteOutline />, label: 'Delete', danger: true, run: () => setDialog({ kind: 'delete', m }) },
  ]

  const isFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  const sub = typing ? 'typing…' : chat.isGroup ? chat.members.map((m) => (m.id === useChat.getState().meId ? 'You' : m.name.split(' ')[0])).join(', ') : presence.text
  const loadingFirst = !msgs.length && !hist?.loaded

  return (
    <div className="chat">
      <section className="chat-col" aria-label={`Chat with ${chat.name}`}
        onDragOver={(e) => { if (isFiles(e) && !blocked) { e.preventDefault(); setDrag(true) } }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrag(false)}
        onDrop={(e) => { if (!isFiles(e)) return; e.preventDefault(); setDrag(false); const f = usable(e.dataTransfer.files); if (f.length && !blocked) setFiles(f) }}>
        <Forest />
        <header className="chat-head">
          <button className="icon-btn back" aria-label="Back" onClick={() => nav('/chats')}><MdArrowBack /></button>
          <button className="who" onClick={() => go(panel === 'info' ? null : 'info')}>
            <Avatar name={chat.name} src={chat.avatar} size={44} group={chat.isGroup} online={presence.online} />
            <span className="grow"><b className="ellipsis">{chat.name}</b>{sub && <small className={`ellipsis${typing || presence.online ? ' live' : ''}`}>{sub}</small>}</span>
          </button>
          <button className="icon-btn green" aria-label="Voice call" title="Voice call" disabled={blocked} onClick={() => void startCall(id, false)}><MdCall /></button>
          <button className="icon-btn green" aria-label="Video call" title="Video call" disabled={blocked} onClick={() => void startCall(id, true)}><MdVideocam /></button>
          <button className="icon-btn" aria-label="Chat options" onClick={(e) => setHeadMenu(menuBelow(e.currentTarget))}><MdMoreVert /></button>
        </header>
        {hist?.older && <div className="older" aria-label="Loading older messages"><Spinner /></div>}
        <div className="timeline" ref={box} onScroll={onScroll} role="log" aria-label="Messages" tabIndex={-1}>
          <div className="timeline-in" ref={inner}>
            {loadingFirst ? (hist?.error ? (
              <div className="hello"><h2>Could not load messages</h2><button className="btn small" onClick={() => void loadHistory(id)}>Try again</button></div>
            ) : <Loading />) : !rows.length && (
              <div className="hello">
                <Avatar name={chat.name} src={chat.avatar} size={84} group={chat.isGroup} />
                <h2>{chat.name}</h2>
                <p className="muted">No messages here yet. Start the conversation.</p>
                {!blocked && <button className="btn small" onClick={() => { sendMsg(id, { text: 'Hi 👋' }); sfx.sent() }}>Say hi 👋</button>}
              </div>
            )}
            {rows.map((r, i) => {
              const prev = rows[i - 1]
              const day = fmtDay(r.time)
              const newDay = !prev || fmtDay(prev.time) !== day
              const isCall = !('key' in r)
              // The key belongs on the outside: rows must survive an older page being added above.
              return <Fragment key={isCall ? `c${r.id}` : r.key}>
                {newDay && <div className="day">{day}</div>}
                {isCall ? <CallChip r={r} /> : (
                  <Bubble m={r} chatId={id} chatName={chat.name} fresh={r.time > born.current} flash={!!r.id && flash === r.id}
                    firstOfRun={newDay || !('key' in prev) || prev.mine !== r.mine || prev.senderId !== r.senderId && !r.mine || r.time - prev.time > 300_000}
                    onMenu={onMenu} onJump={jump} onReactions={onReactions} />
                )}
              </Fragment>
            })}
            {typing && <div className="msg"><div className="bubble"><div className="typing" role="status" aria-label="typing"><i /><i /><i /></div></div></div>}
          </div>
        </div>
        {away && <button className="to-bottom" aria-label="Go to the newest message" onClick={() => toBottom(true)}><MdExpandMore /><Badge n={missed} /></button>}
        {blocked ? <div className="strip">You blocked {chat.name}. Unblock in Me → Blocked users.</div> : (
          <Composer chatId={id} name={chat.name} replyTo={replyTo} setReplyTo={setReplyTo} onFiles={setFiles} onSent={toBottom} />
        )}
        {!!files.length && <Review chatId={id} files={files} setFiles={setFiles} replyTo={replyTo} onDone={() => { setFiles([]); setReplyTo(null); toBottom() }} />}
        {drag && <div className="drop"><MdUploadFile />Drop files to send</div>}
      </section>
      {panel && <SidePanel chat={chat} panel={panel} go={go} onJump={jump} />}

      {headMenu && <Menu at={headMenu} onClose={() => setHeadMenu(null)} items={[
        { icon: <MdInfoOutline />, label: chat.isGroup ? 'Group info' : 'Contact info', run: () => go('info') },
        { icon: <MdSearch />, label: 'Search', run: () => go('search') }, ...chatItems,
      ]} />}
      {menu && <Menu at={menu.at} items={itemsFor(menu.m)} onClose={() => setMenu(null)} top={canReact && (
        <div className="quick">
          {quick.map((e) => <button key={e} aria-label={`React ${e}`} className={menu.m.reactions.me?.emoji === e ? 'on' : ''} onClick={() => { react(id, menu.m, e); sfx.pop(); setMenu(null) }}>{e}</button>)}
          <button aria-label="More reactions" onClick={() => { setDialog({ kind: 'emoji', m: menu.m }); setMenu(null) }}><MdAddReaction /></button>
        </div>
      )} />}
      {dialog?.kind === 'emoji' && <Dialog title="React" onClose={() => setDialog(null)}><EmojiGrid onPick={(e) => { react(id, dialog.m, e); sfx.pop(); setDialog(null) }} /></Dialog>}
      {dialog?.kind === 'forward' && <Forward m={dialog.m} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'reactions' && (
        <Dialog title="Reactions" onClose={() => setDialog(null)}>
          <div className="list">{Object.entries((msgs.find((m) => m.key === dialog.m.key) ?? dialog.m).reactions).map(([who, r]) => (
            <button key={who} className="row" disabled={who !== 'me'} style={{ opacity: 1 }} onClick={() => { react(id, dialog.m, r.emoji); setDialog(null) }}>
              <Avatar name={r.name} size={40} /><span className="grow"><b>{r.name}</b>{who === 'me' && <span className="muted" style={{ display: 'block', fontSize: 12.5 }}>Tap to remove</span>}</span><span style={{ fontSize: 24 }}>{r.emoji}</span>
            </button>
          ))}</div>
        </Dialog>
      )}
      {dialog?.kind === 'delete' && (
        <Dialog title="Delete message?" onClose={() => setDialog(null)}>
          <div className="body" style={{ display: 'grid', gap: 8 }}>
            <p className="muted ellipsis" style={{ marginBottom: 8 }}>{summary(dialog.m)}</p>
            {dialog.m.mine && dialog.m.id && !dialog.m.deleted && <button className="btn red" onClick={() => { deleteForEveryone(id, dialog.m).catch((e) => toast(errorMessage(e))); setDialog(null) }}>Delete for everyone</button>}
            <button className="btn soft" onClick={() => { deleteForMe(id, dialog.m); setDialog(null) }}>Delete for me</button>
            <button className="btn plain" onClick={() => setDialog(null)}>Cancel</button>
          </div>
        </Dialog>
      )}
    </div>
  )
}

function CallChip({ r }: { r: CallRec }) {
  const busy = useCalls((s) => !!s.call && s.call.phase !== 'ended')
  const running = callActive(r)
  const missed = callMissed(r)
  const Icon = missed ? MdCallMissed : r.outgoing ? MdCallMade : MdCallReceived
  return (
    <div className="call-chip" style={{ '--c': missed ? 'var(--red)' : 'var(--green-text)' } as React.CSSProperties}>
      <span className="ic">{r.video ? <MdVideocam /> : <MdCall />}</span>
      <div className="grow"><b>{r.video ? 'Video call' : 'Voice call'}</b><small><Icon style={{ verticalAlign: -2, color: 'var(--c)' }} /> {callText(r)} · {fmtTime(r.time)}</small></div>
      {!busy && <button className={`btn small${running ? '' : ' soft'}`} onClick={() => void startCall(r.chatId, r.video)}>{running ? 'Join' : 'Call'}</button>}
    </div>
  )
}

function Forward({ m, onClose }: { m: Msg; onClose: () => void }) {
  const s = useChat()
  const [q, setQ] = useState('')
  const [sent, setSent] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const list = Object.values(s.chats)
    .filter((c) => !s.prefs.blocked.includes(c.id) && c.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (lastMsg(s, b.id)?.time ?? 0) - (lastMsg(s, a.id)?.time ?? 0))
  const send = async (id: string) => {
    setBusy(id)
    try {
      await forward(m, id)
      sfx.sent()
      setSent((x) => [...x, id])
    } catch {
      toast('Could not load the file to forward it')
    }
    setBusy('')
  }
  return (
    <Dialog title="Forward to…" onClose={onClose} footer={sent.length ? <button className="btn small" onClick={onClose}>Done</button> : undefined}>
      <div style={{ padding: '0 18px 8px' }}><Search value={q} onChange={setQ} placeholder="Search" autoFocus /></div>
      <div className="list">{list.map((c) => (
        <div key={c.id} className="row"><Avatar name={c.name} src={c.avatar} group={c.isGroup} /><b className="grow ellipsis">{c.name}</b>
          <button className="btn soft small" disabled={!!busy || sent.includes(c.id)} onClick={() => void send(c.id)}>{busy === c.id ? <Spinner /> : sent.includes(c.id) ? 'Sent' : 'Send'}</button></div>
      ))}</div>
    </Dialog>
  )
}
