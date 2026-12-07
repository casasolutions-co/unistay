import { NextRequest, NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/session'

// Address autocomplete for the CASA listing form. Forwards to the student app's
// /api/places (Mapbox, Germany only) so the provider and its token live in one place.
export async function GET(req: NextRequest) {
  if (!(await getAdminSession())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const sp = req.nextUrl.searchParams
  const params = new URLSearchParams({ q: sp.get('q') ?? '', mode: sp.get('mode') ?? 'address' })
  const base = process.env.USER_APP_URL ?? 'https://app.casasolutions.co'
  try {
    const res = await fetch(`${base}/api/places?${params}`, { signal: AbortSignal.timeout(5000), cache: 'no-store' })
    return NextResponse.json(res.ok ? await res.json() : [])
  } catch {
    return NextResponse.json([])
  }
}
