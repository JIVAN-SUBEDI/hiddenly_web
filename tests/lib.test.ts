import { describe, expect, it } from 'vitest'
import { mediaUrl } from '../src/config'
import { countries } from '../src/data/countries'
import { fmtBytes, fmtCallDur, fmtDur, linkify, linksIn, locationText, parseLocation, summary } from '../src/lib/format'
import { tokenExpired } from '../src/lib/jwt'
import { isReaction, mergeNewest, PAGE_SIZE, parseCall, parseChat, parseMsg } from '../src/lib/parse'

const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: from + i }))

describe('parsing server data', () => {
  it('reads every message type', () => {
    const p = (j: object) => parseMsg({ id: 5, sender: { id: 2 }, created_at: '2026-01-01T10:00:00Z', ...j }, '1')!
    expect(p({ text: 'Hi' })).toMatchObject({ kind: 'text', text: 'Hi', mine: false, status: 'delivered' })
    expect(p({ message_type: 'image', media: '/media/a.jpg' })).toMatchObject({ kind: 'image', url: 'https://hiddenly.org/media/a.jpg' })
    expect(p({ message_type: 'audio', duration: 4, media: 'x.m4a' })).toMatchObject({ kind: 'voice', seconds: 4 })
    expect(p({ message_type: 'file', media: '/media/My%20Plan.pdf' }).fileName).toBe('My Plan.pdf')
    expect(p({ message_type: 'video' })).toMatchObject({ kind: 'text', text: '🎥 Video' })
    expect(p({ sender: { id: 1 }, text: 'x', is_seen: true })).toMatchObject({ mine: true, status: 'read' })
    expect(p({ text: '' })).toBeNull()
    expect(p({ text: '', is_deleted: true }).deleted).toBe(true)
  })
  it('names a private chat after the other person', () => {
    const c = parseChat({ id: 9, type: 'private', members: [{ id: 1, full_name: 'Me' }, { user: { id: 2, full_name: 'Maya' } }], unread_count: 3 }, '1')!
    expect(c).toMatchObject({ id: '9', name: 'Maya', peerId: '2', isGroup: false, unread: 3 })
  })
  it('detects reactions and drops broken calls', () => {
    expect(isReaction({ message_type: 'reaction' })).toBe(true)
    expect(isReaction({ message_type: 'text', text: '❤️' })).toBe(false)
    expect(parseCall({ call_id: 'a' })).toBeNull()
  })
  it('never lets a server value become a script link', () => {
    expect(mediaUrl('javascript:alert(1)')).toBe('')
    expect(mediaUrl('data:text/html,x')).toBe('')
    expect(mediaUrl('http://hiddenly.org/media/a.jpg')).toBe('https://hiddenly.org/media/a.jpg')
  })
})

describe('merging history pages', () => {
  it('keeps older pages under a fresh newest page', () => {
    const r = mergeNewest(page(1, 80), true, page(30, PAGE_SIZE))
    expect(r.complete).toBe(true)
    expect(r.all.map((x) => x.id)).toEqual(page(1, 89).map((x) => x.id))
  })
  it('drops the old part rather than showing a gap', () => {
    expect(mergeNewest(page(1, 60), false, page(200, PAGE_SIZE)).all[0].id).toBe(200)
  })
  it('knows a short page is the whole chat', () => {
    expect(mergeNewest(undefined, false, page(1, 5))).toEqual({ all: page(1, 5), complete: true })
  })
})

describe('text', () => {
  it('finds links, addresses and numbers', () => {
    expect(linksIn('see https://a.com/x_(1). and example.org!')).toEqual(['https://a.com/x_(1)', 'https://example.org'])
    expect(linkify('mail a@b.com').at(-1)).toEqual({ text: 'a@b.com', href: 'mailto:a@b.com' })
    expect(linkify('call +977 9812345678').at(-1)!.href).toBe('tel:+9779812345678')
    expect(linkify('on 2026-12-26').every((t) => !t.href)).toBe(true)
    expect(linkify('javascript:alert(1)').every((t) => !t.href)).toBe(true)
  })
  it('round-trips a location in the app format', () => {
    expect(parseLocation(locationText(27.717245, 85.32396))).toEqual({ lat: 27.717245, lng: 85.32396 })
    expect(parseLocation('📍 Location\nhttps://maps.google.com/?q=99,10')).toBeNull()
  })
  it('formats sizes and times', () => {
    expect([fmtDur(65), fmtDur(3661), fmtCallDur(45), fmtCallDur(3700), fmtBytes(1536)]).toEqual(['1:05', '1:01:01', '45 sec', '1 hr 1 min', '2 KB'])
    expect(summary({ kind: 'voice', text: '', mine: true, seconds: 5 })).toContain('0:05')
  })
  it('knows when a token is about to run out', () => {
    const t = (exp: number) => `x.${btoa(JSON.stringify({ exp }))}.x`
    expect(tokenExpired(t(1000), 1_000_000 - 120_000)).toBe(false)
    expect(tokenExpired(t(1000), 1_000_000 - 30_000)).toBe(true)
    expect(tokenExpired('opaque')).toBe(false)
  })
  it('has sane phone rules for every country', () => {
    for (const c of countries) expect(c.dial.startsWith('+') && c.min > 0 && c.min <= c.max, c.name).toBe(true)
  })
})
