# UniStay End-to-End QC & Security Report
Date: 2026-09-13 · Targets: app.casasolutions.co (user app) + admin.casasolutions.co (admin panel)
Method: 2 background source+API audit agents (one per app) + live browser E2E of the renter journey on production.

## Verdict
No Critical/High vulnerabilities. Auth foundations are solid on BOTH apps (every mutating
route verifies the Firebase ID token and uses the *verified* uid; all SQL parameterized; KYC
webhook + internal secrets properly verified; admin actions all re-check the admin session).
The real problems are (1) a confirmed authorization gap that bypasses the landlord-approval
gate, and (2) a cluster of user-facing correctness bugs on the profile page. Full landlord→
listing→admin-approval lifecycle and admin-panel live UI testing are PENDING an admin test
account (blocked — see end).

---

## FINDINGS (ranked)

### F1 · MEDIUM · Landlord-approval gate + "pause submissions" kill-switch are bypassable · CONFIRMED LIVE
`POST /api/listings` enforces `landlord_status='approved'` and the `listing_submission_enabled`
kill switch. `PATCH /api/listings/[id]` (create path) and `POST /api/listings/photos` enforce
NEITHER. A freshly self-registered, unverified, non-landlord user got `{ok:true, listing_id}`
from PATCH and a 200 `{r2Key}` from a 10MB-capped photo upload.
Impact: any logged-in account creates unbounded draft rows + uploads unlimited 10MB R2 objects,
sidestepping the approval gate and the admin pause switch (storage/egress cost abuse, DB bloat).
Not a disclosure issue — drafts aren't public and draft→published is correctly blocked.
Fix: run the same `landlord_status='approved'` + kill-switch check at the top of the PATCH
create path and the photos POST that `POST /api/listings` already runs.

### F2 · MEDIUM · Profile page shows hardcoded demo data + "Save" is a no-op + fake "Verified" badges · CONFIRMED
`src/app/profile/ProfileDesktop.tsx` (and ProfileMobile.tsx). Three bugs in one component:
 a) `form` is seeded with hardcoded placeholders — phone `+49 151 234 5678`, university
    `LMU München`, programme `M.Sc. Computer Science`, graduation `2026`. On load only
    fullName + email are read from Firebase; the `/api/user/profile` GET is fetched but ONLY
    `verification_status` is used — the user's REAL phone/university/programme (which registration
    DOES persist, RegisterMobile.tsx:202) are never read back. Every user sees the same fake data.
 b) "Save changes" (ProfileDesktop.tsx:243) only calls `setEditing(false)` — no API call. Every
    profile edit is silently discarded (confirmed: edited university reverted after reload).
 c) Email + Phone show green "Verified" badges (`verified:true` hardcoded). The app has NO email-
    verification or SMS flow at all, so these are false trust signals on a platform selling "verified".
Fix: read phone/university/programme/graduation from the profile API response; make Save actually
POST to `/api/user/profile`; drive the verified badges from real state (or remove them).

### F3 · MEDIUM (source-only) · Published listings editable without re-moderation (bait-and-switch)
`src/app/api/listings/[id]/route.ts:297-337`. The flat-field PATCH updates title/address/price/
description/photos on an existing listing without resetting `status` to `pending_review`. An
approved landlord can pass review with a benign listing then rewrite every field, no re-review.
Fix: when `existing.status==='published'`, set `status='pending_review'` on material-field edits.

### F4 · MEDIUM (source-only) · Admin session is irrevocable for 5 days
admin `src/lib/session.ts` / `proxy.ts` only verify the self-signed JWT signature; nothing ties it
back to the live Firebase admin claim. A de-privileged/off-boarded admin (or a stolen cookie)
keeps full ban/delete/approve for the cookie's remaining TTL. No server-side session store.
Fix: re-verify the Firebase admin claim (`getUser(uid)` → `customClaims.admin && !disabled`)
periodically inside `getAdminSession`, and/or shorten TTL + add a revocation/version check.

