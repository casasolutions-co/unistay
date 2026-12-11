-- Name the student gives an "Other document" upload (null for the fixed types).
--
--   wrangler d1 execute <db-name> --remote --file=scripts/migrate-document-name.sql

ALTER TABLE user_documents ADD COLUMN display_name TEXT;
