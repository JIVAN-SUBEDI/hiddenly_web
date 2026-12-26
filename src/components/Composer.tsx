import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type ReactNode } from 'react'
import { MdAdd, MdClose, MdDelete, MdInsertDriveFile, MdLocationOn, MdMic, MdMovie, MdMusicNote, MdOutlineEmojiEmotions, MdPause, MdPerson, MdPhotoCamera, MdPhotoLibrary, MdPlayArrow, MdSend } from 'react-icons/md'
import { fmtBytes, fmtDur, locationText, summary } from '../lib/format'
import { voiceFormat } from '../lib/media'
import { contactMatches, useContacts } from '../lib/people'
import { isVideoName } from '../lib/parse'
import { sendMsg, setDraft, stopTyping, useChat, userTyping } from '../stores/chat'
import { sfx } from '../lib/sounds'
import { ask, toast } from '../stores/ui'
import type { Msg } from '../types'
import { ContactRow } from './Rows'
import { Dialog, Search, useEscape } from './ui'
import { fileKind } from './Bubble'

export const emojis = [...new Set('😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😋 😛 😜 🤪 🤨 🧐 🤓 😎 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 🤥 😶 😐 😑 😬 🙄 😯 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 👍 👎 👌 ✌️ 🤞 🤟 🤘 👈 👉 👆 👇 ☝️ ✋ 👋 🤙 💪 🙏 👏 🙌 🤝 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💕 💖 💯 🔥 ✨ ⭐ 🎉 🎊 🎁 🎂 🌹 🌸 🌻 🌳 🌞 🌙 ☔ 🌈 ⚽ 🏏 🏆 🎵 🎮 📷 📱 💻 💡 📌 ✅ ❌ ❓ ❗ ☕ 🍕 🍔 🍜 🍎 🍻 ✈️ 🚗 🏠 💰'.split(' '))]

export const EmojiGrid = ({ onPick }: { onPick: (e: string) => void }) => (
  <div className="emoji">{emojis.map((e) => <button key={e} type="button" onClick={() => onPick(e)}>{e}</button>)}</div>
)

const MAX_FILE = 200 * 1024 * 1024

export function sendFiles(chatId: string, files: File[], caption: string, replyTo: Msg | null) {
  files.forEach((file, i) => {
    // HEIC and other pictures a browser cannot show are sent as documents.
    const video = file.type.startsWith('video/') || isVideoName(file.name)
    const image = /^image\/(jpeg|png|gif|webp|avif|bmp)$/.test(file.type)
    const kind = video ? 'video' : image ? 'image' : 'file'
    sendMsg(chatId, { kind, file, text: i === 0 ? caption : '', replyTo: i === 0 ? replyTo : null })
  })
  sfx.sent()
}

function usable(list: Iterable<File>): File[] {
  const all = [...list]
  const ok = all.filter((f) => f.size > 0 && f.size <= MAX_FILE)
  if (ok.length < all.length) toast(all.some((f) => f.size > MAX_FILE) ? 'Files can be up to 200 MB' : 'Empty files and folders cannot be sent')
  if (ok.length > 10) toast('Up to 10 files at a time')
  return ok.slice(0, 10)
}

