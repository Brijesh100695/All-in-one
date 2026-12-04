-- Additive UP Board Class 10 written-exam module. Existing CBT data is untouched.
CREATE TABLE "BoardSubject" (
  "id" TEXT NOT NULL, "code" TEXT NOT NULL, "name" TEXT NOT NULL, "nameHindi" TEXT,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true, "isOptional" BOOLEAN NOT NULL DEFAULT false,
  "combinationGroup" TEXT, "displayOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BoardSubject_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BoardSubject_code_key" ON "BoardSubject"("code");
CREATE INDEX "BoardSubject_isEnabled_displayOrder_idx" ON "BoardSubject"("isEnabled", "displayOrder");

CREATE TABLE "BoardExamPaper" (
  "id" TEXT NOT NULL, "subjectId" TEXT NOT NULL, "title" TEXT NOT NULL, "paperCode" TEXT NOT NULL,
  "examinationYear" INTEGER NOT NULL DEFAULT 2027, "paperType" TEXT NOT NULL DEFAULT 'MODEL_PAPER',
  "chapter" TEXT, "medium" TEXT NOT NULL DEFAULT 'HINDI', "maximumMarks" DOUBLE PRECISION NOT NULL,
  "durationMinutes" INTEGER NOT NULL, "readingTimeMinutes" INTEGER NOT NULL DEFAULT 15,
  "instructions" TEXT NOT NULL DEFAULT '[]', "questionPaperKey" TEXT, "markingSchemeKey" TEXT,
  "allowPaperDownload" BOOLEAN NOT NULL DEFAULT false, "scheduledStartAt" TIMESTAMP(3),
  "submissionDeadlineAt" TIMESTAMP(3), "uploadGraceMinutes" INTEGER NOT NULL DEFAULT 30,
  "accessType" TEXT NOT NULL DEFAULT 'free', "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "sourceType" TEXT NOT NULL DEFAULT 'INDEPENDENT_PRACTICE', "sourceUrl" TEXT,
  "answerKeyReleaseAt" TIMESTAMP(3), "allowFractionalMarks" BOOLEAN NOT NULL DEFAULT true,
  "passPercentage" DOUBLE PRECISION NOT NULL DEFAULT 33, "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BoardExamPaper_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BoardExamPaper_paperCode_key" ON "BoardExamPaper"("paperCode");
CREATE INDEX "BoardExamPaper_subjectId_status_paperType_idx" ON "BoardExamPaper"("subjectId", "status", "paperType");
CREATE INDEX "BoardExamPaper_scheduledStartAt_idx" ON "BoardExamPaper"("scheduledStartAt");
ALTER TABLE "BoardExamPaper" ADD CONSTRAINT "BoardExamPaper_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "BoardSubject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BoardExamQuestion" (
  "id" TEXT NOT NULL, "paperId" TEXT NOT NULL, "parentQuestionId" TEXT, "questionNumber" TEXT NOT NULL,
  "title" TEXT, "maximumMarks" DOUBLE PRECISION NOT NULL, "isOptional" BOOLEAN NOT NULL DEFAULT false,
  "choiceGroup" TEXT, "displayOrder" INTEGER NOT NULL DEFAULT 0, "markingGuidance" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BoardExamQuestion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BoardExamQuestion_paperId_questionNumber_key" ON "BoardExamQuestion"("paperId", "questionNumber");
CREATE INDEX "BoardExamQuestion_paperId_displayOrder_idx" ON "BoardExamQuestion"("paperId", "displayOrder");
ALTER TABLE "BoardExamQuestion" ADD CONSTRAINT "BoardExamQuestion_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "BoardExamPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BoardExamQuestion" ADD CONSTRAINT "BoardExamQuestion_parentQuestionId_fkey" FOREIGN KEY ("parentQuestionId") REFERENCES "BoardExamQuestion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "BoardExamAttempt" (
  "id" TEXT NOT NULL, "paperId" TEXT NOT NULL, "userId" TEXT NOT NULL, "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "writingEndsAt" TIMESTAMP(3) NOT NULL, "uploadDeadlineAt" TIMESTAMP(3) NOT NULL, "submittedAt" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS', "resubmissionAllowed" BOOLEAN NOT NULL DEFAULT false, "receiptCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BoardExamAttempt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BoardExamAttempt_paperId_userId_key" ON "BoardExamAttempt"("paperId", "userId");
CREATE UNIQUE INDEX "BoardExamAttempt_receiptCode_key" ON "BoardExamAttempt"("receiptCode");
CREATE INDEX "BoardExamAttempt_userId_status_idx" ON "BoardExamAttempt"("userId", "status");
CREATE INDEX "BoardExamAttempt_paperId_status_idx" ON "BoardExamAttempt"("paperId", "status");
ALTER TABLE "BoardExamAttempt" ADD CONSTRAINT "BoardExamAttempt_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "BoardExamPaper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BoardExamAttempt" ADD CONSTRAINT "BoardExamAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BoardAnswerSheet" ("id" TEXT NOT NULL, "attemptId" TEXT NOT NULL, "finalisedAt" TIMESTAMP(3), "pageCount" INTEGER NOT NULL DEFAULT 0, "originalPdfKey" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "BoardAnswerSheet_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "BoardAnswerSheet_attemptId_key" ON "BoardAnswerSheet"("attemptId");
ALTER TABLE "BoardAnswerSheet" ADD CONSTRAINT "BoardAnswerSheet_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "BoardExamAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "BoardAnswerSheetPage" ("id" TEXT NOT NULL, "answerSheetId" TEXT NOT NULL, "storageKey" TEXT NOT NULL, "originalFilename" TEXT NOT NULL, "contentType" TEXT NOT NULL, "byteSize" INTEGER NOT NULL, "pageNumber" INTEGER NOT NULL, "rotation" INTEGER NOT NULL DEFAULT 0, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "BoardAnswerSheetPage_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "BoardAnswerSheetPage_storageKey_key" ON "BoardAnswerSheetPage"("storageKey");
CREATE UNIQUE INDEX "BoardAnswerSheetPage_answerSheetId_pageNumber_key" ON "BoardAnswerSheetPage"("answerSheetId", "pageNumber");
CREATE INDEX "BoardAnswerSheetPage_answerSheetId_pageNumber_idx" ON "BoardAnswerSheetPage"("answerSheetId", "pageNumber");
ALTER TABLE "BoardAnswerSheetPage" ADD CONSTRAINT "BoardAnswerSheetPage_answerSheetId_fkey" FOREIGN KEY ("answerSheetId") REFERENCES "BoardAnswerSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BoardEvaluation" ("id" TEXT NOT NULL, "attemptId" TEXT NOT NULL, "evaluatorId" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'DRAFT', "overallFeedback" TEXT, "strengths" TEXT, "weaknesses" TEXT, "improvementSuggestions" TEXT, "totalMarks" DOUBLE PRECISION NOT NULL DEFAULT 0, "checkedCopyKey" TEXT, "publishedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "BoardEvaluation_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "BoardEvaluation_attemptId_key" ON "BoardEvaluation"("attemptId");
CREATE INDEX "BoardEvaluation_evaluatorId_status_idx" ON "BoardEvaluation"("evaluatorId", "status");
ALTER TABLE "BoardEvaluation" ADD CONSTRAINT "BoardEvaluation_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "BoardExamAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BoardEvaluation" ADD CONSTRAINT "BoardEvaluation_evaluatorId_fkey" FOREIGN KEY ("evaluatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "BoardQuestionMark" ("id" TEXT NOT NULL, "evaluationId" TEXT NOT NULL, "questionId" TEXT NOT NULL, "obtainedMarks" DOUBLE PRECISION NOT NULL, "status" TEXT NOT NULL DEFAULT 'UNATTEMPTED', "remarks" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "BoardQuestionMark_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "BoardQuestionMark_evaluationId_questionId_key" ON "BoardQuestionMark"("evaluationId", "questionId");
ALTER TABLE "BoardQuestionMark" ADD CONSTRAINT "BoardQuestionMark_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "BoardEvaluation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BoardQuestionMark" ADD CONSTRAINT "BoardQuestionMark_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "BoardExamQuestion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "BoardAnnotation" ("id" TEXT NOT NULL, "answerSheetId" TEXT NOT NULL, "pageId" TEXT, "evaluatorId" TEXT NOT NULL, "annotationJson" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "BoardAnnotation_pkey" PRIMARY KEY ("id"));
CREATE INDEX "BoardAnnotation_answerSheetId_pageId_idx" ON "BoardAnnotation"("answerSheetId", "pageId");
ALTER TABLE "BoardAnnotation" ADD CONSTRAINT "BoardAnnotation_answerSheetId_fkey" FOREIGN KEY ("answerSheetId") REFERENCES "BoardAnswerSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BoardAnnotation" ADD CONSTRAINT "BoardAnnotation_evaluatorId_fkey" FOREIGN KEY ("evaluatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "BoardResult" ("id" TEXT NOT NULL, "attemptId" TEXT NOT NULL, "obtainedMarks" DOUBLE PRECISION NOT NULL, "maximumMarks" DOUBLE PRECISION NOT NULL, "percentage" DOUBLE PRECISION NOT NULL, "grade" TEXT, "passed" BOOLEAN NOT NULL, "resultPdfKey" TEXT, "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "BoardResult_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "BoardResult_attemptId_key" ON "BoardResult"("attemptId");
ALTER TABLE "BoardResult" ADD CONSTRAINT "BoardResult_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "BoardExamAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
