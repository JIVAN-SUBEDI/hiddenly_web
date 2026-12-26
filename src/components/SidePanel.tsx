import { useEffect, useMemo, useRef, useState } from 'react'
import { MdBlock, MdCall, MdChevronRight, MdClose, MdNotifications, MdNotificationsOff, MdOutlineDeleteSweep, MdOutlineDescription, MdOutlineFlag, MdOutlineImage, MdOutlineLink, MdPlayArrow, MdSearch, MdVideocam, MdArrowBack } from 'react-icons/md'
import { useNavigate } from 'react-router'
import { errorMessage } from '../lib/api'
import { fmtDay, fmtListTime, linksIn, summary } from '../lib/format'
import { openContact } from '../lib/open'
import { usePresence } from '../lib/people'
import { copy } from '../lib/share'
import { startCall } from '../stores/calls'
import { loadAllOlder, reportUser, toggleMute, useChat } from '../stores/chat'
import { toast, useUi } from '../stores/ui'
import type { Chat, Msg } from '../types'
import { FileCard } from './Bubble'
import { ContactRow, useChatMenu } from './Rows'
import { Avatar, Dialog, Empty, Mark, Search, Spinner } from './ui'

const none: Msg[] = []
export type Panel = 'info' | 'media' | 'search'

/** Search and media look through the whole chat, so older pages are loaded. */
function useWhole(id: string, on: boolean) {
  const complete = useChat((s) => !!s.history[id]?.complete)
  const loaded = useChat((s) => !!s.history[id]?.loaded)
  useEffect(() => {
    if (!on || !loaded) return
    let here = true
    void loadAllOlder(id, () => here)
    return () => { here = false }
  }, [id, on, loaded])
  return complete
}

export function SidePanel({ chat, panel, go, onJump }: { chat: Chat; panel: Panel; go: (p: Panel | null) => void; onJump: (id: string) => void }) {
  const title = { info: chat.isGroup ? 'Group info' : 'Contact info', media: 'Media, links & docs', search: 'Search this chat' }[panel]
  return (
    <aside className="side" aria-label={title}>
      <div className="sub-head">
        <button className="icon-btn" aria-label={panel === 'media' ? 'Back' : 'Close'} onClick={() => go(panel === 'media' ? 'info' : null)}>{panel === 'media' ? <MdArrowBack /> : <MdClose />}</button>
        <h2>{title}</h2>
      </div>
      {panel === 'info' ? <Info chat={chat} go={go} /> : panel === 'media' ? <Gallery chat={chat} /> : <SearchChat chat={chat} onJump={onJump} />}
    </aside>
  )
}

const open = (m: Msg) => m.url && useUi.getState().view({ url: m.url, kind: m.kind === 'video' ? 'video' : 'image', title: `${m.mine ? 'You' : m.sender || 'Photo'} · ${fmtDay(m.time)}`, caption: m.text || undefined })
const Thumb = ({ m }: { m: Msg }) => (
  <button className="tile" aria-label={m.kind === 'video' ? 'Open video' : 'Open photo'} onClick={() => open(m)}>
    {m.thumb || m.kind === 'image' ? <img src={m.thumb || m.url} alt="" loading="lazy" /> : null}
    {m.kind === 'video' && <MdPlayArrow className="play" />}
  </button>
)
const isMedia = (m: Msg) => !m.deleted && !!m.url && (m.kind === 'image' || m.kind === 'video')

function Info({ chat, go }: { chat: Chat; go: (p: Panel) => void }) {
  const nav = useNavigate()
  const meId = useChat((s) => s.meId)
  const media = useChat((s) => s.messages[chat.id] ?? none).filter(isMedia).slice(-4).reverse()
  const { online, seen, text } = usePresence(chat.peerId)
  const { clear, block, muted } = useChatMenu(chat)
  const [report, setReport] = useState(false)
  const peer = chat.members.find((m) => m.id === chat.peerId)
  return (
    <div className="scroll">
      <div className="info-top">
        <button disabled={!chat.avatar} style={{ opacity: 1 }} aria-label="Open picture" onClick={() => useUi.getState().view({ url: chat.avatar, kind: 'image', title: chat.name })}><Avatar name={chat.name} src={chat.avatar} size={116} group={chat.isGroup} online={online} seen={seen} /></button>
        <h2>{chat.name}</h2>
        <span className="muted">{chat.isGroup ? `${chat.members.length} members` : text}</span>
        {peer?.phone && <button className="pill" style={{ marginTop: 10 }} onClick={() => void copy(peer.phone, 'Phone number copied')}>{peer.phone}</button>}
      </div>
      <div className="info-actions">
        <button onClick={() => void startCall(chat.id, false)}><MdCall />Call</button>
        <button onClick={() => void startCall(chat.id, true)}><MdVideocam />Video</button>
        <button onClick={() => go('search')}><MdSearch />Search</button>
        <button onClick={() => toggleMute(chat.id)}>{muted ? <MdNotifications /> : <MdNotificationsOff />}{muted ? 'Unmute' : 'Mute'}</button>
      </div>
      <div className="card"><button className="item" onClick={() => go('media')}><MdOutlineImage /><span className="grow">Media, links & docs</span><MdChevronRight /></button></div>
      {!!media.length && <div className="minis">{media.map((m) => <Thumb key={m.key} m={m} />)}</div>}
      {chat.isGroup && <>
        <div className="section">{chat.members.length} members</div>
        <div className="card">{chat.members.map((m) => <ContactRow key={m.id} c={{ id: m.id, name: m.id === meId ? 'You' : m.name || 'Unknown', phone: m.phone, avatar: m.avatar }} onClick={() => m.id === meId ? nav('/me') : void openContact(nav, m)} />)}</div>
      </>}
      <div className="card">
        <button className="item" onClick={() => void clear()}><MdOutlineDeleteSweep />Clear chat</button>
        {chat.peerId && <>
          <button className="item danger" onClick={() => void block()}><MdBlock />Block {chat.name}</button>
          <button className="item danger" onClick={() => setReport(true)}><MdOutlineFlag />Report {chat.name}</button>
        </>}
      </div>
      {report && <Report chat={chat} onClose={() => setReport(false)} />}
    </div>
  )
}

