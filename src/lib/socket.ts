import { realtimeUrl } from '../config'
import type { Json } from '../types'
import { freshAccess } from './api'

export type SocketStatus = 'disconnected' | 'connecting' | 'connected'

export interface RealtimeEvent {
  event: string
  chatId?: string
  body: Json
}

const str = (v: unknown) => (v == null || v === '' ? undefined : String(v))

export function parseFrame(raw: Json): RealtimeEvent {
  const b = raw.data ?? raw.payload
  const body: Json = b && typeof b === 'object' && !Array.isArray(b) ? b : {}
  const conv = raw.conversation_id ?? body.conversation_id ?? body.conversation
  return {
    event: String(raw.event ?? raw.type ?? raw.action ?? '').toLowerCase(),
    chatId: str(conv && typeof conv === 'object' ? conv.id : conv),
    body,
  }
}

/** One connection for chat, typing, presence and calls. Same protocol as the app. */
class RealtimeSocket {
  status: SocketStatus = 'disconnected'
  private ws: WebSocket | null = null
  private wanted = false
  private attempt = 0
  private epoch = 0
  private heardAt = 0
  private timers: { retry?: number; ping?: number; pong?: number; open?: number } = {}
  private listeners = new Set<(e: RealtimeEvent) => void>()
  private statusListeners = new Set<(s: SocketStatus) => void>()

  on(fn: (e: RealtimeEvent) => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  onStatus(fn: (s: SocketStatus) => void) {
    this.statusListeners.add(fn)
    return () => void this.statusListeners.delete(fn)
  }

  connect() {
    this.wanted = true
    if (this.status === 'disconnected') void this.open()
  }

  disconnect() {
    this.wanted = false
    this.teardown()
    this.setStatus('disconnected')
  }

  /** The tab is back in view or the network returned: make sure it is alive. */
  checkAlive = () => {
    if (!this.wanted) return
    this.attempt = 0
    if (this.status !== 'connected' || Date.now() - this.heardAt > 60_000) return this.reconnect()
    this.ping(3000)
  }

  send(event: string, payload: Json = {}, chatId?: string): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify({ event, ...(chatId ? { conversation_id: chatId } : {}), payload }))
    return true
  }

  private reconnect() {
    this.teardown()
    this.setStatus('disconnected')
    if (this.wanted) void this.open()
  }

  private async open() {
    window.clearTimeout(this.timers.retry)
    const mine = ++this.epoch
    this.setStatus('connecting')
    const token = await freshAccess()
    if (mine !== this.epoch || !this.wanted) return
    if (!token) return this.closed()
    const ws = new WebSocket(`${realtimeUrl}?token=${encodeURIComponent(token)}`)
    this.ws = ws
    this.timers.open = window.setTimeout(() => mine === this.epoch && this.closed(), 12_000)
    ws.onopen = () => {
      if (mine !== this.epoch) return ws.close()
      window.clearTimeout(this.timers.open)
      this.attempt = 0
      this.heardAt = Date.now()
      this.setStatus('connected')
      this.timers.ping = window.setInterval(() => this.ping(10_000), 25_000)
    }
    ws.onmessage = (m) => mine === this.epoch && this.receive(m.data)
    ws.onclose = () => mine === this.epoch && this.closed()
  }

  private ping(wait: number) {
    if (!this.send('ping')) return
    window.clearTimeout(this.timers.pong)
    this.timers.pong = window.setTimeout(() => this.reconnect(), wait)
  }

  private receive(data: unknown) {
    this.heardAt = Date.now()
    let raw: unknown
    try {
      raw = JSON.parse(String(data))
    } catch {
      return
    }
    if (!raw || typeof raw !== 'object') return
    const e = parseFrame(raw as Json)
    if (e.event === 'pong') return window.clearTimeout(this.timers.pong)
    this.emit(e)
  }

  private emit(e: RealtimeEvent) {
    for (const fn of [...this.listeners]) {
      try {
        fn(e)
      } catch (err) {
        console.error(`realtime ${e.event}`, err)
      }
    }
  }

  private closed() {
    const was = this.status === 'connected'
    this.teardown()
    this.setStatus('disconnected')
    if (was) this.emit({ event: 'disconnected', body: {} })
    if (!this.wanted) return
    const wait = Math.min(30, 2 ** this.attempt++) + Math.random()
    this.timers.retry = window.setTimeout(() => void this.open(), wait * 1000)
  }

  private teardown() {
    this.epoch++
    window.clearTimeout(this.timers.retry)
    window.clearTimeout(this.timers.pong)
    window.clearTimeout(this.timers.open)
    window.clearInterval(this.timers.ping)
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onclose = ws.onmessage = null
      ws.close()
    }
  }

  private setStatus(s: SocketStatus) {
    if (s === this.status) return
    this.status = s
    for (const fn of this.statusListeners) fn(s)
  }
}

export const socket = new RealtimeSocket()
