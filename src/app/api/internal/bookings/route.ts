import { NextRequest, NextResponse } from 'next/server'
import { moveBooking, releaseUserBookings, closeBookingsForListing } from '@/lib/bookings'

// POST /api/internal/bookings — the admin panel's door into the booking rules in
// src/lib/bookings.ts, so a hold released or a request closed from admin tells
// the same people, sends the same emails and refreshes search the same way.
// Same shared secret as /api/internal/revalidate-listings.
//
//   { action: 'move', bookingId, status, actorId, note? }  admin as host (CASA) or releasing a stuck hold
//   { action: 'release_user', userId, actorId }            user banned or deleted
//   { action: 'close_listing', listingId, actorId }        listing archived, rejected or deleted
export async function POST(req: NextRequest) {
  const secret = req.headers.get('x-internal-secret')
  if (!secret || secret !== process.env.INTERNAL_REVALIDATE_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const body = await req.json().catch(() => null)
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const actorId = str(body?.actorId)
  if (!actorId) return NextResponse.json({ error: 'actorId required' }, { status: 400 })

  if (body.action === 'move') {
    const bookingId = str(body.bookingId), status = str(body.status)
    if (!bookingId || !status) return NextResponse.json({ error: 'bookingId and status required' }, { status: 400 })
    const result = await moveBooking({
      bookingId, status, actorId, asStudent: false,
      note: str(body.note)?.slice(0, 500) ?? undefined,
    })
    return result.ok
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: result.error }, { status: result.code })
  }
  if (body.action === 'release_user') {
    const userId = str(body.userId)
    if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 })
    await releaseUserBookings(userId, actorId, Date.now())
    return NextResponse.json({ ok: true })
  }
  if (body.action === 'close_listing') {
    const listingId = str(body.listingId)
    if (!listingId) return NextResponse.json({ error: 'listingId required' }, { status: 400 })
    await closeBookingsForListing(listingId, actorId, Date.now())
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
