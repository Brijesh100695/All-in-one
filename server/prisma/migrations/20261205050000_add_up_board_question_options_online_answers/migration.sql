-- Additive UP Board question-editor fields and server-side online answers.
ALTER TABLE "BoardExamQuestion" ADD COLUMN "optionA" TEXT;
ALTER TABLE "BoardExamQuestion" ADD COLUMN "optionB" TEXT;
ALTER TABLE "BoardExamQuestion" ADD COLUMN "optionC" TEXT;
ALTER TABLE "BoardExamQuestion" ADD COLUMN "optionD" TEXT;
ALTER TABLE "BoardExamQuestion" ADD COLUMN "questionImageUrl" TEXT;
ALTER TABLE "BoardExamAttempt" ADD COLUMN "answersJson" TEXT;
