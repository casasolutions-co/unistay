import { d1All, d1First, d1Run, nowSeconds, relativeTime, toMs } from './d1'
import type { User, UserProfile, Listing, Message, MessageThread, ThreadMessage, Document, Report, AppSetting, AuditLogEntry, DashboardCounts, Faq, FaqCategory, LandlordApplication, LandlordAnswers, LandlordStatus, Booking, BookingStatus } from './types'
import { findStaticListing } from './staticListings'
import { deletePhoto } from './r2'
import { refreshUserAppListings } from './userApp'

function inClause(n: number): string {
  return Array.from({ length: n }, () => '?').join(',')
}

// ─── Row shapes (snake_case, as stored in D1) ─────────────────────────────────

interface UserRow {
  id: string
  name: string | null
  email: string
  phone: string | null
  university: string | null
  verification_status: string
  verification_note: string | null
  banned_at: number | null
  ban_reason: string | null
  ban_expires_at: number | null
  created_at: number | null
  // Profile (student app /profile + signup). Optional: older rows / pre-migration DBs.
  role?: string | null
  occupation?: string | null
  email_verified?: number | null
  email_verified_at?: number | null
  nationality?: string | null
  residence_country?: string | null
  residence_city?: string | null
  program?: string | null
  start_year?: string | null
  job_title?: string | null
  management_type?: string | null
  properties_count?: number | null
  property_cities?: string | null
  why?: string | null
  photo_key?: string | null
  traits?: string | null
  about?: string | null
  preferences?: string | null
}

interface ListingRow {
  id: string
  title: string
  landlord_id: string
  host: string | null
  city: string | null
  cold_rent: number | null
  status: string
  rejection_reason: string | null
  created_at: number | null
  description: string | null
  ptype: string | null
  bedrooms: number | null
  bathrooms: number | null
  size_sqm: number | null
  utilities: number | null
  deposit: number | null
  admin_fee?: number | null
  source?: string | null
}

interface MessageRow {
  id: string
  inquiry_id: string
  body: string
  created_at: number | null
  deleted_at: number | null
  listing_title: string | null
  student_name: string | null
  landlord_name: string | null
}

interface DocRow {
  id: string
  user_id: string
  user_name: string | null
  doc_type: string
  display_name?: string | null // the student's own name for an 'Other document'
  status: string
  rejection_reason: string | null
  created_at: number | null
  r2_key: string | null
  content_type?: string | null
}

interface ReportRow {
  id: string
  target_type: string
  target_id: string
  reason: string
  status: string
  created_at: number | null
  resolved_at: number | null
  resolution_note: string | null
}

// ─── Mappers ───────────────────────────────────────────────────────────────────

function thumbFor(id: string): number {
  let sum = 0
  for (let i = 0; i < id.length; i++) sum += id.charCodeAt(i)
  return sum % 3
}

function mapUser(r: UserRow): User {
  return {
    id: r.id,
    name: r.name ?? '(no name)',
    email: r.email,
    phone: r.phone ?? '—',
    joined: relativeTime(r.created_at),
    status: r.banned_at ? 'banned' : (r.verification_status as User['status']),
    verificationNote: r.verification_note,
    bannedAt: r.banned_at ? relativeTime(r.banned_at) : null,
    banReason: r.ban_reason,
    banExpiresAt: r.ban_expires_at ? new Date(r.ban_expires_at * 1000).toISOString() : null,
    profile: mapProfile(r),
  }
}

function parseJson<T>(json: string | null | undefined, fallback: T): T {
  try { return json ? JSON.parse(json) as T : fallback } catch { return fallback }
}

function mapProfile(r: UserRow): UserProfile {
  const occ = r.occupation === 'student' || r.occupation === 'professional' || r.occupation === 'landlord' ? r.occupation : null
  const traits = parseJson<unknown>(r.traits, [])
  return {
    occupation: occ ?? (r.role === 'landlord' ? 'landlord' : r.job_title ? 'professional' : r.role ? 'student' : null),
    emailVerified: !!r.email_verified,
    emailVerifiedAt: r.email_verified_at ? relativeTime(r.email_verified_at) : null,
    nationality: r.nationality ?? null,
    residence: [r.residence_city, r.residence_country].filter(Boolean).join(', ') || null,
    university: r.university,
    program: r.program ?? null,
    startYear: r.start_year ?? null,
    jobTitle: r.job_title ?? null,
    managementType: r.management_type ?? null,
    propertiesCount: r.properties_count ?? null,
    propertyCities: r.property_cities ?? null,
    why: r.why ?? null,
    photoKey: r.photo_key ?? null,
    traits: Array.isArray(traits) ? traits.filter((t): t is string => typeof t === 'string') : [],
    about: r.about ?? null,
    housing: parseJson<{ housing?: UserProfile['housing'] }>(r.preferences, {}).housing ?? null,
  }
}

function mapListing(r: ListingRow, amenities?: string[], photoKeys?: string[]): Listing {
  return {
    id: r.id,
    title: r.title,
    hostId: r.landlord_id,
    host: r.host ?? '(unknown host)',
    location: r.city ?? '—',
    price: r.cold_rent != null ? `€${r.cold_rent}/mo` : '—',
    submitted: relativeTime(r.created_at),
    status: r.status as Listing['status'],
    rejectionReason: r.rejection_reason,
    thumb: thumbFor(r.id),
    description: r.description,
    ptype: r.ptype,
    bedrooms: r.bedrooms,
    bathrooms: r.bathrooms,
    sizeSqm: r.size_sqm,
    coldRent: r.cold_rent,
    utilities: r.utilities,
    deposit: r.deposit,
    adminFee: r.admin_fee ?? null,
    amenities,
    photoKeys,
    source: r.source === 'casa' ? 'casa' : 'private',
  }
}

function mapMessage(r: MessageRow): Message {
  return {
    id: r.id,
    inquiryId: r.inquiry_id,
    userA: r.student_name ?? '(unknown student)',
    userB: r.landlord_name ?? '(unknown landlord)',
    listing: r.listing_title,
    preview: r.deleted_at ? '[message removed by moderator]' : r.body,
    time: relativeTime(r.created_at),
    deletedAt: r.deleted_at ? relativeTime(r.deleted_at) : null,
  }
}

function mapDoc(r: DocRow): Document {
  return {
    id: r.id,
    userId: r.user_id,
    user: r.user_name ?? '(unknown user)',
    type: r.display_name || r.doc_type,
    uploaded: relativeTime(r.created_at),
    status: r.status as Document['status'],
    rejectionReason: r.rejection_reason,
    r2Key: r.r2_key,
    contentType: r.content_type ?? null,
  }
}

async function reportSummary(targetType: string, targetId: string): Promise<string> {
  if (targetType === 'message') {
    const row = await d1First<MessageRow>(
      `SELECT m.id as id, i.student_id, m.body, m.created_at, m.deleted_at,
              l.title as listing_title, su.name as student_name, lu.name as landlord_name
       FROM messages m
       JOIN inquiries i ON i.id = m.inquiry_id
       JOIN listings l ON l.id = i.listing_id
       JOIN users su ON su.id = i.student_id
       LEFT JOIN users lu ON lu.id = l.landlord_id
       WHERE m.id = ?`,
      [targetId]
    )
    return row ? `${row.student_name ?? '(unknown)'} ↔ ${row.landlord_name ?? '(unknown)'}` : targetId
  }
  if (targetType === 'listing') {
    const row = await d1First<{ title: string }>(`SELECT title FROM listings WHERE id = ?`, [targetId])
    return row?.title ?? targetId
  }
  if (targetType === 'user') {
    const row = await d1First<{ name: string | null }>(`SELECT name FROM users WHERE id = ?`, [targetId])
    return row?.name ?? targetId
  }
  if (targetType === 'booking') {
    const row = await d1First<{ title: string | null; name: string | null }>(
      `SELECT l.title, u.name FROM bookings b LEFT JOIN listings l ON l.id = b.listing_id LEFT JOIN users u ON u.id = b.student_id WHERE b.id = ?`,
      [targetId]
    )
    return row ? `${row.name ?? '(deleted student)'} · ${row.title ?? 'listing'}` : targetId
  }
  if (targetType === 'verification_doc') {
    const row = await d1First<{ name: string | null }>(
      `SELECT u.name FROM user_documents v JOIN users u ON u.id = v.user_id WHERE v.id = ?`,
      [targetId]
    )
    return row?.name ?? targetId
  }
  return targetId
}

