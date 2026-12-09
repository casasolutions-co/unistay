export type UserStatus = 'unverified' | 'pending' | 'verified' | 'rejected' | 'banned'
export type ListingStatus = 'draft' | 'pending_review' | 'published' | 'rejected' | 'archived'
export type DocStatus = 'pending' | 'approved' | 'rejected'
export type ReportStatus = 'open' | 'resolved' | 'dismissed'
export type ReportTargetType = 'user' | 'listing' | 'message' | 'inquiry'
export type LandlordStatus = 'none' | 'pending' | 'approved' | 'rejected'

export interface User {
  id: string
  name: string
  email: string
  phone: string
  joined: string
  status: UserStatus
  verificationNote?: string | null
  bannedAt?: string | null
  banReason?: string | null
  banExpiresAt?: string | null // null + banned = permanent
  profile: UserProfile
}

// Everything the user fills in on the student app's /profile page (+ signup).
export interface UserProfile {
  occupation: 'student' | 'professional' | 'landlord' | null
  emailVerified: boolean
  emailVerifiedAt: string | null
  nationality: string | null
  residence: string | null
  university: string | null
  program: string | null
  startYear: string | null
  jobTitle: string | null
  managementType: string | null
  propertiesCount: number | null
  propertyCities: string | null
  why: string | null
  photoKey: string | null
  traits: string[]
  about: string | null
  housing: { city?: string; types?: string[]; minPrice?: number | null; maxPrice?: number | null; moveIn?: string } | null
}

export interface Listing {
  id: string
  title: string
  hostId: string
  host: string
  location: string
  price: string
  submitted: string
  status: ListingStatus
  rejectionReason?: string | null
  thumb: number
  description?: string | null
  ptype?: string | null
  bedrooms?: number | null
  bathrooms?: number | null
  sizeSqm?: number | null
  coldRent?: number | null
  utilities?: number | null
  deposit?: number | null
  adminFee?: number | null
  amenities?: string[]
  photoKeys?: string[]
  source?: 'private' | 'casa'
}

export interface Message {
  id: string
  inquiryId: string
  userA: string
  userB: string
  listing: string | null
  preview: string
  time: string
  deletedAt?: string | null
}

export interface MessageThread {
  inquiryId: string
  type: 'booking' | 'support'
  subject: string | null
  ticketNo: number | null
  ticketStatus: 'open' | 'resolved' | null // support threads only
  listingId: string | null
  listingTitle: string | null
  listingCity: string | null
  coldRent: number | null
  studentId: string
  studentName: string
  studentEmail: string | null
  landlordId: string | null
  landlordName: string
  lastBody?: string | null
  lastAt?: string
  reported?: boolean
}

export interface ThreadMessage {
  id: string
  senderId: string
  senderRole: 'student' | 'landlord' | 'admin'
  body: string
  msgType: string
  metadata: string | null
  createdAtMs: number | null
  readAtMs: number | null
  deletedAt: string | null
  reportId: string | null
  reportReason: string | null
}

export interface LandlordApplication {
  id: string
  name: string
  email: string
  applied: string
  status: LandlordStatus
  note?: string | null
  // Answers from the latest application form; null if they applied before it existed.
  details: LandlordAnswers | null
  applicationCount: number
}

// One submission of the student app's landlord application form (landlord_applications row).
export interface LandlordAnswers {
  rentalType: string        // owner | sublet | agency
  listingCount: string      // 1 | 2-5 | 6+
  phone: string
  companyName: string | null
  companyWebsite: string | null
  declarations: string[]    // keys the applicant confirmed
  termsVersion: string
  submitted: string
}

export interface Document {
  id: string
  userId: string
  user: string
  type: string
  uploaded: string
  status: DocStatus
  rejectionReason?: string | null
  r2Key: string | null
  contentType?: string | null
}

export interface Report {
  id: string
  targetType: ReportTargetType
  targetId: string
  reason: string
  status: ReportStatus
  createdAt: string
  resolvedAt?: string | null
  resolutionNote?: string | null
  // denormalized display fields for the mock layer
  summary: string
  targetHref: string
}

export interface AppSetting {
  key: string
  label: string
  description: string
  enabled: boolean
}

export interface AuditLogEntry {
  id: string
  adminEmail: string
  action: string
  targetType: string
  targetId: string
  targetLabel: string
  targetHref: string
  note?: string | null
  createdAt: string
}

export interface DashboardCounts {
  users: number
  listings: number
  messages: number
  documents: number
  reports: number
  landlordRequests: number
  /** CASA requests waiting on the admin (as host) + rooms reserved too long. */
  bookings: number
}

export type BookingStatus = 'pending' | 'accepted' | 'confirmed' | 'declined' | 'cancelled'

export interface Booking {
  id: string
  inquiryId: string
  listingId: string
  listingTitle: string
  listingCity: string | null
  studentId: string
  studentName: string
  hostName: string
  /** No host account (CASA): the admin answers the request. */
  adminHosted: boolean
  status: BookingStatus
  roomHeld: boolean
  /** Pending while another student has the room reserved. */
  waitlisted: boolean
  /** Other open requests for the same room. */
  othersWaiting: number
  moveIn: string | null
  moveOut: string | null
  price: number | null
  deposit: number | null
  requested: string
  changed: string
  /** Reserved longer than STALE_HOLD_DAYS without being confirmed. */
  stale: boolean
  reservedDays: number | null
}

// Fixed app-level enum — matches the 4 category chips hardcoded in the
// student app's /help UI. Not a DB-editable list on purpose (see admin_faqs.md).
export type FaqCategory = 'booking' | 'payments' | 'account' | 'safety'

export interface Faq {
  id: string
  category: FaqCategory
  question: string
  answer: string
  position: number
  published: boolean
}
