import { revalidateTag } from 'next/cache';
import { d1Query } from './d1';
import { bumpInquiryAndNotify } from './chat';
import { sendEmail } from './email';
import { bookingClosedEmail, bookingStatusEmail, type BookingClosedReason } from './emails/templates';

// Every booking state change lives here, so the chat, My listings, account
// deletion and the admin panel (via /api/internal/bookings) all behave the same.
//
//   pending ─Reserve room→ accepted (room held: hidden from search, other requests waitlisted)
//   accepted ─Confirm booking→ confirmed (listing rented, other requests closed)
//   pending/accepted → declined | cancelled (withdrawn, host/admin cancelled, listing gone)

const NOTE: Partial<Record<BookingClosedReason, string>> = {
  rented: 'This room has been rented, so your booking request was closed.',
  reserved: 'The host reserved this room for another student. You’re on the waitlist: your request stays open, and we’ll tell you if the room becomes available.',
  released: 'Good news: the room is available again. Your booking request is back with the host.',
  unavailable: 'This listing is no longer available, so your booking request was closed.',
};

type Applicant = { inquiry_id: string; student_id: string };

// A chat note in each student's own thread plus an email. The note comes from
// the host; CASA listings have no host account, so it comes from whoever acted
// (the admin standing in as host, or the student whose move caused it).
async function tellApplicants(listingId: string, rows: Applicant[], reason: BookingClosedReason, actorId: string, now: number) {
  if (!rows.length) return;
  const [listing] = await d1Query<{ title: string | null; landlord_id: string | null }>(
    'SELECT title, landlord_id FROM listings WHERE id = ?', [listingId]
  );
  for (const b of rows) {
    try {
      await d1Query(
        `INSERT INTO messages (id, inquiry_id, sender_id, body, msg_type, created_at)
         VALUES (?, ?, ?, ?, 'text', ?)`,
        [crypto.randomUUID(), b.inquiry_id, listing?.landlord_id ?? actorId, NOTE[reason] ?? '', now]
      );
      await bumpInquiryAndNotify(b.inquiry_id, b.student_id, now);
    } catch (err) {
      // The status change already happened; a missing note must not undo it. The email still goes out.
      console.error('[bookings] chat note failed', b.inquiry_id, err);
    }
    const [student] = await d1Query<{ email: string; name: string | null }>(
      'SELECT email, name FROM users WHERE id = ?', [b.student_id]
    );
    if (student?.email) {
      const { subject, html } = bookingClosedEmail({ name: student.name, listingTitle: listing?.title ?? 'the listing', reason });
      void sendEmail(student.email, subject, html);
    }
  }
}

// Room reserved for one student, or that reservation fell through: the other
// open requests stay pending (waitlisted while the hold lasts), so only notify.
export async function notifyWaitlist(listingId: string, exceptBookingId: string, reason: 'reserved' | 'released', actorId: string, now: number) {
  const rows = await d1Query<Applicant>(
    "SELECT inquiry_id, student_id FROM bookings WHERE listing_id = ? AND status = 'pending' AND id <> ?",
    [listingId, exceptBookingId]
  );
  await tellApplicants(listingId, rows, reason, actorId, now);
}

// Listing rented: the accepted booking becomes confirmed, every other open request is closed.
export async function closeBookingsOnRent(listingId: string, actorId: string, now: number) {
  await d1Query(
    "UPDATE bookings SET status = 'confirmed', room_held = 0, updated_at = ? WHERE listing_id = ? AND status = 'accepted'",
    [now, listingId]
  );
  const closed = await d1Query<Applicant>(
    `UPDATE bookings SET status = 'declined', updated_at = ?
     WHERE listing_id = ? AND status = 'pending' RETURNING inquiry_id, student_id`,
    [now, listingId]
  );
  await tellApplicants(listingId, closed, 'rented', actorId, now);
}

// Listing taken off the market (archived, rejected, deleted, host banned):
// every open request on it is closed, held or not.
export async function closeBookingsForListing(listingId: string, actorId: string, now: number) {
  const closed = await d1Query<Applicant>(
    `UPDATE bookings SET status = 'cancelled', room_held = 0, updated_at = ?
     WHERE listing_id = ? AND status IN ('pending', 'accepted') RETURNING inquiry_id, student_id`,
    [now, listingId]
  );
  await tellApplicants(listingId, closed, 'unavailable', actorId, now);
  if (closed.length) revalidateTag('listings', { expire: 0 });
}

// A user leaves (account deleted) or is banned: their own open requests are
// cancelled, a room they held goes back to the waitlist, and open requests on
// their listings are closed.
export async function releaseUserBookings(userId: string, actorId: string, now: number) {
  const mine = await d1Query<{ id: string; listing_id: string; status: string }>(
    "SELECT id, listing_id, status FROM bookings WHERE student_id = ? AND status IN ('pending', 'accepted')", [userId]
  );
  if (mine.length) {
    await d1Query(
      `UPDATE bookings SET status = 'cancelled', room_held = 0, updated_at = ?
       WHERE student_id = ? AND status IN ('pending', 'accepted')`,
      [now, userId]
    );
  }
  for (const b of mine) {
    if (b.status === 'accepted') await notifyWaitlist(b.listing_id, b.id, 'released', actorId, now);
  }
  const listings = await d1Query<{ id: string }>('SELECT id FROM listings WHERE landlord_id = ?', [userId]);
  for (const l of listings) await closeBookingsForListing(l.id, actorId, now);
  if (mine.some(b => b.status === 'accepted')) revalidateTag('listings', { expire: 0 });
}

