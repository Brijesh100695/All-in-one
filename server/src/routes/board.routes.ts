import {registerBoardAdmin, sessionWhere, settingsOf} from './board-admin';
import { registerLearning } from './board-learning';
import express, { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { BoardAssignment } from '@prisma/client';
import { prisma } from '../prisma';
import { authenticate, requireRole } from '../middleware/auth';
import { BOARD_PORTALS, ensureBoardPortalRegistry, isBoardPortalLive } from '../board-portal';
import { MAX_FILE_BYTES, pdfType, requireStorageConfig, presignObject, inspectObject, uploadBuffer, downloadBuffer, storageKeyForUpload, storageKeyMatchesPrefix, storageStatus } from '../services/board-storage';
import { cameraIceServers, closeCameraSession, createCameraSession, findCameraSession, listCameraSessions, setCameraAnswer, updateCameraStatus } from '../services/board-camera';

/** Shared written-paper router. Every authenticated request is scoped by its mounted board route. */
const router = Router();
// Express 4 does not forward rejected promises from async handlers. Wrap every
// board route/middleware once so database, storage and parser failures reach
// the application error handler rather than becoming unhandled rejections.
const routeMethods = ['get', 'post', 'put', 'patch', 'delete', 'use'] as const;
for (const method of routeMethods) {
  const original = (router as any)[method].bind(router);
  (router as any)[method] = (...args: any[]) => original(...args.map((value: any) => {
    if (typeof value !== 'function' || value.length === 4) return value;
    return (req: Request, res: Response, next: any) => {
      try {
        const outcome = value(req, res, next);
        if (outcome && typeof outcome.catch === 'function') void outcome.catch(next);
      } catch (error) { next(error); }
    };
  }));
}
const nodeRequire = createRequire(__filename);
const pdfParse: any = nodeRequire('pdf-parse');
const MAX_PAGES = Math.max(1, Number(process.env.BOARD_MAX_PAGES || 40));
const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
const staffRoles = ['ADMIN', 'CONTENT_REVIEWER'];
const cleanText = (value: unknown, max = 4000) => String(value || '').trim().slice(0, max);
const userId = (req: Request) => req.user!.id;
const isStaff = (req: Request) => staffRoles.includes(req.user?.role || '');
const boardFor = (req: Request): BoardAssignment => req.baseUrl.includes('/cbse-class-10') ? 'CBSE_CLASS_10' : 'UP_BOARD_CLASS_10';
const portalFor = (req: Request) => BOARD_PORTALS[boardFor(req)];

function parseList(value?: string | null): string[] {
  try { const valueJson = JSON.parse(value || '[]'); return Array.isArray(valueJson) ? valueJson.filter((v) => typeof v === 'string') : []; } catch { return []; }
}

/** Premium board papers are fail-closed and require an explicitly assigned paper + verified payment. */
async function canAccessPaper(req: Request, paper: { id: string; accessType: string }) {
  if (isStaff(req)) return true;
  if (paper.accessType === 'free') return !req.res?.locals.planRequired;
  if(paper.accessType!=='premium')return false;
  const now = new Date();
  const context=req as Request & {paidPlans?:Promise<any[]>};
  const subs = await (context.paidPlans ??= prisma.subscription.findMany({
    where: { userId: userId(req), status: 'ACTIVE', startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gt: now } }] },
    include: { plan: true, payment: true }, orderBy: { createdAt: 'desc' },
  }));
  return subs.some((sub) => {
    const payment = sub.payment;
    const covered=parseList(sub.plan.includedPapersJson);
    return (!sub.plan.examSlug||sub.plan.examSlug===portalFor(req).slug) && sub.plan.price > 0 && covered.includes(paper.id) && covered.length===JSON.parse(sub.plan.includedPapersJson).length
      && Boolean(payment && payment.userId === userId(req) && payment.planId === sub.planId && payment.status === 'SUCCESS' && payment.orderId && payment.paymentId && payment.amount > 0 && !payment.refundStatus && !payment.refundedAt);
  });
}

async function extractPdfText(buffer: Buffer) {
  let pageNumber = 0;
  const parsed = await pdfParse(buffer, {
    version: 'v2.0.550',
    pagerender: async (page: any) => {
      pageNumber += 1;
      const content = await page.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });
      const lines = new Map<number, any[]>();
      for (const item of content.items || []) {
        const y = Math.round(Number(item.transform?.[5] || 0));
        const row = lines.get(y) || []; row.push(item); lines.set(y, row);
      }
      const text = [...lines.entries()].sort(([a], [b]) => b - a).map(([, row]) => row.sort((a, b) => Number(a.transform?.[4] || 0) - Number(b.transform?.[4] || 0)).map((item) => String(item.str || '')).join('')).join('\n');
      return `\n[[PAGE:${pageNumber}]]\n${text}`;
    },
  });
  const text = String(parsed.text || '').normalize('NFC');
  return { text, pages: Number(parsed.numpages || pageNumber || 0), corruptGlyphs: (text.match(/\uFFFD|[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g) || []).length };
}
async function extractMcqQuestions(buffer: Buffer) {
  const extracted = await extractPdfText(buffer);
  return { ...parseMcqQuestionsText(extracted.text), pages: extracted.pages, corruptGlyphs: extracted.corruptGlyphs };
}
export function parseMcqQuestionsText(rawText: string) {
  const sourceText = String(rawText || '').normalize('NFC');
  const lines = sourceText.split(/\r?\n/).map((line: string) => line.replace(/\s+/g, ' ').trim()).filter((line: string) => line && !/^page\s*\d+(?:\s*of\s*\d+)?$/i.test(line) && !/^\d+\s*\/\s*\d+$/.test(line));
  const rows: any[] = [];
  let current: any = null;
  let answerKeySection = false;
  const embeddedAnswers = new Map<string, string>();
  let sourcePage: number | null = null;
  const questionPattern = /^(?:Q(?:uestion)?\s*|प्रश्न\s*)?(\d{1,3})\s*(?:[.)\-:]\s*|\s+)(.*)$/u;
  const standaloneQuestionPattern = /^(?:Q(?:uestion)?\s*|प्रश्न\s*)?(\d{1,3})\s*$/u;
  const optionPattern = /(?:\(([ABCDकखगघ])\)|\[([ABCDकखगघ])\]|(?:^|\s)([ABCD])\s*[.)\-:]|(?:^|\s)([कखगघ])\s*[.)\-:]|(?:^|\s)(?:Option\s*)?([ABCD])\s*\))\s*/giu;
  const answerPairPattern = /\b\d{1,3}\s*[-.:]\s*[ABCDकखगघ]\b/giu;
  const answerOption = (value: string) => ({ A: 'A', B: 'B', C: 'C', D: 'D', क: 'A', ख: 'B', ग: 'C', घ: 'D' } as Record<string, string | undefined>)[value.toUpperCase()] || null;
  const extractMarks = (value: string) => {
    // Marks may appear before inline options, at the end of a line, or in
    // Hindi notation. Remove only an explicit marks token; never infer marks
    // from a question number or another numeric value in the question text.
    const match = value.match(/(?:\[\s*(\d+(?:\.\d+)?)\s*marks?\s*\]|\b(\d+(?:\.\d+)?)\s*अंक\b|\bmarks?\s*[:\-]?\s*(\d+(?:\.\d+)?))/iu);
    if (!match) return { text: value, marks: null as number | null };
    const marks = Number(match[1] || match[2] || match[3]);
    if (!Number.isFinite(marks) || marks <= 0) return { text: value, marks: null as number | null };
    return { text: value.replace(match[0], '').trim(), marks };
  };
  for (const line of lines) {
    const page = /^\[\[PAGE:(\d+)\]\]$/.exec(line); if (page) { sourcePage = Number(page[1]); continue; }
    if (/^(?:answer\s*key|answer|उत्तर\s*माला|उत्तरमाला|correct\s*answers?)/i.test(line)) { answerKeySection = true; if (current) { rows.push(current); current = null; } }
    if (answerKeySection || (line.match(answerPairPattern) || []).length >= 3) {
      for (const match of line.matchAll(/(?:^|[\s,;|])(?:Q(?:uestion)?\.?\s*|प्रश्न\s*)?(\d{1,3})\s*(?:[.)\-:–—]|(?=\s))\s*[\(\[]?([ABCDकखगघ])\)?\]?/giu)) {
        const answer = answerOption(match[2]);
        if (answer) embeddedAnswers.set(String(Number(match[1])), answer);
      }
      continue;
    }
    const standaloneQuestion = line.match(standaloneQuestionPattern);
    const question = standaloneQuestion || line.match(questionPattern);
    const rawContent = standaloneQuestion ? '' : question ? question[2] : line;
    const { text: content, marks } = extractMarks(rawContent);
    if (question) { if (current) rows.push(current); current = { questionNumber: question[1], title: '', optionA: '', optionB: '', optionC: '', optionD: '', maximumMarks: marks || 1, correctOption: '', markingGuidance: '', sourcePage }; }
    if (!current) continue;
    if (marks && current.title) current.maximumMarks = marks;
    const markers = [...content.matchAll(optionPattern)];
    if (markers.length) {
      const prefix = content.slice(0, markers[0].index || 0).trim();
      if (prefix) appendQuestionText(current, prefix);
      markers.forEach((marker, index) => {
        const raw = String(marker[1] || marker[2] || marker[3] || marker[4] || marker[5]).toUpperCase();
        const key = ({ A: 'optionA', B: 'optionB', C: 'optionC', D: 'optionD', क: 'optionA', ख: 'optionB', ग: 'optionC', घ: 'optionD' } as any)[raw];
        if (!key) return;
        const start = (marker.index || 0) + marker[0].length;
        const end = index + 1 < markers.length ? (markers[index + 1].index || content.length) : content.length;
        const value = content.slice(start, end).trim();
        current[key] = `${current[key] || ''} ${value}`.trim();
      });
      continue;
    }
    if (!/^(?:निर्देश|instructions?|section|खंड)/i.test(line)) {
      const activeOption = ['optionD', 'optionC', 'optionB', 'optionA'].find((key) => current[key]);
      if (activeOption && current.title) current[activeOption] = `${current[activeOption]} ${content}`.trim();
      else appendQuestionText(current, content);
    }
  }
  if (current) rows.push(current);
  const questions = rows.filter((row) => row.title).slice(0, 200).map((row) => {
    const options = ['optionA', 'optionB', 'optionC', 'optionD'].filter((key) => Boolean(row[key])).length;
    const confidence = Math.max(0, Math.min(100, (row.title ? 35 : 0) + options * 15 + (row.sourcePage ? 5 : 0)));
    return { ...row, correctOption: embeddedAnswers.get(String(row.questionNumber)) || row.correctOption || '', extractionConfidence: confidence, reviewStatus: confidence === 100 ? 'REVIEW_REQUIRED' : 'REVIEW_REQUIRED' };
  });
  const optionCount = questions.reduce((sum, row) => sum + ['optionA', 'optionB', 'optionC', 'optionD'].filter((key) => Boolean(row[key])).length, 0);
  const incomplete = questions.filter((row) => ['optionA', 'optionB', 'optionC', 'optionD'].some((key) => !row[key])).map((row) => row.questionNumber);
  const numbers = questions.map((row) => Number(row.questionNumber));
  const duplicates = numbers.filter((number, index) => numbers.indexOf(number) !== index);
  const warnings = [...new Set([...incomplete.map((number) => `Question ${number} is missing one or more options.`), ...duplicates.map((number) => `Question ${number} is duplicated.`)])];
  if (/\uFFFD|[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(sourceText)) warnings.unshift('The PDF text contains unmapped glyphs. Do not publish until the affected Hindi text is corrected or OCR is run.');
  return { questions, extractedTextLength: sourceText.length, statistics: { questionsImported: questions.length, optionsImported: optionCount, correctAnswersImported: questions.filter((row) => row.correctOption).length, requiresReview: questions.length, incompleteQuestionNumbers: incomplete, duplicateQuestionNumbers: [...new Set(duplicates)] }, warnings, warning: questions.length ? 'Imported text is a draft. Review every question and option before saving or publishing.' : 'No numbered text questions were detected. This PDF may be scanned or use an unsupported legacy font; run OCR in the configured worker or enter questions manually.' };
}
function appendQuestionText(question: any, value: string) { question.title = `${question.title || ''} ${value}`.normalize('NFC').replace(/\s+/g, ' ').trim(); }
async function extractAnswerKey(buffer: Buffer) {
  const extracted = await extractPdfText(buffer);
  return { ...parseAnswerKeyText(extracted.text), pages: extracted.pages, corruptGlyphs: extracted.corruptGlyphs };
}
export function parseAnswerKeyText(rawText: string) {
  const text = String(rawText || '').normalize('NFC');
  const answers = new Map<number, string>();
  const duplicates: number[] = [];
  const invalid: number[] = [];
  const option = (value: string) => ({ A: 'A', B: 'B', C: 'C', D: 'D', क: 'A', ख: 'B', ग: 'C', घ: 'D' } as any)[value.toUpperCase()] || null;
  const pattern = /(?:^|[\s,;|])(?:Q(?:uestion)?\.?\s*|प्रश्न\s*)?(\d{1,3})\s*(?:[.)\-:–—]|(?=\s))\s*[\(\[]?([ABCDकखगघ])\)?\]?/giu;
  for (const match of text.matchAll(pattern)) {
    const number = Number(match[1]); const answer = option(match[2]);
    if (!answer) { invalid.push(number); continue; }
    if (answers.has(number)) duplicates.push(number); else answers.set(number, answer);
  }
  const mapped = [...answers.entries()].sort(([a], [b]) => a - b).map(([questionNumber, correctOption]) => ({ questionNumber: String(questionNumber), correctOption }));
  return { answers: mapped, statistics: { answersExtracted: mapped.length, duplicates: [...new Set(duplicates)], invalid: [...new Set(invalid)], questionNumbers: mapped.map((answer) => answer.questionNumber) }, warnings: [...new Set([...duplicates.map((number) => `Question ${number} appears more than once in the answer key.`), ...invalid.map((number) => `Question ${number} has an invalid answer.`)])] };
}

