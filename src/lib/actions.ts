'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import {
  _setUserStatus, _setListingStatus, _setDocStatus, _deleteDoc, _redactMessage,
  _setReportStatus, _setAppSetting, _writeAudit, _deleteCasaListing, _sendMessage, _sendFileMessage, _deleteUserAccount,
  _createFaq, _updateFaq, _deleteFaq, _moveFaq, _setTicketStatus, getThreadMeta, _setLandlordStatus,
  getBooking, _userContact, _listingOwner, _studentUnread, getDocument,
} from './data'
import { userAppBookings, type UserAppBookingCall } from './userApp'
import { deleteAdminSession, getAdminSession } from './session'
import { adminAuth } from './firebase-admin'
import { putPhoto } from './r2'
import heicConvert from 'heic-convert'
import type { FaqCategory } from './types'
import { sendEmail } from './email/send'
import { supportTicketReplyEmail, supportTicketResolvedEmail, documentDeletedEmail, noticeEmail } from './email/templates'

async function requireAdmin() {
  const session = await getAdminSession()
  if (!session) throw new Error('Not authenticated')
  return session
}

async function adminEmail(): Promise<string> {
  return (await requireAdmin()).email
}

async function adminUid(): Promise<string> {
  return (await requireAdmin()).uid
}

// Booking side effects of a user/listing action. The action itself already
// happened, so a failure here is logged and noted in the audit log, not thrown.
async function releaseBookings(call: UserAppBookingCall, email: string, auditAction: string, targetType: string, targetId: string) {
  const error = await userAppBookings(call)
  if (error) {
    console.error('[actions] booking cleanup failed', call, error)
    await _writeAudit(email, auditAction, targetType, targetId, `Booking cleanup failed: ${error}`)
  }
}

function revalidateBookings() {
  revalidatePath('/bookings')
  revalidatePath('/messages')
  revalidatePath('/')
}

export async function logout() {
  await deleteAdminSession()
  redirect('/login')
}

// Emails a user about a decision. Best-effort: the decision is already saved.
type Notice = Omit<Parameters<typeof noticeEmail>[0], 'name'>
async function tell(to: { email: string | null; name: string | null } | null, notice: Notice) {
  if (!to?.email) return
  await sendEmail(to.email, noticeEmail({ name: to.name, ...notice }))
    .catch(err => console.error('Failed to send notice email', notice.subject, err))
}
const tellUser = async (id: string, notice: Notice) => tell(await _userContact(id), notice)
async function tellListingOwner(id: string, notice: (title: string) => Notice) {
  const owner = await _listingOwner(id)
  if (owner) await tell(owner, notice(owner.title || 'your listing'))
}

// ─── Users ─────────────────────────────────────────────────────────────────

export async function verifyUser(id: string) {
  const email = await adminEmail()
  await _setUserStatus(id, 'verified')
  await _writeAudit(email, 'user.verify', 'user', id)
  await tellUser(id, { subject: 'Your identity is verified', heading: 'You are verified', body: 'our team verified your identity. You now have full access to CASA.', ctaLabel: 'Open CASA', path: '/' })
  revalidatePath('/users')
  revalidatePath('/')
}

export async function rejectUser(id: string, note: string) {
  const email = await adminEmail()
  await _setUserStatus(id, 'rejected', { verificationNote: note })
  await _writeAudit(email, 'user.reject', 'user', id, note)
  await tellUser(id, { subject: 'We could not verify your identity', heading: 'Verification not approved', body: 'we could not verify your identity. You can try again from your account.', reason: note, ctaLabel: 'Verify again', path: '/verify' })
  revalidatePath('/users')
  revalidatePath('/')
}

