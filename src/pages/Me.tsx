import QRCode from 'qrcode'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { MdAdd, MdArrowBack, MdBlock, MdBusinessCenter, MdCheckCircle, MdChevronRight, MdContentCopy, MdDarkMode, MdDeleteForever, MdEdit, MdHelpOutline, MdInfoOutline, MdIosShare, MdLightMode, MdLogout, MdOutlineGavel, MdOutlinePhotoCamera, MdOutlinePrivacyTip, MdPhoneLocked, MdQrCode2, MdSettingsBrightness, MdShare, MdSwitchAccount, MdWifiTethering } from 'react-icons/md'
import { Link, useNavigate } from 'react-router'
import { Avatar, Dialog, Empty, Loading, Notice, Spinner, Switch } from '../components/ui'
import { mediaUrl, supportEmail } from '../config'
import { aboutHiddenly, helpFaq, privacyPolicy, termsOfService, type LegalSection } from '../data/legal'
import { api, errorMessage } from '../lib/api'
import { copy, inviteFriends, myProfileLink, shareProfile } from '../lib/share'
import { MAX_ACCOUNTS, reloadApp, useAuth } from '../stores/auth'
import { hangUp, useCalls } from '../stores/calls'
import { setBlocked, useChat } from '../stores/chat'
import { useProfile } from '../stores/profile'
import { ask, toast, useUi, type ThemeMode } from '../stores/ui'

const inCall = () => {
  const c = useCalls.getState().call
  return !!c && c.phase !== 'ended'
}

function Item({ icon, title, text, to, onClick, danger, children }: {
  icon: ReactNode; title: string; text?: string; to?: string; onClick?: () => void; danger?: boolean; children?: ReactNode
}) {
  const inner = <>
    <span className="box-icon">{icon}</span>
    <span className="grow">{title}{text && <small>{text}</small>}</span>
    {children ?? (to && <MdChevronRight color="var(--sub)" />)}
  </>
  const cls = `item${danger ? ' danger' : ''}`
  if (to) return <Link className={cls} style={{ textDecoration: 'none' }} to={to}>{inner}</Link>
  return onClick ? <button className={cls} onClick={onClick}>{inner}</button> : <div className={cls}>{inner}</div>
}

const themes: [ThemeMode, string, ReactNode][] = [
  ['light', 'Light', <MdLightMode key="l" />], ['dark', 'Dark', <MdDarkMode key="d" />], ['system', 'Same as device', <MdSettingsBrightness key="s" />],
]