function paperVisibleFilter(req: Request) {
 const hidden:string[]=req.res?.locals.settings?.hidden||[]
 return { status: 'PUBLISHED', board: boardFor(req), subject:{isEnabled:true,board:boardFor(req)}, weeklyStatus: { not: 'CANCELLED' }, ...sessionWhere(req.res?.locals.session||''),...(hidden.includes('live')?{scheduledStartAt:null}:{}),...(hidden.includes('mock')?{NOT:{examinationMode:'ONLINE_MCQ',scheduledStartAt:null}}:{}),...(hidden.includes('written')?{examinationMode:'ONLINE_MCQ'}:{}) }
}
function serializePaper(paper: any) {
  const now = new Date();
  const lifecycleStatus = paper.weeklyStatus === 'CANCELLED' ? 'CANCELLED' : paper.status !== 'PUBLISHED' ? paper.status : paper.entryClosedAt ? 'ENTRY_CLOSED' : paper.scheduledStartAt && now < new Date(paper.scheduledStartAt) ? 'UPCOMING' : paper.submissionDeadlineAt && now > new Date(paper.submissionDeadlineAt) ? 'COMPLETED' : paper.scheduledStartAt ? 'LIVE' : 'DRAFT';
  const attempts = Array.isArray(paper.attempts) ? paper.attempts : [];
  return { ...paper, instructions: parseList(paper.instructions), questionPaperAvailable: Boolean(paper.questionPaperKey), answerKeyAvailable: Boolean(paper.answerKeyKey), markingSchemeAvailable: Boolean(paper.markingSchemeKey), lifecycleStatus, registeredStudentsCount: paper._count?.registrations ?? 0, participatingStudentsCount: attempts.filter((attempt: any) => !attempt.submittedAt && ['IN_PROGRESS', 'UPLOAD_PENDING'].includes(attempt.status)).length, submittedAnswerSheetsCount: attempts.filter((attempt: any) => Boolean(attempt.submittedAt)).length };
}
function serializeStudentPaper(paper: any) {
  const safe = serializePaper(paper);
  delete safe.questionPaperKey;
  delete safe.answerKeyKey;
  delete safe.markingSchemeKey;
  delete safe.registrations;
  delete safe.attempts;
  if (Array.isArray(safe.questions)) safe.questions = safe.questions.map((question: any) => { const { correctOption, markingGuidance, ...studentQuestion } = question; return studentQuestion; });
  return safe;
}
function studentPaperStatus(paper: any, attempt: any, now: Date) {
  if (paper.weeklyStatus === 'CANCELLED') return 'CANCELLED';
  if (attempt?.submittedAt) return attempt.status === 'RESULT_PUBLISHED' ? 'RESULT_PUBLISHED' : 'SUBMITTED';
  if (paper.entryClosedAt && !attempt) return 'ENTRY_CLOSED';
  if (!paper.scheduledStartAt) return attempt?.status || 'AVAILABLE';
  if (now < new Date(paper.scheduledStartAt)) return 'UPCOMING';
  if (+now < Math.min(+paper.scheduledStartAt+paper.durationMinutes*60000,paper.submissionDeadlineAt?+paper.submissionDeadlineAt:Infinity)||attempt&&+now<+attempt.uploadDeadlineAt) return 'LIVE';
  return 'COMPLETED';
}
function assetField(kind: string) {
  const value = cleanText(kind, 40).toUpperCase();
  if (value === 'QUESTION_PAPER') return 'questionPaperKey' as const;
  if (value === 'ANSWER_KEY') return 'answerKeyKey' as const;
  if (value === 'MARKING_SCHEME') return 'markingSchemeKey' as const;
  throw new Error('Unknown paper asset type.');
}
function attemptStatus(attempt: any, now = new Date()) {
  if (attempt.submittedAt) return attempt.status;
  if (now > attempt.uploadDeadlineAt) return 'UPLOAD_PENDING';
  return attempt.status;
}
function receipt(req: Request) { return `${boardFor(req) === 'CBSE_CLASS_10' ? 'CBSE10' : 'UP10'}-${new Date().getFullYear()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`; }

async function livePortalOrNull(req: Request) {
  const portal = await ensureBoardPortalRegistry(boardFor(req));
  if (Array.isArray(portal)) throw new Error('Expected one board portal');
  if (isBoardPortalLive(portal)) return portal;
  return null;
}

// Public landing content contains no student records or private URLs.
router.get('/public', async (req, res) => {
  const term=await prisma.boardTerm.findUnique({where:{board:boardFor(req)}})
  res.locals.session=term?.session||'';res.locals.settings=settingsOf(term)
  const portal = await livePortalOrNull(req);
  if (!portal) return void res.status(404).json({ error: 'This board written-practice portal is not currently published.' });
  const [subjects, papers] = await Promise.all([
    prisma.boardSubject.findMany({ where: { board: boardFor(req), isEnabled: true }, orderBy: { displayOrder: 'asc' } }),
    prisma.boardExamPaper.findMany({ where: paperVisibleFilter(req), include: { subject: true }, orderBy: { createdAt: 'desc' }, take: 12 }),
  ]);
  res.json({ settings:res.locals.settings, portal: { slug: portalFor(req).slug, title: portal.title, shortName: portal.shortName, conductingBody: portal.conductingBody, officialWebsite: portal.officialWebsite, headline: portal.portalHeadline, description: portal.description, officialNotice: portal.latestNotification, noticeDate: portal.notificationDate, officialNoticeUrl: portal.officialNoticeUrl, accessMode: portal.accessMode }, subjects, papers: papers.map(serializeStudentPaper) });
});

// Authentication and membership are both database-authoritative. This is
// intentionally before every private student and staff route below.
router.use(authenticate, async (req, res, next) => {
  if (isStaff(req)) return next();
  const user = await prisma.user.findUnique({ where: { id: userId(req) }, select: { boardAssignment: true,boardSuspended:true } });
  if(user?.boardSuspended)return void res.status(403).json({error:'Board access suspended. Contact support.'});
  if (user?.boardAssignment !== boardFor(req)) {
    const assigned = user?.boardAssignment === 'UP_BOARD_CLASS_10' ? 'UP Board Class 10' : user?.boardAssignment === 'CBSE_CLASS_10' ? 'CBSE Board Class 10' : null;
    return void res.status(403).json({ error: assigned ? `Your account is registered with ${assigned}. Please continue to your assigned board.` : 'Choose and confirm your board before accessing written examinations.', assignedBoard: user?.boardAssignment || null });
  }
  next();
});

registerBoardAdmin(router,boardFor);
registerLearning(router, boardFor);
router.use('/admin/submissions/:attemptId',async(req,res,next)=>{
 if(req.method==='GET'||req.path==='/unpublish')return next()
 const record=await prisma.boardExamAttempt.findFirst({where:{id:String(req.params.attemptId),paper:{board:boardFor(req)}}})
 if(!record)return void res.status(404).json({error:'Submission unavailable.'})
 if(record.status==='RESULT_PUBLISHED')return void res.status(409).json({error:'Withdraw the published result before making a correction.'})
 next()
});
// Recheck ownership, publication and current paid coverage even on a resumed attempt.
router.use('/attempts/:attemptId', async (req,res,next)=>{
 if(isStaff(req)||req.method==='GET')return next();
 const attempt=await prisma.boardExamAttempt.findFirst({where:{id:String(req.params.attemptId),userId:userId(req),paper:paperVisibleFilter(req)},include:{paper:true}});
 if(!attempt)return void res.status(404).json({error:'Attempt unavailable.'});
 if(!await canAccessPaper(req,attempt.paper))return void res.status(403).json({error:'Active paper access required.'});
 next();
});
router.get('/papers', authenticate, async (req, res) => {
  if (!(await livePortalOrNull(req))) return void res.status(404).json({ error: 'This board written-practice portal is not currently published.' });
  const type = cleanText(req.query.type).toUpperCase();
  const subjectId = cleanText(req.query.subjectId);
  const papers = await prisma.boardExamPaper.findMany({ where: { ...paperVisibleFilter(req), ...(type ? { paperType: type } : {}), ...(subjectId ? { subjectId } : {}) }, include: { subject: true, _count: { select: { questions: true, registrations: { where: { status: 'CONFIRMED' } } } }, registrations: { where: { userId: userId(req) }, select: { id: true, status: true, registeredAt: true } }, attempts: { where: { userId: userId(req) }, select: { id: true, status: true, writingEndsAt: true, uploadDeadlineAt: true, submittedAt: true, result: { select: { id: true } } } } }, orderBy: [{ scheduledStartAt: 'asc' }, { createdAt: 'desc' }] });
  const now = new Date();
  res.json({ serverNow: now.toISOString(), papers: await Promise.all(papers.map(async (paper) => {
    const registration = paper.registrations[0] || null;
    const attempt = paper.attempts[0] || null;
    return { ...serializeStudentPaper(paper), access: await canAccessPaper(req,paper) ? 'allowed' : 'locked', totalQuestions: paper._count.questions, registeredStudentsCount: paper._count.registrations, isRegistered: !paper.registrationRequired || registration?.status === 'CONFIRMED', registration, status: studentPaperStatus(paper, attempt, now), attempt };
  })) });
});

router.get('/papers/:paperId/resource/:kind',authenticate,async(req,res)=>{
 const paper=await prisma.boardExamPaper.findFirst({where:{id:String(req.params.paperId),...paperVisibleFilter(req)}});
 if(!paper||!await canAccessPaper(req,paper)||!await livePortalOrNull(req))return void res.status(403).json({error:'Paper unavailable.'});
 const now=Date.now();
 const released=paper.answerKeyReleaseAt&&+paper.answerKeyReleaseAt<=now&&(!paper.scheduledStartAt||now>=Math.max(+paper.scheduledStartAt+paper.durationMinutes*60000,Number(paper.submissionDeadlineAt)));
 const key=String(req.params.kind)==='key'&&released?paper.answerKeyKey:String(req.params.kind)==='paper'&&paper.allowPaperDownload&&!paper.scheduledStartAt?paper.questionPaperKey:null;
 if(!key)return void res.status(403).json({error:'This resource has not been released.'});
 res.json({url:presignObject('GET',key,undefined,300)});
});
router.get('/attempts', authenticate, async (req, res) => {
  const attempts = await prisma.boardExamAttempt.findMany({ where: { userId: userId(req), paper: { board: boardFor(req) } }, include: { paper: { include: { subject: true } }, answerSheet: true, result: true }, orderBy: { updatedAt: 'desc' } });
  res.json({ attempts: attempts.map((a) => ({ ...a, result:a.status==="RESULT_PUBLISHED"?a.result:null, paper: serializeStudentPaper(a.paper), status: attemptStatus(a), uploadedPageCount: a.answerSheet?.pageCount || 0 })) });
});

router.post('/papers/:paperId/register', authenticate, async (req, res) => {
  if (!(await livePortalOrNull(req))) return void res.status(409).json({ error: 'This board written-practice portal is not currently available for registration.' });
  const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.paperId), ...paperVisibleFilter(req) } });
  if (!paper) return res.status(404).json({ error: 'Published examination not found.' });
  if(!await canAccessPaper(req,paper))return res.status(403).json({error:'Active paper access required.'});
  if (!paper.scheduledStartAt || !paper.registrationRequired) return res.status(400).json({ error: 'This examination does not require registration.' });
  const registrationNow = new Date();
  if (paper.registrationOpenAt && registrationNow < paper.registrationOpenAt) return res.status(409).json({ error: 'Registration has not opened yet.' });
  if (paper.registrationCloseAt && registrationNow >= paper.registrationCloseAt) return res.status(409).json({ error: 'Registration has closed.' });
  if (registrationNow >= paper.scheduledStartAt) return res.status(409).json({ error: 'Registration has closed because this examination has started.' });
  const registration = await prisma.boardExamRegistration.upsert({ where: { paperId_userId: { paperId: paper.id, userId: userId(req) } }, create: { paperId: paper.id, userId: userId(req), status: 'CONFIRMED' }, update: { status: 'CONFIRMED' } });
  res.status(201).json({ registration, message: 'Registration confirmed.' });
});

router.post('/papers/:paperId/start', authenticate, async (req, res) => {
  if (!(await livePortalOrNull(req))) return void res.status(409).json({ error: 'This board written-practice portal is not currently available for new attempts.' });
  let paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.paperId), ...paperVisibleFilter(req) } });
  if (!paper) return res.status(404).json({ error: 'Published paper not found.' });
  paper = await prisma.boardExamPaper.findUnique({ where: { id: paper.id }, include: { questions: { orderBy: { displayOrder: 'asc' } } } });
  if (!paper) return res.status(404).json({ error: 'Published paper not found.' });
  if (!(await canAccessPaper(req, paper))) return res.status(403).json({ error: 'This premium paper requires an active plan explicitly covering it.' });
  const now = new Date();
  if (paper.scheduledStartAt && now < paper.scheduledStartAt) return res.status(409).json({ error: 'This scheduled examination has not started yet.' });
  const hardDeadline = paper.submissionDeadlineAt || new Date((paper.scheduledStartAt || now).getTime() + (paper.durationMinutes + paper.uploadGraceMinutes) * 60000);

  let attempt = await prisma.boardExamAttempt.findUnique({ where: { paperId_userId: { paperId: paper.id, userId: userId(req) } }, include: { answerSheet: { include: { pages: { orderBy: { pageNumber: 'asc' } } } } } });
  if(now > (attempt?.uploadDeadlineAt||hardDeadline))return res.status(409).json({error:'The submission deadline has passed.'});
  if(!attempt && paper.scheduledStartAt && +now>=Math.min(+paper.scheduledStartAt+paper.durationMinutes*60000,+hardDeadline))return res.status(409).json({error:'Examination ended.'});
  if (!attempt && paper.entryClosedAt) return res.status(409).json({ error: 'New examination entries are closed. Existing attempts may continue until their deadline.' });
  if (!attempt && paper.scheduledStartAt && paper.registrationRequired) {
    const registration = await prisma.boardExamRegistration.findUnique({ where: { paperId_userId: { paperId: paper.id, userId: userId(req) } } });
    if (registration?.status !== 'CONFIRMED') return res.status(403).json({ error: 'Register for this scheduled examination before joining.' });
  }
  if (!attempt) {
    // durationMinutes is the total examination window. The final upload period is
    // server-calculated and cannot be manipulated by a client clock.
    const scheduledEnd = new Date((paper.scheduledStartAt || now).getTime() + paper.durationMinutes * 60000);
    const baseEnd = Math.min(+hardDeadline,+scheduledEnd);
    const grace = paper.examinationMode==='ONLINE_MCQ'?0:Math.max(0,paper.uploadGraceMinutes)*60000;
    const uploadDeadlineAt = new Date(baseEnd + grace);
    const writingEndsAt = paper.examinationMode === 'ONLINE_MCQ' ? uploadDeadlineAt : new Date(baseEnd - paper.finalUploadWindowSeconds * 1000);
    attempt = await prisma.boardExamAttempt.create({ data: { paperId: paper.id, userId: userId(req), writingEndsAt, uploadDeadlineAt }, include: { answerSheet: { include: { pages: true } } } });
  }
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'This answer sheet is already finally submitted.', attempt });
  const paperUrl = paper.questionPaperKey && now<attempt.writingEndsAt ? presignObject('GET', paper.questionPaperKey, undefined, 300) : null;
  const studentPaper=serializeStudentPaper(paper);
  if(paper.shuffle&&paper.examinationMode==='ONLINE_MCQ'){
    const rank=(id:string)=>crypto.createHash('sha256').update(attempt!.id+id).digest('hex');
    studentPaper.questions.sort((a:any,b:any)=>rank(a.id).localeCompare(rank(b.id)));
  }
  res.json({ serverNow: now.toISOString(), paper: studentPaper, attempt: { ...attempt, status: attemptStatus(attempt, now) }, questionPaperUrl: paperUrl });
});

