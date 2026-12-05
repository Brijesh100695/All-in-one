-- Additive final-window fields. Existing attempts retain their prior timestamps
-- and page uploads; no board papers, answers, marks, or results are removed.
ALTER TABLE "BoardExamPaper"
  ADD COLUMN "uploadWindowSeconds" INTEGER NOT NULL DEFAULT 120,
  ADD COLUMN "maximumPdfBytes" INTEGER NOT NULL DEFAULT 15728640,
  ADD COLUMN "maximumAnswerSheetPages" INTEGER NOT NULL DEFAULT 40;

ALTER TABLE "BoardExamAttempt"
  ADD COLUMN "uploadOpensAt" TIMESTAMP(3),
  ADD COLUMN "examinationEndsAt" TIMESTAMP(3),
  ADD COLUMN "autoFinalizedAt" TIMESTAMP(3),
  ADD COLUMN "finalizationReason" TEXT;

-- A historical attempt's persisted writing end is its authoritative exam end.
UPDATE "BoardExamAttempt"
SET "examinationEndsAt" = "writingEndsAt",
    "uploadOpensAt" = CASE
      WHEN "writingEndsAt" - INTERVAL '120 seconds' < "startedAt" THEN "startedAt"
      ELSE "writingEndsAt" - INTERVAL '120 seconds'
    END
WHERE "examinationEndsAt" IS NULL OR "uploadOpensAt" IS NULL;

ALTER TABLE "BoardExamAttempt"
  ALTER COLUMN "uploadOpensAt" SET NOT NULL,
  ALTER COLUMN "examinationEndsAt" SET NOT NULL;

CREATE INDEX "BoardExamAttempt_uploadDeadlineAt_submittedAt_idx"
  ON "BoardExamAttempt"("uploadDeadlineAt", "submittedAt");
