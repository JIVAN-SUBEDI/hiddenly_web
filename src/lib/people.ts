import { useMemo } from 'react'
import { useChat } from '../stores/chat'
import type { Contact } from '../types'
import { digits, seenText } from './format'

/** Everyone I share a chat with, plus contacts added by hand. */
export function useContacts(): Contact[] {
  const chats = useChat((s) => s.chats)
  const saved = useChat((s) => s.saved)
  const meId = useChat((s) => s.meId)
  return useMemo(() => {
    const all = new Map<string, Contact>()
    for (const c of Object.values(chats))
      for (const u of c.members)
        if (u.id !== meId && !all.has(u.id)) all.set(u.id, { id: u.id, name: u.name || 'Unknown', phone: u.phone, avatar: u.avatar })
    for (const c of saved) if (!all.has(c.id)) all.set(c.id, c)
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [chats, saved, meId])
}

export function contactMatches(c: Contact, q: string): boolean {
  if (!q || c.name.toLowerCase().includes(q.toLowerCase())) return true
  const d = digits(q)
  return d.length >= 3 && digits(c.phone).includes(d.length > 10 ? d.slice(-10) : d)
}

export function usePresence(userId: string | undefined) {
  const online = useChat((s) => !!userId && !!s.online[userId])
  const seen = useChat((s) => (userId ? s.lastSeen[userId] : undefined))
  return { online, seen: online ? undefined : seen, text: online ? 'Active now' : seenText(seen) }
}
