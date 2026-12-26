import type { NavigateFunction } from 'react-router'
import { startCall } from '../stores/calls'
import { chatWith } from '../stores/chat'
import { toast } from '../stores/ui'
import type { Contact } from '../types'
import { errorMessage } from './api'

/** Opens (or creates) the chat with a contact. Null = it did not work, and the person was told. */
export async function openContact(nav: NavigateFunction, c: Contact): Promise<string | null> {
  try {
    const id = await chatWith(c)
    if (!id) toast(`${c.name} is not on Hiddenly yet`)
    else nav(`/chats/${id}`)
    return id
  } catch (e) {
    toast(errorMessage(e))
    return null
  }
}

export async function callContact(nav: NavigateFunction, c: Contact, video: boolean) {
  const id = await openContact(nav, c)
  if (id) await startCall(id, video)
}
