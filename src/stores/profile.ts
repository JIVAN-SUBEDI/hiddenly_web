import { create } from 'zustand'
import { mediaUrl } from '../config'
import { api, errorMessage } from '../lib/api'
import { str } from '../lib/parse'
import type { Json } from '../types'
import { activeAccount, useAuth } from './auth'

export interface Profile {
  id: string
  name: string
  phone: string
  bio: string
  business: string
  avatar: string
}

interface ProfileState {
  profile: Profile
  showActive: boolean
  hidePhone: boolean
  loading: boolean
  error: string | null
  load(): Promise<void>
  save(p: { name: string; bio: string; business: string; photo?: File }): Promise<void>
  /** Returns what went wrong, or null. The switch only moves if it was saved. */
  setPrivacy(key: 'show_active' | 'hide_phone', value: boolean): Promise<string | null>
}

const unwrap = (d: any): Json => {
  let x = d ?? {}
  for (const k of ['data', 'user']) if (x[k] && typeof x[k] === 'object') x = x[k]
  return x
}

const parse = (u: Json): Profile => ({
  id: str(u.id ?? u.user_id),
  name: str(u.full_name ?? u.name ?? u.username ?? u.display_name),
  phone: str(u.phone ?? u.phone_number),
  bio: str(u.bio),
  business: str(u.business_name ?? u.business),
  avatar: mediaUrl(str(u.profile_picture ?? u.profile_image ?? u.avatar ?? u.avatar_url)),
})

const initial = (): Profile => {
  const a = activeAccount()
  return { id: a?.userId ?? '', name: a?.name ?? '', phone: a?.phone ?? '', bio: '', business: '', avatar: mediaUrl(a?.avatar) }
}

const remember = (p: Profile) =>
  useAuth.getState().updateAccount(p.id, { name: p.name, phone: p.phone, avatar: p.avatar })

export const useProfile = create<ProfileState>((set, get) => ({
  profile: initial(),
  showActive: true,
  hidePhone: true,
  loading: false,
  error: null,

  async load() {
    if (get().loading) return
    set({ loading: true, error: null })
    try {
      const u = unwrap(await api('GET', '/accounts/me/'))
      const profile = parse(u)
      set({
        profile,
        showActive: typeof u.show_active === 'boolean' ? u.show_active : true,
        hidePhone: typeof u.hide_phone === 'boolean' ? u.hide_phone : get().hidePhone,
      })
      remember(profile)
    } catch (e) {
      set({ error: errorMessage(e) })
    } finally {
      set({ loading: false })
    }
  },

  async save({ name, bio, business, photo }) {
    const form = new FormData()
    form.set('full_name', name.trim())
    form.set('bio', bio.trim())
    form.set('business_name', business.trim())
    if (photo) form.set('profile_picture', photo, photo.name)
    const profile = parse(unwrap(await api('PATCH', '/accounts/profile/edit/', { body: form })))
    if (profile.name && profile.id) {
      set({ profile })
      remember(profile)
    } else await get().load()
  },

  async setPrivacy(key, value) {
    const field = key === 'show_active' ? 'showActive' : 'hidePhone'
    const before = get()[field]
    set({ [field]: value } as Partial<ProfileState>)
    try {
      const u = unwrap(await api('PATCH', '/accounts/profile/edit/', { body: { [key]: value } }))
      if (typeof u[key] === 'boolean' && u[key] !== value) throw new Error('The server did not save this setting.')
      return null
    } catch (e) {
      set({ [field]: before } as Partial<ProfileState>)
      return errorMessage(e)
    }
  },
}))