router.post('/attempts/:attemptId/upload-intent', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board: boardFor(req) } }, include: { answerSheet: { include: { pages: true } } } });
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
  if (new Date() < attempt.writingEndsAt) return res.status(409).json({ error: 'Answer-sheet upload opens only during the final authorised upload window.' });
  if (new Date() > attempt.uploadDeadlineAt) return res.status(409).json({ error: 'The upload deadline has passed.' });
  const contentType = cleanText(req.body.contentType).toLowerCase(); const size = Number(req.body.byteSize || 0); if(size>res.locals.settings.uploadMB*1048576)return res.status(400).json({error:"Above the Board upload limit."});const name = cleanText(req.body.filename, 120);
  if (!allowedTypes.has(contentType) || !size || size > MAX_FILE_BYTES || !name) return res.status(400).json({ error: `Only PDF/JPG/PNG/WebP/HEIC files up to ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} MB are accepted.` });
  if ((attempt.answerSheet?.pages.length || 0) >= MAX_PAGES) return res.status(400).json({ error: `Maximum ${MAX_PAGES} answer-sheet pages allowed.` });
  const ext = contentType === 'application/pdf' ? 'pdf' : contentType.split('/')[1].replace('jpeg', 'jpg');
  const logicalKey = `board/private/${boardFor(req)}/${attempt.userId}/${attempt.id}/${crypto.randomUUID()}.${ext}`;
  const useCloudinary = storageStatus().provider === 'cloudinary';
  const key = storageKeyForUpload(logicalKey, contentType, useCloudinary);
  try {
    if (storageStatus(useCloudinary).provider === 'cloudinary') {
      requireStorageConfig('cloudinary');
      const uploadUrl = `${req.protocol}://${req.get('host')}${req.baseUrl}/attempts/${attempt.id}/upload-private`;
      return res.json({ provider: 'cloudinary', storageKey: key, uploadUrl, requiredHeaders: { 'Content-Type': contentType, 'X-Board-Storage-Key': key, 'X-Board-Filename': name }, maxBytes: MAX_FILE_BYTES });
    }
    res.json({ provider: 's3', storageKey: key, uploadUrl: presignObject('PUT', key, contentType, 900), requiredHeaders: { 'Content-Type': contentType }, maxBytes: MAX_FILE_BYTES });
  }
  catch (error: any) { res.status(503).json({ error: error.message || 'Private upload storage is unavailable.' }); }
});

router.post('/attempts/:attemptId/pages', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board: boardFor(req) } }, include: { answerSheet: { include: { pages: true } } } });
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
  if (new Date() < attempt.writingEndsAt) return res.status(409).json({ error: 'Answer-sheet upload opens only during the final authorised upload window.' });
  if (new Date() > attempt.uploadDeadlineAt) return res.status(409).json({ error: 'The upload deadline has passed.' });
  const storageKey = cleanText(req.body.storageKey, 500); const contentType = cleanText(req.body.contentType).toLowerCase(); const filename = cleanText(req.body.filename, 120); const expectedBytes = Number(req.body.byteSize || 0);
  if (!storageKeyMatchesPrefix(storageKey, `board/private/${boardFor(req)}/${attempt.userId}/${attempt.id}/`) || !allowedTypes.has(contentType) || !filename) return res.status(400).json({ error: 'Invalid uploaded-file reference.' });
  if ((attempt.answerSheet?.pages.length || 0) >= MAX_PAGES) return res.status(400).json({ error: 'Page limit reached.' });
  try {
    const byteSize = await inspectObject(storageKey, contentType, expectedBytes);if(byteSize>res.locals.settings.uploadMB*1048576)throw new Error("Above the Board upload limit.");
    const sheet = attempt.answerSheet || await prisma.boardAnswerSheet.create({ data: { attemptId: attempt.id } });
    const page = await prisma.$transaction(async (tx) => {
      const current = await tx.boardAnswerSheetPage.count({ where: { answerSheetId: sheet.id } });
      const created = await tx.boardAnswerSheetPage.create({ data: { answerSheetId: sheet.id, storageKey, contentType, originalFilename: filename, byteSize, pageNumber: current + 1 } });
      await tx.boardAnswerSheet.update({ where: { id: sheet.id }, data: { pageCount: current + 1 } });
      await tx.boardExamAttempt.update({ where: { id: attempt.id }, data: { status: 'UPLOAD_PENDING' } });
      return created;
    });
    res.status(201).json({ page });
  } catch (error: any) { res.status(400).json({ error: error.message || 'Upload validation failed.' }); }
});

// Cloudinary uses an authenticated server-side upload so the browser never
// receives Cloudinary API secrets. S3/R2 clients continue using their signed
// PUT URL from upload-intent.
router.put('/attempts/:attemptId/upload-private', authenticate, express.raw({ type: '*/*', limit: MAX_FILE_BYTES }), async (req, res) => {
  try {
    const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board: boardFor(req) } } });
    if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
    if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
    if (new Date() < attempt.writingEndsAt) return res.status(409).json({ error: 'Answer-sheet upload opens only during the final authorised upload window.' });
    if (new Date() > attempt.uploadDeadlineAt) return res.status(409).json({ error: 'The upload deadline has passed.' });
    const contentType = cleanText(req.header('Content-Type')).toLowerCase().split(';')[0];
    const filename = cleanText(req.header('X-Board-Filename'), 120);
    const storageKey = cleanText(req.header('X-Board-Storage-Key'), 500);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (storageStatus(true).provider !== 'cloudinary' || !storageKeyMatchesPrefix(storageKey, `board/private/${boardFor(req)}/${attempt.userId}/${attempt.id}/`) || !allowedTypes.has(contentType) || !filename || !body.length || body.length > MAX_FILE_BYTES || body.length>res.locals.settings.uploadMB*1048576) return res.status(400).json({ error: 'Invalid authenticated upload request.' });
    await uploadBuffer(storageKey, body, contentType);
    await inspectObject(storageKey, contentType, body.length);
    res.status(201).json({ uploaded: true, storageKey });
  } catch (error: any) { res.status(error.statusCode || 400).json({ error: error.message || 'Cloudinary answer-sheet upload failed.' }); }
});

router.patch('/attempts/:attemptId/pages', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board: boardFor(req) } }, include: { answerSheet: true } });
  if (!attempt?.answerSheet) return res.status(404).json({ error: 'Answer sheet not found.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
  const pages = Array.isArray(req.body.pages) ? req.body.pages : [];
  if (!pages.length || pages.length > MAX_PAGES || new Set(pages.map((p: any) => p.id)).size !== pages.length) return res.status(400).json({ error: 'Invalid page order.' });
  const known = await prisma.boardAnswerSheetPage.findMany({ where: { answerSheetId: attempt.answerSheet.id, id: { in: pages.map((p: any) => p.id) } } });
  if (known.length !== pages.length) return res.status(403).json({ error: 'A page does not belong to this answer sheet.' });
  await prisma.$transaction(pages.map((page: any, index: number) => prisma.boardAnswerSheetPage.update({ where: { id: page.id }, data: { pageNumber: index + 1, rotation: [0, 90, 180, 270].includes(Number(page.rotation)) ? Number(page.rotation) : 0 } })));
  res.json({ success: true });
});

// Online MCQ answers are autosaved as a small, server-validated JSON map. The
// answer key is never returned to the student and the attempt remains owned by
// the authenticated user.
router.put('/attempts/:attemptId/answers', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board: boardFor(req), examinationMode: 'ONLINE_MCQ' } }, include: { paper: { include: { questions: { orderBy: { displayOrder: 'asc' } } } } } });
  if (!attempt) return res.status(404).json({ error: 'Online MCQ attempt not found.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'This attempt is already submitted.' });
  if (new Date() > attempt.uploadDeadlineAt) return res.status(409).json({ error: 'The examination deadline has passed.' });
  const incoming = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  const allowed = new Set(attempt.paper.questions.map((question) => question.id));
  const normalized: Record<string, string> = {};
  for (const [questionId, answer] of Object.entries(incoming)) {
    if (!allowed.has(questionId)) continue;
    const value = cleanText(answer, 1).toUpperCase();
    if (['A', 'B', 'C', 'D'].includes(value)) normalized[questionId] = value;
  }
  const updated = await prisma.boardExamAttempt.update({ where: { id: attempt.id }, data: { answersJson: JSON.stringify(normalized) } });
  res.json({ saved: true, answers: normalized, updatedAt: updated.updatedAt });
});

router.delete('/attempts/:attemptId/pages/:pageId', authenticate, async (req, res) => {
  const page = await prisma.boardAnswerSheetPage.findFirst({ where: { id: String(req.params.pageId), answerSheet: { attempt: { id: String(req.params.attemptId), userId: userId(req), submittedAt: null, paper: { board: boardFor(req) } } } } });
  if (!page) return res.status(404).json({ error: 'Editable page not found.' });
  await prisma.$transaction(async (tx) => { await tx.boardAnswerSheetPage.delete({ where: { id: page.id } }); const rest = await tx.boardAnswerSheetPage.findMany({ where: { answerSheetId: page.answerSheetId }, orderBy: { pageNumber: 'asc' } }); await Promise.all(rest.map((p, i) => tx.boardAnswerSheetPage.update({ where: { id: p.id }, data: { pageNumber: i + 1 } }))); await tx.boardAnswerSheet.update({ where: { id: page.answerSheetId }, data: { pageCount: rest.length } }); });
  res.json({ success: true });
});

router.post('/attempts/:attemptId/submit', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board: boardFor(req) } }, include: { answerSheet: { include: { pages: true } }, paper: { include: { questions: { orderBy: { displayOrder: 'asc' } } } } } });
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
  const isOnlineMcq = attempt.paper.examinationMode === 'ONLINE_MCQ';
  // Final submission is idempotent for online MCQ papers.  If the client lost
  // the response after the database transaction committed, a safe retry must
  // return the existing receipt instead of looking like a failed submission or
  // creating a second evaluation.
  if (attempt.submittedAt && !attempt.resubmissionAllowed) {
    if (isOnlineMcq) return res.json({ attempt: {id:attempt.id,submittedAt:attempt.submittedAt}, receipt: attempt.receiptCode, alreadySubmitted: true });
    return res.status(409).json({ error: 'Already finally submitted.' });
  }
  if (new Date() > attempt.uploadDeadlineAt && !isOnlineMcq) return res.status(409).json({ error: 'Submission deadline has passed.' });
  if (!isOnlineMcq && !attempt.answerSheet?.pages.length) return res.status(400).json({ error: 'Upload at least one answer-sheet page before final submission.' });
  // The final request may carry the latest client answer snapshot.  Autosave
  // is intentionally asynchronous, so relying only on answersJson can lose a
  // last click made immediately before Submit.  Validate the snapshot against
  // this paper and persist it atomically with the final result.
  let finalAnswers: Record<string, string> = {};
  if (isOnlineMcq) {
    const hasIncomingAnswers = Date.now() <= +attempt.uploadDeadlineAt && Boolean(req.body && Object.prototype.hasOwnProperty.call(req.body, 'answers'));
    const incoming = hasIncomingAnswers && req.body.answers && typeof req.body.answers === 'object'
      ? req.body.answers
      : null;
    const allowed = new Set(attempt.paper.questions.map((question) => question.id));
    if (incoming) {
      for (const [questionId, answer] of Object.entries(incoming)) {
        if (!allowed.has(questionId)) continue;
        const value = cleanText(answer, 1).toUpperCase();
        if (['A', 'B', 'C', 'D'].includes(value)) finalAnswers[questionId] = value;
      }
    } else if (attempt.answersJson) {
      try {
        const saved = JSON.parse(attempt.answersJson);
        if (saved && typeof saved === 'object') {
          for (const [questionId, answer] of Object.entries(saved)) {
            if (!allowed.has(questionId)) continue;
            const value = cleanText(answer, 1).toUpperCase();
            if (['A', 'B', 'C', 'D'].includes(value)) finalAnswers[questionId] = value;
          }
        }
      } catch { /* malformed legacy answers are treated as unanswered */ }
    }
  }
  const updated = await prisma.$transaction(async (tx) => {
    const submittedAt = new Date();
    const value = await tx.boardExamAttempt.update({ where: { id: attempt.id }, data: { submittedAt, status: isOnlineMcq ? 'RESULT_PUBLISHED' : 'SUBMITTED', resubmissionAllowed: false, receiptCode: receipt(req), ...(isOnlineMcq ? { answersJson: JSON.stringify(finalAnswers) } : {}) } });
    if (isOnlineMcq) {
      const answers = finalAnswers;
      const administrator = await tx.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } });
      // Auto-grading must not be blocked by a separately provisioned admin
      // account.  Use an admin when available for audit attribution; otherwise
      // the authenticated account remains a valid relational evaluator while
      // all marks are still calculated server-side in this transaction.
      const evaluatorId = administrator?.id || userId(req);
      let totalMarks = 0;
      const marks = attempt.paper.questions.map((question) => {
        const studentAnswer = ['A', 'B', 'C', 'D'].includes(answers[question.id]) ? answers[question.id] : 'UNATTEMPTED';
        const attempted = studentAnswer !== 'UNATTEMPTED';
        const correct = attempted && studentAnswer === question.correctOption;
        const amount = !attempted ? 0 : correct ? question.maximumMarks : attempt.paper.negativeMarkingEnabled ? -attempt.paper.negativeMarks : 0;
        totalMarks += amount;
        return { questionId: question.id, obtainedMarks: amount, status: !attempted ? 'UNATTEMPTED' : correct ? 'CORRECT' : 'INCORRECT', studentAnswer, remarks: null };
      });
      const percentage = Number(((totalMarks / attempt.paper.maximumMarks) * 100).toFixed(2));
      const passed = percentage >= attempt.paper.passPercentage;
      const grade = percentage >= 90 ? 'A1' : percentage >= 80 ? 'A2' : percentage >= 70 ? 'B1' : percentage >= 60 ? 'B2' : percentage >= 50 ? 'C1' : percentage >= 40 ? 'C2' : percentage >= attempt.paper.passPercentage ? 'D' : 'E';
      const evaluation = await tx.boardEvaluation.upsert({ where: { attemptId: attempt.id }, create: { attemptId: attempt.id, evaluatorId, status: 'PUBLISHED', totalMarks, publishedAt: submittedAt }, update: { evaluatorId, status: 'PUBLISHED', totalMarks, publishedAt: submittedAt } });
      await tx.boardQuestionMark.deleteMany({ where: { evaluationId: evaluation.id } });
      await tx.boardQuestionMark.createMany({ data: marks.map((mark) => ({ evaluationId: evaluation.id, ...mark })) });
      await tx.boardResult.upsert({ where: { attemptId: attempt.id }, create: { attemptId: attempt.id, obtainedMarks: totalMarks, maximumMarks: attempt.paper.maximumMarks, percentage, grade, passed }, update: { obtainedMarks: totalMarks, maximumMarks: attempt.paper.maximumMarks, percentage, grade, passed, publishedAt: submittedAt } });
    } else if (attempt.answerSheet) {
      await tx.boardAnswerSheet.update({ where: { id: attempt.answerSheet.id }, data: { finalisedAt: submittedAt } });
    }
    await tx.liveTestNotification.create({ data: { userId: userId(req), title: 'Answer sheet submitted', message: `${attempt.paper.title} was submitted successfully.`, type: 'BOARD_SUBMITTED' } });
    const administrators = await tx.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
    if (administrators.length) await tx.liveTestNotification.createMany({ data: administrators.map((administrator) => ({ userId: administrator.id, title: 'New written answer sheet', message: `A copy was submitted for ${attempt.paper.title}. Open the private copy-checking queue to review it.`, type: 'BOARD_SUBMISSION_ALERT' })) });
    return value;
  });
  res.json({ attempt: updated, receipt: updated.receiptCode });
});

