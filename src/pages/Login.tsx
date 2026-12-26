import { useEffect, useRef, useState, type FormEvent } from 'react'
import { MdArrowBack, MdCheck, MdOutlineSms } from 'react-icons/md'
import { Navigate, useNavigate } from 'react-router'
import { fullPhone, PhoneField, phoneOk, startPhone } from '../components/PhoneField'
import { initials, Notice, Spinner } from '../components/ui'
import { completeSignup, friendlyAuthError, sendOtp, verifyOtp } from '../lib/authApi'
import { digits } from '../lib/format'
import { reloadApp, useAuth } from '../stores/auth'

const NEXT = 'hiddenly_next'
/** A profile link opened while logged out is continued after login. */
export function rememberNext(path: string) {
  if (path.startsWith('/u')) sessionStorage.setItem(NEXT, path)
}
function enter() {
  const next = sessionStorage.getItem(NEXT)
  sessionStorage.removeItem(NEXT)
  reloadApp(next?.startsWith('/u') ? next : '/chats')
}

function BackToAccount() {
  const { returnId, accounts, activate } = useAuth()
  const back = accounts.find((a) => a.userId === returnId)
  if (!back) return null
  return (
    <button className="btn plain" style={{ marginTop: 14 }} onClick={() => activate(back.userId) && reloadApp('/me')}>
      <MdArrowBack /> Back to {back.name || back.phone}
    </button>
  )
}

export function Login() {
  const nav = useNavigate()
  const [step, setStep] = useState<'phone' | 'sending' | 'code' | 'done'>('phone')
  const [phone, setPhone] = useState(startPhone)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState(0)
  const full = fullPhone(phone)

  useEffect(() => {
    if (left <= 0) return
    const t = window.setTimeout(() => setLeft(left - 1), 1000)
    return () => window.clearTimeout(t)
  }, [left])

  const send = async (again: boolean) => {
    setError('')
    setInfo('')
    setCode('')
    if (again) setBusy(true)
    else setStep('sending')
    try {
      await sendOtp(full)
      setLeft(60)
      setStep('code')
      if (again) setInfo('A new code is on its way.')
    } catch (e) {
      setError(friendlyAuthError(e))
      if (!again) setStep('phone')
    } finally {
      setBusy(false)
    }
  }

  const verify = async (value: string) => {
    if (busy || value.length !== 6) return
    setBusy(true)
    setError('')
    setInfo('')
    try {
      const d = await verifyOtp(full, value)
      if (d.type === 'signup' || (!d.tokens && d.signup_token)) {
        if (!d.signup_token) throw new Error('Invalid server response.')
        useAuth.getState().setSignup({ token: String(d.signup_token), phone: full })
        return nav('/complete-profile')
      }
      setStep('done')
      window.setTimeout(() => {
        try {
          useAuth.getState().saveLogin(d, full)
          enter()
        } catch (e) {
          setError(friendlyAuthError(e))
          setStep('code')
        }
      }, 650)
    } catch (e) {
      setError(friendlyAuthError(e))
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  const masked = `${phone.country.dial} ${'•'.repeat(Math.max(0, phone.number.length - 4))}${phone.number.slice(-4)}`

  return (
    <main className="auth">
      {step === 'code' && (
        <button className="icon-btn auth-back" aria-label="Change number" onClick={() => { setStep('phone'); setError('') }}><MdArrowBack /></button>
      )}
      <div className="auth-in">
        {step === 'phone' && (
          <>
            <img className="logo" src="/logo.png" alt="" />
            <h1>Enter your phone number</h1>
            <p className="sub">We'll send you a code to log in to Hiddenly.</p>
            <form onSubmit={(e) => { e.preventDefault(); if (phoneOk(phone)) void send(false) }}>
              <PhoneField value={phone} onChange={(v) => { setPhone(v); setError('') }} autoFocus bad={!!error} />
              {error && <Notice text={error} />}
              <button className="btn wide" disabled={!phoneOk(phone)}>Send Code</button>
            </form>
            <BackToAccount />
          </>
        )}
        {step === 'sending' && (
          <>
            <div className="sending"><MdOutlineSms /></div>
            <h1>Sending your code</h1>
            <p className="sub" role="status">{masked}</p>
          </>
        )}
        {step === 'code' && (
          <>
            <img className="logo" src="/logo.png" alt="" />
            <h1>Enter the 6-digit code</h1>
            <p className="sub">Sent to <b>{masked}</b></p>
            <form onSubmit={(e) => { e.preventDefault(); void verify(code) }}>
              <Otp value={code} bad={!!error} onChange={(v) => { setCode(v); setError(''); if (v.length === 6) void verify(v) }} />
              {error && <Notice text={error} />}
              {info && <Notice text={info} good />}
              <p style={{ margin: '20px 0' }} className="sub">
                {left > 0 ? `Resend code in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : (
                  <button type="button" className="btn soft small" disabled={busy} onClick={() => void send(true)}>Resend code</button>
                )}
              </p>
              <button className="btn wide" disabled={code.length !== 6 || busy}>{busy ? <Spinner /> : 'Verify'}</button>
            </form>
          </>
        )}
        {step === 'done' && (
          <>
            <div className="sending done"><MdCheck /></div>
            <h1 role="status">You're verified</h1>
            <p className="sub">Opening your chats…</p>
          </>
        )}
      </div>
    </main>
  )
}

function Otp({ value, onChange, bad }: { value: string; onChange: (v: string) => void; bad: boolean }) {
  return (
    <div className={`otp${bad ? ' bad' : ''}`}>
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className={i === Math.min(value.length, 5) ? 'next' : ''} aria-hidden>{value[i] ?? ''}</span>
      ))}
      <input aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" autoFocus value={value} onChange={(e) => onChange(digits(e.target.value).slice(0, 6))} />
    </div>
  )
}

export function CompleteProfile() {
  const nav = useNavigate()
  const signup = useAuth((s) => s.signup)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const saved = useRef(false)
  if (!signup) return saved.current ? null : <Navigate to="/login" replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const n = name.trim()
    if (!n || busy) return
    setBusy(true)
    setError('')
    try {
      const d = await completeSignup(signup.token, n)
      saved.current = true
      useAuth.getState().saveLogin(d, signup.phone, n)
      enter()
    } catch (err) {
      setError(friendlyAuthError(err))
      setBusy(false)
    }
  }
  return (
    <main className="auth">
      <button className="icon-btn auth-back" aria-label="Back" onClick={() => { useAuth.getState().setSignup(null); nav('/login') }}><MdArrowBack /></button>
      <div className="auth-in">
        <h1 style={{ marginTop: 0 }}>What's your name?</h1>
        <p className="sub">People you chat with will see this name.</p>
        <form onSubmit={submit}>
          <div className="initials">{initials(name)}</div>
          <input className="input" autoFocus autoComplete="name" maxLength={60} aria-label="Your full name" placeholder="Your full name" value={name} onChange={(e) => setName(e.target.value)} />
          {error && <Notice text={error} />}
          <button className="btn wide" style={{ marginTop: 20 }} disabled={!name.trim() || busy}>{busy ? <Spinner /> : 'Continue'}</button>
        </form>
      </div>
    </main>
  )
}
