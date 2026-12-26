import { useMemo, useState } from 'react'
import { MdArrowDropDown } from 'react-icons/md'
import { countries, defaultCountry, flagOf, keepLeadingZero, type Country } from '../data/countries'
import { digits } from '../lib/format'
import { Dialog, Search } from './ui'

export interface PhoneValue { country: Country; number: string }

/** The country of this browser's region, else the app's default. */
export function startPhone(): PhoneValue {
  let iso = ''
  try {
    iso = new Intl.Locale(navigator.language).region ?? ''
  } catch {
    /* default */
  }
  return { country: countries.find((c) => c.iso === iso) ?? defaultCountry, number: '' }
}

export const phoneOk = (v: PhoneValue) => v.number.length >= v.country.min && v.number.length <= v.country.max
export const fullPhone = (v: PhoneValue) => v.country.dial + v.number

/** Accepts a pasted "+977 98…" (switches country) and drops a trunk 0. */
export function readPhone(text: string, v: PhoneValue): PhoneValue {
  let country = v.country
  let n = digits(text)
  if (text.trim().startsWith('+')) {
    const hits = countries.filter((c) => n.startsWith(digits(c.dial)))
    const best = hits.sort((a, b) => b.dial.length - a.dial.length)[0]
    if (best) {
      if (best.dial !== country.dial) country = best
      n = n.slice(digits(best.dial).length)
    }
  }
  if (!keepLeadingZero.has(country.iso)) n = n.replace(/^0+/, '')
  return { country, number: n.slice(0, country.max) }
}

export function PhoneField({ value, onChange, autoFocus, bad }: {
  value: PhoneValue; onChange: (v: PhoneValue) => void; autoFocus?: boolean; bad?: boolean
}) {
  const [open, setOpen] = useState(false)
  const { country } = value
  return (
    <>
      <div className="phone-row">
        <button type="button" className="dial" aria-label={`Country: ${country.name} ${country.dial}`} onClick={() => setOpen(true)}>
          <span className="flag">{country.iso}</span> {country.dial} <MdArrowDropDown />
        </button>
        <input
          className={`input${bad ? ' bad' : ''}`} type="tel" inputMode="tel" autoComplete="tel" autoFocus={autoFocus}
          aria-label="Phone number" placeholder={country.hint} value={value.number}
          onChange={(e) => onChange(readPhone(e.target.value, value))}
        />
      </div>
      {open && (
        <CountryPicker
          onClose={() => setOpen(false)}
          onPick={(c) => {
            onChange({ country: c, number: value.number.slice(0, c.max) })
            setOpen(false)
          }}
        />
      )}
    </>
  )
}

function CountryPicker({ onPick, onClose }: { onPick: (c: Country) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return t ? countries.filter((c) => c.name.toLowerCase().includes(t) || c.iso.toLowerCase() === t || (digits(t) && c.dial.includes(digits(t)))) : countries
  }, [q])
  return (
    <Dialog title="Select country" onClose={onClose}>
      <div style={{ padding: '0 18px 10px' }}><Search value={q} onChange={setQ} placeholder="Search country or code" autoFocus /></div>
      <div className="list">
        {list.map((c) => (
          <button key={c.iso + c.dial} type="button" className="row" onClick={() => onPick(c)}>
            <span className="flag">{flagOf(c.iso)}</span>
            <span className="grow ellipsis">{c.name}</span>
            <span className="muted">{c.dial}</span>
          </button>
        ))}
        {!list.length && <p className="empty">No countries found</p>}
      </div>
    </Dialog>
  )
}