router.get('/attempts/:attemptId/file/:pageId', authenticate, async (req, res) => {
  const page = await prisma.boardAnswerSheetPage.findFirst({ where: { id: String(req.params.pageId), answerSheet: { attempt: { id: String(req.params.attemptId), paper: { board: boardFor(req) }, ...(isStaff(req) ? {} : { userId: userId(req) }) } } } });
  if (!page) return res.status(404).json({ error: 'File not found.' });
  try { res.json({ url: presignObject('GET', page.storageKey, undefined, 300), contentType: page.contentType }); } catch (error: any) { res.status(503).json({ error: error.message }); }
});

router.get('/attempts/:attemptId/result', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), paper: { board: boardFor(req) }, ...(isStaff(req) ? {} : { userId: userId(req) }) }, include: { paper: { include: { subject: true } }, result: true, evaluation: { include: { questionMarks: { include: { question: true } } } }, answerSheet: { include: { pages: { orderBy: { pageNumber: 'asc' } }, annotations: true } } } });
  if (attempt?.status!=='RESULT_PUBLISHED' || !attempt?.result || !attempt.evaluation || attempt.evaluation.status !== 'PUBLISHED') return res.status(404).json({ error: 'Published result not found.' });
  const safeEvaluation = { ...attempt.evaluation, questionMarks: attempt.evaluation.questionMarks.map((mark: any) => ({ ...mark, question: { id: mark.question.id, questionNumber: mark.question.questionNumber, maximumMarks: mark.question.maximumMarks } })) };
  const safeAttempt = { ...attempt,paper:serializeStudentPaper(attempt.paper), evaluation: safeEvaluation };
  res.json({ attempt: safeAttempt, result: attempt.result, evaluation: safeEvaluation, checkedCopyUrl: attempt.evaluation.checkedCopyKey ? presignObject('GET', attempt.evaluation.checkedCopyKey, undefined, 300) : null });
});

// ----------------------- BOARD LIVE CAMERA (EPHEMERAL) ----------------------
// Both Class 10 Board mounts expose these endpoints. SDP is short-lived
// signalling metadata; camera media flows directly between browsers and is
// never recorded, uploaded, or written to PostgreSQL.
router.get('/attempts/:attemptId/camera/config', authenticate, async (req, res) => {
  const board = boardFor(req);
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board } }, include: { paper: { select: { cameraMonitoringEnabled: true } } } });
  if (!attempt) return res.status(404).json({ error: 'Examination attempt not found.' });
  res.json({ enabled: attempt.paper.cameraMonitoringEnabled, iceServers: cameraIceServers(), serverNow: new Date().toISOString() });
});

router.post('/attempts/:attemptId/camera/session', authenticate, async (req, res) => {
  const board = boardFor(req);
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board } }, include: { paper: true } });
  if (!attempt) return res.status(404).json({ error: 'Examination attempt not found.' });
  if (!attempt.paper.cameraMonitoringEnabled) return res.status(409).json({ error: 'Live camera monitoring is not enabled for this examination.' });
  if (attempt.submittedAt || new Date() > attempt.uploadDeadlineAt) return res.status(409).json({ error: 'The authorised examination session has ended.' });
  const offer = typeof req.body?.offer === 'string' ? req.body.offer.trim().slice(0, 250000) : '';
  if (!offer || !/^v=0\s/m.test(offer)) return res.status(400).json({ error: 'A valid WebRTC camera offer is required.' });
  const deviceType = ['MOBILE', 'TABLET', 'DESKTOP'].includes(String(req.body?.deviceType || '').toUpperCase()) ? String(req.body.deviceType).toUpperCase() as 'MOBILE' | 'TABLET' | 'DESKTOP' : 'UNKNOWN';
  const session = createCameraSession({ board, paperId: attempt.paperId, attemptId: attempt.id, studentId: userId(req), offer, deviceType });
  res.status(201).json({ sessionId: session.id, status: session.status, iceServers: cameraIceServers(), expiresAt: new Date(new Date(session.lastSeenAt).getTime() + 15 * 60_000).toISOString() });
});

router.get('/attempts/:attemptId/camera/session/:sessionId', authenticate, async (req, res) => {
  const board = boardFor(req);
  const session = findCameraSession(String(req.params.sessionId));
  if (!session || session.board !== board || session.attemptId !== String(req.params.attemptId) || session.studentId !== userId(req)) return res.status(404).json({ error: 'Camera session not found.' });
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), userId: userId(req), paper: { board, cameraMonitoringEnabled: true } }, select: { submittedAt: true, uploadDeadlineAt: true } });
  if (!attempt) return res.status(404).json({ error: 'Examination attempt not found.' });
  if (attempt.submittedAt || new Date() > attempt.uploadDeadlineAt) { closeCameraSession(session.id); return res.status(409).json({ error: 'The authorised examination session has ended.' }); }
  updateCameraStatus(session.id, session.status === 'ANSWERED' || session.status === 'CONNECTED' ? session.status : 'WAITING_FOR_ADMIN');
  res.json({ sessionId: session.id, answer: session.answer, status: session.status, iceServers: cameraIceServers(), serverNow: new Date().toISOString() });
});

router.patch('/attempts/:attemptId/camera/session/:sessionId', authenticate, async (req, res) => {
  const board = boardFor(req);
  const session = findCameraSession(String(req.params.sessionId));
  if (!session || session.board !== board || session.attemptId !== String(req.params.attemptId) || session.studentId !== userId(req)) return res.status(404).json({ error: 'Camera session not found.' });
  const requested = String(req.body?.status || '').toUpperCase();
  const status = ['CONNECTED', 'DISCONNECTED', 'CLOSED'].includes(requested) ? requested as any : 'CONNECTED';
  const updated = status === 'CLOSED' ? closeCameraSession(session.id) : updateCameraStatus(session.id, status);
  res.json({ sessionId: session.id, status: updated?.status || 'CLOSED' });
});

router.delete('/attempts/:attemptId/camera/session/:sessionId', authenticate, async (req, res) => {
  const board = boardFor(req);
  const session = findCameraSession(String(req.params.sessionId));
  if (!session || session.board !== board || session.attemptId !== String(req.params.attemptId) || session.studentId !== userId(req)) return res.status(404).json({ error: 'Camera session not found.' });
  closeCameraSession(session.id);
  res.json({ closed: true });
});

router.get('/admin/papers/:paperId/camera/sessions', authenticate, requireRole(staffRoles), async (req, res) => {
  const board = boardFor(req);
  const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.paperId), board }, include: { attempts: { include: { user: { select: { id: true, name: true, email: true, studentId: true } } }, orderBy: { startedAt: 'asc' } }, _count: { select: { registrations: { where: { status: 'CONFIRMED' } }, questions: true } } } });
  if (!paper) return res.status(404).json({ error: 'Board examination not found.' });
  const now = new Date();
  const sessions = listCameraSessions(paper.id);
  const byAttempt = new Map(sessions.map((session) => [session.attemptId, session]));
  const students = paper.attempts.map((attempt: any) => {
    const camera = byAttempt.get(attempt.id);
    const submitted = Boolean(attempt.submittedAt);
    const expired = !submitted && now > attempt.uploadDeadlineAt;
    let cameraStatus = submitted || expired ? 'OFF' : camera?.status === 'CONNECTED' ? 'ON' : camera?.status === 'DISCONNECTED' ? 'OFF' : camera ? 'CONNECTING' : 'OFF';
    let connectionStatus = submitted || expired ? 'ENDED' : camera?.status || 'DISCONNECTED';
    let answered = 0;
    if (attempt.answersJson) { try { answered = Object.keys(JSON.parse(attempt.answersJson) || {}).length; } catch { answered = 0; } }
    return { attemptId: attempt.id, studentId: attempt.user.studentId || attempt.user.email, studentName: attempt.user.name, email: attempt.user.email, cameraSessionId: camera?.id || null, offer: camera?.offer || null, cameraStatus, connectionStatus, deviceType: camera?.deviceType || 'UNKNOWN', startedAt: attempt.startedAt, submittedAt: attempt.submittedAt, examinationStatus: submitted ? 'SUBMITTED' : expired ? 'EXPIRED' : 'IN_PROGRESS', answeredQuestions: answered, totalQuestions: paper.examinationMode === 'ONLINE_MCQ' ? paper._count.questions : null, lastSeenAt: camera?.lastSeenAt || null };
  });
  const active = students.filter((student) => student.examinationStatus === 'IN_PROGRESS');
  res.json({ paperId: paper.id, title: paper.title, examinationMode: paper.examinationMode, cameraMonitoringEnabled: paper.cameraMonitoringEnabled, scheduledStartAt: paper.scheduledStartAt, submissionDeadlineAt: paper.submissionDeadlineAt, serverNow: now.toISOString(), stats: { registered: paper._count.registrations, takingExam: active.length, cameraOn: active.filter((student) => student.cameraStatus === 'ON').length, cameraOff: active.filter((student) => student.cameraStatus !== 'ON').length, submitted: students.filter((student) => student.examinationStatus === 'SUBMITTED').length }, students, iceServers: cameraIceServers() });
});

router.post('/admin/camera/sessions/:sessionId/answer', authenticate, requireRole(staffRoles), async (req, res) => {
  const board = boardFor(req);
  const session = findCameraSession(String(req.params.sessionId));
  if (!session || session.board !== board) return res.status(404).json({ error: 'Camera session has expired.' });
  const paper = await prisma.boardExamPaper.findFirst({ where: { id: session.paperId, board, cameraMonitoringEnabled: true } });
  if (!paper) return res.status(404).json({ error: 'Camera monitoring is not enabled for this examination.' });
  const answer = typeof req.body?.answer === 'string' ? req.body.answer.trim().slice(0, 250000) : '';
  if (!answer || !/^v=0\s/m.test(answer)) return res.status(400).json({ error: 'A valid WebRTC camera answer is required.' });
  const updated = setCameraAnswer(session.id, answer);
  res.json({ sessionId: session.id, status: updated?.status || 'ANSWERED' });
});

// ------------------------- ADMINISTRATION ----------------------------------
router.get('/admin/overview', authenticate, requireRole(staffRoles), async (_req, res) => {
  const board = boardFor(_req);
  const [registeredStudents, totalExaminations, totalSubmissions, pendingEvaluation, evaluatedCopies, publishedResults, bySubject] = await Promise.all([
    prisma.user.count({ where: { role: 'STUDENT', boardAssignment: board } }), prisma.boardExamPaper.count({ where: { board } }), prisma.boardExamAttempt.count({ where: { submittedAt: { not: null }, paper: { board } } }),
    prisma.boardExamAttempt.count({ where: { status: { in: ['SUBMITTED', 'UNDER_EVALUATION', 'RESUBMISSION_REQUIRED'] }, paper: { board } } }), prisma.boardEvaluation.count({ where: { attempt: { paper: { board } }, status: { in: ['COMPLETED', 'PUBLISHED'] } } }), prisma.boardResult.count({ where: { attempt: { paper: { board } } } }),
    prisma.boardSubject.findMany({ where: { board }, include: { papers: { include: { attempts: { include: { result: true } } } } }, orderBy: { displayOrder: 'asc' } }),
  ]);
  res.json({ stats: { registeredStudents, totalExaminations, totalSubmissions, pendingEvaluation, evaluatedCopies, publishedResults }, subjectPerformance: bySubject.map((subject) => { const results = subject.papers.flatMap((paper) => paper.attempts.map((a) => a.result).filter(Boolean) as any[]); return { subject: subject.name, submissions: subject.papers.flatMap((p) => p.attempts).length, averagePercentage: results.length ? Number((results.reduce((sum, r) => sum + r.percentage, 0) / results.length).toFixed(2)) : null }; }) });
});

router.get('/admin/subjects', authenticate, requireRole(staffRoles), async (req, res) => { res.json({ subjects: await prisma.boardSubject.findMany({ where: { board: boardFor(req) }, orderBy: { displayOrder: 'asc' } }) }); });
router.post('/admin/subjects', authenticate, requireRole(['ADMIN']), async (req, res) => {
  const board = boardFor(req); const code = cleanText(req.body.code, 32).toUpperCase(); const name = cleanText(req.body.name, 100); if (!code || !name) return res.status(400).json({ error: 'Subject code and name are required.' });
  // The database's board+code unique key is the final guard.  This check also
  // prevents accidental duplicate cards with different codes (for example two
  // differently-cased Science records) without ever mutating data on reads.
  const duplicate = await prisma.boardSubject.findFirst({ where: { board, OR: [{ code }, { name: { equals: name, mode: 'insensitive' } }] } });
  if (duplicate) return res.status(409).json({ error: duplicate.code === code ? 'A subject with this code already exists for this board.' : 'A subject with this name already exists for this board.' });
  try { const subject = await prisma.boardSubject.create({ data: { board, code, name, icon:cleanText(req.body.icon,32)||'BookOpen',isEnabled:req.body.isEnabled!==false, nameHindi: cleanText(req.body.nameHindi, 100) || null, isOptional: Boolean(req.body.isOptional), combinationGroup: cleanText(req.body.combinationGroup, 100) || null, displayOrder: Number(req.body.displayOrder || 0) } }); res.status(201).json({ subject }); } catch (error: any) { return res.status(error?.code === 'P2002' ? 409 : 400).json({ error: error?.code === 'P2002' ? 'A subject with this code already exists for this board.' : 'Unable to create subject.' }); }
});
router.patch('/admin/subjects/:id', authenticate, requireRole(['ADMIN']), async (req, res) => {
  const board = boardFor(req);
  const existing = await prisma.boardSubject.findFirst({ where: { id: String(req.params.id), board } });
  if (!existing) return res.status(404).json({ error: 'Board subject not found.' });
  const name = req.body.name === undefined ? existing.name : cleanText(req.body.name, 100);
  if (!name) return res.status(400).json({ error: 'Subject name is required.' });
  const duplicate = await prisma.boardSubject.findFirst({ where: { board, id: { not: existing.id }, name: { equals: name, mode: 'insensitive' } } });
  if (duplicate) return res.status(409).json({ error: 'A subject with this name already exists for this board. Merge duplicate Science records before renaming.' });
  try {
    const subject = await prisma.boardSubject.update({ where: { id: existing.id }, data: {
      ...(req.body.icon ? { icon: cleanText(req.body.icon, 32) } : {}), ...(req.body.name !== undefined ? { name } : {}),
      ...(req.body.nameHindi !== undefined ? { nameHindi: cleanText(req.body.nameHindi, 100) || null } : {}), ...(req.body.isEnabled !== undefined ? { isEnabled: Boolean(req.body.isEnabled) } : {}),
      ...(req.body.isOptional !== undefined ? { isOptional: Boolean(req.body.isOptional) } : {}), ...(req.body.combinationGroup !== undefined ? { combinationGroup: cleanText(req.body.combinationGroup, 100) || null } : {}), ...(req.body.displayOrder !== undefined ? { displayOrder: Number(req.body.displayOrder) } : {}),
    } });
    res.json({ subject });
  } catch (error: any) { res.status(error?.code === 'P2002' ? 409 : 400).json({ error: error?.code === 'P2002' ? 'A subject with this code already exists for this board.' : 'Unable to update subject.' }); }
});

