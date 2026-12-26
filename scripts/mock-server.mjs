// A small stand-in for the Hiddenly backend, for development and tests only.
//   npm run mock      then      npm run dev:mock
// Log in with any US number, e.g. 2025550100, and code 123456. Data lives in memory.
import http from 'node:http'
import { WebSocketServer } from 'ws'

const port = Number(process.env.PORT) || 8787
const base = `http://localhost:${port}`
const now = Date.now()
const iso = (minsAgo = 0) => new Date(now - minsAgo * 60_000).toISOString()

let ids = 1000
const users = new Map()
const user = (id, full_name, phone, extra = {}) => users.set(id, { id, full_name, phone, bio: '', business_name: '', profile_picture: null, show_active: true, hide_phone: true, ...extra })
user(1, 'Demo User', '+12025550100', { bio: 'Testing Hiddenly on the web' })
user(2, 'Maya Lindqvist', '+12025550101')
user(3, 'Omar Haddad', '+12025550102')
user(4, 'Priya Nair', '+12025550103')
user(5, 'Tom Becker', '+12025550104')

const photo = (a, b) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="440"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="640" height="440" fill="url(#g)"/><circle cx="470" cy="120" r="46" fill="#fff8"/><path d="M0 440V300l150-120 130 110 120-150 240 200v100z" fill="#0006"/></svg>`
const media = new Map([
  ['hills.svg', { type: 'image/svg+xml', data: Buffer.from(photo('#7cc6a4', '#f3d9a2')) }],
  ['plan.pdf', { type: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF') }],
])

const chats = new Map()
const chat = (id, type, members, name) => chats.set(id, { id, type, name, members, messages: [], read: {} })
const add = (c, sender, text, mins, extra = {}) => {
  const m = { id: ++ids, conversation: c, sender: { id: sender, full_name: users.get(sender).full_name }, message_type: 'text', text, created_at: iso(mins), is_seen: false, is_deleted: false, ...extra }
  chats.get(c).messages.push(m)
  return m
}
chat(10, 'private', [1, 2])
chat(11, 'private', [1, 3])
chat(12, 'group', [1, 2, 3, 4], 'Weekend hike')
chat(13, 'private', [1, 4])
for (let i = 150; i > 0; i--) add(10, i % 3 ? 2 : 1, `Older message number ${i}`, 3000 + i * 3, { is_seen: true })
add(10, 2, 'Morning! Did you see the new trail map?', 1500, { is_seen: true })
const q = add(10, 1, 'Yes, it is at https://example.com/trails', 1495, { is_seen: true })
add(10, 2, 'Perfect, thanks', 1490, { reply_to: q.id })
add(10, 2, '', 60, { message_type: 'image', media: '/media/hills.svg' })
add(10, 1, '', 50, { message_type: 'file', media: '/media/plan.pdf', file_name: 'Trail plan.pdf', file_size: 184320, is_seen: true })
add(10, 1, '📍 Location\nhttps://maps.google.com/?q=27.717245,85.323960', 40, { is_seen: true })
const h = add(10, 2, 'See you there at 7', 8)
add(10, 1, '', 7, { message_type: 'reaction', reaction: '👍', reaction_to: h.id })
add(11, 3, 'Can you call me later?', 95)
add(12, 4, 'I can bring the tent', 30)
add(12, 2, 'And I will drive', 25)

const calls = [
  { call_id: 'c1', conversation_id: 10, title: 'Maya Lindqvist', is_group: false, is_video: false, outgoing: true, result: 'answered', started_at: iso(300), duration: 265 },
  { call_id: 'c2', conversation_id: 11, title: 'Omar Haddad', is_group: false, is_video: true, outgoing: false, result: 'missed', started_at: iso(100), duration: 0 },
]

const token = (id, kind, mins) => ['x', Buffer.from(JSON.stringify({ user_id: id, kind, exp: Math.floor(Date.now() / 1000) + mins * 60 })).toString('base64url'), 'x'].join('.')
const readToken = (t) => {
  try {
    const c = JSON.parse(Buffer.from(t.split('.')[1], 'base64url'))
    return c.exp * 1000 > Date.now() ? c : null
  } catch {
    return null
  }
}
const pub = (u) => ({ ...u, profile_picture: u.profile_picture && base + u.profile_picture, is_online: online(u.id) })
const sockets = new Set()
const online = (id) => id === 2 || [...sockets].some((s) => s.uid === id)
const sendTo = (uids, event, payload, conversation_id) => {
  for (const s of sockets) if (uids.includes(s.uid)) s.send(JSON.stringify({ event, conversation_id, payload }))
}
const shape = (c, me) => {
  const last = c.messages.at(-1)
  return {
    id: c.id, type: c.type, name: c.name ?? null, members: c.members.map((m) => pub(users.get(m))), created_at: iso(9000), updated_at: last?.created_at ?? iso(),
    last_message: last ?? null, unread_count: c.messages.filter((m) => m.sender.id !== me && !m.is_seen && m.id > (c.read[me] ?? 0)).length,
  }
}
const post = (c, me, b) => {
  const same = b.client_id && c.messages.find((m) => m.client_id === b.client_id)
  if (same) return same
  const m = add(c.id, me, b.text ?? '', 0, { ...b, id: ++ids, created_at: new Date().toISOString() })
  sendTo(c.members, 'new_message', m, c.id)
  return m
}

/** Someone answers, so typing, receipts and new messages can be seen. */
function reply(c, me, m) {
  const other = c.members.find((x) => x !== me)
  if (!other || m.message_type === 'reaction') return
  setTimeout(() => sendTo([me], 'message_delivered', { message_id: m.id, user_id: other }, c.id), 200)
  setTimeout(() => sendTo([me], 'message_read', { message_id: m.id, user_id: other }, c.id), 500)
  if (!/\?$/.test(m.text ?? '')) return
  setTimeout(() => sendTo([me], 'typing', { user_id: other, is_typing: true }, c.id), 600)
  setTimeout(() => post(c, other, { message_type: 'text', text: `You asked: ${m.text}` }), 1600)
}

async function readBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks)
  const type = req.headers['content-type'] ?? ''
  if (type.startsWith('multipart/')) {
    const out = {}
    const form = await new Response(raw, { headers: { 'content-type': type } }).formData()
    for (const k of new Set(form.keys())) {
      const all = form.getAll(k)
      if (typeof all[0] === 'string') out[k] = k.endsWith('_ids') ? all : all[0]
      else {
        const name = `${++ids}-${all[0].name.replace(/[^\w.-]/g, '_')}`
        media.set(name, { type: all[0].type || 'application/octet-stream', data: Buffer.from(await all[0].arrayBuffer()) })
        out[k] = `/media/${name}`
        if (k === 'media') Object.assign(out, { file_name: all[0].name, file_size: all[0].size })
      }
    }
    return out
  }
  return raw.length ? JSON.parse(raw) : {}
}

const session = (u) => ({ type: 'login', tokens: { access: token(u.id, 'access', 60), refresh: token(u.id, 'refresh', 9999) }, user: pub(u) })

const server = http.createServer(async (req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization, content-type', 'Access-Control-Allow-Methods': '*, PATCH, DELETE' }
  const out = (status, data) => { res.writeHead(status, { ...cors, 'Content-Type': 'application/json' }); res.end(status === 204 ? undefined : JSON.stringify(data)) }
  if (req.method === 'OPTIONS') return out(204)
  const url = new URL(req.url, base)
  if (url.pathname.startsWith('/media/')) {
    const f = media.get(decodeURIComponent(url.pathname.slice(7)))
    if (!f) return out(404, {})
    res.writeHead(200, { ...cors, 'Content-Type': f.type, 'Content-Length': f.data.length })
    return res.end(f.data)
  }
  const b = await readBody(req).catch(() => ({}))
  const route = `${req.method} ${url.pathname.replace(/^\/api/, '')}`
  const claims = readToken((req.headers.authorization ?? '').slice(7))

  // test hook: POST /test/emit {to, event, payload, conversation_id}
  if (route === 'POST /test/emit') { sendTo([b.to], b.event, b.payload, b.conversation_id); return out(200, {}) }
  if (route === 'POST /test/say') { post(chats.get(b.chat), b.from, { message_type: 'text', text: b.text }); return out(200, {}) }

  if (route === 'POST /accounts/otp/send/') return out(200, { message: 'sent' })
  if (route === 'POST /accounts/otp/verify/') {
    if (b.code !== '123456') return out(400, { message: 'Invalid OTP' })
    const u = [...users.values()].find((x) => x.phone === b.phone)
    return u ? out(200, session(u)) : out(200, { type: 'signup', signup_token: `new:${b.phone}` })
  }
  if (route === 'POST /accounts/signup/complete/') {
    const t = (req.headers.authorization ?? '').slice(7)
    if (!t.startsWith('new:')) return out(401, { detail: 'Session expired' })
    const id = ++ids
    user(id, b.full_name, t.slice(4))
    return out(201, session(users.get(id)))
  }
  if (route === 'POST /token/refresh/') {
    const c = readToken(b.refresh ?? '')
    return c ? out(200, { access: token(c.user_id, 'access', 60) }) : out(401, { detail: 'Token is invalid' })
  }
  const me = claims?.kind === 'access' && users.get(claims.user_id)
  if (!me) return out(401, { detail: 'Authentication required' })
  const mine = (id) => { const c = chats.get(Number(id)); return c?.members.includes(me.id) ? c : null }
  let m
  if (route === 'GET /accounts/me/') return out(200, pub(me))
  if (route === 'PATCH /accounts/profile/edit/') { Object.assign(me, b); return out(200, { user: pub(me) }) }
  if (route === 'DELETE /accounts/delete/') { users.delete(me.id); return out(204) }
  if (route === 'GET /chat/conversations/') return out(200, [...chats.values()].filter((c) => c.members.includes(me.id)).map((c) => shape(c, me.id)))
  if ((m = /^GET \/chat\/conversations\/(\d+)\/messages\/$/.exec(route))) {
    const c = mine(m[1])
    if (!c) return out(404, {})
    const max = Number(url.searchParams.get('before_id')) || Infinity
    return out(200, c.messages.filter((x) => x.id < max).slice(-(Number(url.searchParams.get('limit')) || 60)).reverse())
  }
  if ((m = /^POST \/chat\/conversations\/(\d+)\/send\/$/.exec(route))) {
    const c = mine(m[1])
    if (!c) return out(404, {})
    const saved = post(c, me.id, b)
    reply(c, me.id, saved)
    return out(201, saved)
  }
  if ((m = /^DELETE \/chat\/messages\/(\d+)\/delete\/$/.exec(route))) return remove(me.id, Number(m[1])) ? out(200, {}) : out(403, {})
  if (route === 'GET /chat/search-user/') {
    const d = (url.searchParams.get('phone') ?? '').replace(/\D/g, '')
    const u = [...users.values()].find((x) => x.phone.replace(/\D/g, '').endsWith(d))
    return u ? out(200, pub(u)) : out(404, { detail: 'User not found' })
  }
  if (route === 'POST /chat/private/start/') {
    if (!users.has(b.user_id)) return out(404, { detail: 'User not found' })
    let c = [...chats.values()].find((x) => x.type === 'private' && x.members.includes(me.id) && x.members.includes(b.user_id))
    if (!c) { chat(++ids, 'private', [me.id, b.user_id]); c = chats.get(ids) }
    return out(200, shape(c, me.id))
  }
  if (route === 'POST /chat/groups/create/') { chat(++ids, 'group', [me.id, ...b.member_ids.map(Number)], b.name); return out(201, shape(chats.get(ids), me.id)) }
  if (/^(POST|DELETE) \/chat\/(blocks|reports)\//.test(route)) return out(200, {})
  if (route === 'GET /chat/calls/history/') return out(200, me.id === 1 ? calls : [])
  // There is no LiveKit server here, so calls ring but never connect.
  if (route === 'POST /chat/calls/start/') return out(200, { call_id: `m${++ids}`, status: 'ringing', url: 'ws://localhost:1', token: 'none' })
  if (route.startsWith('POST /chat/calls/')) return out(200, { url: 'ws://localhost:1', token: 'none' })
  out(404, { detail: 'Not in the mock server' })
})

function remove(uid, id) {
  for (const c of chats.values()) {
    const m = c.messages.find((x) => x.id === id && x.sender.id === uid)
    if (!m) continue
    m.is_deleted = true
    sendTo(c.members, 'message_deleted', { id }, c.id)
    return true
  }
  return false
}

new WebSocketServer({ server, path: '/ws/realtime/' }).on('connection', (ws, req) => {
  const c = readToken(new URL(req.url, base).searchParams.get('token') ?? '')
  if (!c) return ws.close(4401)
  ws.uid = c.user_id
  sockets.add(ws)
  ws.on('close', () => sockets.delete(ws))
  ws.send(JSON.stringify({ event: 'connected', payload: {} }))
  ws.send(JSON.stringify({ event: 'presence_state', payload: { users: [{ user_id: 2, online: true }, { user_id: 3, online: false, last_seen: iso(42) }] } }))
  ws.on('message', (raw) => {
    const f = JSON.parse(raw)
    if (f.event === 'ping') return ws.send('{"event":"pong"}')
    const c = chats.get(Number(f.conversation_id))
    if (!c?.members.includes(ws.uid)) return
    if (f.event === 'send_message') {
      const m = post(c, ws.uid, { message_type: 'text', ...f.payload })
      ws.send(JSON.stringify({ event: 'message_ack', conversation_id: c.id, payload: { client_id: f.payload.client_id, message: m } }))
      reply(c, ws.uid, m)
    } else if (f.event === 'read_message') {
      c.read[ws.uid] = Number(f.payload.message_id)
      sendTo(c.members, 'message_read', { ...f.payload, user_id: ws.uid }, c.id)
    } else if (f.event === 'delete_message') remove(ws.uid, Number(f.payload.message_id))
    else if (f.event === 'typing') sendTo(c.members.filter((x) => x !== ws.uid), 'typing', { ...f.payload, user_id: ws.uid }, c.id)
  })
})

server.listen(port, () => console.log(`Mock Hiddenly server on ${base}  ·  number +1 2025550100, code 123456`))
