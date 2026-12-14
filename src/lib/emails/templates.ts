import { wrapEmail, esc, APP_URL } from './layout';

export type EmailPayload = { subject: string; html: string };

// --- Welcome -----------------------------------------------------------

export function welcomeEmail(opts: { name?: string | null; role: 'student' | 'landlord' }): EmailPayload {
  const name = opts.name?.trim() || 'there';
  const isLandlord = opts.role === 'landlord';
  return {
    subject: 'Welcome to UniStay',
    html: wrapEmail({
      preheader: 'Your UniStay account is ready to go.',
      heading: `Welcome, ${esc(name)}`,
      bodyHtml: `
        <p>Your UniStay account is set up. ${isLandlord
          ? 'You can now list a property and start hearing from students looking for a place to stay.'
          : 'You can now browse verified student housing and message hosts directly.'}</p>
      `,
      ctaLabel: isLandlord ? 'List a property' : 'Browse listings',
      ctaUrl: isLandlord ? `${APP_URL}/list` : `${APP_URL}/search`,
    }),
  };
}

// --- KYC / identity verification ----------------------------------------

export function kycApprovedEmail(opts: { name?: string | null }): EmailPayload {
  const name = opts.name?.trim() || 'there';
  return {
    subject: 'You’re verified on UniStay',
    html: wrapEmail({
      preheader: 'Your identity verification was approved.',
      heading: `You're verified, ${esc(name)}`,
      bodyHtml: `
        <p>Your identity verification has been approved. Your profile now shows the verified badge, which helps build trust with other students and hosts.</p>
      `,
      ctaLabel: 'View your profile',
      ctaUrl: `${APP_URL}/settings`,
    }),
  };
}

export function kycRejectedEmail(opts: { name?: string | null; reason?: string | null }): EmailPayload {
  const name = opts.name?.trim() || 'there';
  return {
    subject: 'Action needed: identity verification',
    html: wrapEmail({
      preheader: 'We couldn’t verify your identity with the documents provided.',
      heading: `We couldn't verify your identity`,
      bodyHtml: `
        <p>Hi ${esc(name)}, we weren't able to complete your identity verification.</p>
        ${opts.reason ? `<p style="margin:12px 0;padding:12px 16px;background:#faf9fc;border-radius:8px;color:#6b6480;"><strong>Reason:</strong> ${esc(opts.reason)}</p>` : ''}
        <p>You can restart verification at any time from your account settings.</p>
      `,
      ctaLabel: 'Restart verification',
      ctaUrl: `${APP_URL}/settings`,
    }),
  };
}

// --- Inquiries & bookings -------------------------------------------------

export function newInquiryEmail(opts: {
  landlordName?: string | null;
  studentName?: string | null;
  listingTitle: string;
  message: string;
}): EmailPayload {
  const landlordName = opts.landlordName?.trim() || 'there';
  const studentName = opts.studentName?.trim() || 'A student';
  return {
    subject: `New inquiry: ${opts.listingTitle}`,
    html: wrapEmail({
      preheader: `${studentName} messaged you about ${opts.listingTitle}.`,
      heading: 'New inquiry on your listing',
      bodyHtml: `
        <p>Hi ${esc(landlordName)}, ${esc(studentName)} sent a message about <strong>${esc(opts.listingTitle)}</strong>:</p>
        <p style="margin:12px 0;padding:12px 16px;background:#faf9fc;border-radius:8px;color:#3f3350;">${esc(opts.message)}</p>
      `,
      ctaLabel: 'Reply in Messages',
      ctaUrl: `${APP_URL}/messages`,
    }),
  };
}

export function bookingRequestEmail(opts: {
  landlordName?: string | null;
  studentName?: string | null;
  listingTitle: string;
  moveIn?: string | null;
}): EmailPayload {
  const landlordName = opts.landlordName?.trim() || 'there';
  const studentName = opts.studentName?.trim() || 'A student';
  return {
    subject: `Booking request: ${opts.listingTitle}`,
    html: wrapEmail({
      preheader: `${studentName} requested to book ${opts.listingTitle}.`,
      heading: 'New booking request',
      bodyHtml: `
        <p>Hi ${esc(landlordName)}, ${esc(studentName)} requested to book <strong>${esc(opts.listingTitle)}</strong>${opts.moveIn ? `, moving in ${esc(opts.moveIn)}` : ''}.</p>
        <p>Accept or decline the request from your Messages inbox.</p>
      `,
      ctaLabel: 'Review request',
      ctaUrl: `${APP_URL}/messages`,
    }),
  };
}

