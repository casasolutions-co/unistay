// Self-check for the booking SQL (src/lib/bookings.ts, the chat booking states, and the
// admin panel's Bookings queries) against an in-memory SQLite built from schema.sql.
// Run: node scripts/selfcheck-bookings-sql.mjs   (needs Node 22.5+ for node:sqlite)
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
const db = new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
db.exec(readFileSync(new URL('./migrate-bookings.sql', import.meta.url), 'utf8').split('-- Backfill')[0])
try { db.exec("ALTER TABLE listings ADD COLUMN source TEXT") } catch {}
try { db.exec("ALTER TABLE inquiries ADD COLUMN type TEXT DEFAULT 'booking'") } catch {}
const now = Date.now(), old = now - 20 * 86400000
db.exec(`INSERT INTO users (id, email, name) VALUES ('mia','m@x','Mia Muster'),('leo','l@x','Leo L'),('jonas','j@x','Jonas H'),('sara','s@x','Sara')`)
const L = (id, landlord) => db.prepare(`INSERT INTO listings (id, landlord_id, title, city, status, cold_rent, utilities, deposit, created_at, updated_at) VALUES (?, ?, 'Room '||?, 'Munich', 'published', 600, 120, 1440, 0, 0)`).run(id, landlord, id)
L('wg', 'jonas'); L('casa1', null)
const I = (id, listing, student) => db.prepare(`INSERT INTO inquiries (id, listing_id, student_id, message, status, created_at, updated_at) VALUES (?, ?, ?, '', 'pending', 0, 0)`).run(id, listing, student)
I('i1','wg','mia'); I('i2','wg','leo'); I('i3','casa1','sara')
const B = (id, inq, listing, student, status, held, upd) => db.prepare(`INSERT INTO bookings (id, inquiry_id, listing_id, student_id, status, room_held, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`).run(id, inq, listing, student, status, held, upd, upd)
B('b1','i1','wg','mia','accepted',1, old); B('b2','i2','wg','leo','pending',0, now); B('b3','i3','casa1','sara','pending',0, now)
const q = (name, sql, ...p) => { try { console.log(name, JSON.stringify(db.prepare(sql).all(...p))) } catch (e) { console.log(name, 'ERROR', e.message); process.exitCode = 1 } }
// student app: bookingStates
q('states i2', `SELECT b.id, b.status, b.room_held,
       (b.status = 'pending' AND EXISTS (SELECT 1 FROM bookings o WHERE o.listing_id = b.listing_id
          AND o.id <> b.id AND o.status = 'accepted' AND o.room_held = 1)) AS waitlisted
     FROM bookings b WHERE b.inquiry_id = ?`, 'i2')
// admin
const SEL = `SELECT b.id, l.landlord_id, su.name AS student_name, lu.name AS host_name,
  (SELECT COUNT(*) FROM bookings o WHERE o.listing_id = b.listing_id AND o.id <> b.id AND o.status = 'pending') AS others_open
  FROM bookings b LEFT JOIN listings l ON l.id = b.listing_id LEFT JOIN users su ON su.id = b.student_id LEFT JOIN users lu ON lu.id = l.landlord_id`
const NEEDS = `((l.landlord_id IS NULL AND b.status IN ('pending', 'accepted')) OR (b.status = 'accepted' AND b.updated_at < ?))`
q('needs admin (expect b1 stale, b3 casa)', `${SEL} WHERE ${NEEDS}`, now - 14*86400000)
q('count', `SELECT COUNT(*) as n FROM bookings b LEFT JOIN listings l ON l.id = b.listing_id WHERE ${NEEDS}`, now - 14*86400000)
q('canOpen casa i3 (expect 1)', `SELECT 1 AS ok FROM inquiries i LEFT JOIN listings l ON l.id = i.listing_id
     WHERE i.id = ? AND ((i.listing_id IS NOT NULL AND l.landlord_id IS NULL)
       OR EXISTS (SELECT 1 FROM reports r WHERE (r.target_type = 'inquiry' AND r.target_id = i.id)
            OR (r.target_type = 'message' AND r.target_id IN (SELECT id FROM messages WHERE inquiry_id = i.id))))`, 'i3')
q('canOpen wg i1 (expect [])', `SELECT 1 AS ok FROM inquiries i LEFT JOIN listings l ON l.id = i.listing_id
     WHERE i.id = ? AND ((i.listing_id IS NOT NULL AND l.landlord_id IS NULL)
       OR EXISTS (SELECT 1 FROM reports r WHERE (r.target_type = 'inquiry' AND r.target_id = i.id)
            OR (r.target_type = 'message' AND r.target_id IN (SELECT id FROM messages WHERE inquiry_id = i.id))))`, 'i1')
// unique index: reserving Leo while Mia holds must fail
try { db.prepare(`UPDATE bookings SET status='accepted', room_held=1 WHERE id='b2'`).run(); console.log('UNIQUE guard FAILED'); process.exitCode = 1 } catch (e) { console.log('unique guard ok:', e.message) }
// release user mia
q('release mia', `UPDATE bookings SET status = 'cancelled', room_held = 0, updated_at = ? WHERE student_id = ? AND status IN ('pending', 'accepted') RETURNING id`, now, 'mia')
q('close listing wg', `UPDATE bookings SET status = 'cancelled', room_held = 0, updated_at = ? WHERE listing_id = ? AND status IN ('pending', 'accepted') RETURNING inquiry_id, student_id`, now, 'wg')
// admin hard delete order with FKs on
db.exec('PRAGMA foreign_keys = ON')
q('delete bookings by inquiry', `DELETE FROM bookings WHERE inquiry_id IN (?) RETURNING id`, 'i1')
db.prepare(`DELETE FROM inquiries WHERE id = 'i1'`).run(); console.log('inquiry delete ok after bookings removed')
