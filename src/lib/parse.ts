// Server JSON → models. Accepts every field name the app accepts.
import { mediaUrl } from '../config'
import type { CallRec, Chat, Json, Msg, MsgKind, User } from '../types'

export const str = (v: unknown): string => {
  if (v == null || typeof v === 'object') return ''
  const s = String(v).trim()
  return s === 'null' ? '' : s
}
const bool = (v: unknown) => v === true || v === 1 || /^(true|1|yes)$/i.test(str(v))
const num = (v: unknown) => {
  const n = Number(str(v) || NaN)
  return Number.isFinite(n) ? n : undefined
}
export const time = (v: unknown, fallback = Date.now()) => {
  const t = Date.parse(str(v))
  return Number.isNaN(t) ? fallback : t
}
export const numId = (v: unknown) => num(v) ?? -1
export const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? ''

export function toList(data: any): Json[] {
  const d = Array.isArray(data) ? data : (data?.results ?? data?.data ?? data?.conversations ?? data?.messages)
  return Array.isArray(d) ? d.filter((x) => x && typeof x === 'object') : []
}

const avatarOf = (u: Json) =>
  mediaUrl(str(u.profile_picture ?? u.avatar_url ?? u.avatarUrl ?? u.avatar ?? u.image ?? u.photo))

export function parseUser(j: Json): User {
  const nested = j.user && typeof j.user === 'object'
  const u: Json = nested ? j.user : j
  return {
    id: str(nested ? (u.id ?? j.user_id ?? j.id) : u.id),
    name: str((nested ? j.display_name || j.nickname : '') || u.full_name || u.name || u.profile_name || u.username),
    phone: str(u.phone_number ?? u.phone ?? j.phone),
    avatar: avatarOf(u),
    online: bool(u.is_online ?? j.is_online),
  }
}

const videoExt = /\.(mp4|mov|m4v|3gp|webm|mkv|avi)(\?|$)/i
export const isVideoName = (n: string) => videoExt.test(n)

export function replyIdOf(j: Json): string {
  const r = j.reply_to ?? j.reply_to_id
  return str(r && typeof r === 'object' ? r.id : r)
}

export const isReaction = (j: Json) =>
  str(j.message_type).toLowerCase() === 'reaction' || (j.reaction_to != null && !!str(j.reaction))

export function reactionOf(j: Json, meId: string) {
  const senderId = senderIdOf(j)
  return {
    target: str(j.reaction_to && typeof j.reaction_to === 'object' ? j.reaction_to.id : j.reaction_to),
    emoji: str(j.reaction),
    who: senderId === meId ? 'me' : senderId,
    name: str(j.sender?.full_name ?? j.sender?.name ?? j.sender?.phone ?? j.sender_name),
  }
}

const senderIdOf = (j: Json) => str(j.sender?.id ?? j.sender_id ?? j.sender)

type ChatInfo = Pick<Chat, 'isGroup' | 'members'>

