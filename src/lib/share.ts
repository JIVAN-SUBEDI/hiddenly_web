import { inviteLink } from '../config'
import { useProfile } from '../stores/profile'
import { toast } from '../stores/ui'

export async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    toast('Could not copy')
  }
}

async function share(text: string, done: string) {
  // The share sheet is useful on phones; on a computer copying is quicker.
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      return await navigator.share({ text })
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  await copy(text, done)
}

export const inviteFriends = () => share(`Join me on Hiddenly Chat 🔒\n${inviteLink}`, 'Invite link copied')

/** Same link as the app: the account id and name, never the phone number. */
export function myProfileLink() {
  const p = useProfile.getState().profile
  return p.id ? `https://hiddenly.org/u/?id=${p.id}&n=${encodeURIComponent(p.name.trim() || 'me')}` : inviteLink
}

export const shareProfile = () =>
  share(`${useProfile.getState().profile.name || 'Me'} on Hiddenly\n${myProfileLink()}`, 'Profile link copied')

/** "/u?id=5" for a Hiddenly profile link, else null: opened here, not in a new tab. */
export function profilePath(href: string): string | null {
  try {
    const u = new URL(href)
    const ours = ['hiddenly.org', 'www.hiddenly.org', 'hiddenly-site.web.app'].includes(u.hostname)
    return ours && /^\/u\/?$/.test(u.pathname) && u.search ? `/u${u.search}` : null
  } catch {
    return null
  }
}
