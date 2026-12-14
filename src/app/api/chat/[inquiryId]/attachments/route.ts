import { NextRequest, NextResponse } from 'next/server';
import heicConvert from 'heic-convert';
import { adminAuth } from '@/lib/firebase-admin';
import { d1Query } from '@/lib/d1';
import { uploadToR2, attachmentUrls } from '@/lib/r2';
import { bearerToken, verifyParticipant, resolveRecipient, isBlockedPair, bumpInquiryAndNotify, emailNewMessage } from '@/lib/chat';
import { sniffMime } from '@/lib/sniff-mime';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const HEIC_TYPES = ['image/heic', 'image/heif'];
const DOCUMENT_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
const EXT_FOR_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};
const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024; // 15 MB

// POST /api/chat/[inquiryId]/attachments — upload a photo or document and post it as a message.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ inquiryId: string }> }
) {
  const token = bearerToken(req);
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let uid: string;
  try {
    const decoded = await adminAuth.verifyIdToken(token, true); // true: a ban (revoked tokens) applies immediately
    uid = decoded.uid;
  } catch {
    return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  }

  const { inquiryId } = await params;

  if (!(await verifyParticipant(uid, inquiryId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const inquiry = await resolveRecipient(uid, inquiryId);
  const recipientId = inquiry?.recipientId ?? null;

  if (inquiry && inquiry.type !== 'support' && recipientId && (await isBlockedPair(uid, recipientId))) {
    return NextResponse.json({ error: 'Cannot message this user' }, { status: 403 });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid form data' }, { status: 400 });
  }

  const file = formData.get('file') as File | null;
  const kind = formData.get('kind') as string | null;

  if (!file || (kind !== 'photo' && kind !== 'document')) {
    return NextResponse.json({ error: 'file and kind (photo|document) are required' }, { status: 400 });
  }

  const allowedTypes = kind === 'photo' ? PHOTO_TYPES : DOCUMENT_TYPES;
  const maxBytes = kind === 'photo' ? MAX_PHOTO_BYTES : MAX_DOCUMENT_BYTES;

  if (!allowedTypes.includes(file.type)) {
    return NextResponse.json(
      { error: kind === 'photo' ? 'Only JPEG, PNG, WebP and HEIC images are allowed' : 'Only PDF and Word documents are allowed' },
      { status: 400 }
    );
  }
  if (file.size > maxBytes) {
    return NextResponse.json({ error: `File must be under ${maxBytes / (1024 * 1024)} MB` }, { status: 400 });
  }

  let buffer = Buffer.from(await file.arrayBuffer());

  // The declared file.type is whatever the browser/client claims — sniff the
  // actual bytes so a renamed/relabeled file can't sneak past the allow-list.
  const sniffed = sniffMime(buffer, file.type);
  if (!sniffed || !allowedTypes.includes(sniffed)) {
    return NextResponse.json({ error: 'File content does not match its declared type' }, { status: 400 });
  }
  let contentType = sniffed;
  // From the sniffed type, never the filename: a name without a dot ("Lease agreement")
  // used to become the "extension", putting a space in the R2 key and breaking its link.
  let ext = EXT_FOR_TYPE[contentType] ?? 'bin';

  if (kind === 'photo' && HEIC_TYPES.includes(contentType)) {
    try {
      const jpegBuffer = await heicConvert({ buffer, format: 'JPEG', quality: 0.9 });
      buffer = Buffer.from(jpegBuffer);
      contentType = 'image/jpeg';
      ext = 'jpg';
    } catch (err) {
      console.error('[POST /api/chat/[inquiryId]/attachments] HEIC conversion failed:', err);
      return NextResponse.json({ error: 'Could not process this HEIC photo. Try converting it to JPEG first.' }, { status: 400 });
    }
  }

  const r2Key = `chat/${inquiryId}/${crypto.randomUUID()}.${ext}`;

  try {
    await uploadToR2(r2Key, buffer, contentType);
  } catch (err) {
    console.error('[POST /api/chat/[inquiryId]/attachments]', err);
    return NextResponse.json({ error: 'Upload to storage failed. Please try again.' }, { status: 500 });
  }

  const messageId = crypto.randomUUID();
  const now = Date.now();
  const metadata = {
    name: file.name,
    size: `${(file.size / 1024).toFixed(0)} KB`,
    mime: contentType,
    r2Key,
    kind,
  };

  await d1Query(
    `INSERT INTO messages (id, inquiry_id, sender_id, body, msg_type, metadata, created_at)
     VALUES (?, ?, ?, ?, 'file', ?, ?)`,
    [messageId, inquiryId, uid, file.name, JSON.stringify(metadata), now]
  );
  await bumpInquiryAndNotify(inquiryId, recipientId, now);
  await emailNewMessage(inquiryId, uid, recipientId, `Sent a file: ${file.name}`, now);

  // Include the links so the sender can open what they just sent without reloading.
  return NextResponse.json({ id: messageId, created_at: now, metadata: { ...metadata, ...attachmentUrls(r2Key, file.name) } });
}