export async function banUser(id: string, reason: string, expiresAt: string | null) {
  const email = await adminEmail()
  const contact = await _userContact(id)
  await _setUserStatus(id, 'banned', { banReason: reason, banExpiresAt: expiresAt })
  // users.id is the Firebase uid (see src/app/api/auth/sync/route.ts in the student app).
  // Disabling makes Firebase itself refuse every new sign-in; revoking ends existing sessions.
  // Temporary bans are lifted by the student app's hourly enforce-bans function.
  await adminAuth.updateUser(id, { disabled: true })
  await adminAuth.revokeRefreshTokens(id)
  await _writeAudit(email, 'user.ban', 'user', id, `${reason}${expiresAt ? ` (until ${expiresAt})` : ' (permanent)'}`)
  await tell(contact, { subject: 'Your account has been suspended', heading: 'Account suspended', body: expiresAt ? `your account is suspended until ${expiresAt}. Reply to this email if you think this is a mistake.` : 'your account has been suspended. Reply to this email if you think this is a mistake.', reason })
  // A banned student can't keep a room reserved; requests on a banned host's listings are closed.
  await releaseBookings({ action: 'release_user', userId: id, actorId: await adminUid() }, email, 'user.ban', 'user', id)
  revalidateBookings()
  revalidatePath('/users')
  revalidatePath('/')
}

export async function unbanUser(id: string) {
  const email = await adminEmail()
  await _setUserStatus(id, 'verified')
  await adminAuth.updateUser(id, { disabled: false })
  await _writeAudit(email, 'user.unban', 'user', id)
  await tellUser(id, { subject: 'Your account is active again', heading: 'Welcome back', body: 'your account is active again and you can sign in.', ctaLabel: 'Sign in', path: '/login' })
  revalidatePath('/users')
  revalidatePath('/')
}

// ─── Landlord applications ─────────────────────────────────────────────────

export async function approveLandlord(id: string) {
  const email = await adminEmail()
  await _setLandlordStatus(id, 'approved', null)
  await _writeAudit(email, 'landlord.approve', 'user', id)
  await tellUser(id, { subject: 'You are approved as a landlord', heading: 'Landlord application approved', body: 'your landlord application was approved. You can now list your place.', ctaLabel: 'List your place', path: '/list' })
  revalidatePath('/landlord-requests')
  revalidatePath(`/users/${id}`)
  revalidatePath('/')
}

export async function rejectLandlord(id: string, note: string) {
  const email = await adminEmail()
  await _setLandlordStatus(id, 'rejected', note)
  await _writeAudit(email, 'landlord.reject', 'user', id, note)
  await tellUser(id, { subject: 'Your landlord application was not approved', heading: 'Landlord application not approved', body: 'your landlord application was not approved.', reason: note, ctaLabel: 'View application', path: '/list' })
  revalidatePath('/landlord-requests')
  revalidatePath(`/users/${id}`)
  revalidatePath('/')
}

// Hard delete — removes the user, their listings, every conversation they're
// part of, uploaded documents, and reports against any of it. See
// _deleteUserAccount for exactly what's cascaded. Irreversible.
export async function deleteUser(id: string) {
  const email = await adminEmail()
  const contact = await _userContact(id) // read before the row goes
  // Before the rows go: release a room they held and tell the other applicants.
  await releaseBookings({ action: 'release_user', userId: id, actorId: await adminUid() }, email, 'user.delete', 'user', id)
  await _deleteUserAccount(id)
  // users.id is the Firebase uid — delete the auth account too, or the user can just
  // log back in and the main app's login sync (see src/app/api/auth/sync/route.ts) will
  // re-create the D1 row we just wiped.
  try {
    await adminAuth.deleteUser(id)
  } catch (err) {
    if (!(err && typeof err === 'object' && 'code' in err && err.code === 'auth/user-not-found')) throw err
  }
  await _writeAudit(email, 'user.delete', 'user', id)
  await tell(contact, { subject: 'Your account was deleted', heading: 'Account deleted', body: 'our team deleted your CASA account and its data. Reply to this email if you have questions.' })
  revalidatePath('/users')
  revalidatePath('/listings')
  revalidatePath('/messages')
  revalidatePath('/reports')
  revalidatePath('/documents')
  revalidatePath('/')
  redirect('/users')
}

// ─── Listings ──────────────────────────────────────────────────────────────

export async function approveListing(id: string) {
  const email = await adminEmail()
  await _setListingStatus(id, 'published')
  await _writeAudit(email, 'listing.approve', 'listing', id)
  await tellListingOwner(id, title => ({ subject: `Your listing is live: ${title}`, heading: 'Listing approved', body: `"${title}" passed review and is now visible to students.`, ctaLabel: 'View listing', path: `/search/${id}` }))
  revalidatePath('/listings')
  revalidatePath('/')
}