/** Chosen files are always shown before they are sent. */
export function Review({ chatId, files, setFiles, replyTo, onDone }: { chatId: string; files: File[]; setFiles: (f: File[]) => void; replyTo: Msg | null; onDone: () => void }) {
  const [at, setAt] = useState(0)
  const [caption, setCaption] = useState('')
  const [urls, setUrls] = useState<string[]>([])
  useEscape(() => setFiles([]))
  useEffect(() => {
    const u = files.map((f) => URL.createObjectURL(f))
    setUrls(u)
    return () => u.forEach((x) => URL.revokeObjectURL(x))
  }, [files])
  const i = Math.min(at, files.length - 1)
  const f = files[i]
  const isImg = (x: File) => x.type.startsWith('image/')
  const send = () => {
    sendFiles(chatId, files, caption.trim(), replyTo)
    onDone()
  }
  return (
    <div className="review">
      <div className="sub-head">
        <button className="icon-btn" aria-label="Cancel" onClick={() => setFiles([])}><MdClose /></button>
        <h2 className="grow ellipsis">{files.length > 1 ? `${files.length} files` : f.name}</h2>
        {files.length > 1 && <button className="icon-btn" aria-label="Remove this file" onClick={() => setFiles(files.filter((_, k) => k !== i))}><MdDelete /></button>}
      </div>
      <div className="stage">
        {isImg(f) ? <img src={urls[i]} alt={f.name} /> : f.type.startsWith('video/') ? <video src={urls[i]} controls /> : (
          <div className="empty"><MdInsertDriveFile /><h2>{f.name}</h2><p>{fileKind(f.name)[0]} · {fmtBytes(f.size)}</p></div>
        )}
      </div>
      {files.length > 1 && <div className="thumbs">{files.map((x, k) => <button key={k} className={k === i ? 'on' : ''} aria-label={x.name} onClick={() => setAt(k)}>{isImg(x) ? <img src={urls[k]} alt="" /> : x.type.startsWith('video/') ? <MdMovie /> : <MdInsertDriveFile />}</button>)}</div>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send() }}>
        <div className="compose-row">
          <div className="box"><textarea autoFocus rows={1} placeholder="Add a caption…" aria-label="Caption" value={caption} onChange={(e) => setCaption(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} /></div>
          <button className="round send" aria-label="Send"><MdSend /></button>
        </div>
      </form>
    </div>
  )
}

