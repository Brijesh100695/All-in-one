-- Additive migration: existing written-practice data remains UP Board data.
CREATE TYPE "BoardAssignment" AS ENUM ('UP_BOARD_CLASS_10', 'CBSE_CLASS_10');

ALTER TABLE "User"
  ADD COLUMN "boardAssignment" "BoardAssignment",
  ADD COLUMN "boardAssignedAt" TIMESTAMP(3);

ALTER TABLE "BoardSubject"
  ADD COLUMN "board" "BoardAssignment" NOT NULL DEFAULT 'UP_BOARD_CLASS_10';

ALTER TABLE "BoardExamPaper"
  ADD COLUMN "board" "BoardAssignment" NOT NULL DEFAULT 'UP_BOARD_CLASS_10';

-- The previous written portal was UP Board only. Preserve its memberships and
-- history without touching target preferences, subscriptions, or payments.
UPDATE "User"
SET "boardAssignment" = 'UP_BOARD_CLASS_10',
    "boardAssignedAt" = COALESCE("examSelectedAt", "createdAt")
WHERE "targetExamId" = 'up-board-class-10' AND "boardAssignment" IS NULL;

DROP INDEX IF EXISTS "BoardSubject_code_key";
CREATE UNIQUE INDEX "BoardSubject_board_code_key" ON "BoardSubject"("board", "code");
DROP INDEX IF EXISTS "BoardSubject_isEnabled_displayOrder_idx";
CREATE INDEX "BoardSubject_board_isEnabled_displayOrder_idx" ON "BoardSubject"("board", "isEnabled", "displayOrder");

DROP INDEX IF EXISTS "BoardExamPaper_paperCode_key";
CREATE UNIQUE INDEX "BoardExamPaper_board_paperCode_key" ON "BoardExamPaper"("board", "paperCode");
DROP INDEX IF EXISTS "BoardExamPaper_subjectId_status_paperType_idx";
CREATE INDEX "BoardExamPaper_board_subjectId_status_paperType_idx" ON "BoardExamPaper"("board", "subjectId", "status", "paperType");
DROP INDEX IF EXISTS "BoardExamPaper_scheduledStartAt_idx";
CREATE INDEX "BoardExamPaper_board_scheduledStartAt_idx" ON "BoardExamPaper"("board", "scheduledStartAt");

CREATE TABLE "BoardAssignmentAudit" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "previousBoard" "BoardAssignment",
  "assignedBoard" "BoardAssignment" NOT NULL,
  "changedById" TEXT,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BoardAssignmentAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BoardAssignmentAudit_userId_createdAt_idx" ON "BoardAssignmentAudit"("userId", "createdAt");
ALTER TABLE "BoardAssignmentAudit" ADD CONSTRAINT "BoardAssignmentAudit_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BoardAssignmentAudit" ADD CONSTRAINT "BoardAssignmentAudit_changedById_fkey"
  FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
