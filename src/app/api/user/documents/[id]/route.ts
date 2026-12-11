import { NextRequest, NextResponse } from 'next/server';
import { adminAuth } from '@/lib/firebase-admin';
import { d1Query } from '@/lib/d1';
import { deleteFromR2, getSignedUrl } from '@/lib/r2';

function bearerToken(req: NextRequest): string | null {
  const h = req.headers.get('authorization') ?? '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}

type DocRow = { id: string; user_id: string; r2_key: string; file_name: string };

// Resolves the signed-in user's own document, or the error response to send.
async function ownDocument(req: NextRequest, id: string): Promise<DocRow | NextResponse> {
  const token = bearerToken(req);
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let uid: string;
  try {
    uid = (await adminAuth.verifyIdToken(token)).uid;
  } catch {
    return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  }

  const [doc] = await d1Query<DocRow>(
    'SELECT id, user_id, r2_key, file_name FROM user_documents WHERE id = ?',
    [id]
  );
  if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  if (doc.user_id !== uid) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return doc;
}

// GET /api/user/documents/[id] — a short-lived link to view one of the
// signed-in user's documents (opens inline; ?download=1 saves it instead).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const doc = await ownDocument(req, (await params).id);
  if (doc instanceof NextResponse) return doc;

  const disposition = req.nextUrl.searchParams.get('download') ? 'attachment' : 'inline';
  const url = getSignedUrl(doc.r2_key, 7200, {
    'response-content-disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`,
  });
  return NextResponse.json({ url });
}

// DELETE /api/user/documents/[id] — remove one of the signed-in user's uploaded documents.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const doc = await ownDocument(req, (await params).id);
  if (doc instanceof NextResponse) return doc;

  try {
    await deleteFromR2(doc.r2_key);
  } catch (err) {
    console.error('[DELETE /api/user/documents/[id]]', err);
    return NextResponse.json({ error: 'Failed to delete file. Please try again.' }, { status: 500 });
  }

  await d1Query('DELETE FROM user_documents WHERE id = ?', [doc.id]);

  return NextResponse.json({ ok: true });
}
