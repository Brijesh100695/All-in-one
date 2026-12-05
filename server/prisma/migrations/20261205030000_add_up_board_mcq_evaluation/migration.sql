ALTER TABLE "BoardExamPaper" ADD COLUMN "examinationMode" TEXT NOT NULL DEFAULT 'WRITTEN';
ALTER TABLE "BoardExamPaper" ADD COLUMN "negativeMarkingEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BoardExamPaper" ADD COLUMN "negativeMarks" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "BoardExamQuestion" ADD COLUMN "correctOption" TEXT;
ALTER TABLE "BoardQuestionMark" ADD COLUMN "studentAnswer" TEXT;
