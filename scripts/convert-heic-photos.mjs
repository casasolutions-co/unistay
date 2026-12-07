// One-off: convert every HEIC/HEIF object in R2 (listing photos, avatars, chat
// attachments, documents) to JPEG and store it the way new uploads are stored:
// same path, `.jpg` key, ContentType image/jpeg — then repoint every D1 row that
// referenced the old key. The old .heic objects are kept until --delete-old, so
// cached search results that still sign the old key keep working meanwhile.
//
//   node scripts/convert-heic-photos.mjs                 dry run: lists what it would do
//   node scripts/convert-heic-photos.mjs --apply         convert + repoint D1
//   node scripts/convert-heic-photos.mjs --delete-old    delete .heic objects nothing references any more
//
// Needs in .env.local: R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
// CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_API_TOKEN.
import pkg from '@next/env'
const { loadEnvConfig } = pkg
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import heicConvert from 'heic-convert'
import sharp from 'sharp'

loadEnvConfig(process.cwd())

const apply = process.argv.includes('--apply')
const deleteOld = process.argv.includes('--delete-old')
const env = (n) => { const v = process.env[n]; if (!v) throw new Error(`${n} is not set`); return v }

const Bucket = env('R2_BUCKET_NAME')
const s3 = new S3Client({
  region: 'auto',
  endpoint: `https://${env('CLOUDFLARE_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: env('R2_ACCESS_KEY_ID'), secretAccessKey: env('R2_SECRET_ACCESS_KEY') },
})

async function d1(sql, params = []) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env('CLOUDFLARE_ACCOUNT_ID')}/d1/database/${env('CLOUDFLARE_D1_DATABASE_ID')}/query`,
    { method: 'POST', headers: { Authorization: `Bearer ${env('CLOUDFLARE_API_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }) },
  )
  const json = await res.json()
  if (!json.success) throw new Error(`D1: ${JSON.stringify(json.errors ?? json)}`)
  return json.result[0]
}

// Every column that stores an R2 key. verification_docs is legacy and may not exist.
const tables = new Set((await d1("SELECT name FROM sqlite_master WHERE type = 'table'")).results.map(r => r.name))
const REFS = [
  ['listing_photos',    'SELECT COUNT(*) n FROM listing_photos WHERE r2_key = ?',
                        'UPDATE listing_photos SET r2_key = ? WHERE r2_key = ?'],
  ['users',             'SELECT COUNT(*) n FROM users WHERE photo_key = ?',
                        'UPDATE users SET photo_key = ? WHERE photo_key = ?'],
  ['user_documents',    'SELECT COUNT(*) n FROM user_documents WHERE r2_key = ?',
                        "UPDATE user_documents SET r2_key = ?, content_type = 'image/jpeg' WHERE r2_key = ?"],
  ['verification_docs', 'SELECT COUNT(*) n FROM verification_docs WHERE r2_key = ?',
                        'UPDATE verification_docs SET r2_key = ? WHERE r2_key = ?'],
  ['messages',          "SELECT COUNT(*) n FROM messages WHERE msg_type = 'file' AND json_extract(metadata, '$.r2Key') = ?",
                        "UPDATE messages SET metadata = json_set(metadata, '$.r2Key', ?1, '$.mime', 'image/jpeg') WHERE msg_type = 'file' AND json_extract(metadata, '$.r2Key') = ?2"],
].filter(([t]) => tables.has(t))

async function refCount(key) {
  let n = 0
  for (const [, count] of REFS) n += (await d1(count, [key])).results[0].n
  return n
}

// All HEIC keys in the bucket, any prefix.
const keys = []
let ContinuationToken
do {
  const page = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken }))
  for (const o of page.Contents ?? []) if (/\.hei[cf]$/i.test(o.Key)) keys.push(o.Key)
  ContinuationToken = page.NextContinuationToken
} while (ContinuationToken)

const stats = { converted: 0, orphan: 0, deleted: 0, stillUsed: 0, failed: 0 }

for (const oldKey of keys) {
  const newKey = oldKey.replace(/\.hei[cf]$/i, '.jpg')
  try {
    if (deleteOld) {
      // Only delete once nothing points at it (i.e. --apply already repointed it).
      if (await refCount(oldKey) > 0) { console.log(`still referenced, kept: ${oldKey}`); stats.stillUsed++; continue }
      await s3.send(new DeleteObjectCommand({ Bucket, Key: oldKey }))
      console.log(`deleted ${oldKey}`); stats.deleted++
      continue
    }

    const refs = await refCount(oldKey)
    if (refs === 0) { console.log(`orphan (no DB row), skipped: ${oldKey}`); stats.orphan++; continue }

    const obj = await s3.send(new GetObjectCommand({ Bucket, Key: oldKey }))
    const bytes = Buffer.from(await obj.Body.transformToByteArray())
    // The admin-photo proxy already rewrote some to JPEG under the .heic key: just re-key those.
    const jpegIn = obj.ContentType === 'image/jpeg' ? bytes : Buffer.from(await heicConvert({ buffer: bytes, format: 'JPEG', quality: 0.9 }))
    let img = sharp(jpegIn).rotate()
    // Documents (ID scans, contracts) keep full resolution so they stay legible.
    if (!oldKey.startsWith('documents/')) img = img.resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
    const jpeg = await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer()

    if (apply) {
      await s3.send(new PutObjectCommand({ Bucket, Key: newKey, Body: jpeg, ContentType: 'image/jpeg' }))
      // Upload first, then repoint: a failure in between leaves the old key working.
      for (const [, , update] of REFS) await d1(update, [newKey, oldKey])
    }
    console.log(`${apply ? 'converted' : 'would convert'} ${oldKey} → ${newKey} (${refs} DB ref${refs === 1 ? '' : 's'}, ${bytes.length} → ${jpeg.length} bytes)`)
    stats.converted++
  } catch (err) {
    console.error(`FAILED ${oldKey}:`, err.message)
    stats.failed++
  }
}

console.log(`\n${keys.length} HEIC keys · ` + (deleteOld
  ? `${stats.deleted} deleted · ${stats.stillUsed} still referenced · ${stats.failed} failed`
  : `${stats.converted} ${apply ? 'converted' : 'to convert'} · ${stats.orphan} orphans skipped · ${stats.failed} failed`))
if (!apply && !deleteOld) console.log('Dry run — rerun with --apply to write.')

