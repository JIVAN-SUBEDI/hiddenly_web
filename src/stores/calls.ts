import type { Participant, RemoteTrack, Room, Track } from 'livekit-client'
import { create } from 'zustand'
import { mediaUrl } from '../config'
import { api, ApiError, errorMessage } from '../lib/api'
import { str } from '../lib/parse'
import { socket, type RealtimeEvent } from '../lib/socket'
import { ring } from '../lib/sounds'
import type { Json } from '../types'
import { scheduleCalls, useChat } from './chat'
import { toast } from './ui'

export type CallPhase = 'incoming' | 'outgoing' | 'connecting' | 'active' | 'ended'

export interface CallMember {
  id: string
  name: string
  avatar: string
  local: boolean
  mic: boolean
  speaking: boolean
  video?: Track
}

export interface CallSession {
  callId: string | null
  chatId: string
  title: string
  avatar: string
  isGroup: boolean
  outgoing: boolean
  video: boolean
  phase: CallPhase
  status: string
  connectedAt: number | null
  mic: boolean
  cam: boolean
  onHold: boolean
  heldBy: { id: string; name: string } | null
  videoRequest: string | null
  members: CallMember[]
  focused: string | null
  swapped: boolean
  minimized: boolean
}

interface CallState {
  call: CallSession | null
  /** I am still in this call on another device or before a reload. */
  resume: { callId: string; chatId: string; title: string; isGroup: boolean } | null
}

export const useCalls = create<CallState>(() => ({ call: null, resume: null }))

const cur = () => useCalls.getState().call
const patch = (p: Partial<CallSession>) => useCalls.setState((s) => (s.call ? { call: { ...s.call, ...p } } : s))
const live = () => {
  const c = cur()
  return c && c.phase !== 'ended' ? c : null
}

// ───────────── REST (every action goes through the server) ─────────────
interface Result {
  ok: boolean
  busy: boolean
  gone: boolean
  body: Json
  error: string
}

async function post(path: string, body: Json): Promise<Result> {
  try {
    return { ok: true, busy: false, gone: false, body: (await api('POST', path, { body, timeout: 25_000 })) ?? {}, error: '' }
  } catch (e) {
    if (!(e instanceof ApiError) || !e.rejected) throw e
    const b: Json = e.data && typeof e.data === 'object' ? e.data : {}
    const conflict = e.status === 409
    return { ok: false, busy: conflict && b.busy === true, gone: conflict && b.busy !== true, body: b, error: e.message }
  }
}

const status = (id: string, action: string, reason?: string) =>
  post(`/chat/calls/${id}/status/`, { action, ...(reason ? { reason } : {}) })

/** "End" actions are tried twice, so the call does not stay open. */
async function reliably(id: string, action: string, reason?: string) {
  for (let i = 0; i < 2; i++) {
    try {
      return void (await status(id, action, reason))
    } catch {
      if (!i) await new Promise((r) => setTimeout(r, 800))
    }
  }
}

const roomLogin = (b: Json) => ({
  url: str(b.url ?? b.livekit_url ?? b.server_url),
  token: str(b.token ?? b.livekit_token ?? b.access_token),
})

// ───────────── session ─────────────
let room: Room | null = null
let session = 0 // bumped for every new or finished call: late answers are ignored
let everConnected = false
let serverClosed = false
let beforeHold = { mic: true, cam: false }
let ringTimer = 0
let aloneTimer = 0
let endTimer = 0
let names: Record<string, string> = {}

const uid = (identity?: string) => (identity ?? '').replace(/^user-/, '')

function begin(p: Partial<CallSession> & Pick<CallSession, 'chatId' | 'title' | 'phase' | 'status'>) {
  window.clearTimeout(endTimer)
  session++
  everConnected = false
  serverClosed = false
  names = {}
  useCalls.setState({
    resume: null,
    call: {
      callId: null, avatar: '', isGroup: false, outgoing: false, video: false, connectedAt: null, mic: true,
      cam: !!p.video, onHold: false, heldBy: null, videoRequest: null, members: [], focused: null, swapped: false,
      minimized: false, ...p,
    },
  })
  return session
}

