import { prisma } from '../prisma';
import { SSC_CGL_SLUG, validateSscCglPaper } from './validation';

const ALLOWED_LICENSES = new Set(['PUBLIC_DOMAIN', 'CC_BY_4_0', 'CC_BY_SA_4_0', 'WRITTEN_PERMISSION', 'SSC_OFFICIAL_REUSE_PERMISSION']);

export type SscCglImportQuestion = {
  originalQuestionNumber: number;
  sectionName: string;
  contentEn: string;
  contentHi?: string;
  options: Array<{ id: string; textEn: string; textHi?: string }>;
  correctAnswers: string[];
  explanationEn: string;
  explanationHi?: string;
  subject?: string;
  topic?: string;
  difficulty?: string;
  marks: number;
  negativeMarks: number;
  diagramUrl?: string;
  sourcePage?: number;
};

export type SscCglImportPaper = {
  sourcePaperKey: string;
  title: string;
  cycleYear: number;
  actualExamDate?: string;
  examShift?: string;
  paperType: string;
  patternVersionName: string;
  sourceReference: string;
  sourceUrl: string;
  answerKeyUrl: string;
  sourceLicense: string;
  licenseEvidenceUrl: string;
  durationMinutes: number;
  totalMarks: number;
  totalQuestions: number;
  instructionsEn: string;
  instructionsHi?: string;
  isBilingual?: boolean;
  accessType?: 'free' | 'premium';
  publish?: boolean;
  questions: SscCglImportQuestion[];
};

export type SscCglImportManifest = { schemaVersion: 1; papers: SscCglImportPaper[] };
export type SscCglImportResult = { sourcePaperKey: string; outcome: 'DRY_RUN_OK' | 'IMPORTED_DRAFT' | 'PUBLISHED' | 'SKIPPED_EXISTS' | 'REJECTED'; errors?: string[]; testId?: string };

function paperErrors(paper: SscCglImportPaper): string[] {
  const errors: string[] = [];
  if (!paper.sourcePaperKey?.trim()) errors.push('sourcePaperKey is required.');
  if (!paper.title?.trim()) errors.push('title is required.');
  if (!Number.isInteger(paper.cycleYear) || paper.cycleYear < 2000 || paper.cycleYear > 2025) errors.push('cycleYear must be between 2000 and 2025.');
  if (!paper.paperType?.trim() || !paper.patternVersionName?.trim()) errors.push('paperType and patternVersionName are required.');
  if (!paper.sourceReference?.trim() || !paper.sourceUrl?.trim() || !paper.answerKeyUrl?.trim()) errors.push('sourceReference, sourceUrl and answerKeyUrl are required.');
  if (!ALLOWED_LICENSES.has(paper.sourceLicense) || !paper.licenseEvidenceUrl?.trim()) errors.push('A permitted sourceLicense and licence evidence URL are required.');
  if (!Array.isArray(paper.questions) || paper.questions.length !== paper.totalQuestions || paper.totalQuestions < 1) errors.push('Question count must match totalQuestions.');
  if (!Number.isFinite(paper.durationMinutes) || paper.durationMinutes < 1 || !Number.isFinite(paper.totalMarks) || paper.totalMarks <= 0) errors.push('Duration and total marks must be positive.');
  const numbers = new Set<number>();
  for (const question of paper.questions || []) {
    if (!Number.isInteger(question.originalQuestionNumber) || numbers.has(question.originalQuestionNumber)) errors.push('Every question needs a unique originalQuestionNumber.');
    numbers.add(question.originalQuestionNumber);
    if (!question.sectionName?.trim() || !question.contentEn?.trim() || !question.explanationEn?.trim()) errors.push(`Q${question.originalQuestionNumber}: section, English text and solution are required.`);
    if (!Array.isArray(question.options) || question.options.length < 4 || question.options.some((option) => !option.id?.trim() || !option.textEn?.trim())) errors.push(`Q${question.originalQuestionNumber}: four complete options are required.`);
    if (!Array.isArray(question.correctAnswers) || question.correctAnswers.length < 1) errors.push(`Q${question.originalQuestionNumber}: an answer-key value is required.`);
  }
  return [...new Set(errors)];
}

/**
 * Imports are manual and opt-in. Existing papers are never overwritten; a
 * source correction must be reviewed through the admin workflow so attempts
 * stay linked to their original content.
 */
