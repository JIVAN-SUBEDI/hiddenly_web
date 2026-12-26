// Drives the real site in an installed Chrome or Edge against the mock server.
//   npm run test:e2e            SHOTS=folder also saves screenshots
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
/** Each part has its own server and data, so the parts can run at the same time. */
const running = []
async function servers(n) {
  const port = 8790 + n
  const mock = spawn(process.execPath, ['scripts/mock-server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT: String(port) } })
  running.push(() => mock.kill())
  await new Promise((ok, bad) => { mock.stdout.once('data', ok); mock.once('exit', () => bad(new Error(`Port ${port} is in use`))) })
  process.env.VITE_HIDDENLY_HOST = `localhost:${port}` // read by createServer
  const vite = await createServer({ mode: 'mock', cacheDir: `node_modules/.vite-e2e/${n}`, server: { port: 5190 + n, strictPort: true }, logLevel: 'error' })
  running.push(() => vite.close())
  await vite.listen()
  return {
    site: `http://localhost:${5190 + n}`,
    hook: (path, body) => fetch(`http://localhost:${port}/api/test/${path}`, { method: 'POST', body: JSON.stringify(body) }),
  }
}

const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
const browser = await chromium.launch({ channel: 'chrome', args }).catch(() => chromium.launch({ channel: 'msedge', args }))
let failed = 0
const errors = []

async function open(options = {}) {
  const ctx = await browser.newContext({ locale: 'en-US', viewport: { width: 1360, height: 850 }, ...options })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && !/WebSocket|localhost:1|ERR_|Failed to load resource/.test(m.text()) && errors.push(m.text()))
  return page
}
const shot = async (page, name) => {
  if (!shots) return
  await page.waitForTimeout(350) // let the opening animation finish
  await page.screenshot({ path: `${shots}/${name}.png` })
}
async function step(name, page, fn) {
  try {
    await fn()
    console.log(`  ok    ${name}`)
  } catch (e) {
    failed++
    console.log(`  FAIL  ${name}\n        ${String(e.message).split('\n').slice(0, 6).join('\n        ')}`)
    await shot(page, `fail-${name.replace(/\W+/g, '-')}`)
  }
}
const bubble = (page, text) => page.locator('.bubble', { hasText: text }).last()

async function login(page, site, number, code = '123456') {
  await page.goto(site)
  await page.getByLabel('Phone number').fill(number)
  await page.getByRole('button', { name: 'Send Code' }).click()
  await page.getByLabel('6-digit code').fill(code)
}

async function chatPart({ site }) {
  const page = await open()
  await step('no landing page: "/" goes to login', page, async () => {
    await page.goto(site)
    await page.waitForURL('**/login')
    await shot(page, 'login')
  })
  await step('a wrong code is refused', page, async () => {
    await login(page, site, '2025550100', '000000')
    await page.getByText('Incorrect code. Please try again.').waitFor()
    await shot(page, 'code')
  })
  await step('the right code opens the chats', page, async () => {
    await page.getByLabel('6-digit code').fill('123456')
    await page.waitForURL('**/chats')
    await page.getByText('Weekend hike').waitFor()
    await page.locator('.strip', { hasText: 'Connecting' }).waitFor({ state: 'detached' })
    await shot(page, 'chats')
  })
  await step('a chat opens at the newest message', page, async () => {
    await page.locator('.row', { hasText: 'Maya Lindqvist' }).first().click()
    await bubble(page, 'See you there at 7').waitFor()
    await page.waitForTimeout(500)
    const gap = await page.locator('.timeline').evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)
    assert.ok(gap < 5, `not at the bottom: ${gap}`)
    await bubble(page, 'See you there at 7').locator('.reactions', { hasText: '👍' }).waitFor()
    await page.getByText('Trail plan.pdf').waitFor()
    await shot(page, 'chat')
  })
  await step('send with Enter: read ticks, typing and an answer', page, async () => {
    await page.getByLabel('Message', { exact: true }).fill('Shall I bring water?')
    await page.keyboard.press('Enter')
    await page.getByRole('status', { name: 'typing' }).waitFor()
    await bubble(page, 'You asked: Shall I bring water?').waitFor()
    assert.equal(await page.locator('.msg.mine', { hasText: 'Shall I bring water?' }).count(), 1)
    await page.locator('.msg.mine', { hasText: 'Shall I bring water?' }).getByLabel('Read').waitFor()
  })
  await step('reply, react, forward and delete for everyone', page, async () => {
    const m = bubble(page, 'See you there at 7')
    await m.click({ button: 'right' })
    await shot(page, 'menu')
    await page.getByRole('menuitem', { name: 'Reply' }).click()
    await page.getByLabel('Message', { exact: true }).fill('Deal')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const mine = page.locator('.msg.mine').last()
    await mine.locator('.quote', { hasText: 'See you there at 7' }).waitFor()
    await bubble(page, 'You asked').click({ button: 'right' })
    await page.getByRole('button', { name: 'React ❤️' }).click()
    await bubble(page, 'You asked').locator('.reactions', { hasText: '❤️' }).waitFor()
    await bubble(page, 'You asked').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Forward' }).click()
    await page.getByRole('dialog').locator('.row', { hasText: 'Omar Haddad' }).getByRole('button', { name: 'Send' }).click()
    await page.getByRole('button', { name: 'Done' }).click()
    await mine.getByLabel('Read').waitFor()
    await mine.locator('.foot').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByRole('button', { name: 'Delete for everyone' }).click()
    await page.getByText('You deleted this message').first().waitFor()
  })
  await step('attach a photo with a caption', page, async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    await page.getByRole('button', { name: 'Attach' }).click()
    await shot(page, 'attach')
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Photos' }).click()
    await (await chooser).setFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png })
    await page.getByLabel('Caption').fill('A tiny photo')
    await page.keyboard.press('Enter')
    await bubble(page, 'A tiny photo').getByLabel(/Delivered|Read/).waitFor()
    await bubble(page, 'A tiny photo').getByLabel('Open photo').click()
    await page.getByRole('dialog', { name: 'You' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: 'You' }).waitFor({ state: 'detached' })
  })
  await step('record and send a voice message', page, async () => {
    await page.getByRole('button', { name: 'Record a voice message' }).click()
    await page.locator('.recording', { hasText: '0:01' }).waitFor()
    await page.getByRole('button', { name: 'Send voice message' }).click()
    await page.locator('.msg.mine .voice').waitFor()
  })
  await step('older messages load without the view jumping', page, async () => {
    const t = page.locator('.timeline')
    const before = await page.locator('.msg').count()
    const drift = await t.evaluate(async (el) => {
      el.scrollTop = 200
      const row = [...el.querySelectorAll('.msg')].find((r) => r.getBoundingClientRect().top > 150)
      const y = row.getBoundingClientRect().top
      const n = el.querySelectorAll('.msg').length
      for (let i = 0; i < 100 && el.querySelectorAll('.msg').length === n; i++) await new Promise((r) => setTimeout(r, 30))
      await new Promise((r) => setTimeout(r, 200))
      return Math.abs(row.getBoundingClientRect().top - y)
    })
    assert.ok((await page.locator('.msg').count()) > before, 'no older page')
    assert.ok(drift < 3, `jumped by ${drift}px`)
  })
  await step('search the whole chat and jump to the hit', page, async () => {
    await page.getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name: 'Search' }).click()
    await page.getByPlaceholder('Search messages').fill('number 149')
    await page.locator('.side .row', { hasText: 'number 149' }).click()
    await page.locator('.msg.flash', { hasText: 'number 149' }).waitFor()
    await shot(page, 'search')
  })
  await step('contact info and media', page, async () => {
    await page.locator('.chat-head .who').click()
    await page.getByRole('heading', { name: 'Contact info' }).waitFor()
    await shot(page, 'info')
    await page.getByRole('button', { name: 'Media, links & docs' }).click()
    await page.getByRole('tab', { name: 'Links' }).click()
    await page.locator('.side .link', { hasText: 'example.com/trails' }).waitFor()
    await page.getByRole('button', { name: 'Back' }).last().click()
    await page.locator('.side').getByRole('button', { name: 'Close' }).click()
  })
  await page.context().close()
}