async function reportHref(targetType: string, targetId: string): Promise<string> {
  if (targetType === 'message') {
    const row = await d1First<{ inquiry_id: string }>(`SELECT inquiry_id FROM messages WHERE id = ?`, [targetId])
    return row ? `/messages?thread=${row.inquiry_id}` : '/messages'
  }
  if (targetType === 'inquiry') return `/messages?thread=${targetId}`
  if (targetType === 'listing') return `/listings/${targetId}`
  if (targetType === 'user') return `/users/${targetId}`
  if (targetType === 'verification_doc') {
    const row = await d1First<{ user_id: string }>(`SELECT user_id FROM user_documents WHERE id = ?`, [targetId])
    return row ? `/users/${row.user_id}` : '/documents'
  }
  if (targetType === 'booking') {
    const row = await d1First<{ inquiry_id: string }>(`SELECT inquiry_id FROM bookings WHERE id = ?`, [targetId])
    return row ? `/messages?thread=${row.inquiry_id}` : '/bookings'
  }
  if (targetType === 'setting') return '/settings'
  if (targetType === 'faq') return '/faqs'
  return '#'
}

const MESSAGE_SELECT = `
  SELECT m.id as id, m.inquiry_id as inquiry_id, m.body as body, m.created_at as created_at, m.deleted_at as deleted_at,
         l.title as listing_title, su.name as student_name, lu.name as landlord_name
  FROM messages m
  JOIN inquiries i ON i.id = m.inquiry_id
  JOIN listings l ON l.id = i.listing_id
  JOIN users su ON su.id = i.student_id
  LEFT JOIN users lu ON lu.id = l.landlord_id
  WHERE m.id IN (
    SELECT m2.id FROM messages m2 WHERE m2.inquiry_id = i.id ORDER BY m2.created_at DESC LIMIT 1
  )
`

// ─── Query functions ───────────────────────────────────────────────────────────

export async function getDashboardCounts(): Promise<DashboardCounts> {
  const [users, listings, messages, documents, reports, landlordRequests, bookings] = await Promise.all([
    d1First<{ n: number }>(`SELECT COUNT(*) as n FROM users WHERE verification_status IN ('unverified','pending')`),
    d1First<{ n: number }>(`SELECT COUNT(*) as n FROM listings WHERE status = 'pending_review'`),
    d1First<{ n: number }>(`SELECT COUNT(*) as n FROM reports WHERE target_type = 'message' AND status = 'open'`),
    d1First<{ n: number }>(`SELECT COUNT(*) as n FROM user_documents WHERE status = 'pending'`),
    d1First<{ n: number }>(`SELECT COUNT(*) as n FROM reports WHERE status = 'open'`),
    d1First<{ n: number }>(`SELECT COUNT(*) as n FROM users WHERE landlord_status = 'pending'`),
    d1First<{ n: number }>(`SELECT COUNT(*) as n FROM bookings b LEFT JOIN listings l ON l.id = b.listing_id WHERE ${BOOKING_NEEDS_ADMIN}`, [staleCutoffMs()]),
  ])
  return {
    users: users?.n ?? 0,
    listings: listings?.n ?? 0,
    messages: messages?.n ?? 0,
    documents: documents?.n ?? 0,
    reports: reports?.n ?? 0,
    landlordRequests: landlordRequests?.n ?? 0,
    bookings: bookings?.n ?? 0,
  }
}

export async function getAttentionUsers(): Promise<User[]> {
  const rows = await d1All<UserRow>(
    `SELECT * FROM users WHERE verification_status IN ('unverified','pending') ORDER BY created_at DESC LIMIT 4`
  )
  return rows.map(mapUser)
}

export async function getAttentionListings(): Promise<Listing[]> {
  const rows = await d1All<ListingRow>(
    `SELECT l.*, lu.name as host FROM listings l JOIN users lu ON lu.id = l.landlord_id
     WHERE l.status = 'pending_review' ORDER BY l.created_at DESC LIMIT 4`
  )
  return rows.map(r => mapListing(r))
}

