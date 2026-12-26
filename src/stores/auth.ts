import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { purgeUserData } from '../lib/storage'
import type { Json } from '../types'

export const MAX_ACCOUNTS = 3

export interface Account {
  userId: string
  name: string
  phone: string
  avatar: string
  access: string
  refresh: string
}

interface AuthState {
  accounts: Account[]
  activeId: string | null
  /** "Add account": where to go back to if the person cancels. */
  returnId: string | null
  /** A verified new number that still needs a name. */
  signup: { token: string; phone: string } | null

  saveLogin(data: Json, phone: string, fallbackName?: string): void
  setSignup(s: AuthState['signup']): void
  setAccess(userId: string, access: string, refresh?: string): void
  updateAccount(userId: string, patch: Partial<Pick<Account, 'name' | 'phone' | 'avatar'>>): void
  activate(userId: string): boolean
  beginAdd(): boolean
  /** Forgets an account on this browser and opens another one, if any. */
  signOut(userId: string): void
}

const clean = (v: unknown) => {
  const s = v == null ? '' : String(v).trim()
  return s === 'null' ? '' : s
}

export const useAuth = create<AuthState>()(
  persist(
    (set, get) => ({
      accounts: [],
      activeId: null,
      returnId: null,
      signup: null,

      saveLogin(data, phone, fallbackName = '') {
        const access = clean(data.tokens?.access)
        const refresh = clean(data.tokens?.refresh)
        const userId = clean(data.user?.id ?? data.user_id)
        if (!access || !refresh) throw new Error('Authentication tokens missing.')
        if (!userId) throw new Error('Invalid server response.')
        const account: Account = {
          userId,
          name: clean(data.user?.full_name) || fallbackName,
          phone: clean(data.user?.phone) || phone,
          avatar: clean(data.user?.profile_picture),
          access,
          refresh,
        }
        set((s) => ({
          accounts: [...s.accounts.filter((a) => a.userId !== userId), account],
          activeId: userId,
          returnId: null,
          signup: null,
        }))
      },

      setSignup: (signup) => set({ signup }),

      setAccess: (userId, access, refresh) =>
        set((s) => ({
          accounts: s.accounts.map((a) =>
            a.userId === userId ? { ...a, access, refresh: refresh || a.refresh } : a,
          ),
        })),

      updateAccount: (userId, patch) =>
        set((s) => ({ accounts: s.accounts.map((a) => (a.userId === userId ? { ...a, ...patch } : a)) })),

      activate(userId) {
        if (!get().accounts.some((a) => a.userId === userId)) return false
        set({ activeId: userId, returnId: null, signup: null })
        return true
      },

      beginAdd() {
        const { accounts, activeId } = get()
        if (accounts.length >= MAX_ACCOUNTS) return false
        set({ activeId: null, returnId: activeId, signup: null })
        return true
      },

      signOut(userId) {
        purgeUserData(userId)
        set((s) => {
          const accounts = s.accounts.filter((a) => a.userId !== userId)
          return {
            accounts,
            activeId: s.activeId === userId ? (accounts[0]?.userId ?? null) : s.activeId,
            returnId: s.returnId === userId ? null : s.returnId,
          }
        })
      },
    }),
    { name: 'hiddenly_auth', storage: createJSONStorage(() => localStorage) },
  ),
)

export const activeAccount = () => {
  const s = useAuth.getState()
  return s.accounts.find((a) => a.userId === s.activeId) ?? null
}

/** Everything in memory belongs to one account, so a switch starts fresh. */
export function reloadApp(path = '/chats') {
  window.location.assign(path)
}

// Another tab signed in, out or switched: follow it.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== 'hiddenly_auth') return
    const before = useAuth.getState().activeId
    void useAuth.persist.rehydrate()
    if (useAuth.getState().activeId !== before) reloadApp('/')
  })
}
