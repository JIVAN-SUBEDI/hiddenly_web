import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { MdBlock, MdClose, MdExpandMore, MdLocationOn, MdPause, MdPlayArrow, MdReply } from 'react-icons/md'
import { useNavigate } from 'react-router'
import { fmtBytes, fmtDur, fmtTime, linkify, parseLocation, summary } from '../lib/format'
import { profilePath } from '../lib/share'
import { cancelUpload, retry } from '../stores/chat'
import { toast, useUi } from '../stores/ui'
import type { Msg, Quote } from '../types'
import { Ticks } from './Rows'
import { colorOf, menuBelow, type MenuAt } from './ui'

const isEmojiOnly = (t: string) => t.length < 24 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\s)+$/u.test(t) && [...t.matchAll(/\p{Extended_Pictographic}/gu)].length <= 3

function Text({ text }: { text: string }) {
  const nav = useNavigate()
  const parts = useMemo(() => linkify(text), [text])
  return <>{parts.map((p, i) => {
    if (!p.href) return p.text
    const own = profilePath(p.href)
    return own ? <a key={i} href={own} onClick={(e) => { e.preventDefault(); nav(own) }}>{p.text}</a>
      : <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
  })}</>
}

function Uploading({ m, chatId }: { m: Msg; chatId: string }) {
  if (m.status !== 'sending' || m.progress === undefined) return null
  const pct = Math.round((m.progress ?? 0) * 100)
  return (
    <button className="uploading" style={{ '--p': pct } as React.CSSProperties} aria-label={`Uploading ${pct}%. Cancel`} onClick={(e) => {
      e.stopPropagation()
      e.preventDefault()
      if (!cancelUpload(chatId, m)) toast('Already sent')
    }}><span><MdClose />{pct}%</span></button>
  )
}

function Media({ m, chatId }: { m: Msg; chatId: string }) {
  const [bad, setBad] = useState(false)
  const video = m.kind === 'video'
  const src = video ? m.thumb : m.url
  const open = () => m.url && useUi.getState().view({ url: m.url, kind: video ? 'video' : 'image', title: m.mine ? 'You' : m.sender || (video ? 'Video' : 'Photo'), caption: m.text || undefined })
  return (
    <div className="photo">
      <button style={{ display: 'block', width: '100%', minHeight: 'inherit' }} aria-label={video ? 'Play video' : 'Open photo'} onClick={open}>
        {src && !bad ? <img src={src} alt={m.text || (video ? 'Video' : 'Photo')} loading="lazy" onError={() => setBad(true)} />
          : video && m.url ? <video src={`${m.url}#t=0.1`} preload="metadata" muted playsInline />
          : <span className="center muted" style={{ minHeight: 120 }}>Photo unavailable</span>}
        {video && m.status !== 'sending' && <span className="play"><MdPlayArrow /></span>}
      </button>
      {video && !!m.seconds && <span className="len">{fmtDur(m.seconds)}</span>}
      <Uploading m={m} chatId={chatId} />
    </div>
  )
}

export function fileKind(name = ''): [string, string] {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'pdf') return ['PDF', '#E5484D']
  if (/^(docx?|odt|rtf|txt)$/.test(ext)) return ['DOC', '#2563EB']
  if (/^(xlsx?|csv|ods)$/.test(ext)) return ['XLS', '#16A34A']
  if (/^(pptx?|odp|key)$/.test(ext)) return ['PPT', '#F97316']
  if (/^(zip|rar|7z|tar|gz)$/.test(ext)) return ['ZIP', '#D97706']
  if (/^(mp3|m4a|wav|ogg|aac|flac)$/.test(ext)) return ['♪', '#8B5CF6']
  return [ext && ext.length < 5 ? ext.toUpperCase() : 'FILE', '#64748B']
}

export function FileCard({ m, chatId }: { m: Msg; chatId?: string }) {
  const [label, color] = fileKind(m.fileName)
  return (
    <a className="file" href={m.url} target="_blank" rel="noopener noreferrer" download={m.fileName}>
      {chatId && m.status === 'sending' ? <Uploading m={m} chatId={chatId} /> : <span className="ext" style={{ background: color }}>{label}</span>}
      <span className="grow"><b>{m.fileName ?? 'Document'}</b><small>{fmtBytes(m.fileSize) || 'Tap to open'}</small></span>
    </a>
  )
}

let playing: HTMLAudioElement | null = null
const speeds = [1, 1.5, 2]

function Voice({ m }: { m: Msg }) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [on, setOn] = useState(false)
  const [at, setAt] = useState(0)
  const [len, setLen] = useState(m.seconds ?? 0)
  const [speed, setSpeed] = useState(1)
  const bars = useMemo(() => {
    let h = 7
    for (const c of m.key) h = (h * 31 + c.charCodeAt(0)) >>> 0
    return Array.from({ length: 34 }, () => {
      h = (h * 1103515245 + 12345) >>> 0
      return 20 + ((h >> 16) % 80)
    })
  }, [m.key])
  useEffect(() => () => {
    audio.current?.pause()
    if (playing === audio.current) playing = null
  }, [])
  const el = () => {
    if (audio.current) return audio.current
    const a = new Audio(m.url)
    a.ontimeupdate = () => setAt(a.currentTime)
    a.onloadedmetadata = () => Number.isFinite(a.duration) && setLen(a.duration)
    a.onplay = () => setOn(true)
    a.onpause = () => setOn(false)
    a.onended = () => { a.currentTime = 0; setAt(0) }
    return (audio.current = a)
  }
  const toggle = () => {
    const a = el()
    if (!a.paused) return a.pause()
    if (playing !== a) playing?.pause()
    playing = a
    a.playbackRate = speed
    a.play().catch(() => toast('This voice message cannot be played in this browser'))
  }
  const done = len ? at / len : 0
  return (
    <div className="voice">
      <button className="toggle" aria-label={on ? 'Pause' : 'Play voice message'} onClick={toggle}>{on ? <MdPause /> : <MdPlayArrow />}</button>
      <div className="grow">
        <div className="wave">
          {bars.map((h, i) => <i key={i} className={i / bars.length < done ? 'on' : ''} style={{ height: `${h}%` }} />)}
          <input type="range" min={0} max={len || 1} step={0.1} value={Math.min(at, len || 1)} aria-label="Position" onChange={(e) => { const a = el(); a.currentTime = Number(e.target.value); setAt(a.currentTime) }} />
        </div>
        <small>{fmtDur(on || at ? at : len)}</small>
      </div>
      {(on || at > 0) && <button className="speed" aria-label="Speed" onClick={() => { const s = speeds[(speeds.indexOf(speed) + 1) % 3]; setSpeed(s); if (audio.current) audio.current.playbackRate = s }}>{speed}×</button>}
    </div>
  )
}

