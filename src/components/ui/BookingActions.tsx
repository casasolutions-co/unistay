'use client'

import { useState, useTransition } from 'react'
import { TriggerBtn } from './ActionBtn'
import ReasonModal from './ReasonModal'
import { answerBookingAsHost, releaseHold } from '@/lib/actions'
import type { Booking } from '@/lib/types'

type HostMove = 'accepted' | 'declined' | 'confirmed' | 'cancelled'

// What the admin can do with one booking. CASA (no host account): the admin is
// the host and gets the host's buttons. Any reserved room: Release room, for a
// host who went quiet. Shared by /bookings and the booking cards in /messages.
export default function BookingActions({ booking, size = 'sm' }: { booking: Booking; size?: 'sm' | 'md' }) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const run = (fn: () => Promise<string | null>) => () => {
    setError(null)
    startTransition(async () => setError(await fn()))
  }
  const host = (status: HostMove, label: string, variant: 'primary' | 'danger' | 'ghost') => (
    <TriggerBtn key={status} label={pending ? '…' : label} variant={variant} size={size}
      onClick={pending ? () => {} : run(() => answerBookingAsHost(booking.id, status))} />
  )

  const buttons: React.ReactNode[] = []
  if (booking.adminHosted && booking.status === 'pending' && !booking.waitlisted) {
    buttons.push(host('declined', 'Decline', 'danger'), host('accepted', 'Reserve room', 'primary'))
  } else if (booking.adminHosted && booking.status === 'pending') {
    buttons.push(host('declined', 'Decline', 'danger'))
  } else if (booking.adminHosted && booking.status === 'accepted') {
    buttons.push(host('cancelled', 'Cancel booking', 'danger'), host('confirmed', 'Confirm booking', 'primary'))
  } else if (booking.status === 'accepted') {
    buttons.push(
      <ReasonModal
        key="release"
        trigger={open => <TriggerBtn onClick={open} label="Release room" size={size} variant="danger" />}
        title="Release this reservation"
        description={`Cancels ${booking.studentName}'s reservation. The room shows in search again and students on the waitlist are told. Your reason is posted in their chat.`}
        confirmLabel="Release room"
        placeholder="e.g. Host hasn't responded in 3 weeks"
        onSubmit={async reason => {
          const err = await releaseHold(booking.id, reason)
          setError(err)
        }}
      />
    )
  }
  if (!buttons.length) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
      <div style={{ display: 'flex', gap: 7, justifyContent: 'flex-end', flexWrap: 'wrap', opacity: pending ? 0.6 : 1 }}>{buttons}</div>
      {error && <div role="alert" style={{ fontSize: 12, fontWeight: 600, color: '#b91c1c', maxWidth: 320, textAlign: 'right' }}>{error}</div>}
    </div>
  )
}