export async function getUsers(opts: { filter?: string; q?: string } = {}): Promise<User[]> {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (opts.filter && opts.filter !== 'all') {
    clauses.push(`(CASE WHEN banned_at IS NOT NULL THEN 'banned' ELSE verification_status END) = ?`)
    params.push(opts.filter)
  }
  if (opts.q) {
    clauses.push(`(LOWER(name) LIKE ? OR LOWER(email) LIKE ?)`)
    const q = `%${opts.q.toLowerCase()}%`
    params.push(q, q)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = await d1All<UserRow>(`SELECT * FROM users ${where} ORDER BY created_at DESC`, params)
  return rows.map(mapUser)
}

// ─── Landlord applications ─────────────────────────────────────────────────
// Separate from user verification: verification_status is the identity (KYC)
// check every user goes through; landlord_status is whether an already-
// verified user has been approved to publish listings (enforced in the
// student app's POST /api/listings).

interface LandlordRow {
  id: string; name: string | null; email: string
  landlord_status: LandlordStatus; landlord_note: string | null; landlord_applied_at: number | null
  // Latest row from landlord_applications (the student app's apply form); NULL
  // for users who applied before the form existed.
  rental_type: string | null; listing_count: string | null; phone: string | null
  company_name: string | null; company_website: string | null
  declarations: string | null; terms_version: string | null; submitted_at: number | null
  application_count: number
}

interface AnswersRow {
  rental_type: string | null; listing_count: string | null; phone: string | null
  company_name: string | null; company_website: string | null
  declarations: string | null; terms_version: string | null; submitted_at: number | null
}

function mapAnswers(r: AnswersRow): LandlordAnswers | null {
  if (!r.rental_type) return null
  let declarations: string[] = []
  try { declarations = JSON.parse(r.declarations ?? '[]') } catch { /* leave empty */ }
  return {
    rentalType: r.rental_type,
    listingCount: r.listing_count ?? '',
    phone: r.phone ?? '',
    companyName: r.company_name,
    companyWebsite: r.company_website,
    declarations,
    termsVersion: r.terms_version ?? '',
    submitted: relativeTime(r.submitted_at),
  }
}

function mapLandlordApplication(r: LandlordRow): LandlordApplication {
  return {
    id: r.id,
    name: r.name ?? '(no name)',
    email: r.email,
    applied: relativeTime(r.landlord_applied_at),
    status: r.landlord_status,
    note: r.landlord_note,
    details: mapAnswers(r),
    applicationCount: r.application_count,
  }
}

export async function getLandlordApplications(opts: { filter?: string } = {}): Promise<LandlordApplication[]> {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (opts.filter && opts.filter !== 'all') {
    clauses.push('u.landlord_status = ?')
    params.push(opts.filter)
  } else {
    clauses.push(`u.landlord_status != 'none'`)
  }
  const rows = await d1All<LandlordRow>(
    `SELECT u.id, u.name, u.email, u.landlord_status, u.landlord_note, u.landlord_applied_at,
            la.rental_type, la.listing_count, la.phone, la.company_name, la.company_website,
            la.declarations, la.terms_version, la.submitted_at,
            (SELECT COUNT(*) FROM landlord_applications c WHERE c.user_id = u.id) as application_count
       FROM users u
       LEFT JOIN landlord_applications la ON la.id = (
         SELECT id FROM landlord_applications WHERE user_id = u.id ORDER BY submitted_at DESC LIMIT 1
       )
     WHERE ${clauses.join(' AND ')} ORDER BY u.landlord_applied_at DESC`,
    params
  )
  return rows.map(mapLandlordApplication)
}

// Landlord status plus every application this user submitted, newest first
// (for the user detail page).
export async function getLandlordApplicationForUser(userId: string): Promise<{
  status: LandlordStatus; note: string | null; applied: string; submissions: LandlordAnswers[]
} | null> {
  const [user, rows] = await Promise.all([
    d1First<{ landlord_status: LandlordStatus; landlord_note: string | null; landlord_applied_at: number | null }>(
      `SELECT landlord_status, landlord_note, landlord_applied_at FROM users WHERE id = ?`, [userId]
    ),
    d1All<AnswersRow>(
      `SELECT rental_type, listing_count, phone, company_name, company_website, declarations, terms_version, submitted_at
         FROM landlord_applications WHERE user_id = ? ORDER BY submitted_at DESC`, [userId]
    ),
  ])
  if (!user) return null
  return {
    status: user.landlord_status,
    note: user.landlord_note,
    applied: relativeTime(user.landlord_applied_at),
    submissions: rows.map(mapAnswers).filter((a): a is LandlordAnswers => a !== null),
  }
}

// The *_by reviewer columns all FK to users(id), but admins aren't rows in
// users (Firebase-only) — writing an admin uid there fails the FK check and
// throws. They're left NULL; who did it is recorded in admin_audit_log.
export async function _setLandlordStatus(id: string, status: 'approved' | 'rejected', note: string | null) {
  await d1Run(
    `UPDATE users SET landlord_status = ?, landlord_note = ?, landlord_reviewed_at = ?, landlord_reviewed_by = NULL WHERE id = ?`,
    [status, note, nowSeconds(), id]
  )
}

export async function getUser(id: string): Promise<User | null> {
  const row = await d1First<UserRow>(`SELECT * FROM users WHERE id = ?`, [id])
  return row ? mapUser(row) : null
}

export async function getListings(opts: { filter?: string; q?: string } = {}): Promise<Listing[]> {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (opts.filter && opts.filter !== 'all') {
    clauses.push(`l.status = ?`)
    params.push(opts.filter)
  }
  if (opts.q) {
    clauses.push(`(LOWER(l.title) LIKE ? OR LOWER(lu.name) LIKE ?)`)
    const q = `%${opts.q.toLowerCase()}%`
    params.push(q, q)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = await d1All<ListingRow>(
    `SELECT l.*, lu.name as host FROM listings l LEFT JOIN users lu ON lu.id = l.landlord_id ${where} ORDER BY l.created_at DESC`,
    params
  )
  return rows.map(r => mapListing(r.host ? r : { ...r, host: 'UniStay CASA' }))
}

export async function getCasaListings(opts: { q?: string } = {}): Promise<Listing[]> {
  const clauses: string[] = [`l.source = 'casa'`]
  const params: (string | number)[] = []
  if (opts.q) {
    clauses.push(`LOWER(l.title) LIKE ?`)
    params.push(`%${opts.q.toLowerCase()}%`)
  }
  const rows = await d1All<ListingRow>(
    `SELECT l.* FROM listings l WHERE ${clauses.join(' AND ')} ORDER BY l.created_at DESC`,
    params
  )
  return rows.map(r => mapListing({ ...r, host: 'UniStay CASA' }))
}

export async function _deleteCasaListing(id: string) {
  await d1Run(`DELETE FROM listing_photos WHERE listing_id = ?`, [id])
  await d1Run(`DELETE FROM listing_amenities WHERE listing_id = ?`, [id])
  await d1Run(`DELETE FROM listings WHERE id = ? AND source = 'casa'`, [id])
  await refreshUserAppListings()
}

export async function getListing(id: string): Promise<Listing | null> {
  const [row, amenityRows, photoRows] = await Promise.all([
    d1First<ListingRow>(
      `SELECT l.*, lu.name as host FROM listings l LEFT JOIN users lu ON lu.id = l.landlord_id WHERE l.id = ?`,
      [id]
    ),
    d1All<{ amenity: string }>(`SELECT amenity FROM listing_amenities WHERE listing_id = ?`, [id]),
    d1All<{ r2_key: string }>(`SELECT r2_key FROM listing_photos WHERE listing_id = ? ORDER BY position`, [id]),
  ])
  if (!row) return null
  const withHost = row.host ? row : { ...row, host: 'UniStay CASA' }
  return mapListing(withHost, amenityRows.map(a => a.amenity), photoRows.map(p => p.r2_key))
}

interface ThreadRow {
  inquiry_id: string
  type: string
  subject: string | null
  ticket_no: number | null
  ticket_status: string | null
  listing_id: string | null
  listing_title: string | null
  listing_city: string | null
  cold_rent: number | null
  student_id: string
  student_name: string | null
  student_email: string | null
  landlord_id: string | null
  landlord_name: string | null
  last_body: string | null
  last_at: number | null
  last_deleted_at: number | null
}

// listings is a LEFT JOIN: inquiries can point at a static/partner listing_id
// (e.g. CASA properties baked into the student app) that never got a row in
// the D1 listings table, and those conversations still need to show up here.
// Support tickets (i.type = 'support') carry no listing_id at all — they're
// identified by i.subject/i.ticket_no instead.
const THREAD_META_SELECT = `
  SELECT i.id as inquiry_id, i.type, i.subject, i.ticket_no, i.status as ticket_status, i.listing_id, l.title as listing_title, l.city as listing_city, l.cold_rent,
         i.student_id, su.name as student_name, su.email as student_email, l.landlord_id, lu.name as landlord_name
  FROM inquiries i
  LEFT JOIN listings l ON l.id = i.listing_id
  JOIN users su ON su.id = i.student_id
  LEFT JOIN users lu ON lu.id = l.landlord_id
`

function mapThreadMeta(r: ThreadRow): MessageThread {
  // CASA/PARTNER listings are static data with no D1 row by design (see
  // reference/html_files/ADMIN_PANEL_PLAN.md §3) — fall back to that catalog
  // so these conversations still show a real title/city/price.
  const fallback = r.listing_title || !r.listing_id ? undefined : findStaticListing(r.listing_id)
  const isSupport = r.type === 'support'
  return {
    inquiryId: r.inquiry_id,
    type: isSupport ? 'support' : 'booking',
    subject: r.subject,
    ticketNo: r.ticket_no,
    // inquiries.status is generic ('pending'/'accepted'/'rejected' for booking
    // inquiries) — support tickets repurpose it as 'open'/'resolved' instead.
    ticketStatus: isSupport ? (r.ticket_status === 'resolved' ? 'resolved' : 'open') : null,
    listingId: r.listing_id,
    listingTitle: r.listing_title ?? fallback?.title ?? null,
    listingCity: r.listing_city ?? fallback?.city ?? null,
    coldRent: r.cold_rent ?? fallback?.coldRent ?? null,
    studentId: r.student_id,
    studentName: r.student_name ?? '(unknown student)',
    studentEmail: r.student_email,
    landlordId: r.landlord_id,
    landlordName: r.landlord_name ?? (r.landlord_id ? '(unknown landlord)' : isSupport ? 'UniStay Support' : fallback?.badge === 'PARTNER' ? 'Partner host' : 'UniStay CASA'),
  }
}

// One row per conversation (inquiry) that has at least one message, newest activity first.
export async function getMessageThreads(opts: { filter?: string } = {}): Promise<MessageThread[]> {
  const [rows, reportedRows] = await Promise.all([
    d1All<ThreadRow>(
      `SELECT i.id as inquiry_id, i.type, i.subject, i.ticket_no, i.status as ticket_status, i.listing_id, l.title as listing_title, l.city as listing_city, l.cold_rent,
              i.student_id, su.name as student_name, su.email as student_email, l.landlord_id, lu.name as landlord_name,
              m.body as last_body, m.created_at as last_at, m.deleted_at as last_deleted_at
       FROM inquiries i
       LEFT JOIN listings l ON l.id = i.listing_id
       JOIN users su ON su.id = i.student_id
       LEFT JOIN users lu ON lu.id = l.landlord_id
       JOIN messages m ON m.id = (SELECT id FROM messages WHERE inquiry_id = i.id ORDER BY created_at DESC LIMIT 1)
       ORDER BY m.created_at DESC`
    ),
    d1All<{ inquiry_id: string }>(
      `SELECT DISTINCT m.inquiry_id as inquiry_id
       FROM reports r JOIN messages m ON m.id = r.target_id AND r.target_type = 'message'
       WHERE r.status = 'open'`
    ),
  ])
  const reportedIds = new Set(reportedRows.map(r => r.inquiry_id))
  const threads = rows.map(r => ({
    ...mapThreadMeta(r),
    lastBody: r.last_deleted_at ? '[message removed by moderator]' : r.last_body,
    lastAt: relativeTime(r.last_at),
    reported: reportedIds.has(r.inquiry_id),
  }))
  return opts.filter === 'reported' ? threads.filter(t => t.reported) : threads
}

export async function getThreadMeta(inquiryId: string): Promise<MessageThread | null> {
  const row = await d1First<ThreadRow>(`${THREAD_META_SELECT} WHERE i.id = ?`, [inquiryId])
  return row ? mapThreadMeta(row) : null
}

interface ThreadMessageRow {
  id: string
  sender_id: string
  body: string
  msg_type: string | null
  metadata: string | null
  created_at: number | null
  deleted_at: number | null
  read_at: number | null
  report_id: string | null
  report_reason: string | null
}

// Full message history for one conversation, oldest first. A sender that is
// neither the student nor the (real) landlord is an admin replying directly
// in the conversation — for support, or standing in as the host on CASA
// listings that have no real landlord.
export async function getThreadMessages(inquiryId: string, studentId: string, landlordId: string | null): Promise<ThreadMessage[]> {
  const rows = await d1All<ThreadMessageRow>(
    `SELECT m.id, m.sender_id, m.body, m.msg_type, m.metadata, m.created_at, m.deleted_at, m.read_at,
            r.id as report_id, r.reason as report_reason
     FROM messages m
     LEFT JOIN reports r ON r.target_type = 'message' AND r.target_id = m.id AND r.status = 'open'
     WHERE m.inquiry_id = ?
     ORDER BY m.created_at ASC`,
    [inquiryId]
  )
  return rows.map(r => ({
    id: r.id,
    senderId: r.sender_id,
    senderRole: r.sender_id === studentId ? 'student' : landlordId && r.sender_id === landlordId ? 'landlord' : 'admin',
    readAtMs: toMs(r.read_at),
    body: r.deleted_at ? '[message removed by moderator]' : r.body,
    msgType: r.msg_type ?? 'text',
    metadata: r.metadata,
    createdAtMs: toMs(r.created_at),
    deletedAt: r.deleted_at ? relativeTime(r.deleted_at) : null,
    reportId: r.report_id,
    reportReason: r.report_reason,
  }))
}

export async function getDocuments(opts: { filter?: string } = {}): Promise<Document[]> {
  const clauses: string[] = []
  const params: string[] = []
  if (opts.filter && opts.filter !== 'all') {
    clauses.push(`v.status = ?`)
    params.push(opts.filter)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = await d1All<DocRow>(
    `SELECT v.*, u.name as user_name FROM user_documents v JOIN users u ON u.id = v.user_id ${where} ORDER BY v.created_at DESC`,
    params
  )
  return rows.map(mapDoc)
}

export async function getDocument(id: string): Promise<Document | null> {
  const row = await d1First<DocRow>(
    `SELECT v.*, u.name as user_name FROM user_documents v JOIN users u ON u.id = v.user_id WHERE v.id = ?`,
    [id]
  )
  return row ? mapDoc(row) : null
}

export async function getDocsByUser(userId: string): Promise<Document[]> {
  const rows = await d1All<DocRow>(
    `SELECT v.*, u.name as user_name FROM user_documents v JOIN users u ON u.id = v.user_id WHERE v.user_id = ? ORDER BY v.created_at DESC`,
    [userId]
  )
  return rows.map(mapDoc)
}

export async function getListingsByHost(hostId: string): Promise<Listing[]> {
  const rows = await d1All<ListingRow>(
    `SELECT l.*, lu.name as host FROM listings l JOIN users lu ON lu.id = l.landlord_id WHERE l.landlord_id = ? ORDER BY l.created_at DESC`,
    [hostId]
  )
  return rows.map(r => mapListing(r))
}

const USER_ACTIVITY: Record<string, { label: string; dot: string }> = {
  'user.verify':      { label: 'Verified by admin',            dot: '#16a34a' },
  'user.reject':      { label: 'Verification rejected',        dot: '#dc2626' },
  'user.ban':         { label: 'Banned',                       dot: '#dc2626' },
  'user.unban':       { label: 'Unbanned',                     dot: '#16a34a' },
  'landlord_apply':   { label: 'Applied to become a landlord', dot: '#6d28d9' },
  'landlord.approve': { label: 'Landlord approved',            dot: '#16a34a' },
  'landlord.reject':  { label: 'Landlord rejected',            dot: '#dc2626' },
  'doc.approve':      { label: 'Document approved',            dot: '#16a34a' },
  'doc.reject':       { label: 'Document rejected',            dot: '#dc2626' },
  'doc.delete':       { label: 'Document deleted',             dot: '#dc2626' },
}

// Account events plus admin actions on the user and their documents, newest first.
export async function getUserActivity(userId: string): Promise<{ label: string; time: string; dot: string; by?: string }[]> {
  const rows = await d1All<{ kind: string; detail: string | null; n: number | null; admin: string | null; ts: number | null }>(
    `SELECT 'created' AS kind, NULL AS detail, NULL AS n, NULL AS admin, created_at AS ts FROM users WHERE id = ?1
     UNION ALL SELECT 'docs', NULL, COUNT(*), NULL, MAX(created_at) FROM user_documents WHERE user_id = ?1 HAVING COUNT(*) > 0
     UNION ALL SELECT 'listing', title, NULL, NULL, created_at FROM listings WHERE landlord_id = ?1
     UNION ALL SELECT 'landlord_apply', NULL, NULL, NULL, submitted_at FROM landlord_applications WHERE user_id = ?1
     UNION ALL SELECT action, note, NULL, admin_id, created_at FROM admin_audit_log
       WHERE (target_type = 'user' AND target_id = ?1)
          OR (target_type = 'verification_doc' AND target_id IN (SELECT id FROM user_documents WHERE user_id = ?1))`,
    [userId]
  )
  // created_at is seconds in some tables and ms in others; normalise before sorting.
  const secs = (t: number | null) => t == null ? 0 : t > 10_000_000_000 ? t / 1000 : t
  return rows.sort((a, b) => secs(b.ts) - secs(a.ts)).map(r => {
    const time = relativeTime(r.ts)
    if (r.kind === 'created') return { label: 'Account created', time, dot: '#6d28d9' }
    if (r.kind === 'docs') return { label: `Uploaded ${r.n} document${r.n === 1 ? '' : 's'}`, time, dot: '#d97706' }
    if (r.kind === 'listing') return { label: `Submitted listing "${r.detail}"`, time, dot: '#9a94a8' }
    const a = USER_ACTIVITY[r.kind] ?? { label: r.kind, dot: '#9a94a8' }
    return { label: r.detail ? `${a.label} — ${r.detail}` : a.label, time, dot: a.dot, by: r.admin ?? undefined }
  })
}

export async function getMessagesByUser(userId: string): Promise<Message[]> {
  const rows = await d1All<MessageRow>(
    `${MESSAGE_SELECT} AND (i.student_id = ? OR l.landlord_id = ?) ORDER BY m.created_at DESC`,
    [userId, userId]
  )
  return rows.map(mapMessage)
}

export async function getMessagesByListing(listingId: string): Promise<Message[]> {
  const rows = await d1All<MessageRow>(`${MESSAGE_SELECT} AND l.id = ? ORDER BY m.created_at DESC`, [listingId])
  return rows.map(mapMessage)
}

export async function getReports(opts: { filter?: string } = {}): Promise<Report[]> {
  const clauses: string[] = []
  const params: string[] = []
  if (opts.filter && opts.filter !== 'all') {
    clauses.push(`status = ?`)
    params.push(opts.filter)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = await d1All<ReportRow>(`SELECT * FROM reports ${where} ORDER BY created_at DESC`, params)
  return Promise.all(
    rows.map(async r => ({
      id: r.id,
      targetType: r.target_type as Report['targetType'],
      targetId: r.target_id,
      reason: r.reason,
      status: r.status as Report['status'],
      createdAt: relativeTime(r.created_at),
      resolvedAt: r.resolved_at ? relativeTime(r.resolved_at) : null,
      resolutionNote: r.resolution_note,
      summary: await reportSummary(r.target_type, r.target_id),
      targetHref: await reportHref(r.target_type, r.target_id),
    }))
  )
}

export async function getReport(id: string): Promise<Report | null> {
  const row = await d1First<ReportRow>(`SELECT * FROM reports WHERE id = ?`, [id])
  if (!row) return null
  return {
    id: row.id,
    targetType: row.target_type as Report['targetType'],
    targetId: row.target_id,
    reason: row.reason,
    status: row.status as Report['status'],
    createdAt: relativeTime(row.created_at),
    resolvedAt: row.resolved_at ? relativeTime(row.resolved_at) : null,
    resolutionNote: row.resolution_note,
    summary: await reportSummary(row.target_type, row.target_id),
    targetHref: await reportHref(row.target_type, row.target_id),
  }
}

export async function getReportsForTarget(targetType: string, targetId: string): Promise<Report[]> {
  const rows = await d1All<ReportRow>(`SELECT * FROM reports WHERE target_type = ? AND target_id = ?`, [
    targetType,
    targetId,
  ])
  return Promise.all(
    rows.map(async r => ({
      id: r.id,
      targetType: r.target_type as Report['targetType'],
      targetId: r.target_id,
      reason: r.reason,
      status: r.status as Report['status'],
      createdAt: relativeTime(r.created_at),
      resolvedAt: r.resolved_at ? relativeTime(r.resolved_at) : null,
      resolutionNote: r.resolution_note,
      summary: await reportSummary(r.target_type, r.target_id),
      targetHref: await reportHref(r.target_type, r.target_id),
    }))
  )
}

export async function getAppSettings(): Promise<AppSetting[]> {
  // `default` is each switch's behavior when no admin has ever touched it —
  // the two feature toggles are on until paused, but maintenance mode must
  // default to off, not on, for a site nobody has ever put into maintenance.
  const DEFAULTS: (Omit<AppSetting, 'enabled'> & { default: boolean })[] = [
    { key: 'signups_enabled', label: 'Allow new sign-ups', description: 'Kill switch for new account registration.', default: true },
    { key: 'listing_submission_enabled', label: 'Allow new listing submissions', description: 'Pause "List Your Place" submissions during an incident.', default: true },
    { key: 'maintenance_mode', label: 'Maintenance mode', description: 'Show a maintenance banner and block non-admin traffic.', default: false },
  ]
  const rows = await d1All<{ key: string; value: string }>(`SELECT key, value FROM app_settings`)
  const stored = new Map(rows.map(r => [r.key, r.value]))
  return DEFAULTS.map(({ key, label, description, default: def }) => ({
    key,
    label,
    description,
    enabled: stored.has(key) ? stored.get(key) === 'true' : def,
  }))
}

export async function getAuditLog(): Promise<AuditLogEntry[]> {
  const rows = await d1All<{
    id: string
    admin_id: string
    action: string
    target_type: string
    target_id: string
    note: string | null
    created_at: number | null
  }>(`SELECT * FROM admin_audit_log ORDER BY created_at DESC LIMIT 200`)
  return Promise.all(
    rows.map(async r => ({
      id: r.id,
      adminEmail: r.admin_id,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      targetLabel: await reportSummary(r.target_type, r.target_id),
      targetHref: await reportHref(r.target_type, r.target_id),
      note: r.note,
      createdAt: relativeTime(r.created_at),
    }))
  )
}

interface FaqRow {
  id: string
  category: string
  question: string
  answer: string
  position: number
  published: number
}

function mapFaq(r: FaqRow): Faq {
  return {
    id: r.id,
    category: r.category as FaqCategory,
    question: r.question,
    answer: r.answer,
    position: r.position,
    published: !!r.published,
  }
}

export async function getFaqs(): Promise<Faq[]> {
  const rows = await d1All<FaqRow>(`SELECT * FROM faqs ORDER BY category, position`)
  return rows.map(mapFaq)
}

// ─── Mutations (used by server actions) ───────────────────────────────────────

export async function _setUserStatus(
  id: string,
  status: User['status'],
  extra: { verificationNote?: string | null; banReason?: string | null; banExpiresAt?: string | null; bannedAt?: boolean } = {}
) {
  const now = nowSeconds()
  if (status === 'banned') {
    await d1Run(
      `UPDATE users SET verification_status = ?, banned_at = ?, banned_by = NULL, ban_reason = ?, ban_expires_at = ? WHERE id = ?`,
      [status, now, extra.banReason ?? null, extra.banExpiresAt ? Math.floor(new Date(extra.banExpiresAt).getTime() / 1000) : null, id]
    )
    return
  }
  const verificationNote = status === 'rejected' ? extra.verificationNote ?? null : null
  await d1Run(
    `UPDATE users SET verification_status = ?, verification_note = ?, verified_at = ?, verified_by = NULL,
       banned_at = NULL, banned_by = NULL, ban_reason = NULL, ban_expires_at = NULL WHERE id = ?`,
    [status, verificationNote, status === 'verified' ? now : null, id]
  )
}

export async function _setListingStatus(id: string, status: Listing['status'], rejectionReason: string | null = null) {
  const reason = status === 'rejected' || status === 'archived' ? rejectionReason : null
  await d1Run(`UPDATE listings SET status = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`, [
    status,
    reason,
    nowSeconds(),
    id,
  ])
  await refreshUserAppListings()
}

export async function _setDocStatus(id: string, status: Document['status'], rejectionReason: string | null = null) {
  await d1Run(
    `UPDATE user_documents SET status = ?, rejection_reason = ?, reviewed_at = ? WHERE id = ?`,
    [status, status === 'rejected' ? rejectionReason : null, nowSeconds(), id]
  )
}

// Removes the row and its stored file. Returns who it belonged to, so the
// caller can tell them, or null if it was already gone.
export async function _deleteDoc(id: string) {
  const row = await d1First<{ user_id: string; r2_key: string | null; doc_type: string; display_name: string | null; name: string | null; email: string | null }>(
    `SELECT v.user_id, v.r2_key, v.doc_type, v.display_name, u.name, u.email
     FROM user_documents v LEFT JOIN users u ON u.id = v.user_id WHERE v.id = ?`,
    [id]
  )
  if (!row) return null
  await d1Run(`DELETE FROM user_documents WHERE id = ?`, [id])
  if (row.r2_key) await deletePhoto(row.r2_key)
  return { userId: row.user_id, name: row.name, email: row.email, title: row.display_name || row.doc_type }
}

export async function _redactMessage(id: string) {
  await d1Run(`UPDATE messages SET deleted_at = ?, deleted_by = NULL WHERE id = ?`, [nowSeconds(), id])
}

// Admin sends into a conversation directly — as support, or standing in as
// the host on CASA listings. created_at is stored in ms to match the rest of
// the messages table, which is written in ms by the student/host app.
export async function _sendMessage(inquiryId: string, senderId: string, body: string) {
  await d1Run(
    `INSERT INTO messages (id, inquiry_id, sender_id, body, msg_type, created_at) VALUES (?, ?, ?, ?, 'text', ?)`,
    [crypto.randomUUID(), inquiryId, senderId, body, Date.now()]
  )
  await bumpInbox(inquiryId)
}

// Same as the student app's bumpInquiryAndNotify: the thread moves to the top
// and each participant's unread badge goes up (the student, plus the landlord
// when the listing has one; their "mark read" counts admin messages too).
async function bumpInbox(inquiryId: string) {
  await d1Run(`UPDATE inquiries SET updated_at = ? WHERE id = ?`, [Date.now(), inquiryId])
  await d1Run(
    `INSERT INTO user_inbox_counts (user_id, unread)
     SELECT p, 1 FROM (
       SELECT i.student_id AS p FROM inquiries i WHERE i.id = ?
       UNION SELECT l.landlord_id FROM inquiries i JOIN listings l ON l.id = i.listing_id WHERE i.id = ?
     ) WHERE p IS NOT NULL
     ON CONFLICT(user_id) DO UPDATE SET unread = unread + 1`,
    [inquiryId, inquiryId]
  )
}

// How many messages the student hasn't read yet in this conversation.
export async function _studentUnread(inquiryId: string): Promise<number> {
  const row = await d1First<{ n: number }>(
    `SELECT COUNT(*) AS n FROM messages m JOIN inquiries i ON i.id = m.inquiry_id
     WHERE m.inquiry_id = ? AND m.sender_id <> i.student_id AND m.read_at IS NULL`,
    [inquiryId]
  )
  return row?.n ?? 0
}

export async function _userContact(id: string) {
  return d1First<{ email: string | null; name: string | null }>(`SELECT email, name FROM users WHERE id = ?`, [id])
}

// The host to tell about a decision on their listing; null for CASA listings (no host account).
export async function _listingOwner(id: string) {
  return d1First<{ id: string; email: string | null; name: string | null; title: string | null }>(
    `SELECT u.id, u.email, u.name, l.title FROM listings l JOIN users u ON u.id = l.landlord_id WHERE l.id = ?`,
    [id]
  )
}

// Same row shape the student app's /api/chat/[inquiryId]/attachments writes,
// so both apps render it as the same file card.
export async function _sendFileMessage(inquiryId: string, senderId: string, metadata: { name: string; size: string; mime: string; r2Key: string; kind: 'photo' | 'document' }) {
  await d1Run(
    `INSERT INTO messages (id, inquiry_id, sender_id, body, msg_type, metadata, created_at) VALUES (?, ?, ?, ?, 'file', ?, ?)`,
    [crypto.randomUUID(), inquiryId, senderId, metadata.name, JSON.stringify(metadata), Date.now()]
  )
  await bumpInbox(inquiryId)
}

// Support tickets only — reuses inquiries.status ('open'/'resolved'), scoped
// by type so this can never touch a booking inquiry's 'pending'/'accepted'/'rejected' state.
export async function _setTicketStatus(inquiryId: string, status: 'open' | 'resolved') {
  await d1Run(`UPDATE inquiries SET status = ?, updated_at = ? WHERE id = ? AND type = 'support'`, [
    status,
    nowSeconds(),
    inquiryId,
  ])
}

// Hard-deletes a user and everything that traces back to them: their listings
// (and those listings' photos/amenities), every conversation they're part of
// — including the other participant's copy of it, since messages are shared
// rows, not per-user copies — uploaded documents, and any reports pointing at
// any of the above. Deliberately a hard delete, not the soft-delete the
// original plan doc recommended (ADMIN_PANEL_PLAN.md §2) — this account has
// no history worth preserving once removed. Runs as a sequence of statements,
// not a single transaction (the D1 REST API here doesn't expose batching),
// ordered children-before-parents so it's still correct if partially applied.
export async function _deleteUserAccount(userId: string): Promise<void> {
  const [listingRows, docRows] = await Promise.all([
    d1All<{ id: string }>(`SELECT id FROM listings WHERE landlord_id = ?`, [userId]),
    d1All<{ r2_key: string | null }>(
      `SELECT r2_key FROM user_documents WHERE user_id = ? UNION ALL SELECT r2_key FROM verification_docs WHERE user_id = ?`,
      [userId, userId]
    ),
  ])
  const listingIds = listingRows.map(l => l.id)

  const inquiryRows = await d1All<{ id: string }>(
    listingIds.length
      ? `SELECT id FROM inquiries WHERE student_id = ? OR listing_id IN (${inClause(listingIds.length)})`
      : `SELECT id FROM inquiries WHERE student_id = ?`,
    listingIds.length ? [userId, ...listingIds] : [userId]
  )
  const inquiryIds = inquiryRows.map(i => i.id)

  const messageRows = inquiryIds.length
    ? await d1All<{ id: string }>(`SELECT id FROM messages WHERE inquiry_id IN (${inClause(inquiryIds.length)})`, inquiryIds)
    : []
  const messageIds = messageRows.map(m => m.id)

  const photoRows = listingIds.length
    ? await d1All<{ r2_key: string | null }>(`SELECT r2_key FROM listing_photos WHERE listing_id IN (${inClause(listingIds.length)})`, listingIds)
    : []

  // Reports against anything we're about to remove.
  if (messageIds.length) {
    await d1Run(`DELETE FROM reports WHERE target_type = 'message' AND target_id IN (${inClause(messageIds.length)})`, messageIds)
  }
  if (inquiryIds.length) {
    await d1Run(`DELETE FROM reports WHERE target_type = 'inquiry' AND target_id IN (${inClause(inquiryIds.length)})`, inquiryIds)
  }
  if (listingIds.length) {
    await d1Run(`DELETE FROM reports WHERE target_type = 'listing' AND target_id IN (${inClause(listingIds.length)})`, listingIds)
  }
  await d1Run(`DELETE FROM reports WHERE target_type = 'user' AND target_id = ?`, [userId])

  // Booking rows point at the inquiries and the user (FKs), so they go first.
  // Holds were already released and other applicants told (actions.deleteUser).
  if (inquiryIds.length) {
    await d1Run(`DELETE FROM bookings WHERE inquiry_id IN (${inClause(inquiryIds.length)})`, inquiryIds)
  }
  await d1Run(`DELETE FROM bookings WHERE student_id = ?`, [userId])

  // Conversations — both the messages and the inquiry rows they belong to.
  if (inquiryIds.length) {
    await d1Run(`DELETE FROM messages WHERE inquiry_id IN (${inClause(inquiryIds.length)})`, inquiryIds)
    await d1Run(`DELETE FROM inquiries WHERE id IN (${inClause(inquiryIds.length)})`, inquiryIds)
  }

  // Listings and their photos/amenities.
  if (listingIds.length) {
    await d1Run(`DELETE FROM listing_amenities WHERE listing_id IN (${inClause(listingIds.length)})`, listingIds)
    await d1Run(`DELETE FROM listing_photos WHERE listing_id IN (${inClause(listingIds.length)})`, listingIds)
    await d1Run(`DELETE FROM listings WHERE landlord_id = ?`, [userId])
  }

  await d1Run(`DELETE FROM user_documents WHERE user_id = ?`, [userId])
  await d1Run(`DELETE FROM verification_docs WHERE user_id = ?`, [userId]) // legacy table, no longer written
  await d1Run(`DELETE FROM user_inbox_counts WHERE user_id = ?`, [userId])
  await d1Run(`DELETE FROM users WHERE id = ?`, [userId])

  // Best-effort storage cleanup — the DB rows are already gone either way.
  await Promise.all([
    ...photoRows.filter(p => p.r2_key).map(p => deletePhoto(p.r2_key as string)),
    ...docRows.filter(d => d.r2_key).map(d => deletePhoto(d.r2_key as string)),
  ])
}

export async function _setReportStatus(id: string, status: Report['status'], resolutionNote: string | null = null) {
  await d1Run(
    `UPDATE reports SET status = ?, resolved_by = NULL, resolved_at = ?, resolution_note = ? WHERE id = ?`,
    [status, nowSeconds(), resolutionNote, id]
  )
}

export async function _setAppSetting(key: string, enabled: boolean) {
  await d1Run(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, NULL, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = NULL, updated_at = excluded.updated_at`,
    [key, enabled ? 'true' : 'false', nowSeconds()]
  )
}

export async function _createFaq(category: FaqCategory, question: string, answer: string, published: boolean): Promise<string> {
  const id = crypto.randomUUID()
  const now = nowSeconds()
  const maxRow = await d1First<{ maxPos: number | null }>(`SELECT MAX(position) as maxPos FROM faqs WHERE category = ?`, [category])
  const position = (maxRow?.maxPos ?? 0) + 1
  await d1Run(
    `INSERT INTO faqs (id, category, question, answer, position, published, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, category, question, answer, position, published ? 1 : 0, now, now]
  )
  return id
}

export async function _updateFaq(id: string, fields: { question?: string; answer?: string; published?: boolean }) {
  const sets: string[] = []
  const params: (string | number)[] = []
  if (fields.question !== undefined) { sets.push('question = ?'); params.push(fields.question) }
  if (fields.answer !== undefined) { sets.push('answer = ?'); params.push(fields.answer) }
  if (fields.published !== undefined) { sets.push('published = ?'); params.push(fields.published ? 1 : 0) }
  if (!sets.length) return
  sets.push('updated_at = ?')
  params.push(nowSeconds())
  params.push(id)
  await d1Run(`UPDATE faqs SET ${sets.join(', ')} WHERE id = ?`, params)
}

export async function _deleteFaq(id: string) {
  await d1Run(`DELETE FROM faqs WHERE id = ?`, [id])
}

// Swaps `position` with the adjacent row in the same category — the simplest
// reorder mechanism that avoids a dedicated drag-and-drop dependency (see
// admin_faqs.md point 4).
export async function _moveFaq(id: string, direction: 'up' | 'down') {
  const row = await d1First<FaqRow>(`SELECT * FROM faqs WHERE id = ?`, [id])
  if (!row) return
  const neighbor = await d1First<FaqRow>(
    direction === 'up'
      ? `SELECT * FROM faqs WHERE category = ? AND position < ? ORDER BY position DESC LIMIT 1`
      : `SELECT * FROM faqs WHERE category = ? AND position > ? ORDER BY position ASC LIMIT 1`,
    [row.category, row.position]
  )
  if (!neighbor) return
  const now = nowSeconds()
  await d1Run(`UPDATE faqs SET position = ?, updated_at = ? WHERE id = ?`, [neighbor.position, now, row.id])
  await d1Run(`UPDATE faqs SET position = ?, updated_at = ? WHERE id = ?`, [row.position, now, neighbor.id])
}

// Best-effort — never let a failed audit write undo an already-persisted
// mutation the caller made just before this. (admin_audit_log.admin_id used to
// FK-reference users(id) even though it stores the admin's email and admins
// aren't rows in `users`, which failed every insert — see migrations/001_drop_audit_log_admin_fk.sql.)
export async function _writeAudit(adminEmail: string, action: string, targetType: string, targetId: string, note?: string | null) {
  try {
    await d1Run(
      `INSERT INTO admin_audit_log (id, admin_id, action, target_type, target_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), adminEmail, action, targetType, targetId, note ?? null, nowSeconds()]
    )
  } catch (err) {
    // Stays best-effort (a failed log must not undo the mutation), but logged as
    // CRITICAL with the full context so it's alertable — a silent audit gap means
    // destructive admin actions go unrecorded. If these fire in prod, confirm
    // migrations/001_drop_audit_log_admin_fk.sql has actually been applied.
    console.error(
      `[_writeAudit] CRITICAL: audit log write failed — action=${action} admin=${adminEmail} target=${targetType}:${targetId}`,
      err
    )
  }
}

// ─── CASA listings (admin-curated, published straight away, source = 'casa') ──

export interface CasaListingInput {
  ptype: string
  title: string
  street: string
  city: string
  postcode: string
  bedrooms: number
  bathrooms: number
  aptSize: number
  roomSize: number
  rent: number
  utilities: number
  deposit: number
  adminFee: number
  availFrom: string | null
  availTo: string | null
  openEnded: boolean
  minPeriod: number | null
  maxPeriod: number | null
  desc: string
  mateCount: number
  mateGender: string | null
  prefGender: string | null
  mateNotes: string | null
  amenities: string[]
  photos: { r2Key: string; position: number; isCover: boolean }[]
  id?: string
  /** Looked up from the address on save; null = not found (shows at the city centre). */
  coords?: { lat: number; lng: number } | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function createCasaListing(input: CasaListingInput): Promise<string> {
  const id = input.id && UUID_RE.test(input.id) ? input.id : crypto.randomUUID()
  const now = nowSeconds()

  // Idempotent against retries — same client-generated listingId (e.g. after a
  // transient error on a previous attempt) must not insert a duplicate row.
  const existing = await d1First<{ id: string }>(`SELECT id FROM listings WHERE id = ?`, [id])
  if (existing) return id

  await d1Run(
    `INSERT INTO listings (
      id, landlord_id, ptype, title,
      street, city, postcode,
      bedrooms, bathrooms, size_sqm, room_size_sqm,
      cold_rent, utilities, deposit, admin_fee,
      avail_from, avail_to, open_ended,
      min_period, max_period,
      description,
      mate_count, mate_gender, pref_gender, mate_notes,
      lat, lng,
      status, source, created_at, updated_at
    ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'casa', ?, ?)`,
    [
      id, input.ptype, input.title,
      input.street, input.city, input.postcode,
      input.bedrooms, input.bathrooms, input.aptSize, input.roomSize,
      input.rent, input.utilities, input.deposit, input.adminFee,
      input.availFrom, input.availTo, input.openEnded ? 1 : 0,
      input.minPeriod, input.maxPeriod,
      input.desc,
      input.mateCount, input.mateGender, input.prefGender, input.mateNotes,
      input.coords?.lat ?? 0, input.coords?.lng ?? 0,
      now, now,
    ]
  )

  for (const amenity of input.amenities) {
    await d1Run(`INSERT OR IGNORE INTO listing_amenities (listing_id, amenity) VALUES (?, ?)`, [id, amenity])
  }

  for (const photo of input.photos) {
    await d1Run(
      `INSERT INTO listing_photos (id, listing_id, r2_key, position, is_cover) VALUES (?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), id, photo.r2Key, photo.position, photo.isCover ? 1 : 0]
    )
  }

  await refreshUserAppListings()
  return id
}

// Raw row for the edit form (any listing — CASA or a landlord's).
export async function getListingForEdit(id: string) {
  const [row, amenityRows, photoRows] = await Promise.all([
    d1First<Record<string, string | number | null>>(`SELECT * FROM listings WHERE id = ?`, [id]),
    d1All<{ amenity: string }>(`SELECT amenity FROM listing_amenities WHERE listing_id = ?`, [id]),
    d1All<{ r2_key: string }>(`SELECT r2_key FROM listing_photos WHERE listing_id = ? ORDER BY position`, [id]),
  ])
  if (!row) return null
  return { row, amenities: amenityRows.map(a => a.amenity), photoKeys: photoRows.map(p => p.r2_key) }
}

// Admin edit: overwrites the listing's content, amenities and photos. Status, owner and
// source are untouched. Photos dropped from the list are deleted from R2.
export async function updateListing(id: string, input: CasaListingInput) {
  const now = nowSeconds()
  await d1Run(
    `UPDATE listings SET
      ptype = ?, title = ?, street = ?, city = ?, postcode = ?,
      bedrooms = ?, bathrooms = ?, size_sqm = ?, room_size_sqm = ?,
      cold_rent = ?, utilities = ?, deposit = ?, admin_fee = ?,
      avail_from = ?, avail_to = ?, open_ended = ?, min_period = ?, max_period = ?,
      description = ?, mate_count = ?, mate_gender = ?, pref_gender = ?, mate_notes = ?,
      -- fresh lookup wins; else keep the old pin if the address is unchanged; 0 = "use the city centre"
      lat = CASE WHEN ? IS NOT NULL THEN ? WHEN street = ? AND city = ? AND postcode = ? THEN lat ELSE 0 END,
      lng = CASE WHEN ? IS NOT NULL THEN ? WHEN street = ? AND city = ? AND postcode = ? THEN lng ELSE 0 END,
      updated_at = ?
     WHERE id = ?`,
    [
      input.ptype, input.title, input.street, input.city, input.postcode,
      input.bedrooms, input.bathrooms, input.aptSize, input.roomSize,
      input.rent, input.utilities, input.deposit, input.adminFee,
      input.availFrom, input.availTo, input.openEnded ? 1 : 0, input.minPeriod, input.maxPeriod,
      input.desc, input.mateCount, input.mateGender, input.prefGender, input.mateNotes,
      input.coords?.lat ?? null, input.coords?.lat ?? null, input.street, input.city, input.postcode,
      input.coords?.lng ?? null, input.coords?.lng ?? null, input.street, input.city, input.postcode,
      now, id,
    ]
  )

  await d1Run(`DELETE FROM listing_amenities WHERE listing_id = ?`, [id])
  for (const amenity of input.amenities) {
    await d1Run(`INSERT OR IGNORE INTO listing_amenities (listing_id, amenity) VALUES (?, ?)`, [id, amenity])
  }

  const oldKeys = (await d1All<{ r2_key: string }>(`SELECT r2_key FROM listing_photos WHERE listing_id = ?`, [id])).map(p => p.r2_key)
  await d1Run(`DELETE FROM listing_photos WHERE listing_id = ?`, [id])
  for (const photo of input.photos) {
    await d1Run(
      `INSERT INTO listing_photos (id, listing_id, r2_key, position, is_cover) VALUES (?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), id, photo.r2Key, photo.position, photo.isCover ? 1 : 0]
    )
  }
  const kept = new Set(input.photos.map(p => p.r2Key))
  for (const key of oldKeys) {
    if (!kept.has(key)) await deletePhoto(key).catch(err => console.error('[updateListing] R2 delete failed', key, err))
  }

  await refreshUserAppListings()
}

// ─── Bookings ──────────────────────────────────────────────────────────────

/** A reservation older than this without Confirm booking gets flagged. */
export const STALE_HOLD_DAYS = 14
const DAY_MS = 86_400_000
// bookings.* timestamps are ms (written by the student app with Date.now()).
function staleCutoffMs() {
  return Date.now() - STALE_HOLD_DAYS * DAY_MS
}

// Needs the admin: a request on a listing with no host account (the admin is the
// host), or a room reserved too long. Takes the stale cutoff as its one param.
const BOOKING_NEEDS_ADMIN = `(
  (l.landlord_id IS NULL AND b.status IN ('pending', 'accepted'))
  OR (b.status = 'accepted' AND b.updated_at < ?)
)`

const BOOKING_FILTERS: Record<string, string> = {
  attention: BOOKING_NEEDS_ADMIN,
  open: `b.status IN ('pending', 'accepted')`,
  reserved: `b.status = 'accepted'`,
  stale: `b.status = 'accepted' AND b.updated_at < ?`,
  casa: `l.landlord_id IS NULL AND b.status IN ('pending', 'accepted')`,
  closed: `b.status IN ('confirmed', 'declined', 'cancelled')`,
  all: `1 = 1`,
}

interface BookingRow {
  id: string; inquiry_id: string; listing_id: string; student_id: string
  status: string; room_held: number; move_in: string | null; move_out: string | null
  price: number | null; deposit: number | null; created_at: number; updated_at: number
  title: string | null; city: string | null; landlord_id: string | null
  student_name: string | null; host_name: string | null
  others_open: number; waitlisted: number
}

const BOOKING_SELECT = `
  SELECT b.id, b.inquiry_id, b.listing_id, b.student_id, b.status, b.room_held, b.move_in, b.move_out,
         b.price, b.deposit, b.created_at, b.updated_at,
         l.title, l.city, l.landlord_id, su.name AS student_name, lu.name AS host_name,
         (SELECT COUNT(*) FROM bookings o WHERE o.listing_id = b.listing_id AND o.id <> b.id AND o.status = 'pending') AS others_open,
         (b.status = 'pending' AND EXISTS (SELECT 1 FROM bookings o WHERE o.listing_id = b.listing_id
            AND o.id <> b.id AND o.status = 'accepted' AND o.room_held = 1)) AS waitlisted
  FROM bookings b
  LEFT JOIN listings l ON l.id = b.listing_id
  LEFT JOIN users su ON su.id = b.student_id
  LEFT JOIN users lu ON lu.id = l.landlord_id
`

function mapBooking(r: BookingRow): Booking {
  const fallback = r.title ? undefined : findStaticListing(r.listing_id)
  const reservedDays = r.status === 'accepted' ? Math.floor((Date.now() - r.updated_at) / DAY_MS) : null
  return {
    id: r.id,
    inquiryId: r.inquiry_id,
    listingId: r.listing_id,
    listingTitle: r.title ?? fallback?.title ?? `Listing ${r.listing_id}`,
    listingCity: r.city ?? fallback?.city ?? null,
    studentId: r.student_id,
    studentName: r.student_name ?? '(deleted student)',
    hostName: r.landlord_id ? (r.host_name ?? '(unknown host)') : 'UniStay CASA (you)',
    adminHosted: !r.landlord_id,
    status: r.status as BookingStatus,
    roomHeld: !!r.room_held,
    waitlisted: !!r.waitlisted,
    othersWaiting: r.others_open,
    moveIn: r.move_in,
    moveOut: r.move_out,
    price: r.price,
    deposit: r.deposit,
    requested: relativeTime(r.created_at),
    changed: relativeTime(r.updated_at),
    stale: reservedDays !== null && reservedDays >= STALE_HOLD_DAYS,
    reservedDays,
  }
}

export async function getBookings(opts: { filter?: string; q?: string } = {}): Promise<Booking[]> {
  const where = BOOKING_FILTERS[opts.filter ?? 'attention'] ?? BOOKING_FILTERS.attention
  const params: (string | number)[] = where.includes('?') ? [staleCutoffMs()] : []
  let search = ''
  if (opts.q) {
    search = ` AND (l.title LIKE ? OR su.name LIKE ? OR lu.name LIKE ?)`
    params.push(`%${opts.q}%`, `%${opts.q}%`, `%${opts.q}%`)
  }
  const rows = await d1All<BookingRow>(`${BOOKING_SELECT} WHERE ${where}${search} ORDER BY b.updated_at DESC LIMIT 300`, params)
  return rows.map(mapBooking)
}

export async function getBooking(id: string): Promise<Booking | null> {
  const row = await d1First<BookingRow>(`${BOOKING_SELECT} WHERE b.id = ?`, [id])
  return row ? mapBooking(row) : null
}

// Live booking state for the cards in one conversation (the card's metadata is a stale snapshot).
export async function getThreadBookings(inquiryId: string): Promise<Record<string, Booking>> {
  const rows = await d1All<BookingRow>(`${BOOKING_SELECT} WHERE b.inquiry_id = ?`, [inquiryId])
  return Object.fromEntries(rows.map(r => [r.id, mapBooking(r)]))
}

export async function getBookingsByUser(userId: string): Promise<Booking[]> {
  const rows = await d1All<BookingRow>(
    `${BOOKING_SELECT} WHERE b.student_id = ? OR l.landlord_id = ? ORDER BY b.updated_at DESC LIMIT 50`, [userId, userId]
  )
  return rows.map(mapBooking)
}

// Chat attachments are private between the two people in a conversation. The
// admin may open them only where it has a reason to: it hosts the listing
// (CASA), or someone reported something in that conversation.
export async function canAdminOpenChatFile(inquiryId: string): Promise<boolean> {
  const row = await d1First<{ ok: number }>(
    `SELECT 1 AS ok FROM inquiries i LEFT JOIN listings l ON l.id = i.listing_id
     WHERE i.id = ? AND (
       (i.listing_id IS NOT NULL AND l.landlord_id IS NULL)
       OR EXISTS (SELECT 1 FROM reports r WHERE (r.target_type = 'inquiry' AND r.target_id = i.id)
            OR (r.target_type = 'message' AND r.target_id IN (SELECT id FROM messages WHERE inquiry_id = i.id))))`,
    [inquiryId]
  )
  return !!row
}

// A file the admin sent itself (sender is neither the student nor the real
// landlord) — the admin can always open its own uploads, in any conversation.
export async function isAdminSentChatFile(key: string): Promise<boolean> {
  const row = await d1First<{ ok: number }>(
    `SELECT 1 AS ok FROM messages m JOIN inquiries i ON i.id = m.inquiry_id LEFT JOIN listings l ON l.id = i.listing_id
     WHERE m.msg_type = 'file' AND json_extract(m.metadata, '$.r2Key') = ?
       AND m.sender_id != i.student_id AND m.sender_id IS NOT l.landlord_id`,
    [key]
  )
  return !!row
}
