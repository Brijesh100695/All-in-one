-- Additive registration records for scheduled board examinations.
CREATE TABLE "BoardExamRegistration" (
    "id" TEXT NOT NULL,
    "paperId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BoardExamRegistration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BoardExamRegistration_paperId_userId_key" ON "BoardExamRegistration"("paperId", "userId");
CREATE INDEX "BoardExamRegistration_userId_status_idx" ON "BoardExamRegistration"("userId", "status");
CREATE INDEX "BoardExamRegistration_paperId_status_idx" ON "BoardExamRegistration"("paperId", "status");

ALTER TABLE "BoardExamRegistration" ADD CONSTRAINT "BoardExamRegistration_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "BoardExamPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BoardExamRegistration" ADD CONSTRAINT "BoardExamRegistration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