export function Composer({ chatId, replyTo, setReplyTo, onFiles, onSent, name }: {
  chatId: string; name: string; replyTo: Msg | null; setReplyTo: (m: Msg | null) => void; onFiles: (f: File[]) => void; onSent: () => void
}) {
  const [text, setText] = useState(() => useChat.getState().prefs.drafts[chatId] ?? '')
  const [panel, setPanel] = useState<'emoji' | 'attach' | null>(null)
  const [contact, setContact] = useState(false)
  const [recording, setRecording] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const draft = useRef(text)
  draft.current = text
  const desktop = matchMedia('(pointer: fine)').matches

  useEffect(() => () => {
    if ((useChat.getState().prefs.drafts[chatId] ?? '') !== draft.current) setDraft(chatId, draft.current)
  }, [chatId])
  // Also kept when the tab is closed in the middle of a message.
  useEffect(() => {
    const t = window.setTimeout(() => (useChat.getState().prefs.drafts[chatId] ?? '') !== text && setDraft(chatId, text), 700)
    return () => window.clearTimeout(t)
  }, [chatId, text])
  useEffect(() => {
    if (desktop || replyTo) box.current?.focus()
  }, [desktop, replyTo, recording])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = '46px'
    el.style.height = `${Math.min(140, el.scrollHeight)}px`
  }, [text, recording])
  useEffect(() => {
    if (!panel) return
    const out = (e: MouseEvent) => !row.current?.contains(e.target as Node) && setPanel(null)
    document.addEventListener('mousedown', out)
    return () => document.removeEventListener('mousedown', out)
  }, [panel])

  const change = (v: string) => {
    setText(v)
    if (v.trim()) userTyping(chatId)
    else stopTyping(chatId)
  }
  const send = (t = text) => {
    if (!t.trim()) return
    sendMsg(chatId, { text: t.trim(), replyTo })
    sfx.sent()
    setReplyTo(null)
    if (t === text) setText('')
    onSent()
  }
  const paste = (e: ClipboardEvent) => {
    const f = usable(e.clipboardData.files)
    if (!f.length || e.clipboardData.getData('text/plain')) return
    e.preventDefault()
    onFiles(f)
  }
  const insert = (e: string) => {
    const el = box.current!
    const [a, b] = [el.selectionStart, el.selectionEnd]
    change(text.slice(0, a) + e + text.slice(b))
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + e.length, a + e.length) })
  }
  const pick = (accept: string, capture?: boolean) => {
    setPanel(null)
    const i = document.createElement('input')
    i.type = 'file'
    i.accept = accept
    i.multiple = !capture
    if (capture) i.capture = 'environment'
    i.onchange = () => { const f = usable(i.files ?? []); if (f.length) onFiles(f) }
    i.click()
  }
  const location = async () => {
    setPanel(null)
    if (!navigator.geolocation) return toast('This browser cannot find your location')
    if (!(await ask('Send your current location?', `${name} will see where you are right now.`, 'Send location'))) return
    toast('Finding your location…')
    navigator.geolocation.getCurrentPosition(
      (p) => { sendMsg(chatId, { text: locationText(p.coords.latitude, p.coords.longitude), replyTo }); setReplyTo(null); sfx.sent(); onSent() },
      (e) => toast(e.code === e.PERMISSION_DENIED ? 'Allow location in your browser to share it' : 'Could not find your location'),
      { enableHighAccuracy: true, timeout: 15_000 },
    )
  }
  const Tool = ({ icon, label, c, run }: { icon: ReactNode; label: string; c: string; run: () => void }) => (
    <button type="button" onClick={run}><span className="ic" style={{ '--c': c } as React.CSSProperties}>{icon}</span>{label}</button>
  )

  return (
    <div className="composer">
      {replyTo && (
        <div className="reply-bar">
          <div className="grow"><b>{replyTo.mine ? 'Replying to yourself' : `Replying to ${replyTo.sender || name}`}</b><span className="ellipsis muted" style={{ display: 'block' }}>{summary(replyTo)}</span></div>
          <button className="icon-btn" aria-label="Cancel reply" onClick={() => setReplyTo(null)}><MdClose /></button>
        </div>
      )}
      {recording ? <Recorder onClose={() => setRecording(false)} onSend={(file, seconds) => { sendMsg(chatId, { kind: 'voice', file, seconds, replyTo }); setReplyTo(null); sfx.sent(); onSent() }} /> : (
        <div className="compose-row" ref={row} onKeyDown={(e) => { if (e.key === 'Escape' && (panel || replyTo)) { e.stopPropagation(); if (panel) setPanel(null); else setReplyTo(null) } }}>
          <button className={`round${panel === 'attach' ? ' open' : ''}`} aria-label="Attach" aria-expanded={panel === 'attach'} onClick={() => setPanel(panel === 'attach' ? null : 'attach')}><MdAdd /></button>
          <div className="box">
            <textarea ref={box} rows={1} aria-label="Message" placeholder="Message" value={text} dir="auto" onChange={(e) => change(e.target.value)} onPaste={paste}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && desktop) { e.preventDefault(); send() } }} />
            <button className="icon-btn" aria-label="Emoji" aria-expanded={panel === 'emoji'} onClick={() => setPanel(panel === 'emoji' ? null : 'emoji')}><MdOutlineEmojiEmotions /></button>
          </div>
          {text.trim() ? <button className="round send" aria-label="Send" onClick={() => send()}><MdSend /></button>
            : <button className="round send" aria-label="Record a voice message" onClick={() => setRecording(true)}><MdMic /></button>}
          {panel === 'emoji' && <EmojiGrid onPick={insert} />}
          {panel === 'attach' && (
            <div className="attach">
              <Tool icon={<MdPhotoLibrary />} label="Photos" c="#8B5CF6" run={() => pick('image/*,video/*')} />
              <Tool icon={<MdPhotoCamera />} label="Camera" c="#E5484D" run={() => pick('image/*', true)} />
              <Tool icon={<MdInsertDriveFile />} label="Document" c="#2563EB" run={() => pick('')} />
              <Tool icon={<MdMusicNote />} label="Audio" c="#F97316" run={() => pick('audio/*')} />
              <Tool icon={<MdLocationOn />} label="Location" c="#138A45" run={() => void location()} />
              <Tool icon={<MdPerson />} label="Contact" c="#0EA5E9" run={() => { setPanel(null); setContact(true) }} />
            </div>
          )}
        </div>
      )}
      {contact && <ShareContact onClose={() => setContact(false)} onPick={(t) => { setContact(false); send(t) }} />}
    </div>
  )
}

function ShareContact({ onClose, onPick }: { onClose: () => void; onPick: (text: string) => void }) {
  const [q, setQ] = useState('')
  const list = useContacts().filter((c) => c.phone && contactMatches(c, q.trim()))
  return (
    <Dialog title="Share contact" onClose={onClose}>
      <div style={{ padding: '0 18px 8px' }}><Search value={q} onChange={setQ} placeholder="Search" autoFocus /></div>
      <div className="list">{list.map((c) => <ContactRow key={c.id} c={c} q={q.trim()} onClick={() => onPick(`👤 ${c.name}\n${c.phone}`)} />)}{!list.length && <p className="empty">No contacts found</p>}</div>
    </Dialog>
  )
}