function finish(text: string, delay = 1200) {
  if (!live()) return
  const mine = ++session
  ring.stop()
  window.clearTimeout(ringTimer)
  window.clearTimeout(aloneTimer)
  patch({ phase: 'ended', status: text, videoRequest: null, onHold: false, heldBy: null, members: [] })
  void closeRoom()
  scheduleCalls()
  endTimer = window.setTimeout(() => mine === session && useCalls.setState({ call: null }), delay)
}

export async function startCall(chatId: string, video: boolean) {
  if (live()) return patch({ minimized: false })
  const chat = useChat.getState().chats[chatId]
  if (!chat) return
  const mine = begin({
    chatId, video, outgoing: true, title: chat.name, avatar: chat.avatar, isGroup: chat.isGroup, phase: 'outgoing', status: 'Calling…',
  })
  try {
    // Ask for the microphone first: nobody should be rung by a call that cannot talk.
    if (!(await allowed(video))) {
      serverClosed = true
      return finish(video ? 'Allow the camera and microphone to call' : 'Allow the microphone to call', 2600)
    }
    if (mine !== session) return
    const r = await post('/chat/calls/start/', { conversation_id: Number(chatId) || chatId, is_video_call: video, join_if_active: true })
    const callId = str(r.body.call_id) || null
    if (mine !== session) {
      // Hung up while the request was on its way.
      if (callId && r.ok) void reliably(callId, 'cancel', 'cancelled')
      return
    }
    if (!r.ok) {
      serverClosed = true
      return finish(r.busy ? 'On another call' : r.error || 'Call failed', 2200)
    }
    const { url, token } = roomLogin(r.body)
    patch({ callId, isGroup: r.body.is_group === true || chat.isGroup })
    if (!callId || !url || !token) return finish('Call not available', 1800)
    const joined = !!str(r.body.status) && str(r.body.status).toLowerCase() !== 'ringing'
    patch({ status: joined ? 'Joining…' : 'Ringing…' })
    if (!joined) {
      ring.outgoing()
      ringTimer = window.setTimeout(() => {
        if (mine !== session || everConnected) return
        serverClosed = true
        void reliably(callId, 'cancel', 'timeout')
        finish('No answer', 1800)
      }, 45_000)
    }
    await connect(url, token, mine)
  } catch (e) {
    if (mine !== session) return
    tellServer()
    finish(errorMessage(e), 2200)
  }
}

async function allowed(video: boolean): Promise<boolean> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true, video })
    s.getTracks().forEach((t) => t.stop())
    return true
  } catch {
    return false
  }
}

function invite(b: Json, chatIdHint?: string) {
  const callId = str(b.call_id ?? b.callId)
  const busyWith = live()
  if (busyWith) {
    if (callId && busyWith.callId !== callId) void reliably(callId, 'reject', 'busy')
    return
  }
  if (!callId) return
  const chatId = str(b.conversation_id) || chatIdHint || ''
  const chat = useChat.getState().chats[chatId]
  const isGroup = b.is_group === true
  const video = b.is_video === true
  const mine = begin({
    callId, chatId, video, isGroup,
    title: str(b.title ?? b.caller_name) || chat?.name || 'Unknown',
    avatar: mediaUrl(str(b.avatar)) || chat?.avatar || '',
    phase: 'incoming',
    status: isGroup ? `${str(b.caller_name) || 'Someone'} is calling the group` : video ? 'Incoming video call' : 'Incoming voice call',
  })
  ring.incoming()
  ringTimer = window.setTimeout(() => {
    if (mine !== session || cur()?.phase !== 'incoming') return
    serverClosed = true
    void reliably(callId, 'missed')
    finish('Missed call', 800)
  }, 45_000)
}

export async function acceptCall(withVideo: boolean) {
  const c = cur()
  if (!c?.callId || c.phase !== 'incoming') return
  const mine = session
  window.clearTimeout(ringTimer)
  ring.stop()
  patch({ phase: 'connecting', status: 'Connecting…', cam: c.video && withVideo })
  try {
    if (!(await allowed(c.video && withVideo))) {
      if (mine !== session) return
      // Not declined: it can still be answered here or on the phone.
      patch({ phase: 'incoming', status: 'Allow the microphone in your browser, then accept', cam: c.video })
      ringTimer = window.setTimeout(() => mine === session && cur()?.phase === 'incoming' && finish('Missed call', 800), 30_000)
      return
    }
    if (mine !== session) return
    const r = await status(c.callId, 'accept')
    if (mine !== session) return
    const { url, token } = roomLogin(r.body)
    if (!r.ok || !url || !token) {
      serverClosed = !r.ok
      if (r.ok) tellServer()
      return finish(r.gone ? 'Call ended' : r.error || 'Could not connect', 1600)
    }
    patch({ isGroup: r.body.is_group === true || c.isGroup })
    await connect(url, token, mine)
  } catch (e) {
    if (mine !== session) return
    tellServer()
    finish(errorMessage(e), 1800)
  }
}