export function bookingStatusEmail(opts: {
  studentName?: string | null;
  listingTitle: string;
  status: 'accepted' | 'declined' | 'confirmed';
}): EmailPayload {
  const studentName = opts.studentName?.trim() || 'there';
  if (opts.status === 'confirmed') {
    return {
      subject: `Booking confirmed: ${opts.listingTitle}`,
      html: wrapEmail({
        preheader: `Your booking for ${opts.listingTitle} is confirmed.`,
        heading: 'Your booking is confirmed',
        bodyHtml: `<p>Hi ${esc(studentName)}, the host confirmed your booking for <strong>${esc(opts.listingTitle)}</strong>. You're all set.</p>`,
        ctaLabel: 'View in Messages',
        ctaUrl: `${APP_URL}/messages`,
      }),
    };
  }
  const accepted = opts.status === 'accepted';
  return {
    subject: accepted ? `Booking accepted: ${opts.listingTitle}` : `Booking update: ${opts.listingTitle}`,
    html: wrapEmail({
      preheader: accepted
        ? `Your booking request for ${opts.listingTitle} was accepted.`
        : `Your booking request for ${opts.listingTitle} was declined.`,
      heading: accepted ? 'Your booking request was accepted' : 'Your booking request was declined',
      bodyHtml: accepted
        ? `<p>Hi ${esc(studentName)}, good news — the host reserved <strong>${esc(opts.listingTitle)}</strong> for you. Head to Messages to sort out the contract and payment with the host.</p>`
        : `<p>Hi ${esc(studentName)}, the host declined your booking request for <strong>${esc(opts.listingTitle)}</strong>. Keep browsing — there are other listings that might be a better fit.</p>`,
      ctaLabel: accepted ? 'View in Messages' : 'Browse listings',
      ctaUrl: accepted ? `${APP_URL}/messages` : `${APP_URL}/search`,
    }),
  };
}

// Booking ended without a landlord decision: the student withdrew, the host
// cancelled an accepted booking, or the room was rented to someone else.
// Also tells other applicants when the room is reserved for someone else or freed again.
export type BookingClosedReason = 'withdrawn' | 'host_cancelled' | 'rented' | 'reserved' | 'released' | 'unavailable';

export function bookingClosedEmail(opts: {
  name?: string | null;
  otherName?: string | null;
  listingTitle: string;
  reason: BookingClosedReason;
}): EmailPayload {
  const name = esc(opts.name?.trim() || 'there');
  const other = esc(opts.otherName?.trim() || (opts.reason === 'withdrawn' ? 'The student' : 'The host'));
  const title = `<strong>${esc(opts.listingTitle)}</strong>`;
  const copy = {
    withdrawn: {
      heading: 'A booking request was withdrawn',
      body: `${other} withdrew their booking request for ${title}. If the room was on hold, it is available again.`,
      cta: ['View in Messages', `${APP_URL}/messages`],
    },
    host_cancelled: {
      heading: 'Your booking was cancelled',
      body: `${other} cancelled your booking for ${title}. Keep browsing — there are other listings that might fit.`,
      cta: ['Browse listings', `${APP_URL}/search`],
    },
    rented: {
      heading: 'This room has been rented',
      body: `${title} has been rented to someone else, so your booking request was closed. Keep browsing — there are other listings that might fit.`,
      cta: ['Browse listings', `${APP_URL}/search`],
    },
    reserved: {
      heading: 'You’re on the waitlist',
      body: `the host reserved ${title} for another student. Your request stays open, and we’ll email you if the room becomes available again.`,
      cta: ['Browse listings', `${APP_URL}/search`],
    },
    unavailable: {
      heading: 'This listing is no longer available',
      body: `${title} is no longer available, so your booking request was closed. Keep browsing — there are other listings that might fit.`,
      cta: ['Browse listings', `${APP_URL}/search`],
    },
    released: {
      heading: 'The room is available again',
      body: `${title} is available again, and your booking request is back with the host.`,
      cta: ['View in Messages', `${APP_URL}/messages`],
    },
  }[opts.reason];
  return {
    subject: `Booking update: ${opts.listingTitle}`,
    html: wrapEmail({
      preheader: copy.heading,
      heading: copy.heading,
      bodyHtml: `<p>Hi ${name}, ${copy.body}</p>`,
      ctaLabel: copy.cta[0],
      ctaUrl: copy.cta[1],
    }),
  };
}