/** Logs in through the real screens, for the parts that are about something else. */
async function signedIn(site) {
  const page = await open()
  await login(page, site, '2025550100')
  await page.waitForURL('**/chats')
  await page.getByText('Weekend hike').waitFor()
  await page.locator('.strip', { hasText: 'Connecting' }).waitFor({ state: 'detached' })
  await page.waitForTimeout(300)
  return page
}

async function listPart({ site, hook }) {
  const page = await signedIn(site)
  await step('a message in another chat raises the unread count', page, async () => {
    const row = page.locator('.row', { hasText: 'Weekend hike' }).first()
    const n = Number(await row.locator('.badge').innerText())
    await hook('say', { chat: 12, from: 3, text: 'Snacks are on me' })
    await row.locator('.badge', { hasText: String(n + 1) }).waitFor()
    await row.getByText('Omar: Snacks are on me').waitFor()
  })
  await step('drafts are kept per chat', page, async () => {
    await page.locator('.row', { hasText: 'Maya Lindqvist' }).first().click()
    await page.getByLabel('Message', { exact: true }).fill('half written')
    await page.locator('.row', { hasText: 'Weekend hike' }).first().click()
    await page.locator('.chat-head', { hasText: 'Weekend hike' }).waitFor()
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '')
    await page.locator('.row', { hasText: 'Draft: half written' }).click()
    await page.locator('.chat-head', { hasText: 'Maya Lindqvist' }).waitFor()
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'half written')
  })
  await step('no connection: not sent, then sent once by hand', page, async () => {
    await page.context().setOffline(true)
    await page.evaluate(() => 0)
    await page.getByLabel('Message', { exact: true }).fill('from the tunnel')
    await page.keyboard.press('Enter')
    const b = page.locator('.msg.mine', { hasText: 'from the tunnel' })
    await b.getByText(/tap to (retry|check)/).waitFor({ timeout: 12000 })
    await page.context().setOffline(false)
    for (let i = 0; i < 6 && !(await b.getByLabel(/Sent|Delivered|Read/).count()); i++) {
      const again = b.getByText(/tap to (retry|check)/)
      if (await again.count()) await again.click().catch(() => {})
      await page.waitForTimeout(1200)
    }
    await b.getByLabel(/Sent|Delivered|Read/).first().waitFor()
    assert.equal(await b.count(), 1)
  })
  await step('new group', page, async () => {
    await page.getByRole('link', { name: 'New group' }).click()
    await page.getByLabel('Group name').fill('Book club')
    await page.locator('.row', { hasText: 'Omar Haddad' }).getByRole('button').click()
    await page.getByRole('button', { name: 'Create group' }).click()
    await page.locator('.chat-head', { hasText: 'Book club' }).waitFor()
  })
  await step('new chat by phone number', page, async () => {
    await page.getByRole('link', { name: 'New chat' }).click()
    await page.getByPlaceholder(/type a phone number/).fill('+1 202 555 0104')
    await page.locator('.row', { hasText: 'Tom Becker' }).first().click()
    await page.locator('.chat-head', { hasText: 'Tom Becker' }).waitFor()
    await page.getByRole('button', { name: /Say hi/ }).waitFor()
  })
  await step('calls and people pages', page, async () => {
    await page.getByRole('link', { name: /^Calls/ }).click()
    await page.getByText('Missed ·').waitFor()
    await shot(page, 'calls')
    await page.getByRole('link', { name: 'People' }).click()
    await page.getByText('All contacts').waitFor()
    await shot(page, 'people')
  })
  await step('incoming call: shown, then declined', page, async () => {
    await hook('emit', { to: 1, event: 'call_invite', payload: { call_id: 'z1', conversation_id: 10, title: 'Maya Lindqvist', caller_name: 'Maya Lindqvist', is_video: true } })
    await page.getByText('Incoming video call').waitFor()
    await shot(page, 'call')
    await page.getByRole('button', { name: 'Decline' }).click()
    await page.locator('.call').waitFor({ state: 'detached' })
  })
  await step('incoming call answered on the phone goes away here', page, async () => {
    await hook('emit', { to: 1, event: 'call_invite', payload: { call_id: 'z2', conversation_id: 10, title: 'Maya Lindqvist' } })
    await page.getByText('Incoming voice call').waitFor()
    await hook('emit', { to: 1, event: 'call_answered_elsewhere', payload: { call_id: 'z2' } })
    await page.getByText('Answered on another device').waitFor()
    await page.locator('.call').waitFor({ state: 'detached' })
  })
  await step('outgoing call that cannot connect ends cleanly', page, async () => {
    await page.locator('.row', { hasText: 'Maya Lindqvist' }).getByRole('button', { name: /^Call/ }).click()
    await page.locator('.call').getByText(/Ringing|Calling/).waitFor()
    await shot(page, 'outgoing')
    await page.locator('.call').waitFor({ state: 'detached', timeout: 20000 })
    await page.getByLabel('Message', { exact: true }).waitFor()
  })
  await page.context().close()
}