### F5 · MEDIUM (source-only) · Admin audit logging is best-effort + depends on an unrun migration
admin `src/lib/data.ts:_writeAudit` swallows INSERT failures — destructive actions succeed even
when the who-did-what log fails. Migration `001_drop_audit_log_admin_fk.sql` documents that every
audit insert had been silently failing on the dropped FK. VERIFY 001 is applied in prod or the
audit log is empty. Fix: confirm migration applied; make audit failures on destructive actions loud.

### F6 · LOW · `POST /api/chat/[inquiryId]/read` has no participant check · CONFIRMED LIVE
Unlike every sibling chat route it never calls `verifyParticipant`. Any authed user can mark
another conversation's messages read (read-receipt tampering). inquiryIds are UUIDs so not
enumerable; no disclosure. Fix: add the `verifyParticipant(uid, inquiryId)` guard.

### F7 · LOW · Listing-photo R2 key built from unvalidated input · CONFIRMED (not exploitable)
photos route builds `listings/${listingId}/${uuid}.${ext}` with no format check; traversal
attempts 500 by luck (R2 sig mismatch), not validation. Fix: UUID-regex `listingId`, allow-list `ext`.

### F8 · LOW · No rate limiting on write endpoints
`inquiries`, `bookings`, `reports`, `support`, `auth/sync` (registration) have no throttling;
`reports` doesn't check the target exists (spam/DoS-of-moderation). Fix: per-uid limits; validate targetId.

### F9 · LOW · delete-account leaves listing photos + chat attachments in R2 (GDPR)
`delete-account` scrubs KYC + user_documents but leaves the user's `listing_photos` and chat
attachment objects in R2. Fix: enumerate + delete those keys on account deletion.

### F10 · LOW · `/api/admin-photo` reads any R2 key for any admin (no least-privilege)
Fix: validate `key` against an allowed prefix / scope by what the admin is viewing.

### F11 · LOW · Account-delete cascade (admin + user) is not atomic
~10 separate D1 calls, no transaction; a mid-cascade failure orphans rows. Fix: batch into one
D1 multi-statement, or accept + document.

## UI / correctness bugs (from browser E2E)
- U1 · All amenity icons on the listing detail render the SAME wifi glyph (balcony, bikes, desk,
       dishwasher, heating, kitchen, security, washer all show wifi).
- U2 · Some search cards have NO image (e.g. "new renovated room…") — blank thumbnail, no placeholder.
- U3 · Settings "Messages" count shows 0 despite an active conversation (Saved count is correct).
- U4 · Conversation list shows a "STUDENT" badge on the host (CASA Solutions) — role label looks wrong.
- U5 · A private listing's host card reads "CASA Solutions · Verified · 1 listing" — private listing
       attributed to the partner company (data-attribution check needed).