function Recorder({ onClose, onSend }: { onClose: () => void; onSend: (f: File, seconds: number) => void }) {
  const rec = useRef<MediaRecorder | null>(null)
  const ms = useRef(0)
  const since = useRef(0)
  const send = useRef(false)
  const [state, setState] = useState<'starting' | 'on' | 'paused'>('starting')
  const [secs, setSecs] = useState(0)
  const [levels, setLevels] = useState<number[]>([])
  const cb = useRef({ onClose, onSend })
  cb.current = { onClose, onSend }
  useEscape(() => stop(false))

  const total = () => ms.current + (since.current ? performance.now() - since.current : 0)
  const stop = (keep: boolean) => {
    if (keep && total() < 800) return toast('Hold on – that was too short')
    send.current = keep
    const r = rec.current
    if (r && r.state !== 'inactive') {
      ms.current = total()
      since.current = 0
      r.stop()
    } else cb.current.onClose()
  }

  useEffect(() => {
    let gone = false
    let stream: MediaStream | undefined
    let ctx: AudioContext | undefined
    let timer = 0
    const start = async () => {
      const fmt = voiceFormat()
      if (!fmt) throw new Error('This browser cannot record voice messages')
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (gone) return stream.getTracks().forEach((t) => t.stop())
      const chunks: Blob[] = []
      const r = new MediaRecorder(stream, { mimeType: fmt.mime })
      rec.current = r
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      r.onstop = () => {
        if (send.current && chunks.length) {
          const type = fmt.mime.split(';')[0]
          cb.current.onSend(new File(chunks, `voice_${Date.now()}.${fmt.ext}`, { type }), Math.max(1, Math.round(ms.current / 1000)))
        }
        if (!gone) cb.current.onClose()
      }
      r.start(250)
      since.current = performance.now()
      setState('on')
      ctx = new AudioContext()
      const an = ctx.createAnalyser()
      an.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(an)
      const buf = new Uint8Array(an.fftSize)
      timer = window.setInterval(() => {
        if (r.state !== 'recording') return
        an.getByteTimeDomainData(buf)
        const peak = Math.max(...buf.map((b) => Math.abs(b - 128))) / 128
        setLevels((l) => [...l.slice(-79), Math.max(0.1, Math.min(1, peak * 2.2))])
        setSecs(total() / 1000)
      }, 100)
    }
    start().catch((e) => {
      if (gone) return
      toast(e instanceof DOMException ? 'Allow the microphone in your browser to record' : e.message)
      cb.current.onClose()
    })
    return () => {
      // Leaving the chat throws the recording away.
      gone = true
      window.clearInterval(timer)
      if (rec.current && rec.current.state !== 'inactive') rec.current.stop()
      stream?.getTracks().forEach((t) => t.stop())
      void ctx?.close()
    }
  }, [])

  const pause = () => {
    const r = rec.current
    if (!r) return
    if (r.state === 'recording') {
      ms.current = total()
      since.current = 0
      r.pause()
      setState('paused')
    } else {
      since.current = performance.now()
      r.resume()
      setState('on')
    }
  }
  return (
    <div className="compose-row">
      <button className="round danger" aria-label="Delete recording" onClick={() => stop(false)}><MdDelete /></button>
      <div className={`box recording${state === 'paused' ? ' paused' : ''}`} role="status" aria-label="Recording">
        <span className="rec" style={{ marginLeft: 10 }} />{fmtDur(secs)}
        <div className="levels">{levels.map((l, i) => <i key={i} style={{ height: `${l * 100}%` }} />)}</div>
        <button className="icon-btn" aria-label={state === 'paused' ? 'Continue' : 'Pause'} disabled={state === 'starting'} onClick={pause}>{state === 'paused' ? <MdPlayArrow /> : <MdPause />}</button>
      </div>
      <button className="round send" aria-label="Send voice message" disabled={state === 'starting'} onClick={() => stop(true)}><MdSend /></button>
    </div>
  )
}

export { usable }