// Booking moves: target status → statuses it may come from. The student sent
// the card; the host (or the admin standing in for CASA / overriding) answers it.
const HOST_MOVES: Record<string, string[]> = {
  accepted: ['pending'],
  declined: ['pending'],
  confirmed: ['accepted'],
  cancelled: ['accepted'], // release the room
};
const STUDENT_MOVES: Record<string, string[]> = {
  cancelled: ['pending', 'accepted'], // withdraw
};

export type MoveResult =
  | { ok: true; metadata: string; confirmation: { id: string; created_at: number; body: string } }
  | { ok: false; error: string; code: number };

// One booking moves to a new status: the row, the card snapshot, a line in the
// chat, the other applicants, search, and an email to whoever didn't act.
// `note` replaces the chat line (the admin's reason when they release a room).
export async function moveBooking(opts: {
  bookingId: string; status: string; actorId: string; asStudent: boolean; note?: string;
}): Promise<MoveResult> {
  const { bookingId, status, actorId, asStudent } = opts;
  const from = (asStudent ? STUDENT_MOVES : HOST_MOVES)[status];
  if (!from) return { ok: false, error: 'That action is not allowed on this booking.', code: 400 };

  const [before] = await d1Query<{ status: string; listing_id: string; inquiry_id: string; student_id: string }>(
    'SELECT status, listing_id, inquiry_id, student_id FROM bookings WHERE id = ?', [bookingId]
  );
  if (!before) return { ok: false, error: 'Booking not found.', code: 404 };

  const now = Date.now();
  const roomHeld = status === 'accepted' ? 1 : 0;
  let updated: { id: string }[];
  try {
    updated = await d1Query<{ id: string }>(
      `UPDATE bookings SET status = ?, room_held = ?, updated_at = ?
       WHERE id = ? AND status IN (${from.map(() => '?').join(',')}) RETURNING id`,
      [status, roomHeld, now, bookingId, ...from]
    );
  } catch (err) {
    if (String(err).includes('UNIQUE')) {
      return { ok: false, error: 'This room is already reserved for another student. Cancel that booking first.', code: 409 };
    }
    throw err;
  }
  if (!updated.length) return { ok: false, error: 'This booking has already changed. Refresh to see its status.', code: 409 };

  const [card] = await d1Query<{ metadata: string | null }>('SELECT metadata FROM messages WHERE id = ?', [bookingId]);
  const metadata = JSON.stringify({ ...(card?.metadata ? JSON.parse(card.metadata) : {}), status, room_held: roomHeld });
  await d1Query('UPDATE messages SET metadata = ? WHERE id = ?', [metadata, bookingId]);

  const [listing] = await d1Query<{ title: string | null; landlord_id: string | null }>(
    'SELECT title, landlord_id FROM listings WHERE id = ?', [before.listing_id]
  );
  const people = await d1Query<{ id: string; email: string; name: string | null }>(
    'SELECT id, email, name FROM users WHERE id IN (?, ?)', [before.student_id, listing?.landlord_id ?? before.student_id]
  );
  const student = people.find(p => p.id === before.student_id);
  const host = listing?.landlord_id ? people.find(p => p.id === listing.landlord_id) : undefined;
  const firstName = student?.name?.trim().split(' ')[0] ?? '';

  if (status === 'accepted') {
    await notifyWaitlist(before.listing_id, bookingId, 'reserved', actorId, now);
  } else if (status === 'cancelled' && before.status === 'accepted') {
    await notifyWaitlist(before.listing_id, bookingId, 'released', actorId, now);
  } else if (status === 'confirmed') {
    await d1Query("UPDATE listings SET status = 'rented', updated_at = ? WHERE id = ? AND status = 'published'", [now, before.listing_id]);
    await closeBookingsOnRent(before.listing_id, actorId, now);
  }
  // Search is cached; a hold placed or released, or a room rented, must show up there right away.
  if (status !== 'declined') revalidateTag('listings', { expire: 0 });

  const body = opts.note
    ?? (status === 'accepted' ? `Room reserved${firstName ? ` for ${firstName}` : ''} · awaiting contract`
      : status === 'confirmed' ? 'Booking confirmed ✓ · room marked as rented'
      : status === 'declined' ? 'Booking request declined'
      : asStudent ? 'Booking request withdrawn'
      : 'Booking cancelled by the host — the room is available again');
  const confirmation = { id: crypto.randomUUID(), created_at: now, body };
  await d1Query(
    `INSERT INTO messages (id, inquiry_id, sender_id, body, msg_type, created_at)
     VALUES (?, ?, ?, ?, 'text', ?)`,
    [confirmation.id, before.inquiry_id, actorId, body, now]
  );

  // Notify and email whoever didn't act: the host on a withdraw, otherwise the student.
  // An admin override (note) also lands in the host's inbox: the line in the chat says why.
  const recipient = asStudent ? host : student;
  await bumpInquiryAndNotify(before.inquiry_id, asStudent ? (listing?.landlord_id ?? null) : before.student_id, now);
  if (opts.note && listing?.landlord_id) await bumpInquiryAndNotify(before.inquiry_id, listing.landlord_id, now);
  if (recipient?.email) {
    const listingTitle = listing?.title ?? 'the listing';
    const { subject, html } = status === 'cancelled'
      ? bookingClosedEmail({
          name: recipient.name, otherName: asStudent ? student?.name : opts.note ? 'UniStay support' : host?.name, listingTitle,
          reason: asStudent ? 'withdrawn' : 'host_cancelled',
        })
      : bookingStatusEmail({ studentName: recipient.name, listingTitle, status: status as 'accepted' | 'declined' | 'confirmed' });
    void sendEmail(recipient.email, subject, html);
  }

  return { ok: true, metadata, confirmation };
}
