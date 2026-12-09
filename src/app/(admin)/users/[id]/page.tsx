import { notFound } from 'next/navigation'
import Link from 'next/link'
import { getUser, getDocsByUser, getListingsByHost, getMessagesByUser, getUserActivity, getLandlordApplicationForUser, getBookingsByUser } from '@/lib/data'
import { verifyUser, rejectUser, banUser, unbanUser, deleteUser, approveDoc, rejectDoc, approveLandlord, rejectLandlord } from '@/lib/actions'
import Avatar from '@/components/ui/Avatar'
import StatusBadge from '@/components/ui/StatusBadge'
import DeleteAccountModal from '@/components/ui/DeleteAccountModal'
import UserRowActions from '../UserRowActions'
import DocRowActions from '../../documents/DocRowActions'
import LandlordRowActions from '../../landlord-requests/LandlordRowActions'
import { LandlordAnswersFull } from '../../landlord-requests/LandlordAnswers'
import { userStatus, listingStatus, docStatus, landlordStatus, bookingStatus, thumbBg, OCC_LABEL } from '@/lib/utils'

const OCC_HEADING = { student: 'Studies', professional: 'Work', landlord: 'Renting out' } as const
const MGMT: Record<string, string> = { private: 'Private owner', agency: 'Agency', company: 'Company' }