router.get('/admin/papers', authenticate, requireRole(staffRoles), async (req, res) => { res.json({ papers: (await prisma.boardExamPaper.findMany({ where: { board: boardFor(req) }, include: { subject: true, questions: { orderBy: { displayOrder: 'asc' } }, attempts: { select: { status: true, submittedAt: true } }, _count: { select: { attempts: true, registrations: { where: { status: 'CONFIRMED' } } } } }, orderBy: { updatedAt: 'desc' } })).map(serializePaper) }); });
function validatePaper(payload: any, board?: string) {
  const maximumMarks = Number(payload.maximumMarks); const durationMinutes = Number(payload.durationMinutes); const accessType = cleanText(payload.accessType).toLowerCase(); const status = cleanText(payload.status).toUpperCase();
  if (!payload.subjectId || !cleanText(payload.title, 180) || !Number.isFinite(maximumMarks) || maximumMarks <= 0 || !Number.isInteger(durationMinutes) || durationMinutes <= 0) throw new Error('Subject, title, maximum marks and duration are required.');
  if (!['free', 'premium'].includes(accessType)) throw new Error('Access type must be free or premium.'); if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(status)) throw new Error('Invalid paper status.');
  const scheduledStartAt = payload.scheduledStartAt ? new Date(payload.scheduledStartAt) : null; const submissionDeadlineAt = payload.submissionDeadlineAt ? new Date(payload.submissionDeadlineAt) : null; const registrationOpenAt = payload.registrationOpenAt ? new Date(payload.registrationOpenAt) : null; const registrationCloseAt = payload.registrationCloseAt ? new Date(payload.registrationCloseAt) : null;
  if ([scheduledStartAt, submissionDeadlineAt, registrationOpenAt, registrationCloseAt].some((value) => value && Number.isNaN(value.getTime()))) throw new Error('Invalid examination schedule.');
  const finalUploadWindowSeconds = Math.max(30, Math.min(3600, Number(payload.finalUploadWindowSeconds ?? 120)));
  const readingTimeMinutes = Math.max(0, Number(payload.readingTimeMinutes ?? 15));
  const examinationMode = cleanText(payload.examinationMode || 'WRITTEN', 30).toUpperCase();
  const negativeMarkingEnabled = Boolean(payload.negativeMarkingEnabled);
  const negativeMarks = Math.max(0, Number(payload.negativeMarks || 0));
  if (!['WRITTEN', 'WRITTEN_MCQ', 'ONLINE_MCQ'].includes(examinationMode) || !Number.isFinite(negativeMarks)) throw new Error('Invalid examination mode or negative-marking value.');
  if(!Number.isInteger(Number(payload.uploadGraceMinutes??0)) || Number(payload.uploadGraceMinutes)<0 || Number(payload.uploadGraceMinutes)>60)throw new Error('Upload grace must be 0–60 minutes.');
  if (!Number.isFinite(readingTimeMinutes)) throw new Error('Reading time must be zero or a positive number of minutes.');
  if (!Number.isFinite(finalUploadWindowSeconds) || finalUploadWindowSeconds <= 0 || finalUploadWindowSeconds > durationMinutes * 60) throw new Error('Final PDF upload window must be positive and no longer than the examination duration.');
  if (scheduledStartAt && submissionDeadlineAt && submissionDeadlineAt <= scheduledStartAt) throw new Error('Submission deadline must be after the examination start.');
  if (registrationOpenAt && registrationCloseAt && registrationCloseAt <= registrationOpenAt) throw new Error('Registration close time must be after the opening time.');
  if (registrationOpenAt && scheduledStartAt && registrationOpenAt >= scheduledStartAt) throw new Error('Registration must open before the examination starts.');
  if (registrationCloseAt && scheduledStartAt && registrationCloseAt > scheduledStartAt) throw new Error('Registration must close by the examination start time.');
  if (scheduledStartAt && status !== 'ARCHIVED' && scheduledStartAt <= new Date()) throw new Error('Choose a future IST start time for a new or updated scheduled examination. Archive historical papers instead.');
  if (scheduledStartAt && !submissionDeadlineAt) throw new Error('Submission deadline is required for a scheduled examination.');
  if (['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(examinationMode) && submissionDeadlineAt && !scheduledStartAt) throw new Error('Examination start time is required when an MCQ deadline is set.');
  if (scheduledStartAt && submissionDeadlineAt && Math.abs(submissionDeadlineAt.getTime() - (scheduledStartAt.getTime() + durationMinutes * 60_000)) > 1_000) throw new Error('Submission deadline must equal the scheduled start time plus the configured duration.');
  const directEntryDefault = ['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(examinationMode);
  const registrationRequired = payload.registrationRequired === undefined ? !directEntryDefault : Boolean(payload.registrationRequired);
  return { shuffle:payload.shuffle===true,subjectId: payload.subjectId, title: cleanText(payload.title, 180), paperCode: cleanText(payload.paperCode, 64).toUpperCase(), maximumMarks, durationMinutes, readingTimeMinutes, examinationYear: Number(payload.examinationYear || 2027), paperType: cleanText(payload.paperType, 40).toUpperCase() || 'MODEL_PAPER', examinationMode, chapter: cleanText(payload.chapter, 180) || null, medium: cleanText(payload.medium, 20).toUpperCase() || 'HINDI', instructions: JSON.stringify(Array.isArray(payload.instructions) ? payload.instructions.map((x: unknown) => cleanText(x, 500)).filter(Boolean) : []), allowPaperDownload: Boolean(payload.allowPaperDownload), scheduledStartAt, submissionDeadlineAt, registrationOpenAt, registrationCloseAt, registrationRequired, cameraMonitoringEnabled: Boolean(payload.cameraMonitoringEnabled), uploadGraceMinutes: Math.min(60,Math.max(0, Math.floor(Number(payload.uploadGraceMinutes ?? 0)))), finalUploadWindowSeconds, negativeMarkingEnabled, negativeMarks, accessType, status, sourceType: cleanText(payload.sourceType, 40).toUpperCase() || 'INDEPENDENT_PRACTICE', sourceUrl: cleanText(payload.sourceUrl, 500) || null, answerKeyReleaseAt: payload.answerKeyReleaseAt ? new Date(payload.answerKeyReleaseAt) : null, allowFractionalMarks: payload.allowFractionalMarks !== false, passPercentage: Math.max(0, Math.min(100, Number(payload.passPercentage ?? 33))) };
}
async function generatedPaperCode(board: BoardAssignment, subjectCode: string) {
  const prefix = board === 'UP_BOARD_CLASS_10' ? 'UP10' : 'CBSE10';
  const subject = cleanText(subjectCode, 16).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'PAPER';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `${prefix}-${subject}-${new Date().getUTCFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    if (!(await prisma.boardExamPaper.findFirst({ where: { board, paperCode: candidate }, select: { id: true } }))) return candidate;
  }
  throw new Error('Unable to reserve a unique paper code. Please retry.');
}
function assertPublishable(data: any, board: BoardAssignment, questionPaperKey?: string | null, answerKeyKey?: string | null, questions: any[] = []) {
  if (data.status !== 'PUBLISHED') return;
  if (!questionPaperKey && !['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(data.examinationMode)) throw new Error('Upload and validate a question-paper PDF before publishing this written examination.');
  if (!['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(data.examinationMode)) return;
  // This policy is based on the mounted board identity, never a mutable paper
  // code. UP Board permits a fully reviewed manual key; CBSE retains its PDF
  // key requirement in addition to the reviewed question rows.
  if (!answerKeyKey && board !== 'UP_BOARD_CLASS_10') throw new Error('Upload and validate the private Answer Key PDF before publishing this MCQ examination.');
  const configuredMarks = questions.reduce((sum, question) => sum + Number(question.maximumMarks || 0), 0);
  if (!questions.length || Math.abs(configuredMarks - data.maximumMarks) > 0.001 || questions.some((q) => !['A', 'B', 'C', 'D'].includes(cleanText(q.correctOption, 1).toUpperCase()))) throw new Error('MCQ publication requires at least one reviewed question with valid A–D answers and question marks matching the maximum marks.');
  const numbers = questions.map((question) => Number(question.questionNumber));
  if (numbers.some((number, index) => number !== index + 1) || new Set(numbers).size !== numbers.length) throw new Error(`MCQ questions must be numbered uniquely and sequentially from 1 to ${questions.length}.`);
  if (['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(data.examinationMode) && questions.some((q) => !cleanText(q.title, 500) || !cleanText(q.optionA, 1000) || !cleanText(q.optionB, 1000) || !cleanText(q.optionC, 1000) || !cleanText(q.optionD, 1000))) throw new Error('Structured MCQ publication requires question text and all four options for every question.');
  if (data.examinationMode === 'WRITTEN_MCQ') {
    requireStorageConfig();
  }
}
router.post('/admin/papers', authenticate, requireRole(['ADMIN']), async (req, res) => { try { const board = boardFor(req); const data = validatePaper(req.body, board); if (data.status !== 'DRAFT') throw new Error('Create papers as drafts, then upload and publish them.'); const subject = await prisma.boardSubject.findFirst({ where: { id: data.subjectId, board } }); if (!subject) return res.status(403).json({ error: 'The subject does not belong to this board.' }); data.paperCode = data.paperCode || await generatedPaperCode(board, subject.code); const questions = Array.isArray(req.body.questions) ? req.body.questions : []; const total = questions.filter((q: any) => !q.isOptional && !q.choiceGroup).reduce((sum: number, q: any) => sum + Number(q.maximumMarks || 0), 0); if (total > data.maximumMarks + 0.001) throw new Error('Required question marks cannot exceed paper maximum marks.'); const paper = await prisma.$transaction(async (tx) => { const created = await tx.boardExamPaper.create({ data: { ...data, board, session:res.locals.session||null,createdBy: userId(req) } }); if (questions.length) await tx.boardExamQuestion.createMany({ data: questions.map((q: any, index: number) => ({ paperId: created.id, questionNumber: cleanText(q.questionNumber, 30), title: cleanText(q.title, 500) || null, optionA: cleanText(q.optionA, 1000) || null, optionB: cleanText(q.optionB, 1000) || null, optionC: cleanText(q.optionC, 1000) || null, optionD: cleanText(q.optionD, 1000) || null, questionImageUrl: cleanText(q.questionImageUrl, 1000) || null, maximumMarks: Number(q.maximumMarks), isOptional: Boolean(q.isOptional), choiceGroup: cleanText(q.choiceGroup, 40) || null, displayOrder: index + 1, markingGuidance: cleanText(q.markingGuidance, 4000) || null, correctOption: ['A', 'B', 'C', 'D'].includes(cleanText(q.correctOption, 1).toUpperCase()) ? cleanText(q.correctOption, 1).toUpperCase() : null })) }); return tx.boardExamPaper.findUniqueOrThrow({ where: { id: created.id }, include: { subject: true, questions: { orderBy: { displayOrder: 'asc' } }, _count: { select: { attempts: true } } } }); }); res.status(201).json({ paper: serializePaper(paper) }); } catch (error: any) { res.status(error?.code === 'P2002' ? 409 : 400).json({ error: error?.code === 'P2002' ? 'A generated paper code conflicted. Retry to generate a new code.' : error.message || 'Unable to create paper.' }); } });
router.patch('/admin/papers/:id', authenticate, requireRole(['ADMIN']), async (req, res) => { try { const board = boardFor(req); const data: any = validatePaper(req.body, board); const existing = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board }, include: { questions: { orderBy: { displayOrder: 'asc' } }, _count: { select: { attempts: true } } } }); const actualSubject = await prisma.boardSubject.findFirst({ where: { id: data.subjectId, board } }); if (!existing || !actualSubject) return res.status(404).json({ error: 'Board paper or subject not found.' }); data.paperCode = data.paperCode || existing.paperCode; if (!Object.prototype.hasOwnProperty.call(req.body, 'registrationOpenAt')) data.registrationOpenAt = existing.registrationOpenAt; if (!Object.prototype.hasOwnProperty.call(req.body, 'registrationCloseAt')) data.registrationCloseAt = existing.registrationCloseAt; if (!Object.prototype.hasOwnProperty.call(req.body, 'registrationRequired')) data.registrationRequired = existing.registrationRequired; if (existing._count.attempts && JSON.stringify(data) !== JSON.stringify({ ...existing, instructions: existing.instructions })) throw new Error('An examination with attempts cannot be silently edited. Archive it and create a replacement paper.'); const questions = Array.isArray(req.body.questions) ? req.body.questions : existing.questions; if (questions) { const total = questions.filter((q: any) => !q.isOptional && !q.choiceGroup).reduce((sum: number, q: any) => sum + Number(q.maximumMarks || 0), 0); if (total > data.maximumMarks + 0.001) throw new Error('Required question marks cannot exceed paper maximum marks.'); } assertPublishable(data, board, existing.questionPaperKey, existing.answerKeyKey, questions); const paper = await prisma.$transaction(async (tx) => { const updated = await tx.boardExamPaper.update({ where: { id: existing.id }, data }); if (Array.isArray(req.body.questions)) { await tx.boardExamQuestion.deleteMany({ where: { paperId: updated.id } }); if (questions.length) await tx.boardExamQuestion.createMany({ data: questions.map((q: any, index: number) => ({ paperId: updated.id, questionNumber: cleanText(q.questionNumber, 30), title: cleanText(q.title, 500) || null, optionA: cleanText(q.optionA, 1000) || null, optionB: cleanText(q.optionB, 1000) || null, optionC: cleanText(q.optionC, 1000) || null, optionD: cleanText(q.optionD, 1000) || null, questionImageUrl: cleanText(q.questionImageUrl, 1000) || null, maximumMarks: Number(q.maximumMarks), isOptional: Boolean(q.isOptional), choiceGroup: cleanText(q.choiceGroup, 40) || null, displayOrder: index + 1, markingGuidance: cleanText(q.markingGuidance, 4000) || null, correctOption: ['A', 'B', 'C', 'D'].includes(cleanText(q.correctOption, 1).toUpperCase()) ? cleanText(q.correctOption, 1).toUpperCase() : null })) }); } return tx.boardExamPaper.findUniqueOrThrow({ where: { id: updated.id }, include: { subject: true, questions: { orderBy: { displayOrder: 'asc' } }, _count: { select: { attempts: true } } } }); }); res.json({ paper: serializePaper(paper) }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to save paper.' }); } });

// A duplicate is always a private draft. This is safer than modifying a paper
// which has attempts and lets an administrator reuse a reviewed paper without
// exposing it or its answer key prematurely.
router.post('/admin/papers/:id/duplicate', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {
    const board = boardFor(req);
    const source = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board }, include: { questions: { orderBy: { displayOrder: 'asc' } } } });
    if (!source) return res.status(404).json({ error: 'Question paper not found.' });
    const copy = await prisma.$transaction(async (tx) => {
      const paper = await tx.boardExamPaper.create({ data: {
        board, subjectId: source.subjectId, title: cleanText(req.body.title, 180) || `${source.title} (Copy)`, paperCode: `${source.paperCode.slice(0, 44)}-CP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        examinationYear: source.examinationYear, paperType: source.paperType, examinationMode: source.examinationMode, chapter: source.chapter, medium: source.medium,
        maximumMarks: source.maximumMarks, durationMinutes: source.durationMinutes, readingTimeMinutes: source.readingTimeMinutes, instructions: source.instructions,
        questionPaperKey: source.questionPaperKey, answerKeyKey: source.answerKeyKey, markingSchemeKey: source.markingSchemeKey, allowPaperDownload: source.allowPaperDownload,
        uploadGraceMinutes: source.uploadGraceMinutes, finalUploadWindowSeconds: source.finalUploadWindowSeconds, negativeMarkingEnabled: source.negativeMarkingEnabled, negativeMarks: source.negativeMarks,
        accessType: source.accessType, sourceType: source.sourceType, sourceUrl: source.sourceUrl, answerKeyReleaseAt: source.answerKeyReleaseAt, allowFractionalMarks: source.allowFractionalMarks,
        passPercentage: source.passPercentage, createdBy: userId(req), status: 'DRAFT', weeklyStatus: 'DRAFT', cameraMonitoringEnabled: board === 'UP_BOARD_CLASS_10' && source.cameraMonitoringEnabled,
      } });
      if (source.questions.length) await tx.boardExamQuestion.createMany({ data: source.questions.map((q, index) => ({ paperId: paper.id, parentQuestionId: null, questionNumber: q.questionNumber, title: q.title, optionA: q.optionA, optionB: q.optionB, optionC: q.optionC, optionD: q.optionD, questionImageUrl: q.questionImageUrl, maximumMarks: q.maximumMarks, isOptional: q.isOptional, choiceGroup: q.choiceGroup, displayOrder: index + 1, markingGuidance: q.markingGuidance, correctOption: q.correctOption })) });
      return tx.boardExamPaper.findUniqueOrThrow({ where: { id: paper.id }, include: { subject: true, questions: { orderBy: { displayOrder: 'asc' } } } });
    });
    res.status(201).json({ paper: serializePaper(copy) });
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to duplicate paper.' }); }
});

