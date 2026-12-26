import type { Track } from 'livekit-client'
import { useEffect, useRef, useState } from 'react'
import { MdCall, MdCallEnd, MdCloseFullscreen, MdMic, MdMicOff, MdOpenInFull, MdPause, MdPersonAddAlt1, MdPlayArrow, MdVideocam, MdVideocamOff } from 'react-icons/md'
import { fmtDur } from '../lib/format'
import { PickPeople } from '../pages/Lists'
import { acceptCall, addPeople, answerVideo, declineCall, focusMember, hangUp, minimize, rejoin, swapViews, toggleCamera, toggleHold, toggleMic, useCalls, type CallMember, type CallSession } from '../stores/calls'
import type { Contact } from '../types'
import { Avatar, Dialog } from './ui'

function Video({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current!
    track.attach(el)
    return () => void track.detach(el)
  }, [track])
  return <video ref={ref} autoPlay playsInline muted />
}

function Timer({ since }: { since: number }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 1000)
    return () => window.clearInterval(t)
  }, [])
  return <>{fmtDur((Date.now() - since) / 1000)}</>
}

function Status({ c }: { c: CallSession }) {
  if (c.onHold) return <>On hold</>
  if (c.heldBy) return <>{c.heldBy.name} put the call on hold</>
  if (c.status) return <>{c.status}</>
  return c.connectedAt ? <Timer since={c.connectedAt} /> : null
}

export function CallLayer() {
  const { call, resume } = useCalls()
  if (call) return call.minimized && call.phase !== 'ended' ? <Mini c={call} /> : <Full c={call} />
  if (!resume) return null
  return (
    <div className="call-mini" role="status">
      <span className="grow"><b className="ellipsis">{resume.title}</b><small>Call in progress</small></span>
      <button className="btn small" onClick={rejoin}>Return to call</button>
      <button className="btn small plain" style={{ color: '#fff' }} onClick={() => useCalls.setState({ resume: null })}>Dismiss</button>
    </div>
  )
}

function Mini({ c }: { c: CallSession }) {
  return (
    <div className="call-mini">
      <button className="open" onClick={() => minimize(false)} aria-label="Open the call">
        <Avatar name={c.title} src={c.avatar} size={40} group={c.isGroup} />
        <span><b className="ellipsis">{c.title}</b><small><Status c={c} /></small></span>
        <MdOpenInFull />
      </button>
      <button className="icon-btn" aria-label={c.mic ? 'Mute' : 'Unmute'} onClick={() => void toggleMic()}>{c.mic ? <MdMic /> : <MdMicOff />}</button>
      <button className="icon-btn end" aria-label="Hang up" onClick={hangUp}><MdCallEnd /></button>
    </div>
  )
}