export async function importSscCglManifest(manifest: SscCglImportManifest, apply = false): Promise<SscCglImportResult[]> {
  if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.papers)) throw new Error('Unsupported SSC CGL import manifest.');
  const exam = await prisma.exam.findUnique({ where: { slug: SSC_CGL_SLUG }, select: { id: true } });
  if (!exam) throw new Error('SSC CGL portal has not been configured. Run seed_ssc_cgl first.');
  const results: SscCglImportResult[] = [];

  for (const paper of manifest.papers) {
    const errors = paperErrors(paper);
    const pattern = await prisma.examPatternVersion.findFirst({ where: { examId: exam.id, versionName: paper.patternVersionName }, include: { sections: true } });
    if (!pattern) errors.push(`Historical pattern '${paper.patternVersionName}' is not configured for SSC CGL.`);
    else if (pattern.totalQuestions !== paper.totalQuestions || pattern.durationMinutes !== paper.durationMinutes || Number(pattern.totalMarks) !== Number(paper.totalMarks)) errors.push('Manifest dimensions do not match the selected historical pattern.');
    if (errors.length) { results.push({ sourcePaperKey: paper.sourcePaperKey || '(missing)', outcome: 'REJECTED', errors }); continue; }
    const existing = await prisma.test.findUnique({ where: { sourcePaperKey: paper.sourcePaperKey }, select: { id: true } });
    if (existing) { results.push({ sourcePaperKey: paper.sourcePaperKey, outcome: 'SKIPPED_EXISTS', testId: existing.id }); continue; }
    if (!apply) { results.push({ sourcePaperKey: paper.sourcePaperKey, outcome: 'DRY_RUN_OK' }); continue; }

    const test = await prisma.$transaction(async (tx) => tx.test.create({
      data: {
        title: paper.title, description: 'Source-verified SSC CGL previous-year paper awaiting publication review.', examId: exam.id, patternVersionId: pattern!.id,
        type: 'PREVIOUS_YEAR_PAPER', durationMinutes: paper.durationMinutes, totalMarks: paper.totalMarks, totalQuestions: paper.totalQuestions,
        instructionsEn: paper.instructionsEn, instructionsHi: paper.instructionsHi, sourcePaperKey: paper.sourcePaperKey, cycleYear: paper.cycleYear,
        actualExamDate: paper.actualExamDate, examShift: paper.examShift, paperType: paper.paperType, sourceType: 'VERIFIED_PYQ',
        sourceReference: paper.sourceReference, originalPdfUrl: paper.sourceUrl, answerKeyUrl: paper.answerKeyUrl, sourceVerifiedAt: new Date(),
        isSourceVerified: true, verificationStatus: 'VERIFIED_OFFICIAL', answerKeyStatus: 'OFFICIAL_KEY_VERIFIED', isBilingual: Boolean(paper.isBilingual),
        accessType: paper.accessType || 'free', accessLevel: paper.accessType === 'premium' ? 'PREMIUM' : 'FREE', accessMode: paper.accessType === 'premium' ? 'PREMIUM' : 'FREE',
        isPublished: false, isActive: false, status: 'DRAFT',
        testQuestions: { create: paper.questions.map((question) => ({
          sectionName: question.sectionName, questionNumber: question.originalQuestionNumber, marks: question.marks, negativeMarks: question.negativeMarks,
          question: { create: { examId: exam.id, sectionId: pattern!.sections.find((section) => section.name === question.sectionName)?.id, questionType: 'SINGLE_CHOICE',
            contentEn: question.contentEn, contentHi: question.contentHi, optionsJson: JSON.stringify(question.options), correctAnswerJson: JSON.stringify(question.correctAnswers),
            diagramUrl: question.diagramUrl, explanationEn: question.explanationEn, explanationHi: question.explanationHi, difficulty: question.difficulty || 'MEDIUM',
            isPYQ: true, pyqYear: String(paper.cycleYear), pyqShift: paper.examShift, pyqPaper: paper.sourcePaperKey, sourceProvenance: paper.sourceReference,
            sourceLicense: paper.sourceLicense, verificationStatus: 'VERIFIED', reviewerName: 'SSC_CGL_IMPORTER', reviewedAt: new Date(),
            reviewerNotes: `License evidence: ${paper.licenseEvidenceUrl}`, isPublished: true, originalQuestionNumber: question.originalQuestionNumber,
            officialAnswer: question.correctAnswers.join(', '), subject: question.subject || question.sectionName, topic: question.topic, sourcePage: question.sourcePage, sourceReference: paper.sourceReference,
          } },
        })) },
      },
    }));
    const validation = await validateSscCglPaper(test.id);
    if (!validation.valid || !paper.publish) {
      results.push({ sourcePaperKey: paper.sourcePaperKey, outcome: 'IMPORTED_DRAFT', testId: test.id, errors: validation.errors });
      continue;
    }
    await prisma.test.update({ where: { id: test.id }, data: { isPublished: true, isActive: true, status: 'ACTIVE', activatedAt: new Date() } });
    results.push({ sourcePaperKey: paper.sourcePaperKey, outcome: 'PUBLISHED', testId: test.id });
  }
  return results;
}
