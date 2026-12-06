-- UP Board only: administrators can opt an examination into live camera
-- monitoring.  The video itself is never persisted in PostgreSQL.
ALTER TABLE "BoardExamPaper"
ADD COLUMN "cameraMonitoringEnabled" BOOLEAN NOT NULL DEFAULT false;
