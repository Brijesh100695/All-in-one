import { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import { BoardAssignment } from '@prisma/client';
import { prisma } from '../prisma';
import { authenticate, requireRole } from '../middleware/auth';
import { BOARD_PORTALS, ensureBoardPortalRegistry, isBoardPortalLive } from '../board-portal';

/** Shared written-paper router. Every authenticated request is scoped by its mounted board route. */
const router = Router();
const MAX_PAGES = Math.max(1, Number(process.env.BOARD_MAX_PAGES || 40));
const MAX_FILE_BYTES = Math.max(1_000_000, Number(process.env.BOARD_MAX_FILE_BYTES || 15 * 1024 * 1024));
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
  if (paper.accessType === 'free' || isStaff(req)) return true;
  const now = new Date();
  const subs = await prisma.subscription.findMany({
    where: { userId: userId(req), status: 'ACTIVE', startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gt: now } }] },
    include: { plan: true, payment: true }, orderBy: { createdAt: 'desc' },
  });
  return subs.some((sub) => {
    const payment = sub.payment;
    return sub.plan.price > 0 && parseList(sub.plan.includedPapersJson).includes(paper.id)
      && Boolean(payment && payment.userId === userId(req) && payment.planId === sub.planId && payment.status === 'SUCCESS' && payment.orderId && payment.paymentId && payment.amount > 0 && !payment.refundStatus && !payment.refundedAt);
  });
}

function storageConfig() {
  const endpoint = cleanText(process.env.BOARD_STORAGE_ENDPOINT).replace(/\/$/, '');
  const bucket = cleanText(process.env.BOARD_STORAGE_BUCKET);
  const accessKey = cleanText(process.env.BOARD_STORAGE_ACCESS_KEY_ID);
  const secret = cleanText(process.env.BOARD_STORAGE_SECRET_ACCESS_KEY);
  if (!endpoint || !bucket || !accessKey || !secret) return null;
  return { endpoint, bucket, accessKey, secret, region: cleanText(process.env.BOARD_STORAGE_REGION || 'auto') };
}
const hash = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const hmac = (key: crypto.BinaryLike, value: string) => crypto.createHmac('sha256', key).update(value).digest();
function encodeKey(key: string) { return key.split('/').map(encodeURIComponent).join('/'); }

