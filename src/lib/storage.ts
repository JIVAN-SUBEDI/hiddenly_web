/** localStorage that never throws (private mode, full disk, bad JSON). */
export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw == null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

/** Removes everything saved for one account (chats, drafts, settings). */
export function purgeUserData(userId: string) {
  if (!userId) return
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('hiddenly_') && k.endsWith(`:${userId}`)) localStorage.removeItem(k)
    }
  } catch {
    /* storage is blocked: nothing was saved either */
  }
}
