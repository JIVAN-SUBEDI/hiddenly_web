import { create } from 'zustand'
import { api, ApiError } from '../lib/api'
import { digits } from '../lib/format'
import { prepare } from '../lib/media'
import * as P from '../lib/parse'
import { socket, type RealtimeEvent, type SocketStatus } from '../lib/socket'
import { sfx } from '../lib/sounds'
import { readJson, writeJson } from '../lib/storage'
import type { CallRec, Chat, Contact, Json, Msg, MsgKind, MsgStatus, Quote } from '../types'
import { activeAccount } from './auth'

// ───────────── saved on this browser, per account ─────────────
interface Prefs {
  clearedAt: Record<string, number>
  hidden: string[]
  blocked: string[]
  muted: string[]
  pinned: string[]
  markedUnread: string[]
  lastRead: Record<string, number>
  drafts: Record<string, string>
  contacts: { name: string; phone: string }[]
}

const emptyPrefs: Prefs = {
  clearedAt: {}, hidden: [], blocked: [], muted: [], pinned: [], markedUnread: [], lastRead: {}, drafts: {}, contacts: [],
}

export interface HistoryState {
  loading: boolean
  older: boolean
  loaded: boolean
  complete: boolean
  error?: boolean
}

interface ChatState {
  meId: string
  socketStatus: SocketStatus
  loadedOnce: boolean
  loadError: boolean
  chats: Record<string, Chat>
  messages: Record<string, Msg[]>
  history: Record<string, HistoryState>
  typing: Record<string, boolean>
  online: Record<string, boolean>
  lastSeen: Record<string, number>
  calls: CallRec[]
  callsLoaded: boolean
  openChatId: string | null
  prefs: Prefs
  /** Contacts typed in by hand, with their account once it is found. */
  saved: Contact[]
}

const meId = activeAccount()?.userId ?? ''
const prefsKey = `hiddenly_prefs:${meId}`
const cacheKey = `hiddenly_chats:${meId}`
const outboxKey = `hiddenly_outbox:${meId}`

const localContact = (c: { name: string; phone: string }): Contact => ({ id: `u_${digits(c.phone)}`, avatar: '', ...c })
const startPrefs: Prefs = { ...emptyPrefs, ...readJson<Partial<Prefs>>(prefsKey, {}) }

export const useChat = create<ChatState>(() => ({
  meId,
  socketStatus: 'disconnected',
  loadedOnce: false,
  loadError: false,
  chats: {},
  messages: {},
  history: {},
  typing: {},
  online: {},
  lastSeen: {},
  calls: [],
  callsLoaded: false,
  openChatId: null,
  prefs: startPrefs,
  saved: startPrefs.contacts.map(localContact),
}))

const get = useChat.getState
const set = useChat.setState

function savePrefs(patch: Partial<Prefs>) {
  const prefs = { ...get().prefs, ...patch }
  set({ prefs })
  writeJson(prefsKey, prefs)
}

const toggled = (list: string[], id: string, on: boolean) =>
  on ? (list.includes(id) ? list : [...list, id]) : list.filter((x) => x !== id)

// ───────────── message sources (not rendered directly) ─────────────
const pages = new Map<string, Json[]>() // server history, oldest first
const live = new Map<string, Json[]>() // arrived over the socket, newer than the pages
const pending = new Map<string, Msg[]>() // mine, not confirmed by the server yet
const files = new Map<string, File>() // clientId → file being sent
const uploads = new Map<string, AbortController>()
const statusOf = new Map<string, MsgStatus>() // ticks seen live never go backwards
const keyOf = new Map<string, string>() // server id → React key of the sent bubble
const localUrl = new Map<string, string>() // server id → local copy of my own upload
const myReactions = new Map<string, string>() // server id → my emoji ('' = removed)
const rank: Record<MsgStatus, number> = { failed: -1, sending: 0, sent: 1, delivered: 2, read: 3 }

const isPresent = (chatId: string, id: string) =>
  [pages.get(chatId), live.get(chatId)].some((l) => l?.some((j) => P.str(j.id) === id))

function addLive(chatId: string, j: Json) {
  if (!isPresent(chatId, P.str(j.id))) live.set(chatId, [...(live.get(chatId) ?? []), j])
}

/** Changes a stored server message (edited / deleted) wherever it is kept. */
function patchRaw(chatId: string, id: string, patch: Json) {
  for (const src of [pages, live]) {
    const l = src.get(chatId)
    if (l) src.set(chatId, l.map((j) => (P.str(j.id) === id ? { ...j, ...patch } : j)))
  }
}