function Place({ lat, lng }: { lat: number; lng: number }) {
  return (
    <a className="place" href={`https://maps.google.com/?q=${lat},${lng}`} target="_blank" rel="noopener noreferrer">
      <svg className="map" viewBox="0 0 240 120" aria-hidden>
        <rect width="240" height="120" fill="#dcefe0" /><path d="M0 84q60-30 120-8t120-18v62H0z" fill="#bfe3f5" />
        <path d="M-10 40 250 18M70-10l30 140M180-10l-26 140M-10 74l130-24" stroke="#fff" strokeWidth="7" fill="none" />
        <path d="M120 72s-18-19-18-32a18 18 0 1 1 36 0c0 13-18 32-18 32z" fill="#e5484d" /><circle cx="120" cy="39" r="6.5" fill="#fff" />
      </svg>
      <div><b><MdLocationOn style={{ verticalAlign: -2 }} /> Location</b><small>Open in Google Maps</small></div>
    </a>
  )
}

export function QuoteBox({ q, name, onClick }: { q: Quote; name: string; onClick?: () => void }) {
  return (
    <button className="quote" onClick={onClick}>
      <div className="grow"><b className="ellipsis">{q.mine ? 'You' : q.sender || name}</b><span>{summary(q)}</span></div>
      {!q.deleted && (q.kind === 'image' || q.kind === 'video') && (q.thumb || (q.kind === 'image' && q.url)) && <img src={q.thumb || q.url} alt="" />}
    </button>
  )
}

interface Props {
  m: Msg
  chatId: string
  chatName: string
  firstOfRun: boolean
  fresh: boolean
  flash: boolean
  onMenu: (m: Msg, at: MenuAt) => void
  onJump: (id: string) => void
  onReactions: (m: Msg) => void
}

export const Bubble = memo(function Bubble({ m, chatId, chatName, firstOfRun, fresh, flash, onMenu, onJump, onReactions }: Props) {
  const place = m.kind === 'text' ? parseLocation(m.text) : null
  const media = !m.deleted && (m.kind === 'image' || m.kind === 'video' || !!place || m.kind === 'file')
  const reacts = Object.values(m.reactions)
  const emojis = [...new Set(reacts.map((r) => r.emoji))]
  return (
    <div className={`msg${m.mine ? ' mine' : ''}${fresh ? ' fresh' : ''}${flash ? ' flash' : ''}${reacts.length && !m.deleted ? ' reacted' : ''}`} data-id={m.id} style={firstOfRun ? { marginTop: 7 } : undefined}>
      <div className={`bubble${media ? ' media' : ''}`} onContextMenu={(e) => {
        if ((e.target as Element).closest('a') || window.getSelection()?.toString()) return
        e.preventDefault()
        onMenu(m, { x: e.clientX, y: e.clientY })
      }}>
        {m.sender && firstOfRun && <div className="sender" style={{ color: `color-mix(in srgb, ${colorOf(m.sender)[1]} 62%, var(--title))` }}>{m.sender}</div>}
        {m.deleted ? <div className="gone"><MdBlock />{summary(m)}</div> : <>
          {m.forwarded && <div className="fwd"><MdReply style={{ transform: 'scaleX(-1)' }} />Forwarded</div>}
          {m.replyTo && <QuoteBox q={m.replyTo} name={chatName} onClick={() => m.replyTo?.id && onJump(m.replyTo.id)} />}
          {m.kind === 'image' || m.kind === 'video' ? <Media m={m} chatId={chatId} /> : m.kind === 'file' ? <FileCard m={m} chatId={chatId} />
            : m.kind === 'voice' ? <Voice m={m} /> : place ? <Place {...place} /> : null}
          {m.text && !place && <div className={`body${m.kind === 'text' && isEmojiOnly(m.text) ? ' big' : ''}`} dir="auto"><Text text={m.text} /></div>}
        </>}
        <div className="foot">
          {m.status === 'failed' && <button onClick={() => retry(chatId, m)}>{m.uncertain ? 'May not have sent · tap to check' : 'Not sent · tap to retry'}</button>}
          {fmtTime(m.time)}
          {m.mine && !m.deleted && <Ticks m={m} />}
        </div>
        {!!reacts.length && !m.deleted && <button className="reactions" aria-label={`Reactions: ${reacts.map((r) => `${r.name} ${r.emoji}`).join(', ')}`} onClick={() => onReactions(m)}>{emojis.slice(0, 4).join(' ')}{reacts.length > 1 && <b>{reacts.length}</b>}</button>}
        <button className="more" aria-label="Message options" onClick={(e) => onMenu(m, menuBelow(e.currentTarget))}><MdExpandMore /></button>
      </div>
    </div>
  )
})
