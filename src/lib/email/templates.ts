import { wrapEmail, esc, APP_URL } from './layout'

export type EmailPayload = { subject: string; html: string }

// --- Support tickets --------------------------------------------------------
// Mirrors supportTicketReplyEmail/supportTicketResolvedEmail in the student/host
// app's reference/emails/templates.ts — these two are the admin-triggered half
// (reply and resolve happen from this panel), so only they live here.

export function supportTicketReplyEmail(opts: {
  name?: string | null
  ticketNo: number
  subject: string
}): EmailPayload {
  const name = opts.name?.trim() || 'there'
  return {
    subject: `New reply on ticket #${opts.ticketNo}`,
    html: wrapEmail({
      preheader: `Support replied to ticket #${opts.ticketNo}.`,
      heading: 'Support replied to your ticket',
      bodyHtml: `
        <p>Hi ${esc(name)}, you have a new reply on <strong>ticket #${opts.ticketNo}</strong>: "${esc(opts.subject)}".</p>
      `,
      ctaLabel: 'View reply',
      ctaUrl: `${APP_URL}/messages`,
    }),
  }
}

export function supportTicketResolvedEmail(opts: {
  name?: string | null
  ticketNo: number
  subject: string
}): EmailPayload {
  const name = opts.name?.trim() || 'there'
  return {
    subject: `Ticket #${opts.ticketNo} resolved`,
    html: wrapEmail({
      preheader: `Ticket #${opts.ticketNo} has been marked resolved.`,
      heading: 'Your ticket has been resolved',
      bodyHtml: `
        <p>Hi ${esc(name)}, <strong>ticket #${opts.ticketNo}</strong>: "${esc(opts.subject)}" has been marked resolved. If this didn't fully solve things, just reply to reopen it.</p>
      `,
      ctaLabel: 'View ticket',
      ctaUrl: `${APP_URL}/messages`,
    }),
  }
}

// --- Documents --------------------------------------------------------------

export function documentDeletedEmail(opts: {
  name?: string | null
  title: string
  reason?: string | null
}): EmailPayload {
  const name = opts.name?.trim() || 'there'
  const reason = opts.reason?.trim()
  return {
    subject: `Your document "${opts.title}" was removed`,
    html: wrapEmail({
      preheader: `We removed ${opts.title} from your documents.`,
      heading: 'A document was removed',
      bodyHtml: `
        <p>Hi ${esc(name)}, our team removed <strong>${esc(opts.title)}</strong> from your documents.</p>
        ${reason ? `<p>Reason: ${esc(reason)}</p>` : ''}
        <p>If you still need to share it, you can upload a new copy from your Documents page.</p>
      `,
      ctaLabel: 'Go to my documents',
      ctaUrl: `${APP_URL}/documents`,
    }),
  }
}

// --- Account, listing and document decisions ----------------------------------

export function noticeEmail(opts: {
  name?: string | null
  subject: string
  heading: string
  body: string
  reason?: string | null
  ctaLabel?: string
  path?: string
}): EmailPayload {
  const name = opts.name?.trim() || 'there'
  const reason = opts.reason?.trim()
  return {
    subject: opts.subject,
    html: wrapEmail({
      preheader: opts.body,
      heading: opts.heading,
      bodyHtml: `
        <p>Hi ${esc(name)}, ${esc(opts.body)}</p>
        ${reason ? `<p>Reason: ${esc(reason)}</p>` : ''}
      `,
      ...(opts.ctaLabel && opts.path !== undefined ? { ctaLabel: opts.ctaLabel, ctaUrl: `${APP_URL}${opts.path}` } : {}),
    }),
  }
}