const quoteOf = (m: Msg): Quote => ({
  id: m.id, text: m.text, mine: m.mine, sender: m.sender, kind: m.kind, url: m.url, thumb: m.thumb,
  fileName: m.fileName, seconds: m.seconds, deleted: m.deleted,
})

const visible = (chatId: string, m: Msg, prefs: Prefs) =>
  !(m.id && prefs.hidden.includes(m.id)) && m.time > (prefs.clearedAt[chatId] ?? 0)

/** Builds the messages of one chat from its sources. The only writer of `messages`. */
function rebuild(chatId: string) {
  const { chats, prefs, messages } = get()
  const chat = chats[chatId]
  const old = messages[chatId] ?? []
  const base = pages.get(chatId) ?? []
  const known = new Set(base.map((j) => P.str(j.id)))
  const raws = [...base, ...(live.get(chatId) ?? []).filter((j) => !known.has(P.str(j.id)))]

  const byId = new Map<string, Msg>()
  const list: Msg[] = []
  const reactions: Json[] = []
  const replies: [Msg, Json][] = []

  // A pending message is settled ONLY by its own client id coming back.
  const waiting = pending.get(chatId) ?? []
  let left = waiting
  if (waiting.length) {
    const echoed = new Map(raws.filter((j) => P.str(j.client_id)).map((j) => [P.str(j.client_id), P.str(j.id)]))
    left = waiting.filter((p) => !echoed.get(p.clientId!))
    if (left.length !== waiting.length) {
      for (const p of waiting) if (echoed.get(p.clientId!)) adopt(p.clientId!, echoed.get(p.clientId!)!, chatId)
      pending.set(chatId, left)
      saveOutbox()
    }
  }

  for (const j of raws) {
    if (P.isReaction(j)) {
      reactions.push(j)
      continue
    }
    const m = P.parseMsg(j, meId, chat)
    if (!m?.id) continue
    m.key = keyOf.get(m.id) ?? m.id
    if (m.mine) {
      const s = statusOf.get(m.id)
      if (s && (rank[s] > rank[m.status] || (s === 'sent' && !pages.get(chatId)?.includes(j)))) m.status = s
      const own = localUrl.get(m.id)
      if (own) m.url = own
    }
    byId.set(m.id, m)
    if (P.replyIdOf(j)) replies.push([m, j])
    if (visible(chatId, m, prefs)) list.push(m)
  }

  for (const [m, j] of replies) {
    const target = byId.get(P.replyIdOf(j))
    // Further back than what is loaded: use the short copy the server sends.
    const quoted = target ?? (j.reply_to_data ? P.parseMsg({ ...j.reply_to_data, id: P.replyIdOf(j) }, meId, chat) : null)
    if (quoted) m.replyTo = quoteOf(quoted)
  }

  reactions.sort((a, b) => P.time(a.created_at, 0) - P.time(b.created_at, 0))
  for (const j of reactions) {
    const r = P.reactionOf(j, meId)
    const m = byId.get(r.target)
    if (!m || m.deleted) continue
    if (r.emoji) m.reactions[r.who] = { emoji: r.emoji, name: r.who === 'me' ? 'You' : r.name || chat?.name || 'Someone' }
    else delete m.reactions[r.who]
  }
  for (const [id, emoji] of myReactions) {
    const m = byId.get(id)
    if (!m || m.deleted) continue
    if (emoji) m.reactions.me = { emoji, name: 'You' }
    else delete m.reactions.me
  }

  const next = [...list, ...left].sort((a, b) => a.time - b.time)
  // Same content → same object, so unchanged bubbles don't render again.
  const before = new Map(old.map((m) => [m.key, m]))
  let same = next.length === old.length
  next.forEach((m, i) => {
    const o = before.get(m.key)
    if (o && o !== m && JSON.stringify(o) === JSON.stringify(m)) next[i] = o
    if (next[i] !== old[i]) same = false
  })
  if (!same || !messages[chatId]) set((s) => ({ messages: { ...s.messages, [chatId]: next } }))
}

/** The server copy takes over from the local bubble without a flicker. */
function adopt(clientId: string, id: string, chatId: string) {
  const p = pending.get(chatId)?.find((x) => x.clientId === clientId)
  keyOf.set(id, p?.key ?? clientId)
  if (p?.url?.startsWith('blob:')) localUrl.set(id, p.url)
  if (!statusOf.has(id)) statusOf.set(id, 'sent')
  files.delete(clientId)
  uploads.delete(clientId)
}

