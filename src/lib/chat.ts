import { d1Query } from './d1';
import { sendEmail, notifyAdmins } from './email';
import { newMessageEmail, adminAlertEmail } from './emails/templates';

export function bearerToken(req: { headers: { get(name: string): string | null } }): string | null {
  const h = req.headers.get('authorization') ?? '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}

export async function verifyParticipant(uid: string, inquiryId: string): Promise<boolean> {
  const rows = await d1Query(
    `SELECT i.id FROM inquiries i
     LEFT JOIN listings l ON l.id = i.listing_id
     WHERE i.id = ? AND (i.student_id = ? OR l.landlord_id = ?)`,
    [inquiryId, uid, uid]
  );
  return rows.length > 0;
}

// Resolves the other participant in an inquiry. LEFT JOIN so support tickets
// (listing_id IS NULL) don't disqualify the query.
export async function resolveRecipient(
  uid: string,
  inquiryId: string
): Promise<{ type: string; recipientId: string | null } | null> {
  const [inquiry] = await d1Query<{ type: string; student_id: string; landlord_id: string | null }>(
    `SELECT i.type, i.student_id, l.landlord_id
     FROM inquiries i LEFT JOIN listings l ON l.id = i.listing_id
     WHERE i.id = ?`,
    [inquiryId]
  );
  if (!inquiry) return null;
  const recipientId = inquiry.student_id === uid ? inquiry.landlord_id : inquiry.student_id;
  return { type: inquiry.type, recipientId };
}

// True if either side has blocked the other via `users.preferences.blockedUsers`.
export async function isBlockedPair(uid: string, otherId: string): Promise<boolean> {
  const rows = await d1Query<{ id: string; preferences: string | null }>(
    'SELECT id, preferences FROM users WHERE id IN (?, ?)',
    [uid, otherId]
  );
  const myPrefs = rows.find(r => r.id === uid)?.preferences;
  const theirPrefs = rows.find(r => r.id === otherId)?.preferences;
  const myBlocked: string[] = myPrefs ? (JSON.parse(myPrefs).blockedUsers ?? []) : [];
  const theirBlocked: string[] = theirPrefs ? (JSON.parse(theirPrefs).blockedUsers ?? []) : [];
  return myBlocked.includes(otherId) || theirBlocked.includes(uid);
}

// Keeps the inbox sorted by latest activity and bumps the recipient's unread counter.
export async function bumpInquiryAndNotify(
  inquiryId: string,
  recipientId: string | null,
  now: number
): Promise<void> {
  await d1Query(`UPDATE inquiries SET updated_at = ? WHERE id = ?`, [now, inquiryId]);
  if (recipientId) {
    await d1Query(
      `INSERT INTO user_inbox_counts (user_id, unread) VALUES (?, 1)
       ON CONFLICT(user_id) DO UPDATE SET unread = unread + 1`,
      [recipientId]
    );
  }
}

const ADMIN_EMAIL_GAP_MS = 15 * 60 * 1000;

// Emails whoever should hear about a new chat message, without one email per
// message. A user gets one for the first message they haven't read yet in a
// conversation; reading it re-arms the email. With no recipient account (a
// CASA listing or a support ticket) the admins answer, and since they don't
// mark messages read, they get at most one per conversation every 15 minutes.
// Never throws: the message is already saved.
export async function emailNewMessage(
  inquiryId: string,
  senderId: string,
  recipientId: string | null,
  preview: string,
  now: number
): Promise<void> {
  try {
    const [ctx] = await d1Query<{ type: string; ticket_no: number | null; title: string | null; sender_name: string | null }>(
      `SELECT i.type, i.ticket_no, l.title, (SELECT name FROM users WHERE id = ?) AS sender_name
       FROM inquiries i LEFT JOIN listings l ON l.id = i.listing_id WHERE i.id = ?`,
      [senderId, inquiryId]
    );
    if (!ctx) return;
    const about = ctx.type === 'support' ? `support ticket #${ctx.ticket_no ?? ''}` : ctx.title ?? 'a listing';

    if (recipientId) {
      const [unread] = await d1Query<{ n: number }>(
        `SELECT COUNT(*) AS n FROM messages WHERE inquiry_id = ? AND sender_id <> ? AND read_at IS NULL`,
        [inquiryId, recipientId]
      );
      if (unread?.n !== 1) return;
      const [to] = await d1Query<{ email: string | null; name: string | null }>(
        'SELECT email, name FROM users WHERE id = ?', [recipientId]
      );
      if (!to?.email) return;
      const { subject, html } = newMessageEmail({ name: to.name, fromName: ctx.sender_name, about, preview });
      sendEmail(to.email, subject, html);
      return;
    }

    const recent = await d1Query(
      `SELECT id FROM messages WHERE inquiry_id = ? AND sender_id = ? AND created_at >= ? AND created_at < ? LIMIT 1`,
      [inquiryId, senderId, now - ADMIN_EMAIL_GAP_MS, now]
    );
    if (recent.length) return;
    const { subject, html } = adminAlertEmail({
      subject: `New message on ${about}`,
      body: `${ctx.sender_name ?? 'A user'}: ${preview.slice(0, 300)}`,
      path: `/messages?thread=${inquiryId}`,
    });
    notifyAdmins(subject, html);
  } catch (err) {
    console.error('[chat] new message email failed', inquiryId, err);
  }
}