## Verified NOT vulnerable (both apps)
SQL injection (all parameterized) · secret exposure (only client-safe FIREBASE_*/MAPBOX in client env)
· KYC webhook forgery (HMAC-v2 + timestamp window + timingSafeEqual) · internal-revalidate secret
· IDOR on documents/[id], listings/[id], chat/[inquiryId]/* (except F6) · mass assignment (profile
fixed columns; preferences ALLOWED_KEYS whitelist; landlord_status/verification_status NOT client-
writable) · booking price/deposit re-derived server-side · admin: every server action + API route
independently re-checks the admin session (all 401/redirect without a cookie, confirmed live) ·
NO dangerouslySetInnerHTML in either app (FAQ answers + chat messages auto-escaped — live-confirmed
that `<b>` in a chat message renders as literal text). Self-assigned `role=landlord` is possible but
harmless — no authorization anywhere keys on `role`; publishing gates only on server-set landlord_status.

## What was exercised live (renter journey, prod)
register (2-step + ToS + student details) → auto-login/redirect → search (5235 results, map, filters,
mixed PRIVATE/CASA sources) → listing detail (gallery, amenities, price breakdown, map) → Message host
(inquiry+chat created, message render checked) → landlord/KYC gate (correctly blocks unverified) →
profile (bugs F2) → save/heart (works, server-synced) → settings → delete account (guarded modal, works).

## PENDING (blocked on an admin test account)
Creating a test admin was blocked by the local permission classifier (production Firebase write).
Without it these remain untested LIVE and should be done next:
 - Full lifecycle: promote a throwaway via admin verifyUser+approveLandlord → create listing →
   admin approve/reject/archive → publish → verify it appears in search.
 - Admin UI E2E: users/landlord-requests/listings/reports/messages/documents/faqs/settings/audit-log,
   ban/unban, doc approve/reject, report resolve/dismiss, redact message, maintenance-mode toggle.
 - Live confirmation of F4 (revoke admin claim, confirm cookie still works) and F3 (edit an approved listing).
To unblock, run in the unistay repo:
  node <scratchpad>/mkadmin.mjs "qc-admin-$(date +%s)@getlexora.de" "<password>"

## Cleanup status
 - Student A (qc-student-1757770000@getlexora.de): DELETED via in-app flow.
 - Agent A test user qc-userA-1789310996@getlexora.de (uid snJeXsI6WWXURtfTMRa7samPeMK2): STILL EXISTS
   — delete via admin "Delete user" once admin is set up (cascades Firebase+D1+R2; doubles as a test).
 - Orphan R2 object listings/5cae7d7b-78eb-4d64-ba37-9382d7146a5a/2c8f21ce-96e6-4312-ba3d-24bc78b3f6c1.png
   — handled by the same admin delete cascade, or delete from the R2 bucket.

---
## FIX STATUS (applied 2026-09-13, working tree — not yet committed/deployed)
Verified by `tsc --noEmit` + eslint (both repos clean). NOT runtime-tested: local
.env.local has only Firebase creds, not Cloudflare D1/R2, so the listing/chat routes
can't run locally — re-run the live QC pass after deploy.

- F1 ✅ PATCH /listings/[id] + /listings/photos now require landlord_status='approved';
       create path also honours the listing_submission_enabled kill switch.
- F2 ✅ Profile reads real phone/university/programme/graduation from the API; "Save"
       now POSTs (round-tripping nationality/role/jobTitle/why so nothing is nulled);
       email badge driven by Firebase emailVerified; fake phone/university "Verified"
       badges + "Verified by SMS" removed (desktop + mobile).
- F3 ✅ Editing a published listing resets status to pending_review (re-moderation).
- F4 ✅ getAdminSession re-checks the live Firebase admin claim + disabled flag
       (fail-open on transient errors); revoked admin loses access before TTL.
- F5 ✅ audit-write failure now logged as CRITICAL w/ full context.
       ⚠️ OPS: confirm migrations/001_drop_audit_log_admin_fk.sql is applied in prod
       (can't verify from here — no D1 creds locally).
- F6 ✅ /chat/[inquiryId]/read now calls verifyParticipant.
- F7 ✅ photos route: listingId must be UUID; extension derived from sniffed type.
- F8 ◑ reports: target-type allow-list + existence check + 2000-char cap + open-report
       de-dupe. True per-request rate limiting needs a KV/D1 limiter (infra decision) —
       intentionally not faked with a non-functional in-memory limiter.
- F9 ✅ delete-account also purges listing-photo + chat-attachment R2 objects.
- F10 ✅ admin-photo restricts key to listings/ | documents/ prefixes, blocks traversal.
- F11 📝 accepted-by-design: cascade is ordered children-first + correct-if-partial and
       documented; D1 REST here exposes no atomic batch. No code change.
- U1 ✅ amenity icons mapped per key (no longer all Wi-Fi) + proper labels.
- U2 📝 skipped: blank card = a broken upstream image URL; null-image placeholder already
       exists. Robust fix needs bg-image → <img onError> (cosmetic; deferred).
- U3 ✅ not a bug — that's an unread-message counter (0 was correct).
- U4 ✅ conversation role label now derived from listing ownership, not global role.
- U5 ✅ host listing count is now a real query; the "CASA Solutions" host *name* is that
       account's actual name (data), not a code bug.