export function MeList() {
  const { profile: p, showActive, hidePhone, error, load, setPrivacy } = useProfile()
  const { theme, setTheme } = useUi()
  const blocked = useChat((s) => s.prefs.blocked.length)
  const [accounts, setAccounts] = useState(false)
  useEffect(() => void load(), [load])

  const privacy = async (key: 'show_active' | 'hide_phone', v: boolean) => {
    const err = await setPrivacy(key, v)
    if (err) toast(err)
  }
  const logOut = async () => {
    if (!(await ask('Log out?', 'This browser forgets this account, its drafts and settings. Your chats stay on your phone.', 'Log out'))) return
    if (inCall()) hangUp()
    useAuth.getState().signOut(p.id || useChat.getState().meId)
    reloadApp('/')
  }
  const remove = async () => {
    if (!(await ask('Delete account?', 'This permanently deletes your account, profile and messages from Hiddenly. This cannot be undone.', 'Delete'))) return
    try {
      if (!useProfile.getState().profile.phone) await load()
      await api('DELETE', '/accounts/delete/', { body: { phone: useProfile.getState().profile.phone } })
    } catch (e) {
      return toast(`Could not delete account. ${errorMessage(e)}`)
    }
    if (inCall()) hangUp()
    useAuth.getState().signOut(p.id || useChat.getState().meId)
    reloadApp('/')
  }

  return (
    <>
      <header className="pane-head"><div className="pane-title"><h1>Me</h1><Link className="icon-btn green" to="/me/qr" aria-label="My QR code" title="My QR code"><MdQrCode2 /></Link></div></header>
      <div className="scroll">
        <div className="me-top">
          <Link to="/me/edit" className="ring" aria-label="Edit profile"><Avatar name={p.name || '?'} src={p.avatar} size={104} /><span className="cam"><MdOutlinePhotoCamera /></span></Link>
          <span className="name">{p.name || 'Your name'}</span>
          {p.phone && <button className="pill" onClick={() => void copy(p.phone, 'Phone number copied')}>{p.phone} <MdContentCopy /></button>}
          {error && <Notice text={error} />}
        </div>
        <div className="card">
          <Item icon={<MdInfoOutline />} title="About" text={p.bio || 'Add a few words about yourself'} to="/me/edit" />
          <Item icon={<MdBusinessCenter />} title="Business name" text={p.business || 'Not set'} to="/me/edit" />
          <Item icon={<MdEdit />} title="Edit profile" text="Name, photo, business name and about" to="/me/edit" />
        </div>
        <div className="card">
          <Item icon={<MdWifiTethering />} title="Active status" text={showActive ? 'Others can see when you are online' : 'Nobody sees when you are online or were last seen'}>
            <Switch label="Active status" on={showActive} onChange={(v) => void privacy('show_active', v)} />
          </Item>
          <Item icon={<MdPhoneLocked />} title="Hide my phone number" text={hidePhone ? 'Others see only the last 4 digits (••• ••• 1234)' : 'Your full number is visible to others'}>
            <Switch label="Hide my phone number" on={hidePhone} onChange={(v) => void privacy('hide_phone', v)} />
          </Item>
          <Item icon={<MdBlock />} title="Blocked users" text={blocked ? `${blocked} blocked` : 'Manage people you have blocked'} to="/me/blocked" />
        </div>
        <div className="section" id="look">Appearance</div>
        <div className="card">
          <div className="segments" role="radiogroup" aria-labelledby="look">
            {themes.map(([m, label, icon]) => <button key={m} role="radio" aria-checked={theme === m} className={theme === m ? 'on' : ''} onClick={() => setTheme(m)}>{icon}{label}</button>)}
          </div>
        </div>
        <div className="card">
          <Item icon={<MdIosShare />} title="Invite friends" text="Share Hiddenly with people you know" onClick={() => void inviteFriends()} />
          <Item icon={<MdShare />} title="Share my profile" text="Send your name and link to a friend" onClick={() => void shareProfile()} />
          <Item icon={<MdQrCode2 />} title="My QR code" text="Let a friend scan it to chat with you" to="/me/qr" />
        </div>
        <div className="card">
          <Item icon={<MdOutlinePrivacyTip />} title="Privacy Policy" text="What we collect and how we use it" to="/me/privacy" />
          <Item icon={<MdOutlineGavel />} title="Terms of Service" text="Rules for using Hiddenly" to="/me/terms" />
          <Item icon={<MdHelpOutline />} title="Help" text="Common questions, contact us" to="/me/help" />
          <Item icon={<MdInfoOutline />} title="About Hiddenly" text="Who we are" to="/me/about" />
        </div>
        <div className="card">
          <Item icon={<MdSwitchAccount />} title="Accounts" text="Switch or add an account" onClick={() => setAccounts(true)} />
          <Item icon={<MdLogout />} title="Log out" danger onClick={() => void logOut()} />
          <Item icon={<MdDeleteForever />} title="Delete account" text="Permanently remove your account and data" danger onClick={() => void remove()} />
        </div>
      </div>
      {accounts && <Accounts onClose={() => setAccounts(false)} />}
    </>
  )
}

function Accounts({ onClose }: { onClose: () => void }) {
  const { accounts, activeId, activate, beginAdd } = useAuth()
  const full = accounts.length >= MAX_ACCOUNTS
  return (
    <Dialog title="Accounts" onClose={onClose}>
      <div className="list">
        {accounts.map((a) => (
          <button key={a.userId} className="row" onClick={() => {
            if (a.userId === activeId) return onClose()
            if (inCall()) return toast('Finish your call before switching accounts.')
            if (activate(a.userId)) reloadApp()
          }}>
            <Avatar name={a.name || a.phone} src={mediaUrl(a.avatar)} />
            <span className="grow"><b className="ellipsis" style={{ display: 'block' }}>{a.name || a.phone}</b><span className="muted" style={{ fontSize: 13 }}>{a.userId === activeId ? 'Current account' : a.phone}</span></span>
            {a.userId === activeId && <MdCheckCircle size={24} color="var(--green)" />}
          </button>
        ))}
        <button className="row" disabled={full} onClick={() => {
          if (inCall()) return toast('Finish your call before adding an account.')
          if (beginAdd()) reloadApp('/login')
        }}>
          <span className="action-icon"><MdAdd /></span>
          <span className="grow"><b>Add account</b><span className="muted" style={{ display: 'block', fontSize: 13 }}>{full ? 'Log out of one to add another.' : 'Stay signed in to this one too'}</span></span>
        </button>
      </div>
    </Dialog>
  )
}

const titles: Record<string, string> = {
  edit: 'Edit profile', blocked: 'Blocked users', qr: 'My QR code', privacy: 'Privacy Policy', terms: 'Terms of Service', help: 'Help', about: 'About Hiddenly',
}
export const isMePage = (p: string | undefined): p is string => !!p && Object.hasOwn(titles, p)

const webHelp: LegalSection[] = [
  ['Calls and notifications in the browser', ['Messages and calls reach this browser only while Hiddenly is open in a tab. Allow notifications to hear about them when you are looking at another tab. On your phone, the app rings even when it is closed.']],
]