function Full({ c }: { c: CallSession }) {
  const [adding, setAdding] = useState(false)
  const [picked, setPicked] = useState<Contact[]>([])
  const me = c.members.find((m) => m.local)
  const others = c.members.filter((m) => !m.local)
  const other = others[0]
  const grid = c.isGroup ? others.length > 0 : others.length > 1
  const main = c.swapped ? me : other
  const small = c.swapped ? other : me
  const active = c.phase === 'active'
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])

  return (
    <div className="call" role="dialog" aria-modal="true" aria-label={`Call with ${c.title}`} tabIndex={-1} ref={box} style={{ outline: 'none' }}>
      <div className="call-top">
        {c.phase !== 'incoming' && c.phase !== 'ended' && <button className="icon-btn" aria-label="Minimise" title="Minimise" onClick={() => minimize(true)}><MdCloseFullscreen /></button>}
        {(grid || main?.video) && <div className="grow"><b className="ellipsis">{c.title}</b><small role="status"><Status c={c} /></small></div>}
      </div>
      <div className="call-stage">
        {c.videoRequest && (
          <div className="call-card" role="alert">
            <span>{c.videoRequest} wants to switch to video</span>
            <button className="btn small" onClick={() => void answerVideo(true)}>Turn on camera</button>
            <button className="btn small plain" style={{ color: '#fff' }} onClick={() => void answerVideo(false)}>Not now</button>
          </div>
        )}
        {grid ? (
          <div className="call-grid" style={c.focused ? { gridTemplateColumns: '1fr' } : undefined}>
            {(c.focused ? c.members.filter((m) => m.id === c.focused) : c.members).map((m) => <Tile key={m.id} m={m} />)}
          </div>
        ) : main?.video ? (
          <>
            <div className={main.local ? 'local' : ''} style={{ position: 'absolute', inset: 0 }}><Fit track={main.video} /></div>
            {small?.video && <button className={`pip${small.local ? ' local' : ''}`} aria-label="Swap views" onClick={swapViews}><Video track={small.video} /></button>}
          </>
        ) : (
          <>
            <div className={`call-who${other?.speaking ? ' speaking' : ''}`}>
              <div className={`pulse${active || c.phase === 'ended' ? '' : ' on'}`}><Avatar name={c.title} src={c.avatar} size={148} group={c.isGroup} /></div>
              <h2>{c.title}</h2>
              <p role="status"><Status c={c} /></p>
            </div>
            {(c.swapped ? other : me)?.video && <div className={`pip${c.swapped ? '' : ' local'}`}><Video track={(c.swapped ? other : me)!.video!} /></div>}
          </>
        )}
      </div>
      <div className="call-bar">
        {c.phase === 'incoming' ? <>
          <Ctl label="Decline" cls="end" run={declineCall}><MdCallEnd /></Ctl>
          {c.video && <Ctl label="Voice only" run={() => void acceptCall(false)}><MdCall /></Ctl>}
          <Ctl label="Accept" cls="accept" run={() => void acceptCall(true)}>{c.video ? <MdVideocam /> : <MdCall />}</Ctl>
        </> : c.phase !== 'ended' && <>
          <Ctl label={c.mic ? 'Mute' : 'Unmute'} on={!c.mic} run={() => void toggleMic()}>{c.mic ? <MdMic /> : <MdMicOff />}</Ctl>
          <Ctl label={c.cam ? 'Stop video' : 'Video'} on={c.cam} run={() => void toggleCamera()}>{c.cam ? <MdVideocam /> : <MdVideocamOff />}</Ctl>
          <Ctl label={c.onHold ? 'Resume' : 'Hold'} on={c.onHold} disabled={!active} run={() => void toggleHold()}>{c.onHold ? <MdPlayArrow /> : <MdPause />}</Ctl>
          <Ctl label="Add" disabled={!active} run={() => { setPicked([]); setAdding(true) }}><MdPersonAddAlt1 /></Ctl>
          <Ctl label="End" cls="end" run={hangUp}><MdCallEnd /></Ctl>
        </>}
      </div>
      {adding && (
        <Dialog title="Add people" onClose={() => setAdding(false)} footer={
          <button className="btn small" disabled={!picked.length} onClick={() => { void addPeople(picked.map((p) => p.id)); setAdding(false) }}>Add to call</button>
        }>
          <div style={{ color: 'var(--text)', display: 'contents' }}><PickPeople picked={picked} setPicked={setPicked} exclude={c.members.map((m) => m.id)} /></div>
        </Dialog>
      )}
    </div>
  )
}

function Fit({ track }: { track: Track }) {
  return <div className="call-stage" style={{ position: 'absolute', inset: 0 }}><Video track={track} /></div>
}

function Tile({ m }: { m: CallMember }) {
  return (
    <button className={`tile-call${m.speaking ? ' speaking' : ''}${m.local ? ' local' : ''}`} onClick={() => focusMember(m.id)}>
      {m.video ? <Video track={m.video} /> : <Avatar name={m.name} src={m.avatar} size={88} />}
      <span className="label">{!m.mic && <MdMicOff aria-label="Muted" />}{m.name}</span>
    </button>
  )
}

function Ctl({ label, on, cls = '', run, disabled, children }: { label: string; on?: boolean; cls?: string; run: () => void; disabled?: boolean; children: React.ReactNode }) {
  return <button className={`ctl ${cls}${on ? ' on' : ''}`} aria-pressed={on} disabled={disabled} onClick={run}><span>{children}</span>{label}</button>
}
