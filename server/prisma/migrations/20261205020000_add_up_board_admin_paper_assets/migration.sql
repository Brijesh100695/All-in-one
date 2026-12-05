-- Additive: private answer-key pointer and a server-authoritative final upload window.
ALTER TABLE "BoardExamPaper" ADD COLUMN "answerKeyKey" TEXT;
ALTER TABLE "BoardExamPaper" ADD COLUMN "finalUploadWindowSeconds" INTEGER NOT NULL DEFAULT 120;