function patchPending(chatId: string, clientId: string, patch: Partial<Msg>) {
  const l = pending.get(chatId)
  if (!l?.some((m) => m.clientId === clientId)) return
  pending.set(chatId, l.map((m) => (m.clientId === clientId ? { ...m, ...patch } : m)))
  if (patch.status) saveOutbox()
  rebuild(chatId)
}

function dropPending(chatId: string, clientId: string) {
  pending.set(chatId, (pending.get(chatId) ?? []).filter((m) => m.clientId !== clientId))
  saveOutbox()
}

/** Unsent TEXT survives closing the tab. It is restored, never sent again by itself. */
function saveOutbox() {
  const all: Record<string, Msg[]> = {}
  for (const [id, l] of pending) {
    const t = l.filter((m) => m.kind === 'text')
    if (t.length) all[id] = t
  }
  writeJson(outboxKey, all)
}

function restoreOutbox() {
  for (const [id, l] of Object.entries(readJson<Record<string, Msg[]>>(outboxKey, {})))
    pending.set(id, l.map((m) => ({ ...m, status: 'failed', uncertain: m.uncertain || m.status === 'sending' })))
}

// ───────────── chat list ─────────────
const patchChat = (id: string, patch: Partial<Chat>) =>
  set((s) => (s.chats[id] ? { chats: { ...s.chats, [id]: { ...s.chats[id], ...patch } } } : s))

/** Newest visible message of a chat: loaded history, or the list's copy. */
export function lastMsg(s: Pick<ChatState, 'chats' | 'messages' | 'prefs'>, id: string): Msg | undefined {
  const l = s.messages[id]
  const a = l?.[l.length - 1]
  const b = s.chats[id]?.last
  const listed = b && visible(id, b, s.prefs) ? b : undefined
  if (!a || !listed) return a ?? listed
  return listed.time > a.time ? listed : a
}

const looking = () => document.visibilityState === 'visible' && document.hasFocus()

function countUnread(chat: Chat, prev: Chat | undefined, counted: boolean): number {
  const s = get()
  const last = chat.last
  if (last?.mine) return 0 // whoever answered has read it
  const marker = s.prefs.lastRead[chat.id]
  if (marker && last?.id && P.numId(last.id) <= marker) return 0
  if (s.openChatId === chat.id && looking()) return 0
  // The server's count wins, unless this list is older than what the socket delivered.
  const stale = P.numId(prev?.last?.id) > P.numId(last?.id)
  return counted && !stale ? chat.unread : Math.max(chat.unread, prev?.unread ?? 0)
}

function applyChats(list: Json[]) {
  const old = get().chats
  const chats: Record<string, Chat> = {}
  const online = { ...get().online }
  for (const j of list) {
    const c = P.parseChat(j, meId)
    if (!c) continue
    c.unread = countUnread(c, old[c.id], j.unread_count != null)
    chats[c.id] = c
    for (const m of c.members) if (m.online && !(m.id in online)) online[m.id] = true
  }
  set({ chats, online })
}

let refreshing: Promise<void> | null = null

export const refresh = () =>
  (refreshing ??= (async () => {
    try {
      const list = P.toList(await api('GET', '/chat/conversations/'))
      applyChats(list)
      writeJson(cacheKey, list.slice(0, 50))
      set({ loadError: false })
      void loadCalls()
    } catch {
      set({ loadError: true }) // whatever is on screen stays
    } finally {
      set({ loadedOnce: true })
      refreshing = null
    }
  })())

export async function loadCalls() {
  try {
    const d = await api('GET', '/chat/calls/history/', { query: { limit: 200 } })
    const calls = P.toList(d).map(P.parseCall).filter((c): c is CallRec => !!c)
    set({ calls: calls.sort((a, b) => b.time - a.time) })
  } catch {
    /* keep the list we have */
  } finally {
    set({ callsLoaded: true })
  }
}

let callsTimer = 0
/** Call events come in bursts: reload once, shortly after. */
export function scheduleCalls() {
  window.clearTimeout(callsTimer)
  callsTimer = window.setTimeout(() => void loadCalls(), 1200)
}

// ───────────── history ─────────────
const noHistory: HistoryState = { loading: false, older: false, loaded: false, complete: false }
const patchHistory = (id: string, patch: Partial<HistoryState>) =>
  set((s) => ({ history: { ...s.history, [id]: { ...(s.history[id] ?? noHistory), ...patch } } }))

const fetchPage = async (id: string, before?: number) =>
  P.toList(await api('GET', `/chat/conversations/${id}/messages/`, { query: { limit: P.PAGE_SIZE, before_id: before } }))
    .sort((a, b) => P.numId(a.id) - P.numId(b.id))

