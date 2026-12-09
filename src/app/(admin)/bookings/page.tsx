import { Suspense } from 'react'
import Link from 'next/link'
import { getBookings, STALE_HOLD_DAYS } from '@/lib/data'
import StatusBadge from '@/components/ui/StatusBadge'
import FilterPills from '@/components/ui/FilterPills'
import SearchInput from '@/components/ui/SearchInput'
import BookingActions from '@/components/ui/BookingActions'
import { bookingStatus } from '@/lib/utils'

const FILTER_PILLS = [
  { label: 'Needs you',     value: 'attention', href: '/bookings' },
  { label: 'Open',          value: 'open',      href: '/bookings?filter=open' },
  { label: 'Reserved',      value: 'reserved',  href: '/bookings?filter=reserved' },
  { label: `Reserved ${STALE_HOLD_DAYS}+ days`, value: 'stale', href: '/bookings?filter=stale' },
  { label: 'CASA',          value: 'casa',      href: '/bookings?filter=casa' },
  { label: 'Closed',        value: 'closed',    href: '/bookings?filter=closed' },
  { label: 'All',           value: 'all',       href: '/bookings?filter=all' },
]

const EMPTY: Record<string, string> = {
  attention: 'Nothing needs you: no CASA requests waiting and no stale reservations.',
}

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string }>
}) {
  const { filter = 'attention', q = '' } = await searchParams
  const bookings = await getBookings({ filter, q })

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 18, gap: 16 }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-bricolage)', fontWeight: 800, fontSize: 27, letterSpacing: '-.02em', margin: '0 0 4px' }}>Bookings</h1>
          <p style={{ fontSize: 14, fontWeight: 600, color: '#6b6675', margin: 0, maxWidth: 640 }}>
            Answer requests for CASA rooms (you&apos;re the host), and release rooms that have been reserved for {STALE_HOLD_DAYS}+ days
            without a confirmed booking. A reserved room is hidden from search until it&apos;s confirmed or released.
          </p>
        </div>
        <Suspense>
          <SearchInput placeholder="Search listing, student or host…" defaultValue={q} />
        </Suspense>
      </div>

      <FilterPills pills={FILTER_PILLS} current={filter} />

      <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 920, borderCollapse: 'collapse', fontSize: 13.5 }}>
          <thead>
            <tr style={{ background: '#fbfafd' }}>
              {['LISTING', 'STUDENT', 'HOST', 'STAY', 'STATUS', 'ACTIONS'].map((h, i) => (
                <th key={h} style={{ textAlign: i === 5 ? 'right' : 'left', padding: i === 0 || i === 5 ? '13px 20px' : '13px 16px', fontSize: 11.5, fontWeight: 800, letterSpacing: '.04em', color: '#9a94a8', borderBottom: '1px solid #f1eef7' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bookings.map(b => {
              const st = bookingStatus(b)
              return (
                <tr key={b.id} style={{ borderBottom: '1px solid #f5f2fa', verticalAlign: 'top' }}>
                  <td style={{ padding: '13px 20px' }}>
                    <Link href={`/listings/${b.listingId}`} style={{ fontWeight: 700, color: '#1c1530', textDecoration: 'none' }}>{b.listingTitle}</Link>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#9a94a8' }}>
                      {b.listingCity ?? ''}{b.othersWaiting > 0 && ` · ${b.othersWaiting} other request${b.othersWaiting === 1 ? '' : 's'} open`}
                    </div>
                  </td>
                  <td style={{ padding: '13px 16px' }}>
                    <Link href={`/users/${b.studentId}`} style={{ fontWeight: 700, color: '#1c1530', textDecoration: 'none' }}>{b.studentName}</Link>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#9a94a8' }}>
                      <Link href={`/messages?thread=${b.inquiryId}`} style={{ color: '#6d28d9', textDecoration: 'none' }}>Open chat</Link> · requested {b.requested}
                    </div>
                  </td>
                  <td style={{ padding: '13px 16px', color: '#4a4654', fontWeight: 600 }}>{b.hostName}</td>
                  <td style={{ padding: '13px 16px', color: '#4a4654', fontWeight: 600 }}>
                    {b.moveIn ?? '—'}{b.moveOut ? ` → ${b.moveOut}` : ''}
                    <div style={{ fontSize: 12, color: '#9a94a8' }}>
                      {b.price != null ? `€${b.price}/mo` : ''}{b.deposit != null ? ` · deposit €${b.deposit}` : ''}
                    </div>
                  </td>
                  <td style={{ padding: '13px 16px' }}>
                    <StatusBadge label={st.label} bg={st.bg} color={st.color} />
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#9a94a8', marginTop: 5 }}>
                      {b.reservedDays !== null ? `reserved ${b.reservedDays} day${b.reservedDays === 1 ? '' : 's'} ago` : `changed ${b.changed}`}
                    </div>
                  </td>
                  <td style={{ padding: '13px 20px', textAlign: 'right' }}>
                    <BookingActions booking={b} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {bookings.length === 0 && (
          <div style={{ padding: 40, textAlign: 'center', color: '#9a94a8', fontWeight: 600, fontSize: 14 }}>
            {EMPTY[filter] ?? 'No bookings match this view.'}
          </div>
        )}
      </div>
    </>
  )
}
