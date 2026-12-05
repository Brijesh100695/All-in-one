-- The existing UP Science paper was launched as an immediate live examination.
-- Disable only its advance-registration gate; do not alter its timestamps,
-- deadline, attempts, questions, or answer key.
UPDATE "BoardExamPaper"
SET "registrationRequired" = false
WHERE "board" = 'UP_BOARD_CLASS_10'
  AND "paperCode" = 'UP-SCI-CH04-MCQ-01';