export async function rejectListing(id: string, reason: string) {
  const email = await adminEmail()
  await _setListingStatus(id, 'rejected', reason)
  await _writeAudit(email, 'listing.reject', 'listing', id, reason)
  await tellListingOwner(id, title => ({ subject: `Your listing was not approved: ${title}`, heading: 'Listing not approved', body: `"${title}" did not pass review. Edit it and submit it again.`, reason, ctaLabel: 'My listings', path: '/my-listings' }))
  await releaseBookings({ action: 'close_listing', listingId: id, actorId: await adminUid() }, email, 'listing.reject', 'listing', id)
  revalidateBookings()
  revalidatePath('/listings')
  revalidatePath('/')
}

export async function archiveListing(id: string, reason: string) {
  const email = await adminEmail()
  await _setListingStatus(id, 'archived', reason)
  await _writeAudit(email, 'listing.archive', 'listing', id, reason)
  await tellListingOwner(id, title => ({ subject: `Your listing was taken down: ${title}`, heading: 'Listing archived', body: `our team took "${title}" off CASA, so students can no longer see or book it.`, reason, ctaLabel: 'My listings', path: '/my-listings' }))
  await releaseBookings({ action: 'close_listing', listingId: id, actorId: await adminUid() }, email, 'listing.archive', 'listing', id)
  revalidateBookings()
  revalidatePath('/listings')
  revalidatePath('/')
}

export async function deleteCasaListing(id: string) {
  const email = await adminEmail()
  await releaseBookings({ action: 'close_listing', listingId: id, actorId: await adminUid() }, email, 'listing.casa_delete', 'listing', id)
  await _deleteCasaListing(id)
  await _writeAudit(email, 'listing.casa_delete', 'listing', id)
  revalidatePath('/listings')
  revalidatePath('/')
}

export async function restoreListing(id: string, wasPublished: boolean) {
  const email = await adminEmail()
  await _setListingStatus(id, wasPublished ? 'published' : 'pending_review')
  await _writeAudit(email, 'listing.restore', 'listing', id)
  await tellListingOwner(id, title => wasPublished
    ? { subject: `Your listing is live again: ${title}`, heading: 'Listing restored', body: `"${title}" is visible to students again.`, ctaLabel: 'View listing', path: `/search/${id}` }
    : { subject: `Your listing is back in review: ${title}`, heading: 'Listing restored', body: `"${title}" is back in the review queue. We will email you once it is reviewed.` })
  revalidatePath('/listings')
  revalidatePath('/')
}

// ─── Bookings ──────────────────────────────────────────────────────────────

// These return an error message for the admin, or null when it went through.
// The admin is the host of listings with no host account (CASA): Reserve room,
// Decline, Confirm booking, Cancel booking — exactly the host's buttons in the app.
export async function answerBookingAsHost(bookingId: string, status: 'accepted' | 'declined' | 'confirmed' | 'cancelled'): Promise<string | null> {
  const email = await adminEmail()
  const booking = await getBooking(bookingId)
  if (!booking) return 'Booking not found.'
  if (!booking.adminHosted) return 'This listing has its own host, who answers its requests. Use Release room for a stuck reservation.'
  const error = await userAppBookings({ action: 'move', bookingId, status, actorId: await adminUid() })
  if (error) return error
  await _writeAudit(email, `booking.${status}`, 'booking', bookingId, booking.listingTitle)
  revalidateBookings()
  return null
}

// Any reserved room: the admin cancels the reservation, e.g. a host who went
// quiet. The room shows in search again and waitlisted students are told.
export async function releaseHold(bookingId: string, reason: string): Promise<string | null> {
  const email = await adminEmail()
  const booking = await getBooking(bookingId)
  if (!booking) return 'Booking not found.'
  if (booking.status !== 'accepted') return 'This room isn’t reserved any more. Refresh to see its status.'
  const error = await userAppBookings({
    action: 'move', bookingId, status: 'cancelled', actorId: await adminUid(),
    note: `UniStay support released this reservation: ${reason}`,
  })
  if (error) return error
  await _writeAudit(email, 'booking.release', 'booking', bookingId, reason)
  revalidateBookings()
  return null
}

// ─── Documents ─────────────────────────────────────────────────────────────

