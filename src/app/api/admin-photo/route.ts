import { NextRequest, NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/session'
import heicConvert from 'heic-convert'
import { getPhoto, putPhoto } from '@/lib/r2'
import { shrinkPhoto } from '@/lib/shrink-photo'
import { canAdminOpenChatFile, isAdminSentChatFile } from '@/lib/data'

export async function GET(req: NextRequest) {
  const session = await getAdminSession()
  if (!session) return new NextResponse('Unauthorized', { status: 401 })

  const key = req.nextUrl.searchParams.get('key')
  if (!key) return new NextResponse('Missing key', { status: 400 })

  // Only the object namespaces the admin UI actually renders — listing photos,
  // user-uploaded documents and profile photos. Prevents this authenticated proxy from being used to
  // read arbitrary objects in the bucket, and blocks path traversal in the key.
  if (key.includes('..') || !/^(listings|documents|avatars|chat)\/[A-Za-z0-9._/-]+$/.test(key)) {
    return new NextResponse('Invalid key', { status: 400 })
  }
  // Chat attachments (chat/<inquiryId>/<file>) are private to the conversation:
  // only CASA conversations (the admin is the host), reported ones, or files the admin sent.
  if (key.startsWith('chat/') && !(await canAdminOpenChatFile(key.split('/')[1] ?? '')) && !(await isAdminSentChatFile(key))) {
    return new NextResponse('Forbidden', { status: 403 })
  }

  const photo = await getPhoto(key)
  if (!photo) return new NextResponse('Not found', { status: 404 })

  // Photos uploaded before the HEIC converter existed are stored as HEIC, which browsers
  // can't show. Convert once and overwrite the object in place (same key), so the next
  // read — here or in the student app — gets the JPEG.
  if (photo.contentType === 'image/heic') {
    try {
      const jpeg = await shrinkPhoto(Buffer.from(await heicConvert({ buffer: Buffer.from(photo.body), format: 'JPEG', quality: 0.9 })))
      await putPhoto(key, jpeg, 'image/jpeg')
      photo.body = jpeg
      photo.contentType = 'image/jpeg'
    } catch (err) {
      console.error('[GET /api/admin-photo] HEIC conversion failed', key, err)
    }
  }

  // ?download=<filename> saves the file under its original name instead of opening it.
  const download = req.nextUrl.searchParams.get('download')
  const ascii = download?.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return new NextResponse(Buffer.from(photo.body), {
    headers: {
      'Content-Type': photo.contentType,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      ...(download ? { 'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(download)}` } : {}),
    },
  })
}