router.delete('/admin/papers/:id', authenticate, requireRole(['ADMIN']), async (req, res) => {
  const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board: boardFor(req) }, include: { _count: { select: { attempts: true, scheduledCopies: true } } } });
  if (!paper) return res.status(404).json({ error: 'Question paper not found.' });
  if (paper._count.attempts || paper._count.scheduledCopies) return res.status(409).json({ error: 'A paper with attempts or scheduled test copies cannot be deleted. Archive it instead.' });
  await prisma.boardExamPaper.delete({ where: { id: paper.id } });
  res.status(204).end();
});

function requireUpBoard(req: Request, res: Response) {
  if (boardFor(req) !== 'UP_BOARD_CLASS_10') { res.status(404).json({ error: 'This UP Board Class 10 feature is unavailable for this portal.' }); return false; }
  return true;
}
function weeklyRuntimeStatus(paper: any, now = new Date()) {
  if (paper.weeklyStatus === 'CANCELLED') return 'CANCELLED';
  if (paper.status !== 'PUBLISHED') return 'DRAFT';
  if (paper.scheduledStartAt && now < new Date(paper.scheduledStartAt)) return 'SCHEDULED';
  if (paper.submissionDeadlineAt && now > new Date(paper.submissionDeadlineAt)) return 'COMPLETED';
  return 'LIVE';
}
function copyQuestionsForSchedule(questions: any[], paperId: string) {
  return questions.map((q, index) => ({ paperId, parentQuestionId: null, questionNumber: q.questionNumber, title: q.title, optionA: q.optionA, optionB: q.optionB, optionC: q.optionC, optionD: q.optionD, questionImageUrl: q.questionImageUrl, maximumMarks: q.maximumMarks, isOptional: q.isOptional, choiceGroup: q.choiceGroup, displayOrder: index + 1, markingGuidance: q.markingGuidance, correctOption: q.correctOption }));
}

// Weekly schedules deliberately create an execution snapshot from a bank paper.
// Database timestamps are the authority after restarts; no worker or browser
// timer changes access state.
router.get('/admin/weekly-tests', authenticate, requireRole(staffRoles), async (req, res) => {
  if (!requireUpBoard(req, res)) return;
  const tests = await prisma.boardExamPaper.findMany({ where: { board: 'UP_BOARD_CLASS_10', sourcePaperId: { not: null } }, include: { subject: true, sourcePaper: { select: { id: true, title: true, paperCode: true } }, _count: { select: { attempts: true, registrations: { where: { status: 'CONFIRMED' } } } } }, orderBy: { scheduledStartAt: 'asc' } });
  res.json({ timezone: 'Asia/Kolkata', serverNow: new Date().toISOString(), tests: tests.map((test) => ({ ...serializePaper(test), runtimeStatus: weeklyRuntimeStatus(test), registrations: test._count.registrations, attempts: test._count.attempts })) });
});

router.post('/admin/weekly-tests', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {
    if (!requireUpBoard(req, res)) return;
    const source = await prisma.boardExamPaper.findFirst({ where: { id: cleanText(req.body.sourcePaperId, 100), board: 'UP_BOARD_CLASS_10', sourcePaperId: null }, include: { questions: { orderBy: { displayOrder: 'asc' } } } });
    if (!source || source.status === 'ARCHIVED') return res.status(404).json({ error: 'Select an active saved UP Board question paper.' });
    const start = new Date(req.body.startAt); const durationMinutes = Number(req.body.durationMinutes ?? source.durationMinutes);
    if (Number.isNaN(start.getTime()) || !Number.isInteger(durationMinutes) || durationMinutes <= 0) throw new Error('A valid UTC-backed start time and positive duration are required.');
    const end = req.body.endAt ? new Date(req.body.endAt) : new Date(start.getTime() + durationMinutes * 60_000);
    if (Number.isNaN(end.getTime()) || end.getTime() !== start.getTime() + durationMinutes * 60_000) throw new Error('End time must equal start time plus duration.');
    const recurrenceCount = Math.max(1, Math.min(26, Number(req.body.recurrenceCount || 1)));
    const seriesId = recurrenceCount > 1 ? crypto.randomUUID() : null;
    const published = Boolean(req.body.publish);
    const tests = await prisma.$transaction(async (tx) => Promise.all(Array.from({ length: recurrenceCount }, async (_, index) => {
      const scheduledStartAt = new Date(start.getTime() + index * 7 * 24 * 60 * 60_000); const submissionDeadlineAt = new Date(end.getTime() + index * 7 * 24 * 60 * 60_000);
      const paper = await tx.boardExamPaper.create({ data: {
        board: 'UP_BOARD_CLASS_10', sourcePaperId: source.id, subjectId: source.subjectId, title: recurrenceCount > 1 ? `${cleanText(req.body.title, 180) || source.title} — Week ${index + 1}` : cleanText(req.body.title, 180) || source.title,
        paperCode: `UP-WK-${scheduledStartAt.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        examinationYear: source.examinationYear, paperType: 'SCHEDULED', examinationMode: source.examinationMode, chapter: source.chapter, medium: source.medium, maximumMarks: Number(req.body.maximumMarks ?? source.maximumMarks), durationMinutes,
        readingTimeMinutes: source.readingTimeMinutes, instructions: source.instructions, questionPaperKey: source.questionPaperKey, answerKeyKey: source.answerKeyKey, markingSchemeKey: source.markingSchemeKey, allowPaperDownload: source.allowPaperDownload,
        scheduledStartAt, submissionDeadlineAt, registrationOpenAt: req.body.registrationOpenAt ? new Date(req.body.registrationOpenAt) : null, registrationCloseAt: req.body.registrationCloseAt ? new Date(req.body.registrationCloseAt) : scheduledStartAt,
        registrationRequired: Boolean(req.body.registrationRequired), cameraMonitoringEnabled: Boolean(req.body.cameraMonitoringEnabled), uploadGraceMinutes: source.uploadGraceMinutes, finalUploadWindowSeconds: source.finalUploadWindowSeconds,
        negativeMarkingEnabled: source.negativeMarkingEnabled, negativeMarks: source.negativeMarks, accessType: cleanText(req.body.accessType || source.accessType).toLowerCase(), status: published ? 'PUBLISHED' : 'DRAFT', weeklyStatus: published ? 'SCHEDULED' : 'DRAFT', recurringSeriesId: seriesId,
        sourceType: source.sourceType, sourceUrl: source.sourceUrl, answerKeyReleaseAt: source.answerKeyReleaseAt, allowFractionalMarks: source.allowFractionalMarks, passPercentage: source.passPercentage, createdBy: userId(req),
      } });
      const validation = { ...source, status: published ? 'PUBLISHED' : 'DRAFT', scheduledStartAt, submissionDeadlineAt, durationMinutes, maximumMarks: Number(req.body.maximumMarks ?? source.maximumMarks) };
      assertPublishable(validation, 'UP_BOARD_CLASS_10', source.questionPaperKey, source.answerKeyKey, source.questions);
      if (source.questions.length) await tx.boardExamQuestion.createMany({ data: copyQuestionsForSchedule(source.questions, paper.id) });
      return tx.boardExamPaper.findUniqueOrThrow({ where: { id: paper.id }, include: { subject: true, sourcePaper: { select: { id: true, title: true, paperCode: true } } } });
    })));
    res.status(201).json({ timezone: 'Asia/Kolkata', tests: tests.map((test) => ({ ...serializePaper(test), runtimeStatus: weeklyRuntimeStatus(test) })) });
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to create weekly test.' }); }
});

router.post('/admin/weekly-tests/:id/publish', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try { if (!requireUpBoard(req, res)) return; const test = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board: 'UP_BOARD_CLASS_10', sourcePaperId: { not: null } }, include: { questions: true, subject: true } }); if (!test) return res.status(404).json({ error: 'Weekly test not found.' }); if (!test.scheduledStartAt || !test.submissionDeadlineAt || new Date() >= test.submissionDeadlineAt) throw new Error('An unexpired schedule is required before publishing.'); assertPublishable({ ...test, status: 'PUBLISHED' }, 'UP_BOARD_CLASS_10', test.questionPaperKey, test.answerKeyKey, test.questions); const updated = await prisma.boardExamPaper.update({ where: { id: test.id }, data: { status: 'PUBLISHED', weeklyStatus: 'SCHEDULED', cancelledAt: null, cancellationReason: null } }); res.json({ test: { ...serializePaper({ ...test, ...updated }), runtimeStatus: weeklyRuntimeStatus(updated) } }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to publish weekly test.' }); }
});

router.post('/admin/weekly-tests/:id/reschedule', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try { if (!requireUpBoard(req, res)) return; const test = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board: 'UP_BOARD_CLASS_10', sourcePaperId: { not: null } }, include: { _count: { select: { attempts: true } } } }); if (!test) return res.status(404).json({ error: 'Weekly test not found.' }); if (test._count.attempts) return res.status(409).json({ error: 'A weekly test with attempts cannot be rescheduled. Cancel it and create a replacement.' }); const start = new Date(req.body.startAt); const duration = Number(req.body.durationMinutes ?? test.durationMinutes); const end = new Date(start.getTime() + duration * 60_000); if (Number.isNaN(start.getTime()) || !Number.isInteger(duration) || duration <= 0 || start <= new Date()) throw new Error('Choose a future start and valid duration.'); const updated = await prisma.boardExamPaper.update({ where: { id: test.id }, data: { scheduledStartAt: start, submissionDeadlineAt: end, durationMinutes: duration, registrationCloseAt: req.body.registrationCloseAt ? new Date(req.body.registrationCloseAt) : start, weeklyStatus: test.status === 'PUBLISHED' ? 'SCHEDULED' : 'DRAFT' } }); res.json({ test: { ...serializePaper(updated), runtimeStatus: weeklyRuntimeStatus(updated) } }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to reschedule weekly test.' }); }
});

router.post('/admin/weekly-tests/:id/cancel', authenticate, requireRole(['ADMIN']), async (req, res) => {
  if (!requireUpBoard(req, res)) return;
  const test = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board: 'UP_BOARD_CLASS_10', sourcePaperId: { not: null } } }); if (!test) return res.status(404).json({ error: 'Weekly test not found.' });
  const updated = await prisma.boardExamPaper.update({ where: { id: test.id }, data: { weeklyStatus: 'CANCELLED', cancelledAt: new Date(), cancellationReason: cleanText(req.body.reason, 1000) || null, entryClosedAt: new Date() } });
  res.json({ test: { ...serializePaper(updated), runtimeStatus: 'CANCELLED' } });
});

router.post('/admin/papers/:id/launch-now', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {
    const board = boardFor(req);
    const existing = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board }, include: { questions: { orderBy: { displayOrder: 'asc' } }, subject: true, _count: { select: { attempts: true } } } });
    if (!existing) return res.status(404).json({ error: 'Board paper not found.' });
    const now = new Date();
    if (existing.status === 'PUBLISHED' && existing.scheduledStartAt && existing.submissionDeadlineAt && now >= existing.scheduledStartAt && now <= existing.submissionDeadlineAt && !existing.entryClosedAt) return res.status(409).json({ error: 'This examination is already live. Use Stop Live to close new entries.' });
    if (existing.entryClosedAt) return res.status(409).json({ error: 'New entries were already closed for this examination. Create a new scheduled version instead of resetting its timer.' });
    if (existing.status === 'PUBLISHED' && existing.submissionDeadlineAt && now > existing.submissionDeadlineAt) return res.status(409).json({ error: 'This examination has completed and cannot be relaunched.' });
    if (existing.status === 'ARCHIVED') return res.status(409).json({ error: 'Restore the archived examination to Draft before launching it.' });
    const deadline = new Date(now.getTime() + existing.durationMinutes * 60_000);
    const data = { ...existing, status: 'PUBLISHED', scheduledStartAt: now, submissionDeadlineAt: deadline };
    assertPublishable(data, board, existing.questionPaperKey, existing.answerKeyKey, existing.questions);
    const launched = await prisma.boardExamPaper.update({ where: { id: existing.id }, data: { status: 'PUBLISHED', scheduledStartAt: now, submissionDeadlineAt: deadline, registrationRequired: false, entryClosedAt: null } });
    res.json({ paper: serializePaper({ ...launched, subject: existing.subject, questions: existing.questions, _count: existing._count }), launchedAt: now });
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to launch examination.' }); }
});

router.post('/admin/papers/:id/stop-live', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {
    const board = boardFor(req);
    const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board }, include: { subject: true, questions: { orderBy: { displayOrder: 'asc' } }, _count: { select: { attempts: true, registrations: { where: { status: 'CONFIRMED' } } } }, attempts: { select: { status: true, submittedAt: true } } } });
    if (!paper) return res.status(404).json({ error: 'Board paper not found.' });
    if (paper.status !== 'PUBLISHED') return res.status(409).json({ error: 'Only a published examination can be stopped.' });
    if (paper.entryClosedAt) return res.status(409).json({ error: 'New entries are already closed for this examination.' });
    const now = new Date();
    const updated = await prisma.boardExamPaper.update({ where: { id: paper.id }, data: { entryClosedAt: now } });
    res.json({ paper: serializePaper({ ...paper, ...updated }), message: 'Live entry closed. Existing attempts and submissions remain valid.' });
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to stop live entry.' }); }
});

// Paper assets use server-issued, board-scoped private keys. A draft ID is always
// required, so a file can never be attached to another board's paper.
router.get('/admin/storage/status', authenticate, requireRole(['ADMIN']), async (_req, res) => {
  const status = storageStatus(storageStatus().provider === 'cloudinary');
  const endpoint = cleanText(process.env.BOARD_STORAGE_ENDPOINT).replace(/\/$/, '');
  res.json({ ...status, endpointHost: endpoint ? new URL(endpoint).host : null, bucketConfigured: Boolean(cleanText(process.env.BOARD_STORAGE_BUCKET)), corsRequired: status.provider === 's3' });
});
router.post('/admin/papers/:id/assets/upload-intent', authenticate, requireRole(['ADMIN']), async (req, res) => { try { const board = boardFor(req); const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board } }); if (!paper) return void res.status(404).json({ error: 'Paper not found.' }); const field = assetField(req.body.kind); const filename = cleanText(req.body.filename, 120); const size = Number(req.body.byteSize || 0); if (cleanText(req.body.contentType).toLowerCase() !== pdfType || !filename.toLowerCase().endsWith('.pdf') || !size || size > MAX_FILE_BYTES) return void res.status(400).json({ error: `Select a PDF up to ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} MB.` }); const useCloudinary = storageStatus().provider === 'cloudinary'; const logicalKey = `board/private/${board}/admin/${paper.id}/${field}/${crypto.randomUUID()}.pdf`; const key = storageKeyForUpload(logicalKey, pdfType, useCloudinary); if (storageStatus(useCloudinary).provider === 'cloudinary') { const uploadUrl = `${req.protocol}://${req.get('host')}${req.baseUrl}/papers/${paper.id}/assets/upload`; return res.json({ provider: 'cloudinary', storageKey: key, uploadUrl, requiredHeaders: { 'Content-Type': pdfType, 'X-Board-Asset-Kind': String(req.body.kind), 'X-Board-Filename': filename, 'X-Board-Storage-Key': key }, maxBytes: MAX_FILE_BYTES }); } res.json({ provider: 's3', storageKey: key, uploadUrl: presignObject('PUT', key, pdfType, 900), requiredHeaders: { 'Content-Type': pdfType }, maxBytes: MAX_FILE_BYTES }); } catch (error: any) { res.status(503).json({ error: error.message || 'Private upload storage is unavailable.' }); } });

// Browser-to-R2 PUTs can be blocked by a customer's bucket CORS policy. This
// authenticated raw-PDF fallback keeps the same private key/verification rules
// while sending the bytes server-to-storage, with no public object exposure.
router.post('/admin/papers/:id/assets/upload', authenticate, requireRole(['ADMIN']), express.raw({ type: pdfType, limit: MAX_FILE_BYTES }), async (req, res) => {
  try {
    const board = boardFor(req);
    const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board } });
    if (!paper) return void res.status(404).json({ error: 'Paper not found.' });
    const field = assetField(req.header('X-Board-Asset-Kind') || 'QUESTION_PAPER');
    const filename = cleanText(req.header('X-Board-Filename'), 120);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (!filename.toLowerCase().endsWith('.pdf') || !body.length || body.length > MAX_FILE_BYTES || body.length>res.locals.settings.uploadMB*1048576 || body.subarray(0, 4).toString() !== '%PDF') return void res.status(400).json({ error: `Select a valid PDF up to ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} MB.` });
    const logicalKey = `board/private/${board}/admin/${paper.id}/${field}/${crypto.randomUUID()}.pdf`;
    const requestedKey = cleanText(req.header('X-Board-Storage-Key'), 500);
    const useCloudinary = storageStatus().provider === 'cloudinary';
    const key = storageStatus(useCloudinary).provider === 'cloudinary' && requestedKey ? requestedKey : storageKeyForUpload(logicalKey, pdfType, useCloudinary);
    if (storageStatus(useCloudinary).provider === 'cloudinary') requireStorageConfig('cloudinary');
    if (storageStatus(useCloudinary).provider === 'cloudinary' && requestedKey && !storageKeyMatchesPrefix(key, `board/private/${board}/admin/${paper.id}/${field}/`)) return void res.status(400).json({ error: 'Unverified Cloudinary storage key.' });
    await uploadBuffer(key, body, pdfType);
    await inspectObject(key, pdfType, body.length);
    const updated = await prisma.boardExamPaper.update({ where: { id: paper.id }, data: { [field]: key } });
    res.status(201).json({ paper: serializePaper(updated), message: 'PDF uploaded and verified.' });
  } catch (error: any) { res.status(error.statusCode || (error.code === 'STORAGE_NOT_CONFIGURED' ? 503 : 400)).json({ error: error.message || 'PDF upload failed. Please retry.', code: error.code || 'UPLOAD_FAILED' }); }
});

router.post('/admin/papers/:id/questions/import-pdf', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {
    const board = boardFor(req);
    const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board } });
    if (!paper?.questionPaperKey) return res.status(400).json({ error: 'Upload and verify the Question Paper PDF before importing questions.' });
    res.json(await extractMcqQuestions(await downloadBuffer(paper.questionPaperKey)));
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to extract questions from this PDF.' }); }
});

router.post('/admin/papers/:id/questions/import-pdf-file', authenticate, requireRole(['ADMIN']), express.raw({ type: pdfType, limit: MAX_FILE_BYTES }), async (req, res) => {
  try {
    const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board: boardFor(req) } });
    if (!paper) return res.status(404).json({ error: 'Paper not found.' });
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (!body.length || body.length > MAX_FILE_BYTES || body.length>res.locals.settings.uploadMB*1048576 || body.subarray(0, 4).toString() !== '%PDF') return res.status(400).json({ error: `Select a valid PDF up to ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} MB.` });
    res.json(await extractMcqQuestions(body));
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to extract questions from this local PDF.' }); }
});