async function mePart({ site }) {
  const page = await signedIn(site)
  await step('profile, theme, QR, help', page, async () => {
    await page.locator('.rail-me').click()
    await page.getByText('Testing Hiddenly on the web').waitFor()
    await page.getByRole('radio', { name: 'Dark' }).click()
    await page.locator('.item', { hasText: 'Edit profile' }).click()
    await page.getByLabel('Business name').fill('Trail Co')
    await page.getByRole('button', { name: 'Save' }).click()
    await page.locator('.list-pane').getByText('Trail Co').waitFor()
    await page.locator('.item', { hasText: 'My QR code' }).click()
    await page.getByAltText(/QR code/).waitFor()
    await shot(page, 'me-dark')
    await page.locator('.item', { hasText: 'Privacy Policy' }).click()
    await page.getByRole('heading', { name: '1. Information you give us' }).waitFor()
    await page.goto(`${site}/chats/10`)
    await bubble(page, 'See you there at 7').waitFor()
    await page.waitForTimeout(300)
    await shot(page, 'chat-dark')
  })
  await step('block, then unblock', page, async () => {
    await page.goto(`${site}/chats/13?panel=info`)
    await page.locator('.side .item', { hasText: 'Block Priya' }).click()
    await page.getByRole('button', { name: 'Block', exact: true }).click()
    await page.waitForURL('**/chats')
    await page.goto(`${site}/me/blocked`)
    await page.getByRole('button', { name: 'Unblock' }).click()
    await page.getByText('No blocked users').waitFor()
  })
  await step('add a second account and switch back', page, async () => {
    await page.locator('.item', { hasText: 'Accounts' }).click()
    await page.getByRole('button', { name: 'Add account' }).click()
    await page.waitForURL('**/login')
    await page.getByRole('button', { name: /Back to Demo User/ }).waitFor()
    await login(page, site, '2025550102')
    await page.waitForURL('**/chats')
    await page.locator('.row', { hasText: 'Demo User' }).first().waitFor()
    await page.goto(`${site}/me`)
    await page.locator('.item', { hasText: 'Accounts' }).click()
    await page.getByRole('dialog').getByRole('button', { name: /Demo User/ }).click()
    await page.locator('.row', { hasText: 'Omar Haddad' }).first().waitFor()
  })
  await step('log out removes the account and its data', page, async () => {
    await page.goto(`${site}/me`)
    await page.getByRole('button', { name: 'Log out' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Log out' }).click()
    await page.locator('.row', { hasText: 'Demo User' }).first().waitFor()
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.endsWith(':1'))), [])
  })
  await page.context().close()
}

