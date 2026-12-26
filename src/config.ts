// Same rules as the app's AppConfig: hiddenly.org over https/wss by default,
// or a local server copy through VITE_HIDDENLY_HOST / VITE_HIDDENLY_LOCAL_HTTP.
const host = import.meta.env.VITE_HIDDENLY_HOST || 'hiddenly.org'
const localHttp = import.meta.env.VITE_HIDDENLY_LOCAL_HTTP === 'true'

export const serverUrl = `${localHttp ? 'http' : 'https'}://${host}`
export const apiBaseUrl = `${serverUrl}/api`
export const realtimeUrl = `${localHttp ? 'ws' : 'wss'}://${host}/ws/realtime/`
export const supportEmail = 'support@hiddenly.org'
export const inviteLink = 'https://hiddenly.org/invite/'

/** Absolute URL for server media. Our own host is always upgraded to https. */
export function mediaUrl(u: string | null | undefined): string {
  const s = (u ?? '').trim()
  if (!s || s === 'null') return ''
  if (/^(https:|blob:|data:image\/)/.test(s)) return s
  if (s.startsWith('http://')) {
    if (localHttp) return s
    try {
      const h = new URL(s).hostname
      if (h === 'hiddenly.org' || h.endsWith('.hiddenly.org') || h === host) return 'https://' + s.slice(7)
    } catch {
      return ''
    }
    return s
  }
  // Anything else must be a path on our server, never another URL scheme.
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return ''
  return new URL(s, serverUrl + '/').toString()
}
