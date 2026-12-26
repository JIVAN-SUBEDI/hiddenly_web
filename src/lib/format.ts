import type { Chat, Msg, Quote } from '../types'

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export const digits = (s: string) => s.replace(/\D/g, '')

export function daysAgo(t: number): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  return Math.round((day(new Date()) - day(new Date(t))) / 86_400_000)
}

export function fmtTime(t: number): string {
  const d = new Date(t)
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

function fmtDate(t: number) {
  const d = new Date(t)
  const s = `${d.getDate()} ${months[d.getMonth()]}`
  return d.getFullYear() === new Date().getFullYear() ? s : `${s} ${d.getFullYear()}`
}

export function fmtDay(t: number): string {
  const n = daysAgo(t)
  if (n <= 0) return 'Today'
  if (n === 1) return 'Yesterday'
  return n < 7 ? days[new Date(t).getDay()] : fmtDate(t)
}

export function fmtListTime(t: number): string {
  const n = daysAgo(t)
  if (n <= 0) return fmtTime(t)
  if (n === 1) return 'Yesterday'
  return n < 7 ? days[new Date(t).getDay()].slice(0, 3) : fmtDate(t)
}

export const fmtDur = (s: number) => {
  const n = Math.max(0, Math.floor(s))
  const h = Math.floor(n / 3600)
  const mm = Math.floor((n % 3600) / 60)
  const ss = String(n % 60).padStart(2, '0')
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`
}

export function fmtCallDur(s: number): string {
  if (s <= 0) return ''
  if (s < 60) return `${s} sec`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (!h) return `${m} min`
  return m ? `${h} hr ${m} min` : `${h} hr`
}

export function fmtBytes(b?: number): string {
  if (b == null) return ''
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`
  return `${(b / 1024 / 1024).toFixed(1)} MB`
}

/** "5m" or "3h" within the last 24 hours, else null. */
export function shortAgo(t: number): string | null {
  const m = Math.floor((Date.now() - t) / 60_000)
  if (m < 60) return `${Math.max(1, m)}m`
  return m < 1440 ? `${Math.floor(m / 60)}h` : null
}

export function seenText(t: number | undefined): string {
  if (!t) return ''
  const ago = shortAgo(t)
  if (ago) return `Active ${ago} ago`
  return daysAgo(t) === 1 ? `Active yesterday at ${fmtTime(t)}` : `Active ${fmtDay(t)}`
}

// ── locations ("📍 Location\nhttps://maps.google.com/?q=lat,lng") ──
export const locationText = (lat: number, lng: number) =>
  `📍 Location\nhttps://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`

export function parseLocation(text: string): { lat: number; lng: number } | null {
  if (!text.startsWith('📍')) return null
  const m = /maps\.google\.com\/\?q=(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/.exec(text)
  if (!m) return null
  const lat = Number(m[1])
  const lng = Number(m[2])
  return Math.abs(lat) > 90 || Math.abs(lng) > 180 ? null : { lat, lng }
}

export function summary(m: Quote): string {
  if (m.deleted) return m.mine ? 'You deleted this message' : 'This message was deleted'
  switch (m.kind) {
    case 'image':
      return m.text ? `📷 ${m.text}` : '📷 Photo'
    case 'video':
      return m.text ? `🎥 ${m.text}` : '🎥 Video'
    case 'file':
      return `📄 ${m.fileName ?? 'Document'}`
    case 'voice':
      return `🎤 Voice message (${fmtDur(m.seconds ?? 0)})`
    default:
      return parseLocation(m.text) ? '📍 Location' : m.text
  }
}

export function preview(chat: Chat, m: Msg | undefined): string {
  if (!m) return ''
  const s = summary(m)
  if (m.deleted) return s
  if (m.mine) return `You: ${s}`
  return chat.isGroup && m.sender ? `${m.sender}: ${s}` : s
}

// ── links in messages ──
export interface Token {
  text: string
  href?: string
}

const linkRe =
  /((?:https?:\/\/|www\.)[^\s<>]+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|np|dev|app|co|in|me|info|edu|gov|ai|xyz|uk|us|au|ca)\b(?:\/[^\s<>]*)?)|((?<![\w/@.])\+?\(?\d[\d\s\-().]{5,18}\d(?![\w@]))/gi
const emailRe = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi
const dateRe = /^\d{1,4}[-./]\d{1,2}[-./]\d{1,4}$/

function trimEnd(u: string) {
  let s = u.replace(/[.,;:!?'"]+$/, '')
  while (s.endsWith(')') && s.split('(').length < s.split(')').length) s = s.slice(0, -1)
  return s
}

function linkPart(text: string, out: Token[]) {
  let at = 0
  for (const m of text.matchAll(linkRe)) {
    const raw = trimEnd(m[0])
    let href: string
    if (m[1]) href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    else {
      const n = digits(raw).length
      if (n < 7 || n > 15 || dateRe.test(raw.trim())) continue
      href = `tel:${raw.startsWith('+') ? '+' : ''}${digits(raw)}`
    }
    if (m.index > at) out.push({ text: text.slice(at, m.index) })
    out.push({ text: raw, href })
    at = m.index + raw.length
  }
  if (at < text.length) out.push({ text: text.slice(at) })
}

export function linkify(text: string): Token[] {
  const out: Token[] = []
  let at = 0
  for (const m of text.matchAll(emailRe)) {
    // "https://x.com/@a@b.co" is a link, not an address.
    if (/\S*\/\/\S*$/.test(text.slice(at, m.index))) continue
    linkPart(text.slice(at, m.index), out)
    out.push({ text: m[0], href: `mailto:${m[0]}` })
    at = m.index + m[0].length
  }
  linkPart(text.slice(at), out)
  return out
}

export const linksIn = (text: string) =>
  linkify(text).filter((t) => t.href?.startsWith('http')).map((t) => t.href!)
