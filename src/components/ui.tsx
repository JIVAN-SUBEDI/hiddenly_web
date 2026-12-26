import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { MdClose, MdErrorOutline, MdGroups, MdOutlineCheckCircle, MdSearch } from 'react-icons/md'
import { shortAgo } from '../lib/format'

const palette = [
  ['#FDE68A', '#92400E'], ['#BFDBFE', '#1E40AF'], ['#FBCFE8', '#9D174D'],
  ['#C7F0D8', '#166534'], ['#DDD6FE', '#5B21B6'], ['#FED7AA', '#9A3412'],
]
export const colorOf = (name: string) => palette[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length]

export function initials(name: string): string {
  const p = name.trim().split(/\s+/).filter(Boolean)
  return p.length ? p.slice(0, 2).map((w) => [...w][0]).join('').toUpperCase() : '?'
}

export function Avatar({ name, src, size = 46, group, online, seen }: {
  name: string; src?: string; size?: number; group?: boolean; online?: boolean; seen?: number
}) {
  const [bad, setBad] = useState('')
  const [bg, fg] = colorOf(name)
  const ago = !online && seen ? shortAgo(seen) : null
  const dot = Math.max(size * 0.24, Math.min(size * 0.35, 18))
  return (
    <span className="avatar" style={{ width: size, height: size }}>
      {src && bad !== src ? (
        <img src={src} alt="" loading="lazy" onError={() => setBad(src)} />
      ) : group ? (
        <span style={{ background: 'var(--lavender)', color: 'var(--purple)', fontSize: size * 0.5 }}><MdGroups /></span>
      ) : (
        <span style={{ background: bg, color: fg, fontSize: size * 0.36 }}>{initials(name)}</span>
      )}
      {online && <i style={{ width: dot, height: dot }} title="Active now" />}
      {ago && <em title={`Active ${ago} ago`}>{ago}</em>}
    </span>
  )
}

export const Spinner = () => <span className="spinner" role="status" aria-label="Loading" />
export const Loading = () => <div className="loading"><Spinner /></div>
export const Badge = ({ n }: { n: number }) => (n > 0 ? <span className="badge">{n > 99 ? '99+' : n}</span> : null)

export function Empty({ icon, title, text, children, fill }: {
  icon?: ReactNode; title: string; text?: string; children?: ReactNode; fill?: boolean
}) {
  return (
    <div className={`empty${fill ? ' fill' : ''}`}>
      {icon ?? <img className="logo" src="/logo.png" alt="" />}
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {children}
    </div>
  )
}

export function Notice({ text, good }: { text: string; good?: boolean }) {
  return (
    <div className={`notice${good ? ' good' : ''}`} role={good ? 'status' : 'alert'}>
      {good ? <MdOutlineCheckCircle /> : <MdErrorOutline />}
      <span>{text}</span>
    </div>
  )
}

export function Search({ value, onChange, placeholder, autoFocus }: {
  value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean
}) {
  return (
    <label className="search">
      <MdSearch />
      <input value={value} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onChange('')} />
      {value && <button type="button" className="center" aria-label="Clear" onClick={() => onChange('')}><MdClose /></button>}
    </label>
  )
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
}

/** Text with every match of the search in it marked. */
export function Mark({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>
  const out: ReactNode[] = []
  const low = text.toLowerCase()
  const lq = q.toLowerCase()
  if (low.length !== text.length) return <>{text}</>
  let at = 0
  for (let i = low.indexOf(lq); i >= 0; i = low.indexOf(lq, at)) {
    out.push(text.slice(at, i), <mark key={i}>{text.slice(i, i + q.length)}</mark>)
    at = i + q.length
  }
  return <>{out}{text.slice(at)}</>
}

/** Calls `close` on Escape. Only the topmost open layer reacts. */
const layers: (() => void)[] = []
if (typeof window !== 'undefined')
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !layers.length) return
    e.preventDefault()
    layers[layers.length - 1]()
  })
export function useEscape(close: () => void) {
  const ref = useRef(close)
  ref.current = close
  useEffect(() => {
    const fn = () => ref.current()
    layers.push(fn)
    return () => void layers.splice(layers.indexOf(fn), 1)
  }, [])
}

export function Dialog({ title, onClose, children, footer }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode
}) {
  useEscape(onClose)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!box.current?.contains(document.activeElement)) box.current?.focus()
    return () => before?.focus?.()
  }, [])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1} style={{ outline: 'none' }}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><MdClose /></button>
        </header>
        {children}
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}

export interface MenuAt { x: number; y: number }
export interface MenuItem { icon: ReactNode; label: string; danger?: boolean; run: () => void }

export function Menu({ at, items, onClose, top }: { at: MenuAt; items: MenuItem[]; onClose: () => void; top?: ReactNode }) {
  useEscape(onClose)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: at.x, top: at.y })
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect()
    setPos({
      left: Math.max(8, Math.min(at.x, window.innerWidth - ref.current!.offsetWidth - 8)),
      top: Math.max(8, Math.min(at.y, window.innerHeight - r.height / 0.95 - 8)),
    })
  }, [at])
  useEffect(() => {
    const out = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose()
    document.addEventListener('mousedown', out)
    window.addEventListener('blur', onClose)
    return () => {
      document.removeEventListener('mousedown', out)
      window.removeEventListener('blur', onClose)
    }
  })
  return (
    <div className="menu" role="menu" ref={ref} style={pos}>
      {top}
      {items.map((i) => (
        <button key={i.label} role="menuitem" className={i.danger ? 'danger' : ''} onClick={() => { onClose(); i.run() }}>
          {i.icon}{i.label}
        </button>
      ))}
    </div>
  )
}

export const menuBelow = (el: Element): MenuAt => {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.bottom + 4 }
}
