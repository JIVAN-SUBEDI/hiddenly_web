function claims(jwt: string): Record<string, unknown> | null {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')))
  } catch {
    return null
  }
}

/** Expired, or expires within a minute. Unreadable tokens are left to the server. */
export function tokenExpired(jwt: string, now = Date.now()): boolean {
  const exp = claims(jwt)?.exp
  return typeof exp === 'number' && now > exp * 1000 - 60_000
}