router.post('/admin/papers/:id/answer-key/extract', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {
    const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board: boardFor(req) } });
    if (!paper?.answerKeyKey) return res.status(400).json({ error: 'Upload and verify the private Answer Key PDF first.' });
    res.json(await extractAnswerKey(await downloadBuffer(paper.answerKeyKey)));
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to extract the answer key PDF.' }); }
});

router.post('/admin/papers/:id/answer-key/extract-file', authenticate, requireRole(['ADMIN']), express.raw({ type: pdfType, limit: MAX_FILE_BYTES }), async (req, res) => {
  try {
    const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board: boardFor(req) } });
    if (!paper) return res.status(404).json({ error: 'Paper not found.' });
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (!body.length || body.length > MAX_FILE_BYTES || body.length>res.locals.settings.uploadMB*1048576 || body.subarray(0, 4).toString() !== '%PDF') return res.status(400).json({ error: `Select a valid PDF up to ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} MB.` });
    res.json(await extractAnswerKey(body));
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to extract this local Answer Key PDF.' }); }
});
router.post('/admin/papers/:id/assets/complete', authenticate, requireRole(['ADMIN']), async (req, res) => { try { const board = boardFor(req); const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board } }); if (!paper) return void res.status(404).json({ error: 'Paper not found.' }); const field = assetField(req.body.kind); const key = cleanText(req.body.storageKey, 500); const prefix = `board/private/${board}/admin/${paper.id}/${field}/`; if (!storageKeyMatchesPrefix(key, prefix)) return void res.status(400).json({ error: 'Unverified storage key.' }); await inspectObject(key, pdfType, Number(req.body.byteSize || 0)); const updated = await prisma.boardExamPaper.update({ where: { id: paper.id }, data: { [field]: key } }); res.json({ paper: serializePaper(updated), message: 'PDF uploaded and verified.' }); } catch (error: any) { res.status(400).json({ error: error.message || 'PDF validation failed.' }); } });
router.get('/admin/papers/:id/assets/:kind', authenticate, requireRole(staffRoles), async (req, res) => { try { const board = boardFor(req); const field = assetField(String(req.params.kind)); const paper = await prisma.boardExamPaper.findFirst({ where: { id: String(req.params.id), board } }); const key = paper?.[field]; if (!key) return void res.status(404).json({ error: 'PDF has not been uploaded.' }); res.json({ url: presignObject('GET', key, undefined, 300), private: true }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to preview PDF.' }); } });

router.get('/notes', authenticate, async (req, res) => {

  const subjectId = cleanText(req.query.subjectId, 100); const chapter = cleanText(req.query.chapter, 180); const search = cleanText(req.query.search, 120);
  const notes = await prisma.boardStudyNote.findMany({ where: { board: boardFor(req), ...res.locals.notesWhere, subject:{isEnabled:true,board:boardFor(req)}, isPublished: true, ...(subjectId ? { subjectId } : {}), ...(chapter ? { chapter } : {}), ...(search ? { OR: [{ title: { contains: search, mode: 'insensitive' } }, { chapter: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }] } : {}) }, include: { subject: true }, orderBy: [{ subject: { displayOrder: 'asc' } }, { chapter: 'asc' }, { title: 'asc' }] });
  res.json({ notes: notes.map((note) => ({ ...note, pdfAvailable: Boolean(note.pdfKey), canDownload: note.allowDownload, pdfKey: undefined })) });
});

router.get('/notes/:id/file', authenticate, async (req, res) => {

  try { const note = await prisma.boardStudyNote.findFirst({ where: { id: String(req.params.id), board: boardFor(req), ...res.locals.notesWhere, subject:{isEnabled:true,board:boardFor(req)}, isPublished: true } }); if (!note?.pdfKey) return res.status(404).json({ error: 'Published note PDF not found.' }); if (String(req.query.download || '') === '1' && !note.allowDownload) return res.status(403).json({ error: 'Downloads are disabled for this note.' }); res.json({ url: presignObject('GET', note.pdfKey, undefined, 300), private: true }); } catch (error: any) { res.status(503).json({ error: error.message || 'Private note storage is unavailable.' }); }
});

router.get('/admin/notes', authenticate, requireRole(staffRoles), async (req, res) => {

  const notes = await prisma.boardStudyNote.findMany({ where: { board: boardFor(req),archived:false,...sessionWhere(res.locals.session) }, include: { subject: true }, orderBy: [{ updatedAt: 'desc' }] });
  res.json({ notes: notes.map((note) => ({ ...note, pdfAvailable: Boolean(note.pdfKey) })) });
});
router.post('/admin/notes', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {  const subjectId = cleanText(req.body.subjectId, 100); const subject = await prisma.boardSubject.findFirst({ where: { id: subjectId, board: boardFor(req) } }); if (!subject) return res.status(403).json({ error: 'Select a subject on this board.' }); const chapter = cleanText(req.body.chapter, 180); const title = cleanText(req.body.title, 180); if (!chapter || !title) throw new Error('Chapter and note title are required.'); const mapped=await prisma.boardChapter.findFirst({where:{subjectId,session:res.locals.session,title:chapter}})
 if(req.body.chapterId&&mapped?.id!==req.body.chapterId)throw new Error('Invalid chapter.')
 const note = await prisma.boardStudyNote.create({ data: { board: boardFor(req),session:res.locals.session||null,chapterId:mapped?.id,premium:req.body.premium===true,allowDownload:req.body.allowDownload!==false, subjectId, chapter, title, medium: ['ENGLISH','HINDI'].includes(req.body.medium)?req.body.medium:'BILINGUAL', description: cleanText(req.body.description, 4000) || null, isPublished: false, createdBy: userId(req) }, include: { subject: true } }); res.status(201).json({ note: { ...note, pdfAvailable: false } }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to create study note.' }); }
});
router.patch('/admin/notes/:id', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {  const existing = await prisma.boardStudyNote.findFirst({ where: { id: String(req.params.id), board: boardFor(req) } }); if (!existing) return res.status(404).json({ error: 'Study note not found.' }); let subjectId = existing.subjectId; if (req.body.subjectId !== undefined) { const subject = await prisma.boardSubject.findFirst({ where: { id: cleanText(req.body.subjectId, 100), board: boardFor(req) } }); if (!subject) return res.status(403).json({ error: 'Select a subject on this board.' }); subjectId = subject.id; } const chapter = req.body.chapter === undefined ? existing.chapter : cleanText(req.body.chapter, 180); const title = req.body.title === undefined ? existing.title : cleanText(req.body.title, 180); if (!chapter || !title) throw new Error('Chapter and note title are required.'); const wantsPublish = req.body.isPublished === undefined ? existing.isPublished : Boolean(req.body.isPublished); if (wantsPublish && !existing.pdfKey) throw new Error('Upload and validate a PDF before publishing notes.'); const mapped=await prisma.boardChapter.findFirst({where:{subjectId,session:res.locals.session,title:chapter}})
 if(req.body.chapterId&&mapped?.id!==req.body.chapterId)throw new Error('Invalid chapter.')
 const note = await prisma.boardStudyNote.update({ where: { id: existing.id }, data: {chapterId:mapped?.id||null,premium:req.body.premium===undefined?existing.premium:req.body.premium===true,allowDownload:req.body.allowDownload===undefined?existing.allowDownload:req.body.allowDownload===true, subjectId, chapter, title, medium: ['ENGLISH','HINDI','BILINGUAL'].includes(req.body.medium)?req.body.medium:existing.medium, ...(req.body.description !== undefined ? { description: cleanText(req.body.description, 4000) || null } : {}), isPublished: wantsPublish }, include: { subject: true } }); res.json({ note: { ...note, pdfAvailable: Boolean(note.pdfKey) } }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to update study note.' }); }
});
router.delete('/admin/notes/:id', authenticate, requireRole(['ADMIN']), async (req, res) => {

  const note = await prisma.boardStudyNote.findFirst({ where: { id: String(req.params.id), board: boardFor(req) } }); if (!note) return res.status(404).json({ error: 'Study note not found.' }); await prisma.boardStudyNote.update({ where: { id: note.id },data:{isPublished:false,archived:true} }); res.status(204).end();
});
router.post('/admin/notes/:id/pdf/upload', authenticate, requireRole(['ADMIN']), express.raw({ type: pdfType, limit: MAX_FILE_BYTES }), async (req, res) => {
  try {  const note = await prisma.boardStudyNote.findFirst({ where: { id: String(req.params.id), board: boardFor(req) } }); if (!note) return res.status(404).json({ error: 'Study note not found.' }); const filename = cleanText(req.header('X-Board-Filename'), 120); const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || ''); if (!filename.toLowerCase().endsWith('.pdf') || !body.length || body.length > MAX_FILE_BYTES || body.length>res.locals.settings.uploadMB*1048576 || body.subarray(0, 4).toString() !== '%PDF') return res.status(400).json({ error: `Select a valid PDF up to ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} MB.` }); const useCloudinary = storageStatus().provider === 'cloudinary'; const key = storageKeyForUpload(`board/private/${boardFor(req)}/notes/${note.id}/${crypto.randomUUID()}.pdf`, pdfType, useCloudinary); await uploadBuffer(key, body, pdfType); await inspectObject(key, pdfType, body.length); const updated = await prisma.boardStudyNote.update({ where: { id: note.id }, data: { pdfKey: key }, include: { subject: true } }); res.status(201).json({ note: { ...updated, pdfAvailable: true } }); } catch (error: any) { res.status(error.statusCode || (error.code === 'STORAGE_NOT_CONFIGURED' ? 503 : 400)).json({ error: error.message || 'Study-note PDF upload failed.', code: error.code || 'UPLOAD_FAILED' }); }
});
router.get('/admin/notes/:id/file', authenticate, requireRole(staffRoles), async (req, res) => {
  try {  const note = await prisma.boardStudyNote.findFirst({ where: { id: String(req.params.id), board: boardFor(req) } }); if (!note?.pdfKey) return res.status(404).json({ error: 'Study-note PDF not found.' }); res.json({ url: presignObject('GET', note.pdfKey, undefined, 300), private: true }); } catch (error: any) { res.status(503).json({ error: error.message || 'Private note storage is unavailable.' }); }
});

router.get('/admin/submissions', authenticate, requireRole(staffRoles), async (req, res) => { const status = cleanText(req.query.status).toUpperCase(); const submissions = await prisma.boardExamAttempt.findMany({ where: { submittedAt: { not: null }, paper: { board: boardFor(req) }, ...(status ? { status } : {}) }, include: { user: { select: { id: true, name: true, email: true, studentId: true } }, paper: { include: { subject: true } }, answerSheet: true, evaluation: true }, orderBy: { submittedAt: 'asc' } }); res.json({ submissions }); });
router.get('/admin/submissions/:attemptId', authenticate, requireRole(staffRoles), async (req, res) => { const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), paper: { board: boardFor(req) } }, include: { user: { select: { id: true, name: true, email: true, studentId: true } }, paper: { include: { subject: true, questions: { orderBy: { displayOrder: 'asc' } } } }, answerSheet: { include: { pages: { orderBy: { pageNumber: 'asc' } }, annotations: true } }, evaluation: { include: { questionMarks: true } } } }); if (!attempt) return res.status(404).json({ error: 'Submission not found.' }); if (attempt.status === 'SUBMITTED') await prisma.boardExamAttempt.update({ where: { id: attempt.id }, data: { status: 'UNDER_EVALUATION' } }); res.json({ attempt }); });
router.post('/admin/submissions/:attemptId/evaluation', authenticate, requireRole(staffRoles), async (req, res) => { try { const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), paper: { board: boardFor(req) } }, include: { paper: { include: { questions: true } } } }); if (!attempt?.submittedAt) return res.status(400).json({ error: 'Only submitted copies can be evaluated.' }); const marks = Array.isArray(req.body.marks) ? req.body.marks : []; if(new Set(marks.map((m:any)=>m.questionId)).size!==marks.length)throw new Error('Duplicate question marks.');
 const questionById = new Map(attempt.paper.questions.map((q) => [q.id, q])); const isMcq = attempt.paper.examinationMode === 'WRITTEN_MCQ'; let total = 0; const normalized = marks.map((mark: any) => { const question = questionById.get(mark.questionId); if (!question) throw new Error('A submitted mark does not belong to this paper.'); if (isMcq) { const studentAnswer = cleanText(mark.studentAnswer, 1).toUpperCase() || 'UNATTEMPTED'; if (!['A', 'B', 'C', 'D', 'UNATTEMPTED'].includes(studentAnswer) || !question.correctOption) throw new Error(`Invalid confirmed option for question ${question.questionNumber}.`); const correct = studentAnswer === question.correctOption; const attempted = studentAnswer !== 'UNATTEMPTED'; const amount = !attempted ? 0 : correct ? question.maximumMarks : attempt.paper.negativeMarkingEnabled ? -attempt.paper.negativeMarks : 0; total += amount; return { questionId: question.id, obtainedMarks: amount, status: !attempted ? 'UNATTEMPTED' : correct ? 'CORRECT' : 'INCORRECT', studentAnswer, remarks: cleanText(mark.remarks, 1000) || null }; } const amount = Number(mark.obtainedMarks); if (!Number.isFinite(amount) || amount < 0 || amount > question.maximumMarks || (!attempt.paper.allowFractionalMarks && !Number.isInteger(amount))) throw new Error(`Invalid marks for question ${question.questionNumber}.`); total += amount; return { questionId: question.id, obtainedMarks: amount, status: ['CORRECT', 'INCORRECT', 'PARTIAL', 'UNATTEMPTED'].includes(cleanText(mark.status).toUpperCase()) ? cleanText(mark.status).toUpperCase() : 'UNATTEMPTED', studentAnswer: null, remarks: cleanText(mark.remarks, 1000) || null }; }); if (total > attempt.paper.maximumMarks + 0.001) throw new Error('Total cannot exceed paper maximum marks.'); const evaluation = await prisma.$transaction(async (tx) => { const locked=await tx.boardExamAttempt.updateMany({where:{id:attempt.id,status:{not:'RESULT_PUBLISHED'}},data:{status:'UNDER_EVALUATION'}})
 if(!locked.count)throw new Error('Withdraw this result before editing.')
 const ev = await tx.boardEvaluation.upsert({ where: { attemptId: attempt.id }, create: { attemptId: attempt.id, evaluatorId: userId(req), status: 'DRAFT', totalMarks: total, overallFeedback: cleanText(req.body.overallFeedback, 4000) || null, strengths: cleanText(req.body.strengths, 2000) || null, weaknesses: cleanText(req.body.weaknesses, 2000) || null, improvementSuggestions: cleanText(req.body.improvementSuggestions, 2000) || null }, update: { evaluatorId: userId(req), status: 'DRAFT', totalMarks: total, overallFeedback: cleanText(req.body.overallFeedback, 4000) || null, strengths: cleanText(req.body.strengths, 2000) || null, weaknesses: cleanText(req.body.weaknesses, 2000) || null, improvementSuggestions: cleanText(req.body.improvementSuggestions, 2000) || null } }); await tx.boardQuestionMark.deleteMany({ where: { evaluationId: ev.id } }); if (normalized.length) await tx.boardQuestionMark.createMany({ data: normalized.map((m: any) => ({ evaluationId: ev.id, ...m })) }); await tx.boardExamAttempt.update({ where: { id: attempt.id }, data: { status: 'UNDER_EVALUATION' } }); return ev; }); res.json({ evaluation, totalMarks: total }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to save evaluation.' }); } });
router.post('/admin/submissions/:attemptId/checked-copy/upload', authenticate, requireRole(staffRoles), express.raw({ type: pdfType, limit: MAX_FILE_BYTES }), async (req, res) => {
  try {
    const board = boardFor(req);

    const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), paper: { board }, evaluation: { isNot: null } }, include: { evaluation: true } });
    if (!attempt?.evaluation) return res.status(400).json({ error: 'Save the evaluation draft before uploading a checked answer sheet.' });
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (!body.length || body.length > MAX_FILE_BYTES || body.length>res.locals.settings.uploadMB*1048576 || body.subarray(0, 4).toString() !== '%PDF') return res.status(400).json({ error: `Select a valid checked-answer PDF up to ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} MB.` });
    const logicalKey = `board/private/${board}/evaluation/${attempt.id}/${crypto.randomUUID()}.pdf`;
    const useCloudinary = storageStatus().provider === 'cloudinary';
    if (useCloudinary) requireStorageConfig('cloudinary');
    const key = storageKeyForUpload(logicalKey, pdfType, useCloudinary);
    await uploadBuffer(key, body, pdfType);
    await inspectObject(key, pdfType, body.length);
    const evaluation = await prisma.boardEvaluation.update({ where: { id: attempt.evaluation.id }, data: { checkedCopyKey: key } });
    res.status(201).json({ evaluation, url: presignObject('GET', key, undefined, 300), message: 'Checked answer sheet uploaded and verified.' });
  } catch (error: any) { res.status(error.statusCode || (error.code === 'STORAGE_NOT_CONFIGURED' ? 503 : 400)).json({ error: error.message || 'Checked answer sheet upload failed.', code: error.code || 'UPLOAD_FAILED' }); }
});
router.post('/admin/submissions/:attemptId/annotations', authenticate, requireRole(staffRoles), async (req, res) => { const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), paper: { board: boardFor(req) } }, include: { answerSheet: { include: { pages: true } } } }); if (!attempt?.answerSheet) return res.status(404).json({ error: 'Answer sheet not found.' }); const pageId = cleanText(req.body.pageId, 100) || null; if (pageId && !attempt.answerSheet.pages.some((p) => p.id === pageId)) return res.status(400).json({ error: 'Page does not belong to this sheet.' }); const annotation = await prisma.boardAnnotation.create({ data: { answerSheetId: attempt.answerSheet.id, pageId, evaluatorId: userId(req), annotationJson: JSON.stringify(req.body.operations || []) } }); res.status(201).json({ annotation }); });
router.post('/admin/submissions/:attemptId/publish', authenticate, requireRole(staffRoles), async (req, res) => { const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), paper: { board: boardFor(req) } }, include: { paper: true, evaluation: { include: { questionMarks: true } } } }); if (!attempt?.evaluation || !attempt.submittedAt) return res.status(400).json({ error: 'Save an evaluation before publishing.' }); if(!attempt.evaluation.questionMarks.length||attempt.evaluation.questionMarks.length!==await prisma.boardExamQuestion.count({where:{paperId:attempt.paperId}}))return res.status(400).json({error:'Verify all question marks before publishing.'});
 const total = attempt.evaluation.questionMarks.reduce((sum, mark) => sum + mark.obtainedMarks, 0); const percentage = Number(((total / attempt.paper.maximumMarks) * 100).toFixed(2)); const passed = percentage >= attempt.paper.passPercentage; const grade = percentage >= 90 ? 'A1' : percentage >= 80 ? 'A2' : percentage >= 70 ? 'B1' : percentage >= 60 ? 'B2' : percentage >= 50 ? 'C1' : percentage >= 40 ? 'C2' : percentage >= attempt.paper.passPercentage ? 'D' : 'E'; const result = await prisma.$transaction(async (tx) => { const updated = await tx.boardEvaluation.update({ where: { id: attempt.evaluation!.id,updatedAt:attempt.evaluation!.updatedAt,status:{not:'PUBLISHED'} }, data: { status: 'PUBLISHED', totalMarks: total, publishedAt: new Date() } }); const created = await tx.boardResult.upsert({ where: { attemptId: attempt.id }, create: { attemptId: attempt.id, obtainedMarks: total, maximumMarks: attempt.paper.maximumMarks, percentage, grade, passed }, update: { obtainedMarks: total, maximumMarks: attempt.paper.maximumMarks, percentage, grade, passed, publishedAt: new Date() } }); await tx.boardExamAttempt.update({ where: { id: attempt.id }, data: { status: 'RESULT_PUBLISHED' } }); await tx.liveTestNotification.create({ data: { userId: attempt.userId, title: 'Written exam result published', message: `${attempt.paper.title}: ${total}/${attempt.paper.maximumMarks}`, type: 'BOARD_RESULT' } }); return { updated, created }; }); res.json({ result: result.created }); });
