-- Additive and backwards-compatible: existing published notes retain their
-- current downloadable behaviour until an administrator changes the setting.
ALTER TABLE "BoardStudyNote" ADD COLUMN "allowDownload" BOOLEAN NOT NULL DEFAULT true;