export async function approveDoc(id: string) {
  const email = await adminEmail()
  await _setDocStatus(id, 'approved', null)
  await _writeAudit(email, 'doc.approve', 'verification_doc', id)
  const doc = await getDocument(id)
  if (doc) await tellUser(doc.userId, { subject: `Document approved: ${doc.type}`, heading: 'Document approved', body: `your document "${doc.type}" was approved.`, ctaLabel: 'My documents', path: '/documents' })
  revalidatePath('/documents')
}

export async function rejectDoc(id: string, reason: string) {
  const email = await adminEmail()
  await _setDocStatus(id, 'rejected', reason)
  await _writeAudit(email, 'doc.reject', 'verification_doc', id, reason)
  const doc = await getDocument(id)
  if (doc) await tellUser(doc.userId, { subject: `Document not approved: ${doc.type}`, heading: 'Document not approved', body: `your document "${doc.type}" was not approved. Please upload a new version.`, reason, ctaLabel: 'My documents', path: '/documents' })
  revalidatePath('/documents')
}

export async function deleteDoc(id: string, reason: string) {
  const email = await adminEmail()
  const doc = await _deleteDoc(id)
  if (!doc) return
  await _writeAudit(email, 'doc.delete', 'verification_doc', id, reason || null)
  revalidatePath('/documents')
  revalidatePath(`/users/${doc.userId}`)
  if (doc.email) {
    await sendEmail(doc.email, documentDeletedEmail({ name: doc.name, title: doc.title, reason }))
      .catch(err => console.error('Failed to send document deleted email', err))
  }
}

// ─── Reports / messages ────────────────────────────────────────────────────

export async function resolveReport(id: string, note: string) {
  const email = await adminEmail()
  await _setReportStatus(id, 'resolved', note)
  await _writeAudit(email, 'report.resolve', 'report', id, note)
  revalidatePath('/reports')
  revalidatePath('/messages')
  revalidatePath('/')
}

export async function dismissReport(id: string, note: string) {
  const email = await adminEmail()
  await _setReportStatus(id, 'dismissed', note)
  await _writeAudit(email, 'report.dismiss', 'report', id, note)
  revalidatePath('/reports')
  revalidatePath('/messages')
  revalidatePath('/')
}

export async function redactMessage(id: string) {
  const email = await adminEmail()
  await _redactMessage(id)
  await _writeAudit(email, 'message.redact', 'message', id)
  revalidatePath('/messages')
  revalidatePath('/reports')
}

export async function sendMessage(inquiryId: string, formData: FormData) {
  const body = String(formData.get('body') ?? '').trim()
  if (!body) return
  const email = await adminEmail()
  const uid = await adminUid()
  await _sendMessage(inquiryId, uid ?? email, body)
  await _writeAudit(email, 'message.send', 'inquiry', inquiryId, body)
  revalidatePath('/messages')
  await emailTicketReply(inquiryId)
}

// Same rules as the student app's chat attachments route.
const CHAT_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic']
const CHAT_FILE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
}