async function phonePart({ site }) {
  const page = await open({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await step('phone: a new number signs up', page, async () => {
    await login(page, site, '2025550177')
    await page.getByLabel('Your full name').fill('Nora Field')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByText('No chats yet').waitFor()
  })
  await step('phone: a profile link opens the chat', page, async () => {
    await page.goto(`${site}/u?id=2&n=Maya`)
    await page.locator('.chat-head', { hasText: 'Maya Lindqvist' }).waitFor()
    await page.getByRole('button', { name: /Say hi/ }).tap()
    await bubble(page, 'Hi 👋').waitFor()
    await shot(page, 'phone-chat')
  })
  await step('phone: back shows the list with tabs, nothing overflows', page, async () => {
    await page.getByRole('button', { name: 'Back' }).tap()
    await page.locator('.row', { hasText: 'Maya Lindqvist' }).waitFor()
    await shot(page, 'phone-list')
    for (const p of ['/chats', '/calls', '/people', '/me', '/me/edit', '/new-group']) {
      await page.goto(site + p)
      await page.waitForTimeout(150)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${p} is too wide`)
    }
  })
  await page.context().close()
}

try {
  const parts = [chatPart, listPart, mePart, phonePart]
  const ready = []
  for (let i = 0; i < parts.length; i++) ready.push(await servers(i))
  await Promise.all(parts.map((p, i) => p(ready[i])))
  if (errors.length) { failed++; console.log('  FAIL  errors in the browser console\n        ' + [...new Set(errors)].join('\n        ')) }
  console.log(failed ? `\n${failed} failed` : '\nAll browser checks passed')
} finally {
  await browser.close()
  await Promise.all(running.map((stop) => stop()))
}
process.exit(failed ? 1 : 0)
