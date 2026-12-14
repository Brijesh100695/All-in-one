-- AlterTable
ALTER TABLE "User" ADD COLUMN     "boardSession" TEXT,
ADD COLUMN     "boardSuspended" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "BoardSubject" ADD COLUMN     "icon" TEXT NOT NULL DEFAULT 'BookOpen';

-- AlterTable
ALTER TABLE "BoardExamPaper" ADD COLUMN     "session" TEXT,
ADD COLUMN     "shuffle" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "BoardStudyNote" ADD COLUMN     "archived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "chapterId" TEXT,
ADD COLUMN     "premium" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "session" TEXT;

-- AlterTable
ALTER TABLE "BoardTerm" ADD COLUMN     "draft" JSONB,
ADD COLUMN     "settings" JSONB;

-- AlterTable
ALTER TABLE "BoardLesson" ADD COLUMN     "archived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "chapterId" TEXT,
ADD COLUMN     "marks" DOUBLE PRECISION NOT NULL DEFAULT 1,
ADD COLUMN     "previousYear" INTEGER,
ADD COLUMN     "quizDate" TEXT;

-- CreateTable
CREATE TABLE "BoardChapter" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "session" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "medium" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',

    CONSTRAINT "BoardChapter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardTicket" (
    "id" TEXT NOT NULL,
    "board" "BoardAssignment" NOT NULL,
    "session" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "reply" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BoardTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardNotice" (
    "id" TEXT NOT NULL,
    "board" "BoardAssignment" NOT NULL,
    "session" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BoardNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardAudit" (
    "id" TEXT NOT NULL,
    "board" "BoardAssignment" NOT NULL,
    "session" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoardAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BoardChapter_session_status_idx" ON "BoardChapter"("session", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BoardChapter_subjectId_session_title_key" ON "BoardChapter"("subjectId", "session", "title");

-- CreateIndex
CREATE INDEX "BoardTicket_board_session_status_idx" ON "BoardTicket"("board", "session", "status");

-- CreateIndex
CREATE INDEX "BoardTicket_userId_board_idx" ON "BoardTicket"("userId", "board");

-- CreateIndex
CREATE INDEX "BoardNotice_board_session_published_idx" ON "BoardNotice"("board", "session", "published");

-- CreateIndex
CREATE INDEX "BoardAudit_board_createdAt_idx" ON "BoardAudit"("board", "createdAt");

-- AddForeignKey
ALTER TABLE "BoardChapter" ADD CONSTRAINT "BoardChapter_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "BoardSubject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardTicket" ADD CONSTRAINT "BoardTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
