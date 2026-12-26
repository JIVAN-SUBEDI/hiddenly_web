export type Json = Record<string, any>

export type MsgKind = 'text' | 'image' | 'file' | 'voice' | 'video'
export type MsgStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed'

export interface User {
  id: string
  name: string
  phone: string
  avatar: string
  online: boolean
}

export interface Quote {
  id?: string
  text: string
  mine: boolean
  sender?: string
  kind: MsgKind
  url?: string
  thumb?: string
  fileName?: string
  seconds?: number
  deleted?: boolean
}

export interface Reaction {
  emoji: string
  name: string
}

export interface Msg extends Quote {
  /** React key. Stays the same when a sent message gets its server id. */
  key: string
  /** Server id. Missing until the server has confirmed the message. */
  id?: string
  clientId?: string
  time: number
  senderId?: string
  fileSize?: number
  status: MsgStatus
  forwarded?: boolean
  replyTo?: Quote
  /** userId ("me" for my own) → reaction */
  reactions: Record<string, Reaction>
  /** Failed, but the server may already have it: check, never resend. */
  uncertain?: boolean
  /** Upload progress 0..1 (null = getting the file ready / server saving). */
  progress?: number | null
}

export interface Chat {
  id: string
  name: string
  avatar: string
  isGroup: boolean
  members: User[]
  peerId?: string
  unread: number
  last?: Msg
  updatedAt: number
}

export interface Contact {
  id: string
  name: string
  phone: string
  avatar: string
}

export interface CallRec {
  id: string
  chatId: string
  title: string
  avatar: string
  isGroup: boolean
  video: boolean
  outgoing: boolean
  result: string
  callerName: string
  time: number
  seconds: number
}

export const callActive = (r: CallRec) => r.result === 'ringing' || r.result === 'ongoing'
export const callMissed = (r: CallRec) => !r.outgoing && (r.result === 'missed' || r.result === 'declined')
export const callAnswered = (r: CallRec) => r.result === 'answered'
