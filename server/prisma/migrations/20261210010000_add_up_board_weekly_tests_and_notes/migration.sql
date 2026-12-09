-- Additive UP Board Class 10 content management. Existing board papers and
-- attempts remain untouched; scheduled tests reference a source paper and
-- hold their own immutable question rows.
ALTER TABLE "BoardExamPaper"
  ADD COLUMN "sourcePaperId" TEXT,
  ADD COLUMN "weeklyStatus" TEXT NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "cancellationReason" TEXT,
  ADD COLUMN "recurringSeriesId" TEXT;

ALTER TABLE "BoardExamPaper"
  ADD CONSTRAINT "BoardExamPaper_sourcePaperId_fkey"
  FOREIGN KEY ("sourcePaperId") REFERENCES "BoardExamPaper"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "BoardExamPaper_board_sourcePaperId_scheduledStartAt_idx"
  ON "BoardExamPaper"("board", "sourcePaperId", "scheduledStartAt");

CREATE TABLE "BoardStudyNote" (
  "id" TEXT NOT NULL,
  "board" "BoardAssignment" NOT NULL DEFAULT 'UP_BOARD_CLASS_10',
  "subjectId" TEXT NOT NULL,
  "chapter" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "pdfKey" TEXT,
  "isPublished" BOOLEAN NOT NULL DEFAULT false,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BoardStudyNote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BoardStudyNote_subjectId_fkey" FOREIGN KEY ("subjectId")
    REFERENCES "BoardSubject"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "BoardStudyNote_board_isPublished_subjectId_chapter_idx"
  ON "BoardStudyNote"("board", "isPublished", "subjectId", "chapter");