export async function loadHistory(id: string) {
  if (get().history[id]?.loading) return
  patchHistory(id, { loading: true })
  try {
    const page = await fetchPage(id)
    const m = P.mergeNewest(pages.get(id), get().history[id]?.complete ?? false, page)
    pages.set(id, m.all)
    // The page may be older than what the socket already delivered.
    const newest = page.length ? P.numId(page[page.length - 1].id) : -1
    live.set(id, (live.get(id) ?? []).filter((j) => P.numId(j.id) > newest))
    rebuild(id)
    patchHistory(id, { loading: false, loaded: true, complete: m.complete, error: false })
    if (get().openChatId === id && looking()) markRead(id)
  } catch {
    patchHistory(id, { loading: false, error: !pages.has(id) })
  }
}

/** One page further back. False = nothing new came. */
export async function loadOlder(id: string): Promise<boolean> {
  const h = get().history[id]
  const before = pages.get(id)
  if (!h?.loaded || h.complete || h.older || !before?.length) return false
  const first = P.numId(before[0].id)
  patchHistory(id, { older: true })
  try {
    const older = (await fetchPage(id, first)).filter((j) => P.numId(j.id) < first)
    const now = pages.get(id) ?? []
    if (!now.length || P.numId(now[0].id) !== first) return false
    pages.set(id, [...older, ...now])
    rebuild(id)
    // Everything before "Clear chat" stays hidden: don't page through it.
    const past = older.length > 0 && P.time(older[0].created_at) < (get().prefs.clearedAt[id] ?? 0)
    if (older.length < P.PAGE_SIZE || past) patchHistory(id, { complete: true })
    return older.length > 0
  } catch {
    return false
  } finally {
    patchHistory(id, { older: false })
  }
}

/** Search and "Media, links & docs" cover the whole chat. */
export async function loadAllOlder(id: string, wanted: () => boolean) {
  while (wanted() && !get().history[id]?.complete) if (!(await loadOlder(id))) return
}

let catchUp = 0
export function openChat(id: string) {
  set({ openChatId: id })
  markRead(id)
  if (pending.has(id)) rebuild(id)
  void loadHistory(id)
  window.clearInterval(catchUp)
  // Safety net, as in the app: heals anything the socket dropped.
  catchUp = window.setInterval(() => document.visibilityState === 'visible' && void loadHistory(id), 12_000)
}

export function closeChat(id: string) {
  window.clearInterval(catchUp)
  stopTyping(id)
  if (get().openChatId === id) set({ openChatId: null })
}

// ───────────── read state ─────────────
const readSent = new Map<string, string>()

export function markRead(id: string) {
  const s = get()
  const all = [...(s.messages[id] ?? []), ...(s.chats[id]?.last ? [s.chats[id].last!] : [])]
  const newest = Math.max(0, ...all.map((m) => P.numId(m.id)))
  const theirs = Math.max(0, ...all.filter((m) => !m.mine).map((m) => P.numId(m.id)))
  if (theirs && readSent.get(id) !== String(theirs) && socket.send('read_message', { message_id: String(theirs) }, id))
    readSent.set(id, String(theirs))
  if (newest > (s.prefs.lastRead[id] ?? 0) || s.prefs.markedUnread.includes(id))
    savePrefs({
      lastRead: { ...s.prefs.lastRead, [id]: Math.max(newest, s.prefs.lastRead[id] ?? 0) },
      markedUnread: toggled(s.prefs.markedUnread, id, false),
    })
  if (s.chats[id]?.unread) patchChat(id, { unread: 0 })
}

export const markUnread = (id: string) => savePrefs({ markedUnread: toggled(get().prefs.markedUnread, id, true) })
export const isUnread = (s: Pick<ChatState, 'chats' | 'prefs'>, id: string) =>
  (s.chats[id]?.unread ?? 0) > 0 || s.prefs.markedUnread.includes(id)

export const togglePin = (id: string) => savePrefs({ pinned: toggled(get().prefs.pinned, id, !get().prefs.pinned.includes(id)) })
export const toggleMute = (id: string) => savePrefs({ muted: toggled(get().prefs.muted, id, !get().prefs.muted.includes(id)) })

export function setDraft(id: string, text: string) {
  const { [id]: _, ...rest } = get().prefs.drafts
  savePrefs({ drafts: text.trim() ? { ...rest, [id]: text } : rest })
}

