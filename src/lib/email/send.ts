import 'server-only'
import { Resend } from 'resend'
import type { EmailPayload } from './templates'

// EMAIL_FROM must be on a domain verified in Resend (resend.com/domains); the
// resend.dev fallback only delivers to the Resend account owner's own inbox.
const FROM = process.env.EMAIL_FROM || 'UniStay Support <onboarding@resend.dev>'

export async function sendEmail(to: string, payload: EmailPayload): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) throw new Error('RESEND_API_KEY is not set')
  const resend = new Resend(apiKey)
  const { error } = await resend.emails.send({ from: FROM, to, subject: payload.subject, html: payload.html })
  if (error) throw new Error(`Resend error: ${error.message}`)
}