export function parseMsg(j: Json, meId: string, chat?: ChatInfo): Msg | null {
  const type = str(j.message_type ?? j.type) || 'text'
  const att: Json = Array.isArray(j.attachments) && j.attachments[0] ? j.attachments[0] : {}
  const first = Array.isArray(j.media_urls) ? j.media_urls[0] : undefined
  const url = mediaUrl(str(j.media ?? j.file ?? j.file_path ?? j.audio) || str(first) || str(att.url ?? att.file))
  const senderId = senderIdOf(j)
  const mine = !!meId && senderId === meId
  const deleted = j.is_deleted === true
  let text = str(j.text ?? j.message)
  let kind: MsgKind = 'text'

  if (type === 'image' || type === 'mediaAlbum' || type === 'media_album') kind = 'image'
  else if (type === 'video') {
    if (url) kind = 'video'
    else text = text ? `🎥 ${text}` : '🎥 Video'
  } else if (type === 'file') kind = 'file'
  else if (type === 'audio') kind = 'voice'
  else if (type === 'call') text = `📞 ${text || 'Call'}`

  if (!deleted && kind === 'text' && !text) return null

  let sender: string | undefined
  if (!mine && chat?.isGroup) {
    const name = chat.members.find((m) => m.id === senderId)?.name || str(j.sender?.full_name ?? j.sender?.name ?? j.sender_name)
    sender = name ? firstName(name) : undefined
  }
  const id = str(j.id) || undefined
  return {
    key: id ?? str(j.client_id),
    id,
    clientId: str(j.client_id) || undefined,
    text,
    kind,
    mine,
    sender,
    senderId,
    time: time(j.created_at ?? j.sent_at),
    url: url || undefined,
    thumb: mediaUrl(str(j.thumbnail) || str(att.thumbnail_url ?? att.thumbnail)) || undefined,
    fileName: str(j.file_name) || (kind === 'file' ? nameFromUrl(url) : undefined),
    fileSize: num(j.file_size ?? j.file_size_bytes),
    seconds: num(j.audio_duration ?? j.duration),
    status: bool(j.is_seen ?? j.seen) ? 'read' : 'delivered',
    forwarded: bool(j.is_forwarded) || undefined,
    deleted: deleted || undefined,
    reactions: {},
  }
}

export function nameFromUrl(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() || '') || 'Document'
  } catch {
    return 'Document'
  }
}

export function parseChat(j: Json, meId: string): Chat | null {
  const id = str(j.id)
  if (!id) return null
  const isGroup = str(j.type) === 'group' || bool(j.is_group)
  const nick: Json = j.member_nicknames ?? j.nicknames ?? {}
  const members = (Array.isArray(j.members) ? j.members : [])
    .map((m: Json) => parseUser(m))
    .filter((m: User) => m.id)
    .map((m: User) => ({ ...m, name: str(nick[m.id]) || m.name }))
  const peer = isGroup ? undefined : members.find((m: User) => m.id !== meId)
  const own = avatarOf(j) || mediaUrl(str(j.group_image))
  const chat: Chat = {
    id,
    isGroup,
    members,
    peerId: peer?.id,
    name: isGroup ? str(j.name) || 'Group' : peer?.name || str(j.name) || 'Unknown',
    avatar: own || peer?.avatar || '',
    unread: num(j.unread_count) ?? 0,
    updatedAt: time(j.updated_at ?? j.created_at, 0),
  }
  const l = j.last_message
  if (l && typeof l === 'object') {
    chat.last = isReaction(l)
      ? (parseMsg({ ...l, message_type: 'text', text: `Reacted ${str(l.reaction)}` }, meId, chat) ?? undefined)
      : (parseMsg(l, meId, chat) ?? undefined)
  }
  return chat
}

export function parseCall(j: Json): CallRec | null {
  const id = str(j.call_id)
  const t = Date.parse(str(j.started_at))
  if (!id || Number.isNaN(t)) return null
  return {
    id,
    chatId: str(j.conversation_id),
    title: str(j.title) || 'Call',
    avatar: mediaUrl(str(j.avatar)),
    isGroup: j.is_group === true,
    video: j.is_video === true,
    outgoing: j.outgoing === true,
    result: str(j.result),
    callerName: str(j.caller_name),
    time: t,
    seconds: num(j.duration) ?? 0,
  }
}

export const PAGE_SIZE = 60

/** Puts the newest page on top of the pages already loaded (oldest first). */
export function mergeNewest(loaded: Json[] | undefined, wasComplete: boolean, page: Json[]) {
  // Not exactly one page: a short chat, or a server without paging.
  if (page.length !== PAGE_SIZE) return { all: page, complete: true }
  if (!loaded?.length) return { all: page, complete: false }
  const first = numId(page[0].id)
  // More than a page arrived since: drop the old part rather than show a gap.
  if (numId(loaded[loaded.length - 1].id) < first) return { all: page, complete: false }
  return { all: [...loaded.filter((j) => numId(j.id) < first), ...page], complete: wasComplete }
}
