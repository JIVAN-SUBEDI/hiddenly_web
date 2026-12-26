import { apiBaseUrl } from '../config'
import { activeAccount, reloadApp, useAuth } from '../stores/auth'
import type { Json } from '../types'
import { tokenExpired } from './jwt'

export class ApiError extends Error {
  constructor(
    message: string,
    /** HTTP status, or null when there was no answer. */
    readonly status: number | null,
    readonly data?: any,
    /** The request provably never left this device. */
    readonly notSent = false,
  ) {
    super(message)
  }

  /** The server refused it: safe to try again. */
  get rejected() {
    return this.status != null && this.status >= 400 && this.status < 500
  }
}

interface Options {
  body?: Json | FormData
  query?: Record<string, string | number | undefined>
  /** Overrides the account's token (signup). '' = send no token. */
  token?: string
  timeout?: number
  onProgress?: (sent: number, total: number) => void
  signal?: AbortSignal
}

const firstText = (v: unknown): string => {
  if (v == null) return ''
  if (Array.isArray(v)) return firstText(v[0])
  if (typeof v === 'object') return firstText(Object.values(v as object)[0])
  return String(v).trim()
}

function errorText(status: number, data: any): string {
  if (data && typeof data === 'object') {
    for (const k of ['message', 'detail', 'error', 'code', 'phone', 'full_name', 'non_field_errors']) {
      const t = firstText(data[k])
      if (t) return t
    }
    const t = firstText(data)
    if (t) return t
  }
  if (status === 401) return 'Session expired. Please log in again.'
  if (status === 429) return 'Too many requests. Please try again later.'
  return status >= 500 ? 'Server error. Please try again.' : `Something went wrong (${status}).`
}

/** XMLHttpRequest rather than fetch: only it reports upload progress. */
function send(method: string, url: string, token: string, o: Options): Promise<any> {
  return new Promise((resolve, reject) => {
    if (!navigator.onLine) {
      reject(new ApiError('You are offline. Check your internet connection.', null, undefined, true))
      return
    }
    const x = new XMLHttpRequest()
    x.open(method, url)
    x.setRequestHeader('Accept', 'application/json')
    if (token) x.setRequestHeader('Authorization', `Bearer ${token}`)
    const form = o.body instanceof FormData
    if (o.body && !form) x.setRequestHeader('Content-Type', 'application/json')
    x.timeout = o.timeout ?? 60_000
    if (o.onProgress) x.upload.onprogress = (e) => e.lengthComputable && o.onProgress!(e.loaded, e.total)
    x.onload = () => {
      let data: any = null
      try {
        data = x.responseText ? JSON.parse(x.responseText) : null
      } catch {
        data = null
      }
      if (x.status >= 200 && x.status < 300) resolve(data)
      else reject(new ApiError(errorText(x.status, data), x.status, data))
    }
    x.onerror = () => reject(new ApiError("Can't reach Hiddenly. Check your connection and try again.", null))
    x.ontimeout = () => reject(new ApiError('Request timed out. Please try again.', null))
    x.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    if (o.signal?.aborted) return x.onabort(null as never)
    o.signal?.addEventListener('abort', () => x.abort(), { once: true })
    x.send(form ? (o.body as FormData) : o.body ? JSON.stringify(o.body) : null)
  })
}

// ── token refresh: one at a time, however many requests ask for it ──
let refreshing: Promise<string | null> | null = null

export function refreshAccess(): Promise<string | null> {
  return (refreshing ??= (async () => {
    const a = activeAccount()
    if (!a) return null
    try {
      const d = await send('POST', `${apiBaseUrl}/token/refresh/`, '', { body: { refresh: a.refresh }, timeout: 20_000 })
      if (!d?.access) return null
      useAuth.getState().setAccess(a.userId, String(d.access), d.refresh ? String(d.refresh) : undefined)
      return String(d.access)
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        // Only a rejected refresh token ends the session, never a bad network.
        useAuth.getState().signOut(a.userId)
        reloadApp('/')
      }
      return null
    }
  })().finally(() => {
    refreshing = null
  }))
}

export async function freshAccess(): Promise<string | null> {
  const a = activeAccount()
  if (!a) return null
  return tokenExpired(a.access) ? ((await refreshAccess()) ?? a.access) : a.access
}

export async function api<T = any>(method: string, path: string, o: Options = {}): Promise<T> {
  const url = new URL(apiBaseUrl + path)
  for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v))
  const own = o.token === undefined
  const token = own ? ((await freshAccess()) ?? '') : o.token!
  try {
    return await send(method, url.toString(), token, o)
  } catch (e) {
    if (own && e instanceof ApiError && e.status === 401) {
      const t = await refreshAccess()
      if (t) return send(method, url.toString(), t, o)
    }
    throw e
  }
}

export const errorMessage = (e: unknown) =>
  e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.'
