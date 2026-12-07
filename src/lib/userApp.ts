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
