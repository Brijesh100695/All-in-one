-- AlterTable
ALTER TABLE "BoardStudyNote" ADD COLUMN     "medium" TEXT NOT NULL DEFAULT 'BILINGUAL';

-- CreateTable
CREATE TABLE "BoardTerm" (
    "board" "BoardAssignment" NOT NULL,
    "session" TEXT NOT NULL,
    "examAt" TIMESTAMP(3),

    CONSTRAINT "BoardTerm_pkey" PRIMARY KEY ("board")
);

-- CreateTable
CREATE TABLE "BoardLesson" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "session" TEXT NOT NULL,
    "chapter" TEXT NOT NULL,
    "medium" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "difficulty" TEXT NOT NULL,
    "options" TEXT[],
    "answer" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "BoardLesson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardActivity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "board" "BoardAssignment" NOT NULL,
    "resource" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "correct" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoardActivity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BoardLesson_subjectId_session_published_idx" ON "BoardLesson"("subjectId", "session", "published");

-- CreateIndex
CREATE INDEX "BoardActivity_userId_board_createdAt_idx" ON "BoardActivity"("userId", "board", "createdAt");

-- CreateIndex
CREATE INDEX "BoardActivity_board_action_idx" ON "BoardActivity"("board", "action");

-- AddForeignKey
ALTER TABLE "BoardLesson" ADD CONSTRAINT "BoardLesson_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "BoardSubject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardActivity" ADD CONSTRAINT "BoardActivity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

