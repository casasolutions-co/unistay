import { d1Query } from './d1';
import { bumpInquiryAndNotify } from './chat';
import { sendEmail } from './email';
import { bookingClosedEmail, type BookingClosedReason } from './emails/templates';

const NOTE: Record<BookingClosedReason, string> = {
  rented: 'This room has been rented, so your booking request was closed.',
  reserved: 'The host reserved this room for another student. You’re on the waitlist: your request stays open, and we’ll tell you if the room becomes available.',
  released: 'Good news: the room is available again. Your booking request is back with the host.',
  withdrawn: '', host_cancelled: '', // not sent to other applicants
};

// Tells every other student with an open (pending) request on this listing what
// happened: a chat note in their own thread, from the host, plus an email.
async function tellOtherApplicants(
  listingId: string,
  rows: { inquiry_id: string; student_id: string }[],
  reason: BookingClosedReason,
  now: number,
) {
  if (!rows.length) return;
  const [listing] = await d1Query<{ title: string | null; landlord_id: string }>(
    'SELECT title, landlord_id FROM listings WHERE id = ?', [listingId]
  );
  if (!listing) return;
  for (const b of rows) {
    await d1Query(
      `INSERT INTO messages (id, inquiry_id, sender_id, body, msg_type, created_at)
       VALUES (?, ?, ?, ?, 'text', ?)`,
      [crypto.randomUUID(), b.inquiry_id, listing.landlord_id, NOTE[reason], now]
    );
    await bumpInquiryAndNotify(b.inquiry_id, b.student_id, now);
    const [student] = await d1Query<{ email: string; name: string | null }>(
      'SELECT email, name FROM users WHERE id = ?', [b.student_id]
    );
    if (student?.email) {
      const { subject, html } = bookingClosedEmail({ name: student.name, listingTitle: listing.title ?? 'the listing', reason });
      void sendEmail(student.email, subject, html);
    }
  }
}

// Room reserved for one student, or that reservation fell through: the other
// open requests stay pending (waitlisted while the hold lasts), so only notify.
export async function notifyWaitlist(listingId: string, exceptBookingId: string, reason: 'reserved' | 'released', now: number) {
  const rows = await d1Query<{ inquiry_id: string; student_id: string }>(
    "SELECT inquiry_id, student_id FROM bookings WHERE listing_id = ? AND status = 'pending' AND id <> ?",
    [listingId, exceptBookingId]
  );
  await tellOtherApplicants(listingId, rows, reason, now);
}

// Listing rented: the accepted booking becomes confirmed, every other open
// request is closed.
export async function closeBookingsOnRent(listingId: string, now: number) {
  await d1Query(
    "UPDATE bookings SET status = 'confirmed', room_held = 0, updated_at = ? WHERE listing_id = ? AND status = 'accepted'",
    [now, listingId]
  );
  const closed = await d1Query<{ inquiry_id: string; student_id: string }>(
    `UPDATE bookings SET status = 'declined', updated_at = ?
     WHERE listing_id = ? AND status = 'pending' RETURNING inquiry_id, student_id`,
    [now, listingId]
  );
  await tellOtherApplicants(listingId, closed, 'rented', now);
}