// --- Support tickets -------------------------------------------------------

export function supportTicketCreatedEmail(opts: {
  name?: string | null;
  ticketNo: number;
  subject: string;
}): EmailPayload {
  const name = opts.name?.trim() || 'there';
  return {
    subject: `We got your message [Ticket #${opts.ticketNo}]`,
    html: wrapEmail({
      preheader: `Ticket #${opts.ticketNo} has been opened.`,
      heading: `We've got your message`,
      bodyHtml: `
        <p>Hi ${esc(name)}, thanks for reaching out. We've opened <strong>ticket #${opts.ticketNo}</strong>: "${esc(opts.subject)}".</p>
        <p>Our support team will reply here as soon as possible.</p>
      `,
      ctaLabel: 'View ticket',
      ctaUrl: `${APP_URL}/messages`,
    }),
  };
}

export function supportTicketReplyEmail(opts: {
  name?: string | null;
  ticketNo: number;
  subject: string;
}): EmailPayload {
  const name = opts.name?.trim() || 'there';
  return {
    subject: `New reply on ticket #${opts.ticketNo}`,
    html: wrapEmail({
      preheader: `Support replied to ticket #${opts.ticketNo}.`,
      heading: 'Support replied to your ticket',
      bodyHtml: `
        <p>Hi ${esc(name)}, you have a new reply on <strong>ticket #${opts.ticketNo}</strong>: "${esc(opts.subject)}".</p>
      `,
      ctaLabel: 'View reply',
      ctaUrl: `${APP_URL}/messages`,
    }),
  };
}

export function supportTicketResolvedEmail(opts: {
  name?: string | null;
  ticketNo: number;
  subject: string;
}): EmailPayload {
  const name = opts.name?.trim() || 'there';
  return {
    subject: `Ticket #${opts.ticketNo} resolved`,
    html: wrapEmail({
      preheader: `Ticket #${opts.ticketNo} has been marked resolved.`,
      heading: 'Your ticket has been resolved',
      bodyHtml: `
        <p>Hi ${esc(name)}, <strong>ticket #${opts.ticketNo}</strong>: "${esc(opts.subject)}" has been marked resolved. If this didn't fully solve things, just reply to reopen it.</p>
      `,
      ctaLabel: 'View ticket',
      ctaUrl: `${APP_URL}/messages`,
    }),
  };
}

// --- Chat --------------------------------------------------------------------

export function newMessageEmail(opts: {
  name?: string | null;
  fromName?: string | null;
  about: string;
  preview: string;
}): EmailPayload {
  const name = opts.name?.trim() || 'there';
  const from = opts.fromName?.trim() || 'Someone';
  const preview = opts.preview.length > 300 ? `${opts.preview.slice(0, 300)}…` : opts.preview;
  return {
    subject: `New message from ${from}`,
    html: wrapEmail({
      preheader: `${from} sent you a message about ${opts.about}.`,
      heading: 'You have a new message',
      bodyHtml: `
        <p>Hi ${esc(name)}, ${esc(from)} sent you a message about <strong>${esc(opts.about)}</strong>:</p>
        <p style="margin:12px 0;padding:12px 16px;background:#faf9fc;border-radius:8px;color:#3f3350;">${esc(preview)}</p>
      `,
      ctaLabel: 'Reply in Messages',
      ctaUrl: `${APP_URL}/messages`,
    }),
  };
}

// --- Admin alerts --------------------------------------------------------------
// New work for the admin team. ADMIN_APP_URL (the admin panel) adds a button.

export function adminAlertEmail(opts: { subject: string; body: string; path: string }): EmailPayload {
  const adminUrl = process.env.ADMIN_APP_URL?.replace(/\/$/, '');
  return {
    subject: `[Admin] ${opts.subject}`,
    html: wrapEmail({
      preheader: opts.body,
      heading: opts.subject,
      bodyHtml: `<p>${esc(opts.body)}</p>`,
      ...(adminUrl ? { ctaLabel: 'Open admin panel', ctaUrl: `${adminUrl}${opts.path}` } : {}),
    }),
  };
}