router.post('/admin/submissions/:attemptId/unpublish',authenticate,requireRole(['ADMIN']),async(req,res)=>{
 const item=await prisma.boardExamAttempt.findFirst({where:{id:String(req.params.attemptId),status:'RESULT_PUBLISHED',paper:{board:boardFor(req)}}});
 if(!item)return void res.sendStatus(404);
 await prisma.$transaction([prisma.boardEvaluation.update({where:{attemptId:item.id},data:{status:'DRAFT',publishedAt:null}}),prisma.boardExamAttempt.update({where:{id:item.id},data:{status:'UNDER_EVALUATION'}})]);
 res.json({unpublished:true});
});
router.post('/admin/submissions/:attemptId/resubmission', authenticate, requireRole(staffRoles), async (req, res) => { const existing = await prisma.boardExamAttempt.findFirst({ where: { id: String(req.params.attemptId), paper: { board: boardFor(req) } } }); if (!existing) return res.status(404).json({ error: 'Submission not found.' }); const attempt = await prisma.boardExamAttempt.update({ where: { id: existing.id }, data: { status: 'RESUBMISSION_REQUIRED', resubmissionAllowed: true, submittedAt: null } }); await prisma.liveTestNotification.create({ data: { userId: attempt.userId, title: 'Resubmission required', message: cleanText(req.body.message, 1000) || 'Please upload a clearer answer sheet before the revised deadline.', type: 'BOARD_RESUBMISSION' } }); res.json({ attempt }); });

export default router;