const reasons = [['spam', 'Spam'], ['harassment', 'Harassment or bullying'], ['hate', 'Hate speech'], ['sexual', 'Sexual content'], ['violence', 'Violence or threats'], ['scam', 'Scam or fraud'], ['impersonation', 'Pretending to be someone else'], ['other', 'Something else']]
function Report({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const send = async (r: string) => {
    setBusy(true)
    try {
      await reportUser(chat.peerId!, r)
      toast('Thank you. We will review this account.')
      onClose()
    } catch (e) {
      toast(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <Dialog title="Report this account" onClose={onClose}>
      <p className="muted" style={{ padding: '0 22px 10px' }}>Tell us what is wrong. {chat.name} will not be told.</p>
      <div className="list">{reasons.map(([k, t]) => <button key={k} className="row" disabled={busy} onClick={() => void send(k)}><b className="grow">{t}</b><MdChevronRight /></button>)}</div>
    </Dialog>
  )
}

function Gallery({ chat }: { chat: Chat }) {
  const [tab, setTab] = useState<'Media' | 'Docs' | 'Links'>('Media')
  const msgs = useChat((s) => s.messages[chat.id] ?? none)
  const complete = useWhole(chat.id, true)
  const { media, docs, links } = useMemo(() => {
    const all = msgs.filter((m) => !m.deleted).reverse()
    return { media: all.filter(isMedia), docs: all.filter((m) => m.kind === 'file'), links: all.flatMap((m) => linksIn(m.text).map((u) => ({ u, m }))) }
  }, [msgs])
  const count = { Media: media, Docs: docs, Links: links }[tab].length
  return (
    <>
      <div className="tabs" role="tablist">{(['Media', 'Docs', 'Links'] as const).map((t) => <button key={t} role="tab" aria-selected={t === tab} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
      <div className="scroll">
        {tab === 'Media' && <div className="gallery">{media.map((m) => <Thumb key={m.key} m={m} />)}</div>}
        {tab === 'Docs' && docs.map((m) => <div key={m.key} style={{ padding: '6px 12px' }}><FileCard m={m} /></div>)}
        {tab === 'Links' && links.map(({ u, m }, i) => <a key={i} className="link" href={u} target="_blank" rel="noopener noreferrer">{u}<small>{m.mine ? 'You' : m.sender || chat.name} · {fmtDay(m.time)}</small></a>)}
        {!complete && <div className="center" style={{ padding: 20, color: 'var(--green-text)' }}><Spinner /></div>}
        {!count && complete && (tab === 'Media' ? <Empty icon={<MdOutlineImage />} title="No media yet" text="Photos shared in this chat show up here." />
          : tab === 'Docs' ? <Empty icon={<MdOutlineDescription />} title="No documents yet" text="Files shared in this chat show up here." />
          : <Empty icon={<MdOutlineLink />} title="No links yet" text="Links shared in this chat show up here." />)}
      </div>
    </>
  )
}

function SearchChat({ chat, onJump }: { chat: Chat; onJump: (id: string) => void }) {
  const [q, setQ] = useState('')
  const query = q.trim().toLowerCase()
  const msgs = useChat((s) => s.messages[chat.id] ?? none)
  const complete = useWhole(chat.id, query.length > 0)
  const box = useRef<HTMLDivElement>(null)
  const hits = query ? msgs.filter((m) => !m.deleted && `${m.text} ${m.kind === 'file' ? m.fileName : ''}`.toLowerCase().includes(query)).reverse() : []
  return (
    <>
      <div style={{ padding: '4px 14px 10px' }}><Search value={q} onChange={setQ} placeholder="Search messages" autoFocus /></div>
      <div className="scroll" ref={box}>
        {hits.slice(0, 200).map((m) => (
          <button key={m.key} className="row" onClick={() => m.id && onJump(m.id)}>
            <span className="grow"><span className="line"><b className="grow ellipsis">{m.mine ? 'You' : m.sender || chat.name}</b><span className="when">{fmtListTime(m.time)}</span></span>
              <span className="line"><span className="ellipsis"><Mark text={summary(m)} q={query} /></span></span></span>
          </button>
        ))}
        {!!query && !complete && <div className="center" style={{ padding: 20, color: 'var(--green-text)' }}><Spinner /></div>}
        {!hits.length && (!query ? <Empty icon={<MdSearch />} title="Search this chat" text="Find messages, captions and file names." /> : complete && <Empty icon={<MdSearch />} title="Nothing found" />)}
      </div>
    </>
  )
}