export function MePage({ page }: { page: string }) {
  const nav = useNavigate()
  return (
    <>
      <div className="sub-head">
        <button className="icon-btn" aria-label="Back" onClick={() => nav('/me')}><MdArrowBack /></button>
        <h2>{titles[page]}</h2>
      </div>
      <div className="scroll">
        <div className="page">
          {page === 'edit' ? <EditProfile /> : page === 'blocked' ? <Blocked /> : page === 'qr' ? <MyQr />
            : page === 'privacy' ? <Legal s={privacyPolicy} /> : page === 'terms' ? <Legal s={termsOfService} />
            : page === 'help' ? <><Legal s={[...webHelp, ...helpFaq]} /><a className="btn soft wide" style={{ textDecoration: 'none' }} href={`mailto:${supportEmail}`}>Email {supportEmail}</a></>
            : <Legal s={aboutHiddenly} />}
        </div>
      </div>
    </>
  )
}

function Legal({ s }: { s: LegalSection[] }) {
  return <>{s.map(([h, ps], i) => (
    <section className="legal" key={i}>
      {h && <h3>{h}</h3>}
      {ps.map((p, k) => (p.startsWith('• ') ? <p key={k} className="li">{p.slice(2)}</p> : <p key={k}>{p}</p>))}
    </section>
  ))}</>
}

function EditProfile() {
  const nav = useNavigate()
  const { profile: p, save, loading } = useProfile()
  const [form, setForm] = useState({ name: p.name, bio: p.bio, business: p.business })
  const [touched, setTouched] = useState(false)
  const [photo, setPhoto] = useState<File>()
  const [shown, setShown] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!touched) setForm({ name: p.name, bio: p.bio, business: p.business })
  }, [p, touched])
  useEffect(() => {
    if (!photo) return
    const u = URL.createObjectURL(photo)
    setShown(u)
    return () => URL.revokeObjectURL(u)
  }, [photo])
  // Saving before the profile arrived would wipe the fields still missing.
  if (loading && !p.phone) return <Loading />
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setTouched(true)
    setForm({ ...form, [k]: e.target.value })
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) return setError('Please enter your name')
    setBusy(true)
    setError('')
    try {
      await save({ ...form, photo })
      toast('Profile saved')
      nav('/me')
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit}>
      <div className="me-top">
        <label className="ring" style={{ cursor: 'pointer' }} aria-label="Change photo">
          <Avatar name={form.name || '?'} src={shown || p.avatar} size={118} /><span className="cam"><MdOutlinePhotoCamera /></span>
          <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && setPhoto(e.target.files[0])} />
        </label>
      </div>
      <label className="field"><span>Name *</span><input className="input" maxLength={60} value={form.name} onChange={set('name')} placeholder="Your full name" /></label>
      <label className="field"><span>Business name</span><input className="input" maxLength={80} value={form.business} onChange={set('business')} placeholder="Optional" /></label>
      <label className="field"><span>About</span><textarea className="input" maxLength={160} value={form.bio} onChange={set('bio')} placeholder="A few words about you" /></label>
      <label className="field"><span>Phone</span><input className="input" value={p.phone} disabled /></label>
      <p className="muted" style={{ fontSize: 13, margin: '-8px 4px 18px' }}>Your phone number is used to log in and can’t be changed here.</p>
      {error && <Notice text={error} />}
      <button className="btn wide" disabled={busy}>{busy ? <Spinner /> : 'Save'}</button>
    </form>
  )
}

function Blocked() {
  const { prefs, chats, loadedOnce } = useChat()
  const [busy, setBusy] = useState('')
  const list = prefs.blocked.map((id) => chats[id]).filter(Boolean)
  if (!loadedOnce) return <Loading />
  if (!list.length) return <Empty icon={<MdBlock />} title="No blocked users" text="People you block in this browser show up here." />
  const unblock = async (id: string) => {
    setBusy(id)
    try {
      await setBlocked(id, false)
      toast(`${chats[id].name} unblocked`)
    } catch (e) {
      toast(errorMessage(e))
    }
    setBusy('')
  }
  return <>{list.map((c) => (
    <div className="row" key={c.id}><Avatar name={c.name} src={c.avatar} /><b className="grow ellipsis">{c.name}</b>
      <button className="btn soft small" disabled={busy === c.id} onClick={() => void unblock(c.id)}>Unblock</button></div>
  ))}</>
}

function MyQr() {
  const p = useProfile((s) => s.profile)
  const [img, setImg] = useState('')
  useEffect(() => {
    let on = true
    void QRCode.toDataURL(myProfileLink(), { width: 520, margin: 1, errorCorrectionLevel: 'M' }).then((u) => on && setImg(u))
    return () => { on = false }
  }, [p])
  return (
    <>
      <div className="qr">
        <Avatar name={p.name || '?'} src={p.avatar} size={72} />
        <b>{p.name}</b>
        {img ? <img src={img} alt="QR code with the link to my profile" /> : <Loading />}
      </div>
      <p className="muted" style={{ textAlign: 'center', marginBottom: 18 }}>Scan it with a phone camera to start a chat with me. Your phone number is not in the code.</p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
        <button className="btn" onClick={() => void shareProfile()}><MdShare /> Share</button>
        <button className="btn soft" onClick={() => void copy(myProfileLink(), 'Profile link copied')}><MdContentCopy /> Copy link</button>
      </div>
    </>
  )
}
