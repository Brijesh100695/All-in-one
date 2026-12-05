ALTER TABLE "BoardExamPaper"
  ADD COLUMN "registrationOpenAt" TIMESTAMP(3),
  ADD COLUMN "registrationCloseAt" TIMESTAMP(3),
  ADD COLUMN "registrationRequired" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "entryClosedAt" TIMESTAMP(3);

CREATE INDEX "BoardExamPaper_registrationOpenAt_idx" ON "BoardExamPaper"("registrationOpenAt");
CREATE INDEX "BoardExamPaper_entryClosedAt_idx" ON "BoardExamPaper"("entryClosedAt");
