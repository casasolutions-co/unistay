import { after } from 'next/server';

const FROM = process.env.EMAIL_FROM ?? 'UniStay <notifications@unistay.com>';

// Fire-and-forget transactional email via Resend's HTTP API. Never throws —
// a failed notification email should never break the request that triggered it.
// Sent with after(): a bare unawaited fetch can be frozen with the serverless
// function once the response is out (Netlify keeps after() work alive).
// Call only from a request (route handler / server action).
export function sendEmail(to: string, subject: string, html: string): void {
  if (to) after(() => deliver(to, subject, html));
}

async function deliver(to: string, subject: string, html: string): Promise<void> {

  if (!process.env.RESEND_API_KEY) {
    console.warn('[email] RESEND_API_KEY not set, skipping:', subject, '->', to);
    return;
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: FROM, to, subject, html }),
    });
    if (!res.ok) {
      console.error('[email] send failed', subject, '->', to, await res.text());
    }
  } catch (err) {
    console.error('[email] send error', subject, '->', to, err);
  }
}

// Admins are a Firebase claim, not a table, so who hears about new work is
// config: ADMIN_NOTIFY_EMAILS, comma-separated. Unset = no admin emails.
export function notifyAdmins(subject: string, html: string): void {
  const list = (process.env.ADMIN_NOTIFY_EMAILS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length) console.warn('[email] ADMIN_NOTIFY_EMAILS not set, skipping:', subject);
  for (const to of list) sendEmail(to, subject, html);
}