export function declineCall() {
  const c = cur()
  if (c?.phase !== 'incoming') return
  if (c.callId) void reliably(c.callId, 'reject', 'declined')
  serverClosed = true
  finish('Declined', 300)
}

export function hangUp() {
  const c = live()
  if (!c) return
  if (c.phase === 'incoming') return declineCall()
  tellServer()
  finish('Call ended', 900)
}

/** cancel (nobody answered yet) or leave, once per call. */
function tellServer() {
  const c = cur()
  if (!c?.callId || serverClosed) return
  serverClosed = true
  if (c.outgoing && !everConnected && !c.isGroup) void reliably(c.callId, 'cancel', 'cancelled')
  else void reliably(c.callId, 'leave')
}

export function rejoin() {
  const r = useCalls.getState().resume
  if (!r || live()) return
  begin({ callId: r.callId, chatId: r.chatId, title: r.title, isGroup: r.isGroup, avatar: useChat.getState().chats[r.chatId]?.avatar ?? '', phase: 'incoming', status: 'Rejoining…' })
  void acceptCall(false)
}

// ───────────── LiveKit ─────────────
async function connect(url: string, token: string, mine: number) {
  const { Room, RoomEvent, Track } = await import('livekit-client')
  if (mine !== session) return
  const r = new Room({ adaptiveStream: true, dynacast: true })
  room = r
  const update = () => room === r && sync()
  for (const ev of [
    RoomEvent.ParticipantConnected, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished,
    RoomEvent.LocalTrackUnpublished, RoomEvent.ActiveSpeakersChanged,
  ] as const) r.on(ev, update)
  r.on(RoomEvent.TrackSubscribed, (t: RemoteTrack) => {
    if (t.kind === Track.Kind.Audio) {
      const el = t.attach()
      el.muted = !!cur()?.onHold
      el.dataset.callAudio = ''
      el.style.display = 'none'
      document.body.append(el)
    }
    update()
  })
  r.on(RoomEvent.TrackUnsubscribed, (t: RemoteTrack) => {
    if (t.kind === Track.Kind.Audio) t.detach().forEach((el) => el.remove())
    update()
  })
  r.on(RoomEvent.ParticipantDisconnected, () => room === r && remoteLeft())
  r.on(RoomEvent.Reconnecting, () => room === r && patch({ status: 'Reconnecting…' }))
  r.on(RoomEvent.Reconnected, () => {
    if (room !== r) return
    patch({ status: '' })
    sync()
  })
  r.on(RoomEvent.Disconnected, () => {
    if (room !== r || !live()) return
    tellServer()
    finish('Connection lost', 1600)
  })

  await r.connect(url, token)
  if (mine !== session) return void r.disconnect()
  const c = cur()!
  await r.localParticipant.setMicrophoneEnabled(c.mic).catch(() => {
    patch({ mic: false })
    toast('Microphone unavailable')
  })
  if (cur()?.cam)
    await r.localParticipant.setCameraEnabled(true).catch(() => {
      patch({ cam: false })
      toast('Camera unavailable')
    })
  if (mine === session) sync()
}

function memberOf(p: Participant, local: boolean): CallMember {
  const id = uid(p.identity)
  const c = cur()
  let avatar = ''
  try {
    const meta = JSON.parse(p.metadata || '{}')
    avatar = mediaUrl(str(meta.avatar ?? meta.profile_picture))
  } catch {
    /* no picture */
  }
  let video: Track | undefined
  for (const pub of p.trackPublications.values()) if (pub.source === 'camera' && !pub.isMuted && pub.track) video = pub.track
  return {
    id, local, avatar,
    name: local ? 'You' : p.name || names[id] || (c?.isGroup ? 'Guest' : (c?.title ?? 'Guest')),
    mic: local ? !!c?.mic : p.isMicrophoneEnabled,
    speaking: !c?.onHold && p.isSpeaking,
    video: c?.onHold ? undefined : video,
  }
}

