import type { Json } from '../types'
import { api, errorMessage } from './api'

export const sendOtp = (phone: string) => api('POST', '/accounts/otp/send/', { token: '', body: { phone } })

export const verifyOtp = (phone: string, code: string) =>
  api<Json>('POST', '/accounts/otp/verify/', { token: '', body: { phone, code } })

export const completeSignup = (token: string, fullName: string) =>
  api<Json>('POST', '/accounts/signup/complete/', { token, body: { full_name: fullName, bio: '' } })

/** Same wording as the app's login screens. */
export function friendlyAuthError(e: unknown): string {
  const msg = errorMessage(e)
  const l = msg.toLowerCase()
  if (l.includes('invalid otp') || l.includes('invalid code')) return 'Incorrect code. Please try again.'
  if (l.includes('otp expired') || l.includes('expired otp'))
    return 'This code has expired. Please request a new one.'
  if (l.includes('too many attempts')) return 'Too many incorrect attempts. Please request a new code.'
  if (l.includes('otp not requested')) return 'Code not requested. Please request a code first.'
  return msg
}