/** Minimal AWS SigV4 presigner; compatible with a private Cloudflare R2/S3 bucket without exposing credentials. */
function presignObject(method: 'GET' | 'PUT' | 'HEAD', key: string, contentType?: string, expires = 900) {
  const config = storageConfig();
  if (!config) throw new Error('Private object storage is not configured.');
  const url = new URL(config.endpoint);
  const host = url.host;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${config.region}/s3/aws4_request`;
  const uri = `/${encodeURIComponent(config.bucket)}/${encodeKey(key)}`;
  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${config.accessKey}/${scope}`,
    'X-Amz-Date': amzDate, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': contentType ? 'content-type;host' : 'host',
  });
  const sorted = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const canonicalHeaders = contentType ? `content-type:${contentType}\nhost:${host}\n` : `host:${host}\n`;
  const canonicalRequest = `${method}\n${uri}\n${sorted}\n${canonicalHeaders}\n${contentType ? 'content-type;host' : 'host'}\nUNSIGNED-PAYLOAD`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${config.secret}`, date), config.region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(`AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${hash(canonicalRequest)}`).digest('hex');
  return `${config.endpoint}${uri}?${sorted}&X-Amz-Signature=${signature}`;
}

async function inspectObject(key: string, contentType: string, expectedBytes: number) {
  const head = await fetch(presignObject('HEAD', key, undefined, 60), { method: 'HEAD' });
  const length = Number(head.headers.get('content-length') || 0);
  if (!head.ok || !length || length > MAX_FILE_BYTES || (expectedBytes && Math.abs(length - expectedBytes) > 1024)) throw new Error('Uploaded file could not be verified.');
  const sample = new Uint8Array(await (await fetch(presignObject('GET', key, undefined, 60), { headers: { Range: 'bytes=0-15' } })).arrayBuffer());
  const isPdf = sample[0] === 0x25 && sample[1] === 0x50 && sample[2] === 0x44 && sample[3] === 0x46;
  const isJpeg = sample[0] === 0xff && sample[1] === 0xd8 && sample[2] === 0xff;
  const isPng = sample[0] === 0x89 && sample[1] === 0x50 && sample[2] === 0x4e && sample[3] === 0x47;
  const isWebp = String.fromCharCode(...sample.slice(0, 4)) === 'RIFF' && String.fromCharCode(...sample.slice(8, 12)) === 'WEBP';
  // HEIC/HEIF magic begins with ftyp; exact brands differ by device.
  const isHeif = String.fromCharCode(...sample.slice(4, 8)) === 'ftyp';
  if (!((contentType === 'application/pdf' && isPdf) || (contentType === 'image/jpeg' && isJpeg) || (contentType === 'image/png' && isPng) || (contentType === 'image/webp' && isWebp) || ((contentType === 'image/heic' || contentType === 'image/heif') && isHeif))) throw new Error('File signature does not match its declared type.');
  return length;
}

function paperVisibleFilter(req: Request) { return { status: 'PUBLISHED', board: boardFor(req) }; }
function serializePaper(paper: any) {
  return { ...paper, instructions: parseList(paper.instructions), questionPaperAvailable: Boolean(paper.questionPaperKey), markingSchemeAvailable: Boolean(paper.markingSchemeKey) };
}
function attemptStatus(attempt: any, now = new Date()) {
  if (attempt.submittedAt) return attempt.status;
  if (now > attempt.uploadDeadlineAt) return 'UPLOAD_PENDING';
  return attempt.status;
}
function receipt(req: Request) { return `${boardFor(req) === 'CBSE_CLASS_10' ? 'CBSE10' : 'UP10'}-${new Date().getFullYear()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`; }
function isUploadWindowOpen(attempt: { uploadOpensAt: Date; uploadDeadlineAt: Date }, now = new Date()) { return now >= attempt.uploadOpensAt && now <= attempt.uploadDeadlineAt; }

/** Idempotent database finalizer. It is safe for a student request, an admin
 * request, and the external scheduled finalizer to race: only the first
 * update whose submittedAt is null wins. */
async function finalizeExpiredAttempt(attemptId: string, board: BoardAssignment, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const attempt = await tx.boardExamAttempt.findFirst({ where: { id: attemptId, paper: { board } }, include: { paper: true, answerSheet: { include: { pages: true } } } });
    if (!attempt || attempt.submittedAt || now < attempt.uploadDeadlineAt) return attempt;
    const validPdf = Boolean(attempt.answerSheet?.originalPdfKey || attempt.answerSheet?.pages.some((page) => page.contentType === 'application/pdf'));
    const status = validPdf ? 'SUBMITTED' : 'NOT_SUBMITTED';
    const updated = await tx.boardExamAttempt.updateMany({ where: { id: attempt.id, submittedAt: null }, data: { ...(validPdf ? { submittedAt: now, receiptCode: `${board === 'CBSE_CLASS_10' ? 'CBSE10' : 'UP10'}-${now.getFullYear()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}` } : {}), status, resubmissionAllowed: false, autoFinalizedAt: now, finalizationReason: validPdf ? 'AUTOMATIC_DEADLINE_FINALIZATION' : 'AUTOMATIC_NO_VALID_PDF' } });
    if (!updated.count) return tx.boardExamAttempt.findUnique({ where: { id: attempt.id } });
    if (validPdf && attempt.answerSheet) await tx.boardAnswerSheet.update({ where: { id: attempt.answerSheet.id }, data: { finalisedAt: now } });
    await tx.liveTestNotification.create({ data: { userId: attempt.userId, title: validPdf ? 'Answer sheet automatically submitted' : 'No answer sheet submitted', message: validPdf ? `${attempt.paper.title} was finalized at the examination deadline.` : `${attempt.paper.title} ended without a validated PDF.`, type: validPdf ? 'BOARD_SUBMITTED' : 'BOARD_NOT_SUBMITTED' } });
    return tx.boardExamAttempt.findUnique({ where: { id: attempt.id } });
  });
}

// Mounted before authentication so a deployment scheduler can finalize closed
// browser sessions. The high-entropy token is a Render secret, never client code.
router.post('/internal/finalize-expired', async (req, res) => {
  const token = cleanText(req.header('x-board-finalizer-token'), 500);
  const expected = process.env.BOARD_FINALIZER_TOKEN || '';
  if (!expected || token.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) return res.status(401).json({ error: 'Unauthorized finalizer.' });
  const board = boardFor(req); const overdue = await prisma.boardExamAttempt.findMany({ where: { submittedAt: null, uploadDeadlineAt: { lte: new Date() }, paper: { board } }, select: { id: true } });
  await Promise.all(overdue.map((attempt) => finalizeExpiredAttempt(attempt.id, board)));
  res.json({ finalized: overdue.length });
});

async function livePortalOrNull(req: Request) {
  const portal = await ensureBoardPortalRegistry(boardFor(req));
  return isBoardPortalLive(portal) ? portal : null;
}

// Public landing content contains no student records or private URLs.
router.get('/public', async (req, res) => {
  const portal = await livePortalOrNull(req);
  if (!portal) return void res.status(404).json({ error: 'This board written-practice portal is not currently published.' });
  const [subjects, papers] = await Promise.all([
    prisma.boardSubject.findMany({ where: { board: boardFor(req), isEnabled: true }, orderBy: { displayOrder: 'asc' } }),
    prisma.boardExamPaper.findMany({ where: paperVisibleFilter(req), include: { subject: true }, orderBy: { createdAt: 'desc' }, take: 12 }),
  ]);
  res.json({ portal: { slug: portalFor(req).slug, title: portal.title, shortName: portal.shortName, conductingBody: portal.conductingBody, officialWebsite: portal.officialWebsite, headline: portal.portalHeadline, description: portal.description, officialNotice: portal.latestNotification, noticeDate: portal.notificationDate, officialNoticeUrl: portal.officialNoticeUrl, accessMode: portal.accessMode }, subjects, papers: papers.map(serializePaper) });
});

// Authentication and membership are both database-authoritative. This is
// intentionally before every private student and staff route below.
router.use(authenticate, async (req, res, next) => {
  if (isStaff(req)) return next();
  const user = await prisma.user.findUnique({ where: { id: userId(req) }, select: { boardAssignment: true } });
  if (user?.boardAssignment !== boardFor(req)) {
    const assigned = user?.boardAssignment === 'UP_BOARD_CLASS_10' ? 'UP Board Class 10' : user?.boardAssignment === 'CBSE_CLASS_10' ? 'CBSE Board Class 10' : null;
    return void res.status(403).json({ error: assigned ? `Your account is registered with ${assigned}. Please continue to your assigned board.` : 'Choose and confirm your board before accessing written examinations.', assignedBoard: user?.boardAssignment || null });
  }
  next();
});

router.get('/papers', authenticate, async (req, res) => {
  if (!(await livePortalOrNull(req))) return void res.status(404).json({ error: 'This board written-practice portal is not currently published.' });
  const type = cleanText(req.query.type).toUpperCase();
  const subjectId = cleanText(req.query.subjectId);
  const papers = await prisma.boardExamPaper.findMany({ where: { ...paperVisibleFilter(req), ...(type ? { paperType: type } : {}), ...(subjectId ? { subjectId } : {}) }, include: { subject: true }, orderBy: [{ scheduledStartAt: 'asc' }, { createdAt: 'desc' }] });
  const attempts = await prisma.boardExamAttempt.findMany({ where: { userId: userId(req), paperId: { in: papers.map((p) => p.id) } }, select: { paperId: true, id: true, status: true, writingEndsAt: true, uploadDeadlineAt: true, submittedAt: true } });
  res.json({ papers: papers.map((paper) => ({ ...serializePaper(paper), access: paper.accessType === 'free' || isStaff(req) ? 'allowed' : 'locked', attempt: attempts.find((a) => a.paperId === paper.id) })) });
});

router.get('/attempts', authenticate, async (req, res) => {
  const overdue = await prisma.boardExamAttempt.findMany({ where: { userId: userId(req), submittedAt: null, uploadDeadlineAt: { lte: new Date() }, paper: { board: boardFor(req) } }, select: { id: true } });
  await Promise.all(overdue.map((attempt) => finalizeExpiredAttempt(attempt.id, boardFor(req))));
  const attempts = await prisma.boardExamAttempt.findMany({ where: { userId: userId(req), paper: { board: boardFor(req) } }, include: { paper: { include: { subject: true } }, answerSheet: true, result: true }, orderBy: { updatedAt: 'desc' } });
  res.json({ attempts: attempts.map((a) => ({ ...a, status: attemptStatus(a), uploadedPageCount: a.answerSheet?.pageCount || 0 })) });
});

router.post('/papers/:paperId/start', authenticate, async (req, res) => {
  if (!(await livePortalOrNull(req))) return void res.status(409).json({ error: 'This board written-practice portal is not currently available for new attempts.' });
  const paper = await prisma.boardExamPaper.findFirst({ where: { id: req.params.paperId, ...paperVisibleFilter(req) } });
  if (!paper) return res.status(404).json({ error: 'Published paper not found.' });
  if (!(await canAccessPaper(req, paper))) return res.status(403).json({ error: 'This premium paper requires an active plan explicitly covering it.' });
  const now = new Date();
  if (paper.scheduledStartAt && now < paper.scheduledStartAt) return res.status(409).json({ error: 'This scheduled examination has not started yet.' });
  const hardDeadline = paper.submissionDeadlineAt || new Date((paper.scheduledStartAt || now).getTime() + paper.durationMinutes * 60000);
  if (now > hardDeadline) return res.status(409).json({ error: 'The submission deadline has passed.' });
  let attempt = await prisma.boardExamAttempt.findUnique({ where: { paperId_userId: { paperId: paper.id, userId: userId(req) } }, include: { answerSheet: { include: { pages: { orderBy: { pageNumber: 'asc' } } } } } });
  if (!attempt) {
    const examinationEndsAt = new Date(Math.min(hardDeadline.getTime(), now.getTime() + paper.durationMinutes * 60000));
    const uploadOpensAt = new Date(Math.max(now.getTime(), examinationEndsAt.getTime() - Math.max(1, paper.uploadWindowSeconds) * 1000));
    attempt = await prisma.boardExamAttempt.create({ data: { paperId: paper.id, userId: userId(req), writingEndsAt: examinationEndsAt, examinationEndsAt, uploadOpensAt, uploadDeadlineAt: examinationEndsAt }, include: { answerSheet: { include: { pages: true } } } });
  }
  if (now >= attempt.uploadDeadlineAt && !attempt.submittedAt) await finalizeExpiredAttempt(attempt.id, boardFor(req), now);
  attempt = await prisma.boardExamAttempt.findUnique({ where: { id: attempt.id }, include: { answerSheet: { include: { pages: { orderBy: { pageNumber: 'asc' } } } } } }) as any;
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'This answer sheet is already finally submitted.', attempt });
  const paperUrl = paper.questionPaperKey ? presignObject('GET', paper.questionPaperKey, undefined, 300) : null;
  res.json({ serverNow: now.toISOString(), paper: serializePaper(paper), attempt: { ...attempt, status: attemptStatus(attempt, now) }, questionPaperUrl: paperUrl });
});

router.post('/attempts/:attemptId/pdf-upload-intent', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, userId: userId(req), paper: { board: boardFor(req) } }, include: { paper: true } });
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
  const now = new Date();
  if (now > attempt.uploadDeadlineAt) { await finalizeExpiredAttempt(attempt.id, boardFor(req), now); return res.status(409).json({ error: 'The examination has ended; new uploads are closed.' }); }
  if (!isUploadWindowOpen(attempt, now)) return res.status(403).json({ error: `PDF upload opens at ${attempt.uploadOpensAt.toISOString()}.` });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
  const contentType = cleanText(req.body.contentType, 100).toLowerCase(); const byteSize = Number(req.body.byteSize); const filename = cleanText(req.body.filename, 120);
  if (contentType !== 'application/pdf' || !filename || !Number.isFinite(byteSize) || byteSize < 1 || byteSize > attempt.paper.maximumPdfBytes) return res.status(400).json({ error: `Upload one PDF no larger than ${Math.floor(attempt.paper.maximumPdfBytes / 1024 / 1024)} MB.` });
  const key = `board/private/${boardFor(req)}/${attempt.userId}/${attempt.id}/final-${crypto.randomUUID()}.pdf`;
  try { res.json({ storageKey: key, uploadUrl: presignObject('PUT', key, contentType, 900), requiredHeaders: { 'Content-Type': contentType }, maxBytes: attempt.paper.maximumPdfBytes }); }
  catch (error: any) { res.status(503).json({ error: error.message || 'Private upload storage is unavailable.' }); }
});

router.post('/attempts/:attemptId/pdf', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, userId: userId(req), paper: { board: boardFor(req) } }, include: { paper: true, answerSheet: true } });
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
  const now = new Date();
  if (now > attempt.uploadDeadlineAt) { await finalizeExpiredAttempt(attempt.id, boardFor(req), now); return res.status(409).json({ error: 'The examination has ended; this PDF cannot be accepted.' }); }
  if (!isUploadWindowOpen(attempt, now)) return res.status(403).json({ error: 'PDF upload is available only during the final submission window.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
  const key = cleanText(req.body.storageKey, 600); const filename = cleanText(req.body.filename, 120); const expectedBytes = Number(req.body.byteSize);
  if (!filename || !key.startsWith(`board/private/${boardFor(req)}/${attempt.userId}/${attempt.id}/final-`)) return res.status(400).json({ error: 'Invalid PDF upload reference.' });
  try {
    const byteSize = await inspectObject(key, 'application/pdf', expectedBytes);
    if (byteSize > attempt.paper.maximumPdfBytes) throw new Error('PDF exceeds this examination\'s configured file-size limit.');
    const answerSheet = await prisma.$transaction(async (tx) => {
      const sheet = attempt.answerSheet || await tx.boardAnswerSheet.create({ data: { attemptId: attempt.id } });
      // A retry replaces the pending PDF atomically; prior private objects remain
      // inaccessible and are not treated as submitted evidence.
      await tx.boardAnswerSheetPage.deleteMany({ where: { answerSheetId: sheet.id } });
      await tx.boardAnswerSheetPage.create({ data: { answerSheetId: sheet.id, storageKey: key, originalFilename: filename, contentType: 'application/pdf', byteSize, pageNumber: 1 } });
      return tx.boardAnswerSheet.update({ where: { id: sheet.id }, data: { originalPdfKey: key, pageCount: 1, finalisedAt: null } });
    });
    res.status(201).json({ answerSheet, uploaded: true });
  } catch (error: any) { res.status(400).json({ error: error.message || 'PDF validation failed; it was not accepted.' }); }
});

router.post('/attempts/:attemptId/upload-intent', authenticate, async (req, res) => {
  return res.status(410).json({ error: 'This written examination requires a single PDF during its final submission window. Use the PDF upload endpoint.' });
  /* Legacy multi-page image upload implementation retained below for deployed
     historical clients; the early return prevents it being used for new attempts. */
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, userId: userId(req), paper: { board: boardFor(req) } }, include: { answerSheet: { include: { pages: true } } } });
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
  if (new Date() > attempt.uploadDeadlineAt) return res.status(409).json({ error: 'The upload deadline has passed.' });
  const contentType = cleanText(req.body.contentType).toLowerCase(); const size = Number(req.body.byteSize || 0); const name = cleanText(req.body.filename, 120);
  if (!allowedTypes.has(contentType) || !size || size > MAX_FILE_BYTES || !name) return res.status(400).json({ error: `Only PDF/JPG/PNG/WebP/HEIC files up to ${Math.floor(MAX_FILE_BYTES / 1024 / 1024)} MB are accepted.` });
  if ((attempt.answerSheet?.pages.length || 0) >= MAX_PAGES) return res.status(400).json({ error: `Maximum ${MAX_PAGES} answer-sheet pages allowed.` });
  const ext = contentType === 'application/pdf' ? 'pdf' : contentType.split('/')[1].replace('jpeg', 'jpg');
  const key = `board/private/${boardFor(req)}/${attempt.userId}/${attempt.id}/${crypto.randomUUID()}.${ext}`;
  try { res.json({ storageKey: key, uploadUrl: presignObject('PUT', key, contentType, 900), requiredHeaders: { 'Content-Type': contentType }, maxBytes: MAX_FILE_BYTES }); }
  catch (error: any) { res.status(503).json({ error: error.message || 'Private upload storage is unavailable.' }); }
});

router.post('/attempts/:attemptId/pages', authenticate, async (req, res) => {
  return res.status(410).json({ error: 'This written examination requires a single PDF during its final submission window.' });
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, userId: userId(req), paper: { board: boardFor(req) } }, include: { answerSheet: { include: { pages: true } } } });
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
  if (new Date() > attempt.uploadDeadlineAt) return res.status(409).json({ error: 'The upload deadline has passed.' });
  const storageKey = cleanText(req.body.storageKey, 500); const contentType = cleanText(req.body.contentType).toLowerCase(); const filename = cleanText(req.body.filename, 120); const expectedBytes = Number(req.body.byteSize || 0);
  if (!storageKey.startsWith(`board/private/${boardFor(req)}/${attempt.userId}/${attempt.id}/`) || !allowedTypes.has(contentType) || !filename) return res.status(400).json({ error: 'Invalid uploaded-file reference.' });
  if ((attempt.answerSheet?.pages.length || 0) >= MAX_PAGES) return res.status(400).json({ error: 'Page limit reached.' });
  try {
    const byteSize = await inspectObject(storageKey, contentType, expectedBytes);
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

router.patch('/attempts/:attemptId/pages', authenticate, async (req, res) => {
  return res.status(410).json({ error: 'Answer-sheet page changes are not available for final PDF submissions.' });
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, userId: userId(req), paper: { board: boardFor(req) } }, include: { answerSheet: true } });
  if (!attempt?.answerSheet) return res.status(404).json({ error: 'Answer sheet not found.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Final submission is locked.' });
  const pages = Array.isArray(req.body.pages) ? req.body.pages : [];
  if (!pages.length || pages.length > MAX_PAGES || new Set(pages.map((p: any) => p.id)).size !== pages.length) return res.status(400).json({ error: 'Invalid page order.' });
  const known = await prisma.boardAnswerSheetPage.findMany({ where: { answerSheetId: attempt.answerSheet.id, id: { in: pages.map((p: any) => p.id) } } });
  if (known.length !== pages.length) return res.status(403).json({ error: 'A page does not belong to this answer sheet.' });
  await prisma.$transaction(pages.map((page: any, index: number) => prisma.boardAnswerSheetPage.update({ where: { id: page.id }, data: { pageNumber: index + 1, rotation: [0, 90, 180, 270].includes(Number(page.rotation)) ? Number(page.rotation) : 0 } })));
  res.json({ success: true });
});

router.delete('/attempts/:attemptId/pages/:pageId', authenticate, async (req, res) => {
  return res.status(410).json({ error: 'Answer-sheet page changes are not available for final PDF submissions.' });
  const page = await prisma.boardAnswerSheetPage.findFirst({ where: { id: req.params.pageId, answerSheet: { attempt: { id: req.params.attemptId, userId: userId(req), submittedAt: null, paper: { board: boardFor(req) } } } } });
  if (!page) return res.status(404).json({ error: 'Editable page not found.' });
  await prisma.$transaction(async (tx) => { await tx.boardAnswerSheetPage.delete({ where: { id: page.id } }); const rest = await tx.boardAnswerSheetPage.findMany({ where: { answerSheetId: page.answerSheetId }, orderBy: { pageNumber: 'asc' } }); await Promise.all(rest.map((p, i) => tx.boardAnswerSheetPage.update({ where: { id: p.id }, data: { pageNumber: i + 1 } }))); await tx.boardAnswerSheet.update({ where: { id: page.answerSheetId }, data: { pageCount: rest.length } }); });
  res.json({ success: true });
});

router.post('/attempts/:attemptId/submit', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, userId: userId(req), paper: { board: boardFor(req) } }, include: { answerSheet: { include: { pages: true } }, paper: true } });
  if (!attempt) return res.status(404).json({ error: 'Attempt not found.' });
  const now = new Date();
  if (now > attempt.uploadDeadlineAt) { await finalizeExpiredAttempt(attempt.id, boardFor(req), now); return res.status(409).json({ error: 'Submission deadline has passed.' }); }
  if (!isUploadWindowOpen(attempt, now)) return res.status(403).json({ error: 'Final submission opens only during the final PDF-upload window.' });
  if (attempt.submittedAt && !attempt.resubmissionAllowed) return res.status(409).json({ error: 'Already finally submitted.', receipt: attempt.receiptCode });
  if (!attempt.answerSheet?.originalPdfKey) return res.status(400).json({ error: 'Upload and validate one PDF before final submission.' });
  const updated = await prisma.$transaction(async (tx) => {
    const submittedAt = new Date(); const receiptCode = receipt(req);
    const won = await tx.boardExamAttempt.updateMany({ where: { id: attempt.id, submittedAt: null }, data: { submittedAt, status: 'SUBMITTED', resubmissionAllowed: false, receiptCode, finalizationReason: 'STUDENT_FINAL_SUBMISSION' } });
    if (!won.count) return tx.boardExamAttempt.findUnique({ where: { id: attempt.id } });
    const value = await tx.boardExamAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
    await tx.boardAnswerSheet.update({ where: { id: attempt.answerSheet!.id }, data: { finalisedAt: submittedAt } });
    await tx.liveTestNotification.create({ data: { userId: userId(req), title: 'Answer sheet submitted', message: `${attempt.paper.title} was submitted successfully.`, type: 'BOARD_SUBMITTED' } });
    const administrators = await tx.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
    if (administrators.length) await tx.liveTestNotification.createMany({ data: administrators.map((administrator) => ({ userId: administrator.id, title: 'New written answer sheet', message: `A copy was submitted for ${attempt.paper.title}. Open the private copy-checking queue to review it.`, type: 'BOARD_SUBMISSION_ALERT' })) });
    return value;
  });
  res.json({ attempt: updated, receipt: updated.receiptCode });
});

router.get('/attempts/:attemptId/file/:pageId', authenticate, async (req, res) => {
  const page = await prisma.boardAnswerSheetPage.findFirst({ where: { id: req.params.pageId, answerSheet: { attempt: { id: req.params.attemptId, paper: { board: boardFor(req) }, ...(isStaff(req) ? {} : { userId: userId(req) }) } } } });
  if (!page) return res.status(404).json({ error: 'File not found.' });
  try { res.json({ url: presignObject('GET', page.storageKey, undefined, 300), contentType: page.contentType }); } catch (error: any) { res.status(503).json({ error: error.message }); }
});

router.get('/attempts/:attemptId/result', authenticate, async (req, res) => {
  const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, paper: { board: boardFor(req) }, ...(isStaff(req) ? {} : { userId: userId(req) }) }, include: { paper: { include: { subject: true } }, result: true, evaluation: { include: { questionMarks: { include: { question: true } } } }, answerSheet: { include: { pages: { orderBy: { pageNumber: 'asc' } }, annotations: true } } } });
  if (!attempt?.result || !attempt.evaluation || attempt.evaluation.status !== 'PUBLISHED') return res.status(404).json({ error: 'Published result not found.' });
  res.json({ attempt, result: attempt.result, evaluation: attempt.evaluation, checkedCopyUrl: attempt.evaluation.checkedCopyKey ? presignObject('GET', attempt.evaluation.checkedCopyKey, undefined, 300) : null });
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

router.get('/admin/subjects', authenticate, requireRole(staffRoles), async (req, res) => res.json({ subjects: await prisma.boardSubject.findMany({ where: { board: boardFor(req) }, orderBy: { displayOrder: 'asc' } }) }));
router.post('/admin/subjects', authenticate, requireRole(['ADMIN']), async (req, res) => {
  const code = cleanText(req.body.code, 32).toUpperCase(); const name = cleanText(req.body.name, 100); if (!code || !name) return res.status(400).json({ error: 'Subject code and name are required.' });
  const subject = await prisma.boardSubject.create({ data: { board: boardFor(req), code, name, nameHindi: cleanText(req.body.nameHindi, 100) || null, isOptional: Boolean(req.body.isOptional), combinationGroup: cleanText(req.body.combinationGroup, 100) || null, displayOrder: Number(req.body.displayOrder || 0) } }); res.status(201).json({ subject });
});
router.patch('/admin/subjects/:id', authenticate, requireRole(['ADMIN']), async (req, res) => { const existing = await prisma.boardSubject.findFirst({ where: { id: req.params.id, board: boardFor(req) } }); if (!existing) return res.status(404).json({ error: 'Board subject not found.' }); const subject = await prisma.boardSubject.update({ where: { id: existing.id }, data: { ...(req.body.name !== undefined ? { name: cleanText(req.body.name, 100) } : {}), ...(req.body.nameHindi !== undefined ? { nameHindi: cleanText(req.body.nameHindi, 100) || null } : {}), ...(req.body.isEnabled !== undefined ? { isEnabled: Boolean(req.body.isEnabled) } : {}), ...(req.body.isOptional !== undefined ? { isOptional: Boolean(req.body.isOptional) } : {}), ...(req.body.combinationGroup !== undefined ? { combinationGroup: cleanText(req.body.combinationGroup, 100) || null } : {}), ...(req.body.displayOrder !== undefined ? { displayOrder: Number(req.body.displayOrder) } : {}) } }); res.json({ subject }); });

router.get('/admin/papers', authenticate, requireRole(staffRoles), async (req, res) => res.json({ papers: (await prisma.boardExamPaper.findMany({ where: { board: boardFor(req) }, include: { subject: true, questions: { orderBy: { displayOrder: 'asc' } }, _count: { select: { attempts: true } } }, orderBy: { updatedAt: 'desc' } })).map(serializePaper) }));
function validatePaper(payload: any) {
  const maximumMarks = Number(payload.maximumMarks); const durationMinutes = Number(payload.durationMinutes); const accessType = cleanText(payload.accessType).toLowerCase(); const status = cleanText(payload.status).toUpperCase();
  if (!payload.subjectId || !cleanText(payload.title, 180) || !cleanText(payload.paperCode, 64) || !Number.isFinite(maximumMarks) || maximumMarks <= 0 || !Number.isInteger(durationMinutes) || durationMinutes <= 0) throw new Error('Subject, title, paper code, maximum marks and duration are required.');
  if (!['free', 'premium'].includes(accessType)) throw new Error('Access type must be free or premium.'); if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(status)) throw new Error('Invalid paper status.');
  const uploadWindowSeconds = Math.floor(Number(payload.uploadWindowSeconds ?? 120)); const maximumPdfBytes = Math.floor(Number(payload.maximumPdfBytes ?? 15728640)); const maximumAnswerSheetPages = Math.floor(Number(payload.maximumAnswerSheetPages ?? 40));
  if (!Number.isInteger(uploadWindowSeconds) || uploadWindowSeconds < 30 || uploadWindowSeconds > 1800) throw new Error('Upload window must be between 30 seconds and 30 minutes.');
  if (!Number.isInteger(maximumPdfBytes) || maximumPdfBytes < 1_000_000 || maximumPdfBytes > 100 * 1024 * 1024) throw new Error('Maximum PDF size must be between 1 MB and 100 MB.');
  if (!Number.isInteger(maximumAnswerSheetPages) || maximumAnswerSheetPages < 1 || maximumAnswerSheetPages > 200) throw new Error('Maximum answer-sheet pages must be between 1 and 200.');
  return { subjectId: payload.subjectId, title: cleanText(payload.title, 180), paperCode: cleanText(payload.paperCode, 64).toUpperCase(), maximumMarks, durationMinutes, readingTimeMinutes: Math.max(0, Number(payload.readingTimeMinutes || 15)), examinationYear: Number(payload.examinationYear || 2027), paperType: cleanText(payload.paperType, 40).toUpperCase() || 'MODEL_PAPER', chapter: cleanText(payload.chapter, 180) || null, medium: cleanText(payload.medium, 20).toUpperCase() || 'HINDI', instructions: JSON.stringify(Array.isArray(payload.instructions) ? payload.instructions.map((x: unknown) => cleanText(x, 500)).filter(Boolean) : []), questionPaperKey: cleanText(payload.questionPaperKey, 500) || null, markingSchemeKey: cleanText(payload.markingSchemeKey, 500) || null, allowPaperDownload: Boolean(payload.allowPaperDownload), scheduledStartAt: payload.scheduledStartAt ? new Date(payload.scheduledStartAt) : null, submissionDeadlineAt: payload.submissionDeadlineAt ? new Date(payload.submissionDeadlineAt) : null, uploadGraceMinutes: Math.max(0, Number(payload.uploadGraceMinutes || 30)), uploadWindowSeconds, maximumPdfBytes, maximumAnswerSheetPages, accessType, status, sourceType: cleanText(payload.sourceType, 40).toUpperCase() || 'INDEPENDENT_PRACTICE', sourceUrl: cleanText(payload.sourceUrl, 500) || null, answerKeyReleaseAt: payload.answerKeyReleaseAt ? new Date(payload.answerKeyReleaseAt) : null, allowFractionalMarks: payload.allowFractionalMarks !== false, passPercentage: Math.max(0, Math.min(100, Number(payload.passPercentage ?? 33))) };
}
router.post('/admin/papers', authenticate, requireRole(['ADMIN']), async (req, res) => { try { const data = validatePaper(req.body); const board = boardFor(req); const subject = await prisma.boardSubject.findFirst({ where: { id: data.subjectId, board } }); if (!subject) return res.status(403).json({ error: 'The subject does not belong to this board.' }); const paper = await prisma.boardExamPaper.create({ data: { ...data, board, createdBy: userId(req) } }); res.status(201).json({ paper: serializePaper(paper) }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to create paper.' }); } });
router.patch('/admin/papers/:id', authenticate, requireRole(['ADMIN']), async (req, res) => { try { const data = validatePaper(req.body); const board = boardFor(req); const existing = await prisma.boardExamPaper.findFirst({ where: { id: req.params.id, board } }); const subject = await prisma.boardSubject.findFirst({ where: { id: data.subjectId, board } }); if (!existing || !subject) return res.status(404).json({ error: 'Board paper or subject not found.' }); const questions = Array.isArray(req.body.questions) ? req.body.questions : null; if (questions) { const total = questions.filter((q: any) => !q.isOptional && !q.choiceGroup).reduce((sum: number, q: any) => sum + Number(q.maximumMarks || 0), 0); if (total > data.maximumMarks + 0.001) throw new Error('Required question marks cannot exceed paper maximum marks.'); } const paper = await prisma.$transaction(async (tx) => { const updated = await tx.boardExamPaper.update({ where: { id: existing.id }, data }); if (questions) { await tx.boardExamQuestion.deleteMany({ where: { paperId: updated.id } }); if (questions.length) await tx.boardExamQuestion.createMany({ data: questions.map((q: any, index: number) => ({ paperId: updated.id, questionNumber: cleanText(q.questionNumber, 30), title: cleanText(q.title, 500) || null, maximumMarks: Number(q.maximumMarks), isOptional: Boolean(q.isOptional), choiceGroup: cleanText(q.choiceGroup, 40) || null, displayOrder: index + 1, markingGuidance: cleanText(q.markingGuidance, 4000) || null })) }); } return updated; }); res.json({ paper: serializePaper(paper) }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to save paper.' }); } });

/** Board-paper source files are private.  Only an administrator for the mounted
 * board can obtain a short-lived upload URL, and the completed object is
 * re-checked before its key is persisted. */
router.post('/admin/papers/:id/document-upload-intent', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {
    const paper = await prisma.boardExamPaper.findFirst({ where: { id: req.params.id, board: boardFor(req) } });
    if (!paper) return res.status(404).json({ error: 'Board paper not found.' });
    const document = cleanText(req.body.document, 32);
    if (!['questionPaper', 'markingScheme'].includes(document)) return res.status(400).json({ error: 'Choose a supported paper document.' });
    if (cleanText(req.body.contentType, 100) !== 'application/pdf') return res.status(400).json({ error: 'Only PDF paper documents are accepted.' });
    const byteSize = Number(req.body.byteSize);
    if (!Number.isFinite(byteSize) || byteSize < 1 || byteSize > MAX_FILE_BYTES) return res.status(400).json({ error: 'Invalid paper document size.' });
    const key = `board-papers/${boardFor(req)}/${paper.id}/${document}-${crypto.randomUUID()}.pdf`;
    res.json({ storageKey: key, uploadUrl: presignObject('PUT', key, 'application/pdf', 900), expiresInSeconds: 900 });
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to prepare document upload.' }); }
});
router.post('/admin/papers/:id/documents', authenticate, requireRole(['ADMIN']), async (req, res) => {
  try {
    const paper = await prisma.boardExamPaper.findFirst({ where: { id: req.params.id, board: boardFor(req) } });
    if (!paper) return res.status(404).json({ error: 'Board paper not found.' });
    const document = cleanText(req.body.document, 32);
    const key = cleanText(req.body.storageKey, 600);
    if (!['questionPaper', 'markingScheme'].includes(document) || !key.startsWith(`board-papers/${boardFor(req)}/${paper.id}/${document}-`)) return res.status(400).json({ error: 'Invalid paper document reference.' });
    await inspectObject(key, 'application/pdf', Number(req.body.byteSize));
    const updated = await prisma.boardExamPaper.update({ where: { id: paper.id }, data: document === 'questionPaper' ? { questionPaperKey: key } : { markingSchemeKey: key } });
    res.json({ paper: serializePaper(updated) });
  } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to save paper document.' }); }
});

router.get('/admin/submissions', authenticate, requireRole(staffRoles), async (req, res) => { const status = cleanText(req.query.status).toUpperCase(); const submissions = await prisma.boardExamAttempt.findMany({ where: { submittedAt: { not: null }, paper: { board: boardFor(req) }, ...(status ? { status } : {}) }, include: { user: { select: { id: true, name: true, email: true, studentId: true } }, paper: { include: { subject: true } }, answerSheet: true, evaluation: true }, orderBy: { submittedAt: 'asc' } }); res.json({ submissions }); });
router.get('/admin/submissions/:attemptId', authenticate, requireRole(staffRoles), async (req, res) => { const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, paper: { board: boardFor(req) } }, include: { user: { select: { id: true, name: true, email: true, studentId: true } }, paper: { include: { subject: true, questions: { orderBy: { displayOrder: 'asc' } } } }, answerSheet: { include: { pages: { orderBy: { pageNumber: 'asc' } }, annotations: true } }, evaluation: { include: { questionMarks: true } } } }); if (!attempt) return res.status(404).json({ error: 'Submission not found.' }); if (attempt.status === 'SUBMITTED') await prisma.boardExamAttempt.update({ where: { id: attempt.id }, data: { status: 'UNDER_EVALUATION' } }); res.json({ attempt }); });
router.post('/admin/submissions/:attemptId/evaluation', authenticate, requireRole(staffRoles), async (req, res) => { try { const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, paper: { board: boardFor(req) } }, include: { paper: { include: { questions: true } } } }); if (!attempt?.submittedAt) return res.status(400).json({ error: 'Only submitted copies can be evaluated.' }); const marks = Array.isArray(req.body.marks) ? req.body.marks : []; const questionById = new Map(attempt.paper.questions.map((q) => [q.id, q])); let total = 0; const normalized = marks.map((mark: any) => { const question = questionById.get(mark.questionId); const amount = Number(mark.obtainedMarks); if (!question || !Number.isFinite(amount) || amount < 0 || amount > question.maximumMarks || (!attempt.paper.allowFractionalMarks && !Number.isInteger(amount))) throw new Error(`Invalid marks for question ${question?.questionNumber || ''}.`); total += amount; return { questionId: question.id, obtainedMarks: amount, status: ['CORRECT', 'INCORRECT', 'PARTIAL', 'UNATTEMPTED'].includes(cleanText(mark.status).toUpperCase()) ? cleanText(mark.status).toUpperCase() : 'UNATTEMPTED', remarks: cleanText(mark.remarks, 1000) || null }; }); if (total > attempt.paper.maximumMarks + 0.001) throw new Error('Total cannot exceed paper maximum marks.'); const evaluation = await prisma.$transaction(async (tx) => { const ev = await tx.boardEvaluation.upsert({ where: { attemptId: attempt.id }, create: { attemptId: attempt.id, evaluatorId: userId(req), status: 'DRAFT', totalMarks: total, overallFeedback: cleanText(req.body.overallFeedback, 4000) || null, strengths: cleanText(req.body.strengths, 2000) || null, weaknesses: cleanText(req.body.weaknesses, 2000) || null, improvementSuggestions: cleanText(req.body.improvementSuggestions, 2000) || null }, update: { evaluatorId: userId(req), status: 'DRAFT', totalMarks: total, overallFeedback: cleanText(req.body.overallFeedback, 4000) || null, strengths: cleanText(req.body.strengths, 2000) || null, weaknesses: cleanText(req.body.weaknesses, 2000) || null, improvementSuggestions: cleanText(req.body.improvementSuggestions, 2000) || null } }); await tx.boardQuestionMark.deleteMany({ where: { evaluationId: ev.id } }); if (normalized.length) await tx.boardQuestionMark.createMany({ data: normalized.map((m: any) => ({ evaluationId: ev.id, ...m })) }); await tx.boardExamAttempt.update({ where: { id: attempt.id }, data: { status: 'UNDER_EVALUATION' } }); return ev; }); res.json({ evaluation, totalMarks: total }); } catch (error: any) { res.status(400).json({ error: error.message || 'Unable to save evaluation.' }); } });
router.post('/admin/submissions/:attemptId/annotations', authenticate, requireRole(staffRoles), async (req, res) => { const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, paper: { board: boardFor(req) } }, include: { answerSheet: { include: { pages: true } } } }); if (!attempt?.answerSheet) return res.status(404).json({ error: 'Answer sheet not found.' }); const pageId = cleanText(req.body.pageId, 100) || null; if (pageId && !attempt.answerSheet.pages.some((p) => p.id === pageId)) return res.status(400).json({ error: 'Page does not belong to this sheet.' }); const annotation = await prisma.boardAnnotation.create({ data: { answerSheetId: attempt.answerSheet.id, pageId, evaluatorId: userId(req), annotationJson: JSON.stringify(req.body.operations || []) } }); res.status(201).json({ annotation }); });
router.post('/admin/submissions/:attemptId/publish', authenticate, requireRole(staffRoles), async (req, res) => { const attempt = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, paper: { board: boardFor(req) } }, include: { paper: true, evaluation: { include: { questionMarks: true } } } }); if (!attempt?.evaluation || !attempt.submittedAt) return res.status(400).json({ error: 'Save an evaluation before publishing.' }); const total = attempt.evaluation.questionMarks.reduce((sum, mark) => sum + mark.obtainedMarks, 0); const percentage = Number(((total / attempt.paper.maximumMarks) * 100).toFixed(2)); const passed = percentage >= attempt.paper.passPercentage; const grade = percentage >= 90 ? 'A1' : percentage >= 80 ? 'A2' : percentage >= 70 ? 'B1' : percentage >= 60 ? 'B2' : percentage >= 50 ? 'C1' : percentage >= 40 ? 'C2' : percentage >= attempt.paper.passPercentage ? 'D' : 'E'; const result = await prisma.$transaction(async (tx) => { const updated = await tx.boardEvaluation.update({ where: { id: attempt.evaluation!.id }, data: { status: 'PUBLISHED', totalMarks: total, publishedAt: new Date() } }); const created = await tx.boardResult.upsert({ where: { attemptId: attempt.id }, create: { attemptId: attempt.id, obtainedMarks: total, maximumMarks: attempt.paper.maximumMarks, percentage, grade, passed }, update: { obtainedMarks: total, maximumMarks: attempt.paper.maximumMarks, percentage, grade, passed, publishedAt: new Date() } }); await tx.boardExamAttempt.update({ where: { id: attempt.id }, data: { status: 'RESULT_PUBLISHED' } }); await tx.liveTestNotification.create({ data: { userId: attempt.userId, title: 'Written exam result published', message: `${attempt.paper.title}: ${total}/${attempt.paper.maximumMarks}`, type: 'BOARD_RESULT' } }); return { updated, created }; }); res.json({ result: result.created }); });
router.post('/admin/submissions/:attemptId/resubmission', authenticate, requireRole(staffRoles), async (req, res) => { const existing = await prisma.boardExamAttempt.findFirst({ where: { id: req.params.attemptId, paper: { board: boardFor(req) } } }); if (!existing) return res.status(404).json({ error: 'Submission not found.' }); const attempt = await prisma.boardExamAttempt.update({ where: { id: existing.id }, data: { status: 'RESUBMISSION_REQUIRED', resubmissionAllowed: true, submittedAt: null } }); await prisma.liveTestNotification.create({ data: { userId: attempt.userId, title: 'Resubmission required', message: cleanText(req.body.message, 1000) || 'Please upload a clearer answer sheet before the revised deadline.', type: 'BOARD_RESUBMISSION' } }); res.json({ attempt }); });

export default router;