function sync() {
  const r = room
  const c = live()
  if (!r || !c) return
  const remotes = [...r.remoteParticipants.values()]
  const members = [memberOf(r.localParticipant, true), ...remotes.map((p) => memberOf(p, false))]
  const next: Partial<CallSession> = { members }
  if (remotes.length) {
    window.clearTimeout(aloneTimer)
    if (!everConnected) {
      everConnected = true
      window.clearTimeout(ringTimer)
      ring.stop()
    }
    if (c.phase !== 'active' || c.status) Object.assign(next, { phase: 'active', status: '', connectedAt: c.connectedAt ?? Date.now() })
  }
  if (c.focused && !members.some((m) => m.id === c.focused)) next.focused = null
  patch(next)
}

function remoteLeft() {
  const c = live()
  if (!room || !c) return
  const here = [...room.remoteParticipants.values()]
  if (c.heldBy && !here.some((p) => uid(p.identity) === c.heldBy!.id)) patch({ heldBy: null })
  sync()
  if (here.length || !everConnected) return
  patch({ status: c.isGroup ? 'Everyone left' : 'Reconnecting…' })
  // They may only be changing networks: wait a little.
  window.clearTimeout(aloneTimer)
  aloneTimer = window.setTimeout(() => room && !room.remoteParticipants.size && hangUp(), c.isGroup ? 20_000 : 10_000)
}

async function closeRoom() {
  const r = room
  room = null
  document.querySelectorAll('[data-call-audio]').forEach((e) => e.remove())
  await r?.disconnect().catch(() => {})
}

// ───────────── controls ─────────────
export async function toggleMic() {
  const c = live()
  if (!c) return
  if (c.onHold) return toast('Resume the call first')
  patch({ mic: !c.mic })
  try {
    await room?.localParticipant.setMicrophoneEnabled(!c.mic)
  } catch {
    patch({ mic: c.mic })
    toast('Microphone unavailable')
  }
  sync()
}

async function setCamera(on: boolean) {
  patch({ cam: on })
  try {
    await room?.localParticipant.setCameraEnabled(on)
  } catch {
    patch({ cam: false })
    toast('Camera unavailable')
  }
  sync()
}

export async function toggleCamera() {
  const c = live()
  if (!c) return
  if (c.onHold) return toast('Resume the call first')
  // 1:1 voice call: ask the other side to switch to video, like the app.
  if (!c.cam && !c.isGroup && c.phase === 'active' && !c.members.some((m) => !m.local && m.video)) {
    socket.send('call_video_request', { call_id: c.callId })
    toast('Asking to switch to video…')
  }
  await setCamera(!c.cam)
}

export async function answerVideo(accepted: boolean) {
  const c = live()
  if (!c?.videoRequest) return
  socket.send('call_video_response', { call_id: c.callId, accepted })
  patch({ videoRequest: null })
  if (accepted) await setCamera(true)
}

let holding = false
export async function toggleHold() {
  const c = live()
  if (!c?.callId || c.phase !== 'active' || holding) return
  holding = true
  const hold = !c.onHold
  if (hold) beforeHold = { mic: c.mic, cam: c.cam }
  const { mic, cam } = hold ? { mic: false, cam: false } : beforeHold
  patch({ onHold: hold, mic, cam, videoRequest: null })
  document.querySelectorAll<HTMLAudioElement>('[data-call-audio]').forEach((e) => (e.muted = hold))
  try {
    await room?.localParticipant.setMicrophoneEnabled(mic).catch(() => patch({ mic: false }))
    await room?.localParticipant.setCameraEnabled(cam).catch(() => patch({ cam: false }))
    sync()
    const r = await post(`/chat/calls/${c.callId}/hold/`, { on_hold: hold })
    if (!r.ok) throw new Error(r.error)
  } catch {
    toast('Could not notify the other side')
  } finally {
    holding = false
  }
}