function ProfileFacts({ title, rows }: { title: string; rows: [string, string | number | null][] }) {
  const shown = rows.filter(([, v]) => v != null && v !== '')
  return (
    <div style={{ borderTop: '1px solid #f1eef7', marginTop: 14, paddingTop: 14 }}>
      <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.04em', color: '#9a94a8', marginBottom: 10 }}>{title.toUpperCase()}</div>
      {shown.length === 0 && <div style={{ fontSize: 13, fontWeight: 600, color: '#b0aabf' }}>Not filled in.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '10px 18px' }}>
        {shown.map(([label, val]) => (
          <div key={label}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#9a94a8' }}>{label}</div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: '#1c1530' }}>{val}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default async function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await getUser(id)
  if (!user) notFound()

  const [docs, listings, userMessages, activity, landlord, bookings] = await Promise.all([
    getDocsByUser(id),
    getListingsByHost(id),
    getMessagesByUser(id),
    getUserActivity(id),
    getLandlordApplicationForUser(id),
    getBookingsByUser(id),
  ])
  const st = userStatus(user.status)
  const p = user.profile
  const h = p.housing
  const occRows: [string, string | number | null][] =
    p.occupation === 'landlord' ? [['Rents as', p.managementType && (MGMT[p.managementType] ?? p.managementType)], ['Properties', p.propertiesCount], ['Cities', p.propertyCities]]
    : p.occupation === 'professional' ? [['Job title', p.jobTitle]]
    : [['University', p.university], ['Program', p.program], ['Start year', p.startYear]]
  const housingRows: [string, string | number | null][] = h ? [
    ['City', h.city || null],
    ['Type of place', h.types?.join(', ') || null],
    ['Budget', h.minPrice != null || h.maxPrice != null ? `€${h.minPrice ?? 0} – €${h.maxPrice ?? '…'} / month` : null],
    ['Move-in', h.moveIn || null],
  ] : []
  const verify = verifyUser.bind(null, id)
  const reject = rejectUser.bind(null, id)
  const ban    = banUser.bind(null, id)
  const unban  = unbanUser.bind(null, id)

  return (
    <>
      {/* Breadcrumb */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 16, fontSize: 13, fontWeight: 700 }}>
        <Link href="/users" style={{ color: '#9a94a8', textDecoration: 'none' }}>‹ Users</Link>
        <span style={{ color: '#d8d3e0' }}>/</span>
        <span style={{ color: '#1c1530' }}>{user.name}</span>
      </div>

      {/* Header card */}
      <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', padding: '22px 26px', marginBottom: 18, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        {p.photoKey
          // eslint-disable-next-line @next/next/no-img-element -- authenticated R2 proxy
          ? <img src={`/api/admin-photo?key=${encodeURIComponent(p.photoKey)}`} alt="" width={56} height={56} style={{ borderRadius: '50%', objectFit: 'cover', flex: 'none' }} />
          : <Avatar name={user.name} size={56} fontSize={19} />}
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h2 style={{ fontFamily: 'var(--font-bricolage)', fontWeight: 800, fontSize: 22, margin: 0, letterSpacing: '-.02em' }}>{user.name}</h2>
            <StatusBadge label={st.label} bg={st.bg} color={st.color} />
            {p.occupation && <StatusBadge label={OCC_LABEL[p.occupation]} bg="#f3effe" color="#6d28d9" />}
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#9a94a8', marginTop: 4 }}>{user.email} · joined {user.joined}</div>
          {user.status === 'rejected' && user.verificationNote && (
            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#b91c1c', marginTop: 8, background: '#fdecec', borderRadius: 8, padding: '7px 11px' }}>
              Rejection note: {user.verificationNote}
            </div>
          )}
          {user.status === 'banned' && (
            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#b91c1c', marginTop: 8, background: '#fdecec', borderRadius: 8, padding: '7px 11px' }}>
              Ban reason: {user.banReason} · {user.banExpiresAt ? `expires ${user.banExpiresAt}` : 'permanent'}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 10, flex: 'none' }}>
          <UserRowActions status={user.status} verify={verify} reject={reject} ban={ban} unban={unban} size="md" />
          <DeleteAccountModal
            userName={user.name}
            userEmail={user.email}
            hasListings={listings.length > 0}
            action={deleteUser.bind(null, id)}
          />
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 18, alignItems: 'start' }}>
        {/* Left column */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Contact */}
          <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', padding: 20 }}>
            <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.04em', color: '#9a94a8', marginBottom: 12 }}>CONTACT</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13.5, fontWeight: 600, color: '#4a4654' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: '#9a94a8' }}>Email verified</span>
                <span style={{ textAlign: 'right', color: p.emailVerified ? '#1f8a5b' : '#b45309', fontWeight: 700 }}>
                  {p.emailVerified ? `Yes${p.emailVerifiedAt ? ` · ${p.emailVerifiedAt}` : ''}` : 'Not yet'}
                </span>
              </div>
              {[['Email', user.email], ['Phone', user.phone], ['Nationality', p.nationality ?? '—'], ['Lives in', p.residence ?? '—']].map(([label, val]) => (
                <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ color: '#9a94a8' }}>{label}</span>
                  <span style={{ textAlign: 'right' }}>{val}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Documents */}
          <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', padding: 20 }}>
            <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.04em', color: '#9a94a8', marginBottom: 14 }}>UPLOADED DOCUMENTS</div>
            {docs.length === 0 && <div style={{ fontSize: 13, fontWeight: 600, color: '#b0aabf' }}>No documents uploaded.</div>}
            {docs.map(doc => {
              const ds = docStatus(doc.status)
              const approve = approveDoc.bind(null, doc.id)
              const reject  = rejectDoc.bind(null, doc.id)
              return (
                <div key={doc.id}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '10px 0', borderBottom: '1px solid #f5f2fa' }}>
                    <span style={{ width: 38, height: 38, borderRadius: 9, background: '#f3effe', display: 'grid', placeItems: 'center', flex: 'none' }}>
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#6d28d9" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: '#1c1530' }}>{doc.type}</div>
                      <div style={{ fontSize: 11.5, fontWeight: 600, color: '#9a94a8' }}>{doc.uploaded}</div>
                    </div>
                    <StatusBadge label={ds.label} bg={ds.bg} color={ds.color} />
                  </div>
                  {doc.status === 'pending' && (
                    <div style={{ display: 'flex', gap: 8, padding: '8px 0 4px' }}>
                      <DocRowActions approve={approve} reject={reject} />
                    </div>
                  )}
                  {doc.status === 'rejected' && doc.rejectionReason && (
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#b91c1c', padding: '6px 0 4px' }}>Reason: {doc.rejectionReason}</div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Right column */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Landlord application (student app /list → apply form) */}
          {landlord && (landlord.status !== 'none' || landlord.submissions.length > 0) && (() => {
            const ls = landlordStatus(landlord.status)
            const [latest, ...earlier] = landlord.submissions
            return (
              <div style={{ background: '#fff', border: `1px solid ${landlord.status === 'pending' ? '#f3d68a' : '#ece8f3'}`, borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', overflow: 'hidden' }}>
                <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1eef7', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontFamily: 'var(--font-bricolage)', fontWeight: 700, fontSize: 15 }}>Landlord application</span>
                  <StatusBadge label={ls.label} bg={ls.bg} color={ls.color} />
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#9a94a8' }}>applied {landlord.applied}</span>
                  {(landlord.status === 'pending' || landlord.status === 'rejected') && (
                    <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
                      <LandlordRowActions approve={approveLandlord.bind(null, id)} reject={rejectLandlord.bind(null, id)} size="md" />
                    </span>
                  )}
                </div>
                <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {landlord.status === 'rejected' && landlord.note && (
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: '#b91c1c', background: '#fdecec', borderRadius: 8, padding: '7px 11px' }}>Rejection note: {landlord.note}</div>
                  )}
                  {latest
                    ? <LandlordAnswersFull a={latest} />
                    : <div style={{ fontSize: 13, fontWeight: 600, color: '#b0aabf' }}>Applied before the application form existed, so there are no answers.</div>}
                  {earlier.length > 0 && (
                    <details style={{ borderTop: '1px solid #f1eef7', paddingTop: 12 }}>
                      <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 700, color: '#6d28d9' }}>Earlier applications ({earlier.length})</summary>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
                        {earlier.map((a, i) => (
                          <div key={i} style={{ borderTop: i ? '1px solid #f5f2fa' : 'none', paddingTop: i ? 14 : 0 }}>
                            <LandlordAnswersFull a={a} />
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              </div>
            )
          })()}

          {/* Profile (student app /profile) */}
          <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', padding: 20 }}>
            <div style={{ fontFamily: 'var(--font-bricolage)', fontWeight: 700, fontSize: 15, marginBottom: 12 }}>About me</div>
            {p.about
              ? <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: '#4a4654', whiteSpace: 'pre-line' }}>{p.about}</p>
              : <div style={{ fontSize: 13, fontWeight: 600, color: '#b0aabf' }}>No intro written yet.</div>}
            {p.traits.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                {p.traits.map(t => <span key={t} style={{ fontSize: 12, fontWeight: 700, color: '#4a3d6b', background: '#f7f6fa', border: '1px solid #ece8f3', padding: '4px 10px', borderRadius: 999 }}>{t}</span>)}
              </div>
            )}
            {p.why && (
              <div style={{ marginTop: 12, fontSize: 12.5, fontWeight: 600, color: '#9a94a8' }}>Sign-up “Why UniStay?”: <span style={{ color: '#4a4654' }}>{p.why}</span></div>
            )}
            <ProfileFacts title={p.occupation ? OCC_HEADING[p.occupation] : 'Details'} rows={occRows} />
            {p.occupation !== 'landlord' && <ProfileFacts title="Looking for" rows={housingRows} />}
          </div>

          {/* Listings */}
          <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1eef7', fontFamily: 'var(--font-bricolage)', fontWeight: 700, fontSize: 15 }}>Listings by this user ({listings.length})</div>
            {listings.length === 0 && <div style={{ padding: 20, fontSize: 13, fontWeight: 600, color: '#b0aabf' }}>No listings yet.</div>}
            {listings.map(l => {
              const ls = listingStatus(l.status)
              return (
                <Link key={l.id} href={`/listings/${l.id}`} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderBottom: '1px solid #f5f2fa', textDecoration: 'none' }}>
                  <span style={{ width: 32, height: 32, borderRadius: 9, background: thumbBg(l.thumb), flex: 'none' }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: '#1c1530' }}>{l.title}</div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#9a94a8' }}>{l.location} · {l.price}</div>
                  </div>
                  <StatusBadge label={ls.label} bg={ls.bg} color={ls.color} />
                </Link>
              )
            })}
          </div>

          {/* Bookings: requests they sent, and requests on their listings */}
          <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1eef7', fontFamily: 'var(--font-bricolage)', fontWeight: 700, fontSize: 15 }}>Bookings ({bookings.length})</div>
            {bookings.length === 0 && <div style={{ padding: 20, fontSize: 13, fontWeight: 600, color: '#b0aabf' }}>No booking requests.</div>}
            {bookings.map(b => {
              const bs = bookingStatus(b)
              return (
                <Link key={b.id} href={`/messages?thread=${b.inquiryId}`} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderBottom: '1px solid #f5f2fa', textDecoration: 'none' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: '#1c1530' }}>{b.listingTitle}</div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#9a94a8' }}>
                      {b.studentId === id ? `Requested by them · host ${b.hostName}` : `From ${b.studentName}`} · {b.changed}
                    </div>
                  </div>
                  <StatusBadge label={bs.label} bg={bs.bg} color={bs.color} />
                </Link>
              )
            })}
          </div>

          {/* Messages */}
          <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1eef7', fontFamily: 'var(--font-bricolage)', fontWeight: 700, fontSize: 15 }}>Recent messages ({userMessages.length})</div>
            {userMessages.length === 0 && <div style={{ padding: 20, fontSize: 13, fontWeight: 600, color: '#b0aabf' }}>No messages yet.</div>}
            {userMessages.map(m => {
              const other = m.userA === user.name ? m.userB : m.userA
              return (
                <Link key={m.id} href={`/messages?thread=${m.inquiryId}`} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderBottom: '1px solid #f5f2fa', textDecoration: 'none' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#1c1530' }}>{other}</div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: '#9a94a8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.preview}</div>
                  </div>
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: '#b0aabf', flex: 'none' }}>{m.time}</span>
                </Link>
              )
            })}
          </div>

          {/* Activity */}
          <div style={{ background: '#fff', border: '1px solid #ece8f3', borderRadius: 18, boxShadow: '0 1px 3px rgba(34,18,68,.05)', padding: 20 }}>
            <div style={{ fontFamily: 'var(--font-bricolage)', fontWeight: 700, fontSize: 15, marginBottom: 14 }}>Activity</div>
            {activity.map((a, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0' }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: a.dot, flex: 'none' }} />
                <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: '#4a4654' }}>
                  {a.label}
                  {a.by && <span style={{ display: 'block', fontSize: 11.5, color: '#b0aabf' }}>by {a.by}</span>}
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#b0aabf' }}>{a.time}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}
