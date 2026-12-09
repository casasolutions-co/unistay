// Tells the student app (app.casasolutions.co) to drop its cached search results, so
// admin listing changes show up immediately instead of after its 5-minute cache.
// Best-effort: a failure only delays visibility, it never blocks the admin action.
// Needs USER_APP_URL (defaults to prod) and INTERNAL_REVALIDATE_SECRET (same value as
// the student app's) in this site's environment.
export async function refreshUserAppListings() {
  const secret = process.env.INTERNAL_REVALIDATE_SECRET
  if (!secret) {
    console.warn('[userApp] INTERNAL_REVALIDATE_SECRET not set — student app will update within 5 min')
    return
  }
  const base = process.env.USER_APP_URL ?? 'https://app.casasolutions.co'
  try {
    const res = await fetch(`${base}/api/internal/revalidate-listings`, {
      method: 'POST',
      headers: { 'x-internal-secret': secret },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) console.error('[userApp] revalidate failed', res.status)
  } catch (err) {
    console.error('[userApp] revalidate failed', err)
  }
}

// Exact coordinates for a listing address, via the student app's /api/places (Mapbox,
// Germany only — the same lookup as the form's address suggestions). Only trusts a hit in
// the same postcode, so a typo can't drop the pin in another city. null = not found:
// the listing then shows at the city centre until the student app's backfill finds it.
export async function geocodeListingAddress(street: string, postcode: string, city: string): Promise<{ lat: number; lng: number } | null> {
  const base = process.env.USER_APP_URL ?? 'https://app.casasolutions.co'
  const q = `${street}, ${postcode} ${city}`
  try {
    const res = await fetch(`${base}/api/places?${new URLSearchParams({ q, mode: 'address' })}`, {
      signal: AbortSignal.timeout(5000), cache: 'no-store',
    })
    if (!res.ok) return null
    const places = await res.json() as { kind: string; postcode: string; lat: number; lng: number }[]
    const hit = places.find(p => p.kind === 'address' && p.postcode === postcode)
      ?? places.find(p => p.postcode === postcode)
    return hit ? { lat: hit.lat, lng: hit.lng } : null
  } catch {
    return null
  }
}

// Booking changes go through the student app's /api/internal/bookings, so the
// rules (who gets waitlisted, chat notes, emails, search refresh) live in one
// place: new_unistay src/lib/bookings.ts. Unlike the refresh above this is not
// best-effort: returns an error message for the admin, or null on success.
export type UserAppBookingCall =
  | { action: 'move'; bookingId: string; status: string; actorId: string; note?: string }
  | { action: 'release_user'; userId: string; actorId: string }
  | { action: 'close_listing'; listingId: string; actorId: string }

export async function userAppBookings(body: UserAppBookingCall): Promise<string | null> {
  const secret = process.env.INTERNAL_REVALIDATE_SECRET
  if (!secret) return 'INTERNAL_REVALIDATE_SECRET is not set, so the admin panel can’t reach the student app.'
  const base = process.env.USER_APP_URL ?? 'https://app.casasolutions.co'
  try {
    const res = await fetch(`${base}/api/internal/bookings`, {
      method: 'POST',
      headers: { 'x-internal-secret': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(25000), // emails + notes to every other applicant
    })
    if (res.ok) return null
    const json = await res.json().catch(() => null) as { error?: string } | null
    return json?.error ?? `The student app answered ${res.status}.`
  } catch (err) {
    console.error('[userApp] bookings call failed', body.action, err)
    return 'Couldn’t reach the student app in time. Refresh to see whether it went through.'
  }
}