// Trust the bytes, not the browser's declared type. A zip signature is taken as .docx.
function sniffChatFile(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  if (b.length >= 12 && b.subarray(4, 8).toString('ascii') === 'ftyp') return 'image/heic'
  if (b.length >= 5 && b.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf'
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'application/msword'
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  return null
}

// Returns an error message for the admin instead of throwing, since Next hides
// thrown server-action messages in production.
export async function sendFile(inquiryId: string, formData: FormData): Promise<{ error: string } | undefined> {
  const email = await adminEmail()
  const uid = await adminUid()
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a file to send.' }

  let buffer = Buffer.from(await file.arrayBuffer())
  let mime = sniffChatFile(buffer)
  if (!mime) return { error: 'Only images (JPEG, PNG, WebP, HEIC), PDF and Word documents can be sent.' }
  const kind = CHAT_PHOTO_TYPES.includes(mime) ? 'photo' : 'document'
  const maxMb = kind === 'photo' ? 10 : 15
  if (file.size > maxMb * 1024 * 1024) return { error: `File must be under ${maxMb} MB.` }

  // Browsers can't show HEIC — store JPEG, like the student app does.
  if (mime === 'image/heic') {
    try {
      buffer = Buffer.from(await heicConvert({ buffer, format: 'JPEG', quality: 0.9 }))
      mime = 'image/jpeg'
    } catch {
      return { error: 'Could not process this HEIC photo. Try converting it to JPEG first.' }
    }
  }

  const r2Key = `chat/${inquiryId}/${crypto.randomUUID()}.${CHAT_FILE_EXT[mime]}`
  try {
    await putPhoto(r2Key, buffer, mime)
  } catch (err) {
    console.error('[sendFile] upload failed', err)
    return { error: 'Upload to storage failed. Please try again.' }
  }
  await _sendFileMessage(inquiryId, uid ?? email, { name: file.name, size: `${(file.size / 1024).toFixed(0)} KB`, mime, r2Key, kind })
  await _writeAudit(email, 'message.send_file', 'inquiry', inquiryId, file.name)
  revalidatePath('/messages')
  await emailTicketReply(inquiryId)
}

// Best-effort — the message is already sent and persisted, so a failure
// here (thread lookup or the email provider) must never surface as a failed
// action and risk the admin retrying/duplicating the reply.
async function emailTicketReply(inquiryId: string) {
  try {
    const thread = await getThreadMeta(inquiryId)
    if (thread?.type === 'support' && thread.studentEmail) {
      await sendEmail(thread.studentEmail, supportTicketReplyEmail({
        name: thread.studentName,
        ticketNo: thread.ticketNo ?? 0,
        subject: thread.subject ?? '',
      }))
    } else if (thread?.studentEmail && (await _studentUnread(inquiryId)) === 1) {
      // Admin as host of a CASA listing. Like the app: one email per unread run.
      const title = thread.listingTitle ?? 'your booking'
      await tell({ email: thread.studentEmail, name: thread.studentName }, {
        subject: `New message about ${title}`, heading: 'You have a new message',
        body: `CASA sent you a message about "${title}".`, ctaLabel: 'Reply in Messages', path: '/messages',
      })
    }
  } catch (err) {
    console.error('Failed to send ticket reply email', err)
  }
}

export async function setTicketStatus(inquiryId: string, status: 'open' | 'resolved') {
  const email = await adminEmail()
  const thread = await getThreadMeta(inquiryId)
  if (!thread || thread.type !== 'support') throw new Error('Not a support ticket')
  await _setTicketStatus(inquiryId, status)
  await _writeAudit(email, status === 'resolved' ? 'ticket.resolve' : 'ticket.reopen', 'inquiry', inquiryId)
  revalidatePath('/messages')

  if (status === 'resolved' && thread.studentEmail) {
    await sendEmail(thread.studentEmail, supportTicketResolvedEmail({
      name: thread.studentName,
      ticketNo: thread.ticketNo ?? 0,
      subject: thread.subject ?? '',
    })).catch(err => console.error('Failed to send ticket resolved email', err))
  }
}

// ─── Settings ──────────────────────────────────────────────────────────────

export async function toggleAppSetting(key: string, enabled: boolean) {
  const email = await adminEmail()
  await _setAppSetting(key, enabled)
  await _writeAudit(email, 'setting.update', 'setting', key, enabled ? 'enabled' : 'disabled')
  revalidatePath('/settings')
}

// ─── FAQs ──────────────────────────────────────────────────────────────────

export async function createFaq(category: FaqCategory, question: string, answer: string, published: boolean) {
  const email = await adminEmail()
  const id = await _createFaq(category, question, answer, published)
  await _writeAudit(email, 'faq.create', 'faq', id, question)
  revalidatePath('/faqs')
}

export async function updateFaq(id: string, fields: { question?: string; answer?: string }) {
  const email = await adminEmail()
  await _updateFaq(id, fields)
  await _writeAudit(email, 'faq.update', 'faq', id)
  revalidatePath('/faqs')
}

export async function toggleFaqPublished(id: string, published: boolean) {
  const email = await adminEmail()
  await _updateFaq(id, { published })
  await _writeAudit(email, 'faq.update', 'faq', id, published ? 'published' : 'unpublished')
  revalidatePath('/faqs')
}

export async function deleteFaq(id: string) {
  const email = await adminEmail()
  await _deleteFaq(id)
  await _writeAudit(email, 'faq.delete', 'faq', id)
  revalidatePath('/faqs')
}

export async function moveFaq(id: string, direction: 'up' | 'down') {
  const email = await adminEmail()
  await _moveFaq(id, direction)
  await _writeAudit(email, 'faq.reorder', 'faq', id, direction)
  revalidatePath('/faqs')
}