/** Hides the chat here and blocks the person on the server. */
export async function setBlocked(id: string, blocked: boolean) {
  const peer = get().chats[id]?.peerId
  if (peer) {
    if (blocked) await api('POST', '/chat/blocks/', { body: { user_id: Number(peer) || peer } })
    else await api('DELETE', `/chat/blocks/${peer}/`)
  }
  savePrefs({ blocked: toggled(get().prefs.blocked, id, blocked) })
  patchChat(id, { unread: 0 })
}

export const reportUser = (peerId: string, reason: string) =>
  api('POST', '/chat/reports/', { body: { user_id: Number(peerId) || peerId, reason } })

export function clearChat(id: string) {
  savePrefs({ clearedAt: { ...get().prefs.clearedAt, [id]: Date.now() } })
  pending.delete(id)
  saveOutbox()
  rebuild(id)
}

// ───────────── sending ─────────────
let seq = 0
const newClientId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}-${seq++}`

interface Draft {
  text?: string
  kind?: MsgKind
  file?: File
  seconds?: number
  replyTo?: Msg | null
  forwarded?: boolean
}

export function sendMsg(chatId: string, d: Draft) {
  const clientId = newClientId()
  const kind = d.kind ?? 'text'
  const m: Msg = {
    key: clientId, clientId, kind, text: d.text ?? '', mine: true, time: Date.now(), status: 'sending', reactions: {},
    replyTo: d.replyTo ? quoteOf(d.replyTo) : undefined,
    forwarded: d.forwarded || undefined,
    seconds: d.seconds,
    ...(d.file && {
      url: URL.createObjectURL(d.file), fileName: d.file.name, fileSize: d.file.size,
      progress: kind === 'voice' ? undefined : null,
    }),
  }
  if (d.file) files.set(clientId, d.file)
  pending.set(chatId, [...(pending.get(chatId) ?? []), m])
  saveOutbox()
  rebuild(chatId)
  stopTyping(chatId)
  dispatch(chatId, m)
}

function dispatch(chatId: string, m: Msg) {
  const cid = m.clientId!
  if (m.kind === 'text') {
    const payload = { text: m.text, client_id: cid, ...(m.replyTo?.id ? { reply_to: m.replyTo.id } : {}) }
    if (socket.send('send_message', payload, chatId)) {
      // No answer in 4s → look (read only) whether it arrived. Never send twice.
      window.setTimeout(() => pending.get(chatId)?.some((x) => x.clientId === cid) && void checkPending(chatId, cid), 4000)
      return
    }
  }
  void upload(chatId, m)
}

const serverType: Record<MsgKind, string> = { text: 'text', image: 'image', file: 'file', voice: 'audio', video: 'video' }

async function upload(chatId: string, m: Msg) {
  const cid = m.clientId!
  const stop = new AbortController()
  uploads.set(cid, stop)
  try {
    const fields: Json = {
      message_type: serverType[m.kind], client_id: cid,
      ...(m.text.trim() ? { text: m.text.trim() } : {}),
      ...(m.replyTo?.id ? { reply_to: m.replyTo.id } : {}),
    }
    let body: Json | FormData = fields
    if (m.kind !== 'text') {
      const file = files.get(cid)
      if (!file) throw new ApiError('The file is no longer available.', null, undefined, true)
      const ready = m.kind === 'image' || m.kind === 'video' ? await prepare(file, m.kind) : {}
      if (stop.signal.aborted) return
      const seconds = m.seconds ?? ready.seconds
      const form = new FormData()
      for (const [k, v] of Object.entries(fields)) form.set(k, String(v))
      if (seconds) form.set('duration', String(seconds))
      form.set('media', file, file.name)
      if (ready.thumb) form.set('thumbnail', ready.thumb, 'thumb.jpg')
      body = form
    }
    let shown = -1
    const j = await api<Json>('POST', `/chat/conversations/${chatId}/send/`, {
      body,
      signal: stop.signal,
      timeout: m.kind === 'text' ? 45_000 : m.kind === 'video' ? 720_000 : 180_000,
      onProgress: m.kind === 'text' || m.kind === 'voice' ? undefined : (sent, total) => {
        const p = Math.floor((sent / total) * 100)
        if (p === shown) return
        shown = p
        patchPending(chatId, cid, { progress: p / 100 })
      },
    })
    confirm(chatId, cid, j)
  } catch (e) {
    if (stop.signal.aborted) return
    // Refused, or it never left this device: safe to retry. Anything else is unknown.
    const certain = e instanceof ApiError && (e.notSent || e.rejected)
    patchPending(chatId, cid, { status: 'failed', uncertain: !certain, progress: undefined })
  } finally {
    uploads.delete(cid)
  }
}

/** The server accepted a message of mine. */
function confirm(chatId: string, cid: string, j: Json | null | undefined) {
  const id = P.str(j?.id)
  if (id && j) {
    adopt(cid, id, chatId)
    dropPending(chatId, cid)
    addLive(chatId, { created_at: new Date().toISOString(), sender: { id: meId }, ...j })
    rebuild(chatId)
  } else {
    // Accepted without a copy of the message: the history has it.
    void loadHistory(chatId).then(() => {
      dropPending(chatId, cid)
      rebuild(chatId)
    })
  }
}

/** READ ONLY: finds out whether an unconfirmed message arrived. */
async function checkPending(chatId: string, cid: string) {
  patchPending(chatId, cid, { status: 'sending', uncertain: undefined })
  while (get().history[chatId]?.loading) await new Promise((r) => setTimeout(r, 150))
  await loadHistory(chatId)
  patchPending(chatId, cid, { status: 'failed', uncertain: true }) // no-op when it was found
}

export function retry(chatId: string, m: Msg) {
  if (m.status !== 'failed' || !m.clientId) return
  if (m.uncertain) return void checkPending(chatId, m.clientId)
  const next: Partial<Msg> = { status: 'sending', progress: m.kind === 'text' || m.kind === 'voice' ? undefined : null }
  patchPending(chatId, m.clientId, next)
  dispatch(chatId, { ...m, ...next })
}

/** False when every byte has left: the server may already have it. */
export function cancelUpload(chatId: string, m: Msg): boolean {
  if (m.status !== 'sending' || !m.clientId || (m.progress ?? 0) >= 1) return false
  uploads.get(m.clientId)?.abort()
  files.delete(m.clientId)
  dropPending(chatId, m.clientId)
  rebuild(chatId)
  return true
}

export async function forward(m: Msg, chatId: string) {
  if (m.kind === 'text') return sendMsg(chatId, { text: m.text, forwarded: true })
  const kept = m.clientId ? files.get(m.clientId) : undefined
  let file = kept
  if (!file) {
    const res = await fetch(m.url!)
    if (!res.ok) throw new Error('Could not load the file to forward.')
    const b = await res.blob()
    file = new File([b], m.fileName || P.nameFromUrl(m.url!), { type: b.type })
  }
  sendMsg(chatId, { kind: m.kind, text: m.text, file, seconds: m.seconds, forwarded: true })
}

export function react(chatId: string, m: Msg, emoji: string) {
  if (!m.id || m.deleted) return
  const removing = m.reactions.me?.emoji === emoji
  myReactions.set(m.id, removing ? '' : emoji)
  rebuild(chatId)
  if (removing) return // the server cannot remove a reaction yet: this device only
  const payload = { message_type: 'reaction', reaction: emoji, reaction_to: m.id }
  if (!socket.send('send_message', payload, chatId))
    api('POST', `/chat/conversations/${chatId}/send/`, { body: payload }).catch(() => {
      myReactions.delete(m.id!)
      rebuild(chatId)
    })
}

export async function deleteForEveryone(chatId: string, m: Msg) {
  if (!m.id) return
  if (!socket.send('delete_message', { message_id: m.id }, chatId)) await api('DELETE', `/chat/messages/${m.id}/delete/`)
  patchRaw(chatId, m.id, { is_deleted: true })
  rebuild(chatId)
}

export function deleteForMe(chatId: string, m: Msg) {
  if (m.id) savePrefs({ hidden: [...get().prefs.hidden, m.id] })
  else if (m.clientId) dropPending(chatId, m.clientId)
  rebuild(chatId)
}

// ───────────── typing ─────────────
const typingSent = new Map<string, number>()
const typingStop = new Map<string, number>()
const typingClear = new Map<string, number>()

export function userTyping(id: string) {
  if (Date.now() - (typingSent.get(id) ?? 0) > 3000) {
    typingSent.set(id, Date.now())
    socket.send('typing', { is_typing: true }, id)
  }
  window.clearTimeout(typingStop.get(id))
  typingStop.set(id, window.setTimeout(() => stopTyping(id), 4000))
}

export function stopTyping(id: string) {
  window.clearTimeout(typingStop.get(id))
  if (typingSent.delete(id)) socket.send('typing', { is_typing: false }, id)
}

// ───────────── people ─────────────
const phoneCache = new Map<string, Contact | null>()

/** Null = nobody has this number. Throws when the server could not be asked. */
export async function lookupPhone(input: string): Promise<Contact | null> {
  const q = input.trim()
  if (digits(q).length < 7) return null
  const hit = phoneCache.get(q)
  if (hit !== undefined) return hit
  let found: Contact | null = null
  try {
    const d = await api('GET', '/chat/search-user/', { query: { phone: q } })
    const u = d ? P.parseUser(d) : null
    if (u?.id && u.id !== meId) found = { id: u.id, name: u.name || q, phone: u.phone || q, avatar: u.avatar }
  } catch (e) {
    if (!(e instanceof ApiError) || !e.rejected || e.status === 401 || e.status === 429) throw e
  }
  phoneCache.set(q, found)
  return found
}

/** Saves a contact on this browser. Returns the account, if there is one. */
export async function addContact(name: string, phone: string): Promise<Contact | null> {
  const d = digits(phone)
  const { prefs } = get()
  if (!prefs.contacts.some((c) => digits(c.phone) === d)) {
    savePrefs({ contacts: [...prefs.contacts, { name, phone }] })
    set((s) => ({ saved: [...s.saved, localContact({ name, phone })] }))
  }
  return resolveContact(name, phone)
}

async function resolveContact(name: string, phone: string) {
  const found = await lookupPhone(phone)
  const local = localContact({ name, phone }).id
  if (found) set((s) => ({ saved: s.saved.map((c) => (c.id === local ? { ...found, name } : c)) }))
  return found
}

function upsertChat(j: Json): string {
  const c = P.parseChat(j, meId)
  if (!c) throw new Error('Could not start the chat.')
  if (!get().chats[c.id]) set((s) => ({ chats: { ...s.chats, [c.id]: c } }))
  void refresh()
  return c.id
}

/** Opens the conversation with this person, creating it if needed. */
export async function startChat(userId: string): Promise<string> {
  const known = Object.values(get().chats).find((c) => !c.isGroup && c.peerId === userId)
  if (known) return known.id
  return upsertChat(await api('POST', '/chat/private/start/', { body: { user_id: Number(userId) } }))
}

/** Same, for a contact that may not have an account yet (null). */
export async function chatWith(c: Contact): Promise<string | null> {
  if (!c.id.startsWith('u_')) return startChat(c.id)
  const found = await resolveContact(c.name, c.phone)
  return found ? startChat(found.id) : null
}

export async function createGroup(name: string, userIds: string[]): Promise<string> {
  const form = new FormData()
  form.set('name', name)
  for (const id of userIds) form.append('member_ids', id)
  return upsertChat(await api('POST', '/chat/groups/create/', { body: form }))
}

// ───────────── realtime events ─────────────
type Incoming = (chat: Chat, m: Msg) => void
let onIncoming: Incoming | null = null
/** Lets the shell show a browser notification for a new message. */
export const setIncomingHandler = (fn: Incoming | null) => void (onIncoming = fn)

const readTimers = new Map<string, number>()

function onNewMessage(e: RealtimeEvent) {
  const j = e.body
  const chat = e.chatId ? get().chats[e.chatId] : undefined
  if (!chat) return void refresh() // brand-new conversation
  if (P.isReaction(j)) {
    const r = P.reactionOf(j, meId)
    if (r.who === 'me') myReactions.delete(r.target)
    addLive(chat.id, j)
    return rebuild(chat.id)
  }
  const m = P.parseMsg(j, meId, chat)
  if (!m?.id || isPresent(chat.id, m.id)) return
  if (m.mine && !statusOf.has(m.id)) statusOf.set(m.id, 'sent')
  addLive(chat.id, j)
  rebuild(chat.id)
  clearTyping(chat.id)
  const patch: Partial<Chat> = { last: m, updatedAt: m.time }
  if (m.mine) patch.unread = 0
  else if (get().openChatId === chat.id && looking()) {
    window.clearTimeout(readTimers.get(chat.id))
    readTimers.set(chat.id, window.setTimeout(() => markRead(chat.id), 600)) // one receipt per burst
    sfx.received()
  } else {
    patch.unread = chat.unread + 1
    socket.send('delivered_message', { message_id: m.id }, chat.id)
    const { blocked, muted } = get().prefs
    if (!blocked.includes(chat.id) && !muted.includes(chat.id)) {
      sfx.received()
      onIncoming?.(chat, m)
    }
  }
  patchChat(chat.id, patch)
}

function onAck(e: RealtimeEvent) {
  const cid = P.str(e.body.client_id)
  if (!cid) return
  for (const [chatId, l] of pending) {
    const m = l.find((x) => x.clientId === cid)
    if (!m) continue
    const id = P.str(e.body.message?.id ?? e.body.message_id ?? e.body.id)
    return confirm(chatId, cid, id ? { text: m.text, message_type: 'text', reply_to: m.replyTo?.id, ...e.body.message, id } : null)
  }
}

function clearTyping(id: string) {
  window.clearTimeout(typingClear.get(id))
  if (get().typing[id]) set((s) => ({ typing: { ...s.typing, [id]: false } }))
}

function onReceipt(e: RealtimeEvent, to: 'delivered' | 'read') {
  const id = e.chatId
  if (!id) return
  if (P.str(e.body.user_id) === meId) {
    // Read on my phone → clear it here too.
    if (to === 'read') markRead(id)
    return
  }
  const upTo = P.numId(e.body.message_id)
  for (const m of get().messages[id] ?? [])
    if (m.mine && m.id && (upTo < 0 || P.numId(m.id) <= upTo) && rank[statusOf.get(m.id) ?? m.status] < rank[to]) statusOf.set(m.id, to)
  if (get().messages[id]) rebuild(id)
  const last = get().chats[id]?.last
  if (last?.mine && rank[last.status] < rank[to]) patchChat(id, { last: { ...last, status: to } })
}

function applyPresence(list: Json[]) {
  set((s) => {
    const online = { ...s.online }
    const lastSeen = { ...s.lastSeen }
    for (const u of list) {
      const id = P.str(u.user_id)
      if (!id) continue
      online[id] = u.online === true
      const seen = Date.parse(P.str(u.last_seen))
      if (!Number.isNaN(seen)) lastSeen[id] = seen
      else if (u.online === false) delete lastSeen[id] // unknown, or they hide it
    }
    return { online, lastSeen }
  })
}

function onEvent(e: RealtimeEvent) {
  const id = e.chatId
  switch (e.event) {
    case 'connected': {
      if (get().loadedOnce) void refresh()
      const open = get().openChatId
      if (open) void loadHistory(open)
      break
    }
    case 'disconnected':
      set({ typing: {} })
      break
    case 'new_message':
      return onNewMessage(e)
    case 'message_ack':
      return onAck(e)
    case 'typing':
      if (!id || P.str(e.body.user_id) === meId) break
      clearTyping(id)
      if (e.body.is_typing === true) {
        set((s) => ({ typing: { ...s.typing, [id]: true } }))
        typingClear.set(id, window.setTimeout(() => clearTyping(id), 6000))
      }
      break
    case 'message_delivered':
      return onReceipt(e, 'delivered')
    case 'message_read':
      return onReceipt(e, 'read')
    case 'message_edited':
    case 'message_deleted': {
      const mid = P.str(e.body.id ?? e.body.message_id)
      if (!id || !mid) break
      const patch: Json = e.event === 'message_deleted' ? { is_deleted: true } : { text: e.body.text }
      patchRaw(id, mid, patch)
      if (get().messages[id]) rebuild(id)
      const last = get().chats[id]?.last
      if (last?.id === mid)
        patchChat(id, { last: e.event === 'message_deleted' ? { ...last, deleted: true } : { ...last, text: P.str(e.body.text) } })
      break
    }
    case 'presence':
      return applyPresence([e.body])
    case 'presence_state':
      return applyPresence(P.toList(e.body.users))
    case 'conversation_created':
    case 'conversation_updated':
    case 'conversation_deleted':
      return void refresh()
    default:
      if (e.event.startsWith('call_')) scheduleCalls()
  }
}

/** Starts everything for the signed-in account. Returns the clean-up. */
export function startChatStore(): () => void {
  restoreOutbox()
  const cached = readJson<Json[]>(cacheKey, [])
  if (cached.length) {
    applyChats(cached)
    set({ loadedOnce: true })
  }
  const off = [socket.on(onEvent), socket.onStatus((socketStatus) => set({ socketStatus }))]
  socket.connect()
  void refresh()
  for (const c of get().prefs.contacts) void resolveContact(c.name, c.phone).catch(() => {})

  const back = () => {
    if (document.visibilityState !== 'visible') return
    socket.checkAlive()
    void refresh()
  }
  const focus = () => {
    const open = get().openChatId
    if (open) markRead(open)
  }
  document.addEventListener('visibilitychange', back)
  window.addEventListener('online', back)
  window.addEventListener('focus', focus)
  return () => {
    off.forEach((f) => f())
    document.removeEventListener('visibilitychange', back)
    window.removeEventListener('online', back)
    window.removeEventListener('focus', focus)
    socket.disconnect()
  }
}