export async function addPeople(ids: string[]) {
  const c = live()
  if (!c?.callId || !ids.length) return
  toast(ids.length === 1 ? 'Ringing…' : `Ringing ${ids.length} people…`)
  try {
    const r = await post(`/chat/calls/${c.callId}/add/`, { user_ids: ids.map((i) => Number(i) || i) })
    if (!r.ok) toast(r.error)
    else if (r.body.busy?.length) toast(`${r.body.busy.length} on another call`)
  } catch (e) {
    toast(errorMessage(e))
  }
}

export const minimize = (minimized: boolean) => patch({ minimized })
export const focusMember = (id: string) => patch({ focused: cur()?.focused === id ? null : id })
export const swapViews = () => patch({ swapped: !cur()?.swapped })

// ───────────── events from the server ─────────────
function onEvent(e: RealtimeEvent) {
  if (!e.event.startsWith('call_')) return
  const b = e.body
  const callId = str(b.call_id ?? b.callId)
  if (e.event === 'call_invite') return invite(b, e.chatId)
  if (e.event === 'call_resume') {
    // The app rejoins by itself. A browser tab must not: this account may be
    // in that call on the phone, and joining here would take it over.
    const chatId = str(b.conversation_id) || e.chatId || ''
    const chat = useChat.getState().chats[chatId]
    if (!live() && callId)
      useCalls.setState({ resume: { callId, chatId, isGroup: b.is_group === true, title: str(b.group_name) || chat?.name || str(b.title) || 'Call' } })
    return
  }
  if (e.event === 'call_ended' && useCalls.getState().resume?.callId === callId) useCalls.setState({ resume: null })
  const c = live()
  if (!c || !callId || c.callId !== callId) return
  const who = str(b.name)
  const from = str(b.user_id)
  switch (e.event) {
    case 'call_accepted':
      if (who) names[from] = who
      if (c.phase === 'outgoing') {
        ring.stop()
        patch({ status: 'Connecting…' })
      } else if (c.isGroup && who) toast(`${who} joined`)
      break
    case 'call_declined':
      toast(b.reason === 'busy' ? `${who || 'Someone'} is busy` : `${who || 'Someone'} declined`)
      break
    case 'call_participant_left':
      if (c.isGroup) toast(`${who || 'Someone'} left`)
      if (c.heldBy?.id === from) patch({ heldBy: null })
      break
    case 'call_updated':
      if (b.is_group === true && !c.isGroup) patch({ isGroup: true, title: str(b.group_name) || 'Group call' })
      break
    case 'call_add_result':
      if (b.busy?.length) toast(`${b.busy.length} on another call`)
      break
    case 'call_hold':
      if (c.phase !== 'active' || !from || from === useChat.getState().meId) break
      if (b.on_hold === true) patch({ heldBy: { id: from, name: who || names[from] || c.title } })
      else if (c.heldBy?.id === from) patch({ heldBy: null })
      break
    case 'call_video_request':
      if (!c.onHold) patch({ videoRequest: who || c.title, minimized: false })
      break
    case 'call_video_response':
      if (b.accepted !== true) {
        toast(`${who || c.title} declined video`)
        void setCamera(false)
      }
      break
    case 'call_answered_elsewhere':
      if (c.phase === 'incoming') {
        serverClosed = true
        finish(b.declined === true ? 'Declined' : 'Answered on another device', 700)
      }
      break
    case 'call_ring_stopped':
      if (c.phase === 'incoming') {
        serverClosed = true
        finish('Missed call', 600)
      }
      break
    case 'call_ended': {
      serverClosed = true
      const incoming = c.phase === 'incoming'
      const reasons: Record<string, string> = {
        declined: 'Call declined',
        busy: 'On another call',
        timeout: incoming ? 'Missed call' : 'No answer',
        cancelled: incoming ? 'Missed call' : 'Call ended',
      }
      finish(reasons[str(b.reason)] ?? 'Call ended', 1400)
    }
  }
}

export function startCallStore(): () => void {
  const off = socket.on(onEvent)
  const warn = (e: BeforeUnloadEvent) => {
    const c = live()
    if (c && c.phase !== 'incoming') e.preventDefault()
  }
  window.addEventListener('beforeunload', warn)
  return () => {
    off()
    window.removeEventListener('beforeunload', warn)
    hangUp()
  }
}
