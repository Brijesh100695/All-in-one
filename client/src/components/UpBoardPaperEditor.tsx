import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { UpBoardLiveMonitoring } from './UpBoardLiveMonitoring';
import { UpBoardWeeklyManager } from './UpBoardExtrasManager';

type AssetKind = 'QUESTION_PAPER' | 'ANSWER_KEY' | 'MARKING_SCHEME';

const assetLabels: Record<AssetKind, string> = {
  QUESTION_PAPER: 'Question Paper PDF',
  ANSWER_KEY: 'Answer Key PDF',
  MARKING_SCHEME: 'Marking Scheme PDF',
};

const toIstInput = (value?: string | Date | null) => {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(value instanceof Date ? value.getTime() : value)).reduce((out: any, part) => ({ ...out, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};

const fromIstInput = (value: string) => value ? new Date(`${value}:00+05:30`).toISOString() : null;

const blank = (subjectId = '', registrationRequired = true) => ({
  subjectId, title: '', paperCode: '', examinationYear: new Date().getFullYear(), paperType: 'MODEL_PAPER', examinationMode: 'WRITTEN', chapter: '', medium: 'HINDI',
  maximumMarks: 70, readingTimeMinutes: 15, durationMinutes: 195, uploadGraceMinutes:0, finalUploadWindowSeconds: 120,
  scheduledStartAt: '', submissionDeadlineAt: '', registrationOpenAt: '', registrationCloseAt: '', registrationRequired, cameraMonitoringEnabled: false, instructions: '', accessType: 'free',
  allowPaperDownload: false, allowFractionalMarks: false, passPercentage: 33, negativeMarkingEnabled: false, negativeMarks: 0, questions: [] as any[],
});

export function UpBoardPaperEditor({section=5,bank=[],duration=60, portal = 'up-board-class-10', subjects, chapters = [], academicSession = '', papers, submissions, onReload, onOpenSubmission, onManageSubjects, loadError = '', loadErrors, isLoading, onRetry }: {
  section?:number;bank?:any[];duration?:number;
  portal?: 'up-board-class-10' | 'cbse-class-10';
  subjects: any[];
  chapters?: any[];
  academicSession?: string;
  papers: any[];
  submissions: any[];
  onReload: () => Promise<void>;
  onOpenSubmission: (id: string) => void;
  onManageSubjects?: () => void;
  loadError?: string;
  loadErrors?: Record<string, string>;
  isLoading?: boolean;
  onRetry?: () => Promise<void>;
}) {
  const science = portal === 'up-board-class-10' ? subjects.find((subject) => subject.code === '931' || String(subject.name).toLowerCase() === 'science') : undefined;
  const isBoardEditor = true;
  const boardLabel = portal === 'up-board-class-10' ? 'UP Board Class 10' : 'CBSE Board Class 10';
  const [paper, setPaper] = useState<any>(null);
  const [monitoringPaper, setMonitoringPaper] = useState<any>(null);
  const initial=()=>({...blank(science?.id||subjects[0]?.id,section===8 || section===9),durationMinutes:duration,examinationMode:section===7?'ONLINE_MCQ':'WRITTEN',paperType:section===8?'SCHEDULED':section===7?'FULL_SYLLABUS':'MODEL_PAPER'})
  const [form,setForm]=useState<any>(initial);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [uploadState, setUploadState] = useState<Partial<Record<AssetKind, string>>>({});
  const [retryFiles, setRetryFiles] = useState<Partial<Record<AssetKind, File>>>({});
  const [queuedFiles, setQueuedFiles] = useState<Partial<Record<AssetKind, File>>>({});
  const [uploadErrors, setUploadErrors] = useState<Partial<Record<AssetKind, string>>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [step, setStep] = useState(1);
  const [managementSection, setManagementSection] = useState<'papers' | 'weekly' | 'notes'>('papers');
  const previousPortal = useRef(portal);
  const formRef = useRef(form);
  const paperRef = useRef<any>(paper);
  const draftPromise = useRef<Promise<any> | null>(null);
  const uploadPromises = useRef<Partial<Record<AssetKind, Promise<any>>>>({});
  const saveInFlight = useRef(false);
  const extracting = useRef(new Set<string>());

  useEffect(() => { formRef.current = form; }, [form]);
  useEffect(() => { paperRef.current = paper; }, [paper]);

  useEffect(() => {
    if (!form.subjectId && subjects.length) setForm((old: any) => ({ ...old, subjectId: science?.id || subjects[0].id }));
  }, [subjects, science?.id]);
  useEffect(() => {
    if (previousPortal.current === portal) return;
    previousPortal.current = portal;
    setPaper(null);
    paperRef.current = null;
    const next=initial();
    formRef.current = next;
    setForm(next);
    setRetryFiles({});
    setQueuedFiles({});
    setNotice('');
    setError('');
  }, [portal]);

  // The displayed values are IST local wall-clock values. Keep a live MCQ deadline
  // deterministic whenever an administrator selects a start time and duration.
  useEffect(() => {
    if (!form.scheduledStartAt) return;
    const duration = Number(form.durationMinutes);
    if (!Number.isFinite(duration) || duration <= 0) return;
    const deadline = toIstInput(new Date(new Date(`${form.scheduledStartAt}:00+05:30`).getTime() + duration * 60_000));
    if (form.submissionDeadlineAt !== deadline) setForm((old: any) => ({ ...old, submissionDeadlineAt: deadline }));
  }, [portal, form.examinationMode, form.scheduledStartAt, form.durationMinutes, form.submissionDeadlineAt]);
  useEffect(() => {
    if (!['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(form.examinationMode) || !form.questions.length) return;
    const total = form.questions.reduce((sum: number, question: any) => sum + Number(question.maximumMarks || 0), 0);
    if (Number(form.maximumMarks) !== total) setForm((old: any) => ({ ...old, maximumMarks: total }));
  }, [form.examinationMode, form.questions, form.maximumMarks]);

  const updateForm = (updater: (current: any) => any) => setForm((current: any) => {
    const next = updater(current);
    formRef.current = next;
    return next;
  });
  const set = (key: string, value: any) => {
    setFieldErrors((old) => { const { [key]: _ignored, ...rest } = old; return rest; });
    updateForm((old) => ({ ...old, [key]: value }));
  };
  const setSubject = (subjectId: string) => updateForm((old) => ({ ...old, subjectId, chapter: '' }));
  const available = (kind: AssetKind) => kind === 'QUESTION_PAPER'
    ? paper?.questionPaperAvailable
    : kind === 'ANSWER_KEY' ? paper?.answerKeyAvailable : paper?.markingSchemeAvailable;
  const mcqMode = ['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(form.examinationMode);
  const mcqQuestions = Array.isArray(form.questions) ? form.questions : [];
  const selectedChapters = useMemo(() => chapters.filter((chapter: any) => chapter.subjectId === form.subjectId
    && (!academicSession || chapter.session === academicSession) && chapter.status === 'PUBLISHED'), [chapters, form.subjectId, academicSession]);
  const eligibleBankQuestions = useMemo(() => bank.filter((question: any) => question.subjectId === form.subjectId
    && question.kind === 'MCQ' && !question.archived).slice(0, 100), [bank, form.subjectId]);
  const mcqNumbersValid = mcqQuestions.length > 0
    && new Set(mcqQuestions.map((question: any) => String(question.questionNumber))).size === mcqQuestions.length
    && mcqQuestions.every((question: any, index: number) => Number(question.questionNumber) === index + 1);
  const mcqContentComplete = mcqQuestions.length > 0 && mcqQuestions.every((question: any) => Boolean(String(question.title || '').trim())
    && ['optionA', 'optionB', 'optionC', 'optionD'].every((key) => Boolean(String(question[key] || '').trim())));
  const manualAnswerKeyComplete = mcqQuestions.length > 0
    && mcqQuestions.every((question: any) => ['A', 'B', 'C', 'D'].includes(String(question.correctOption || '').toUpperCase()));
  const manualAnswerKeyAllowed = portal === 'up-board-class-10';
  const answerKeyRequirementValid = manualAnswerKeyComplete && (manualAnswerKeyAllowed || Boolean(paper?.answerKeyAvailable));
  const mcqMarksTotal = mcqQuestions.reduce((sum: number, question: any) => sum + Number(question.maximumMarks || 0), 0);
  const mcqMarksValid = mcqQuestions.length > 0 && mcqQuestions.every((question: any) => Number(question.maximumMarks) > 0)
    && Math.abs(mcqMarksTotal - Number(form.maximumMarks)) < 0.001;
  const mcqScheduleConfigured = Boolean(form.scheduledStartAt || form.submissionDeadlineAt);
  const mcqScheduleValid = !mcqMode || !mcqScheduleConfigured || (() => {
    if (!form.scheduledStartAt || !form.submissionDeadlineAt || !Number.isFinite(Number(form.durationMinutes)) || Number(form.durationMinutes) <= 0) return false;
    const start = fromIstInput(form.scheduledStartAt);
    const deadline = fromIstInput(form.submissionDeadlineAt);
    return Boolean(start && deadline) && new Date(deadline as string).getTime() === new Date(start as string).getTime() + Number(form.durationMinutes) * 60_000;
  })();
  const mcqContentReady = !mcqMode || (mcqNumbersValid && mcqContentComplete && answerKeyRequirementValid && mcqMarksValid);
  const mcqReady = mcqContentReady && mcqScheduleValid;
  const publishBlocked = mcqMode && (!mcqContentReady || (section===8 && !mcqScheduleConfigured) || !mcqScheduleValid);

  const applyPersistedPaper = (next: any, preserveLocalQuestions = true) => {
    const merged = { ...(paperRef.current || {}), ...next, questions: Array.isArray(next.questions) ? next.questions : (preserveLocalQuestions ? paperRef.current?.questions || [] : []) };
    paperRef.current = merged;
    setPaper(merged);
    return merged;
  };
  const select = (next: any, preserveQueuedFiles = false) => {
    paperRef.current = next;
    setPaper(next);
    localStorage.setItem(`board-admin-selected-paper:${portal}`, next.id);
    setForm({
      ...blank(next.subjectId), ...next,
      subjectName: next.subject?.name || next.subjectName || '',
      scheduledStartAt: toIstInput(next.scheduledStartAt),
      submissionDeadlineAt: toIstInput(next.submissionDeadlineAt),
      registrationOpenAt: toIstInput(next.registrationOpenAt),
      registrationCloseAt: toIstInput(next.registrationCloseAt),answerKeyReleaseAt:toIstInput(next.answerKeyReleaseAt),
      instructions: (next.instructions || []).join('\n'), questions: next.questions || [],
    });
    setRetryFiles({});
    if (!preserveQueuedFiles) setQueuedFiles({});
    setNotice('');
    setError('');
  };

  const create = () => {
    setPaper(null);
    paperRef.current = null;
    localStorage.removeItem(`board-admin-selected-paper:${portal}`);
    const next=initial();
    formRef.current = next;
    setForm(next);
    setRetryFiles({});
    setQueuedFiles({});
    setNotice('');
    setError('');
  };
  const createScienceMcq = () => {
    if (!science && subjects.length) {
      setError('Science subject (code 931) is not available. Add or enable Science in the Subjects tab first.');
      return;
    }
    const existing = papers.find((item) => item.paperCode === 'UP-SCI-CH04-MCQ-01');
    if (existing) {
      select(existing);
      setNotice(`Existing Science MCQ draft selected: ${existing.paperCode}.`);
      return;
    }
    setPaper(null);
    paperRef.current = null;
    localStorage.removeItem(`board-admin-selected-paper:${portal}`);
    const template = { ...blank(science?.id || '', false), subjectName: science?.name || 'Science', title: 'Carbon and Its Compounds — MCQ Test', paperCode: 'UP-SCI-CH04-MCQ-01', paperType: 'SCHEDULED', examinationMode: 'ONLINE_MCQ', chapter: 'Carbon and Its Compounds', maximumMarks: 50, durationMinutes: 60, readingTimeMinutes: 0, finalUploadWindowSeconds: 120 };
    formRef.current = template; setForm(template);
    setRetryFiles({}); setQueuedFiles({}); setNotice('Science MCQ details prepared. Upload a source PDF or add reviewed questions; no placeholder questions or answers were created.'); setError('');
  };
  useEffect(() => {
    if (paper || !papers.length) return;
    const savedId = localStorage.getItem(`board-admin-selected-paper:${portal}`);
    const savedPaper = papers.find((item) => item.id === savedId);
    if (savedPaper) select(savedPaper);
  }, [papers, portal, paper]);

  const payload = (status: string, values = form) => ({
    ...values,
    status,
    instructions: values.instructions.split('\n').map((value: string) => value.trim()).filter(Boolean),
    scheduledStartAt: fromIstInput(values.scheduledStartAt),
    submissionDeadlineAt: fromIstInput(values.submissionDeadlineAt),
    registrationOpenAt: fromIstInput(values.registrationOpenAt),
    registrationCloseAt: fromIstInput(values.registrationCloseAt),answerKeyReleaseAt:fromIstInput(values.answerKeyReleaseAt),
    registrationRequired: Boolean(values.registrationRequired),
    maximumMarks: Number(values.maximumMarks), durationMinutes: Number(values.durationMinutes),
    readingTimeMinutes: Number(values.readingTimeMinutes), finalUploadWindowSeconds: Number(values.finalUploadWindowSeconds), uploadGraceMinutes:Number(values.uploadGraceMinutes||0),
    examinationYear: Number(values.examinationYear), passPercentage: Number(values.passPercentage), negativeMarks: Number(values.negativeMarks || 0),
    questions: (values.questions || []).map((question: any, index: number) => ({ ...question, questionNumber: String(question.questionNumber || index + 1), maximumMarks: Number(question.maximumMarks || 1), correctOption: String(question.correctOption || '').toUpperCase() })),
  });

  const ensureDraftForUpload = async () => {
    if (paperRef.current?.id) {
      // A PDF selection may happen immediately after an admin edits the form.
      // Persist those edits before starting the upload so the server-side draft
      // is the same paper the administrator is looking at.
      if (paperRef.current.status === 'DRAFT') {
        const updated = await api.updateBoardPaper(portal, paperRef.current.id, payload('DRAFT', formRef.current));
        if (!updated?.paper?.id) throw new Error('The server did not confirm the draft update. The PDF remains selected; retry safely.');
        return applyPersistedPaper(updated.paper, false);
      }
      return paperRef.current;
    }
    if (draftPromise.current) return draftPromise.current;
    const task = (async () => {
      let values = formRef.current;
      const missing: Record<string, string> = {};
      if (!values.subjectId) missing.subjectId = 'Select a board subject.';
      if (!String(values.title || '').trim()) missing.title = 'Enter an examination title.';
      if (!Number.isFinite(Number(values.maximumMarks)) || Number(values.maximumMarks) <= 0) missing.maximumMarks = 'Enter maximum marks.';
      if (!Number.isInteger(Number(values.durationMinutes)) || Number(values.durationMinutes) <= 0) missing.durationMinutes = 'Enter duration in minutes.';
      if (Object.keys(missing).length) {
        setFieldErrors(missing);
        throw new Error('Complete the highlighted examination details. Your selected PDF is retained and will upload automatically after correction.');
      }
      const created = await api.createBoardPaper(portal, payload('DRAFT', values));
      if (!created?.paper?.id) throw new Error('The server did not confirm the draft. The PDF remains selected; retry safely.');
      const persisted = applyPersistedPaper(created.paper);
      localStorage.setItem(`board-admin-selected-paper:${portal}`, persisted.id);
      void onReload().catch(() => undefined);
      return persisted;
    })();
    draftPromise.current = task;
    try { return await task; } finally { draftPromise.current = null; }
  };

  const save = async (status = 'DRAFT') => {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      let values = form;
      if (!values.subjectId) throw new Error('Select an enabled subject before saving.');
      if (!String(values.title || '').trim()) throw new Error('Enter the paper title before saving.');
      if (status === 'PUBLISHED' && !['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(form.examinationMode) && !paper?.questionPaperAvailable) throw new Error('Upload the verified Question Paper PDF before publishing.');
      if (status === 'PUBLISHED' && mcqMode && !mcqContentReady) throw new Error(`Complete the MCQ questions, four options, reviewed A–D answers and question marks before publication.${manualAnswerKeyAllowed ? ' The private Answer Key PDF is optional for this UP Board paper.' : ' Upload and verify the private Answer Key PDF for this board.'}`);
      if (status === 'PUBLISHED' && mcqMode && ((section===8 && !mcqScheduleConfigured) || !mcqScheduleValid)) throw new Error('Publish & Schedule requires a valid IST start time and an automatic deadline equal to the configured duration. Save a draft and use Launch Now to start immediately without a future schedule.');
      if (status === 'PUBLISHED' && ['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(form.examinationMode)) {
        const incomplete = form.questions.filter((question: any) => !String(question.title || '').trim() || ['optionA', 'optionB', 'optionC', 'optionD'].some((key) => !String(question[key] || '').trim())).map((question: any) => question.questionNumber);
        if (incomplete.length) throw new Error(`Complete question text and options for questions: ${incomplete.slice(0, 12).join(', ')}${incomplete.length > 12 ? '…' : ''}.`);
      }
      if (status === 'PUBLISHED' && !confirm('Publish this paper? A scheduled paper stays inaccessible until its IST start time.')) return;
      let result = paper
        ? await api.updateBoardPaper(portal, paper.id, payload(status, values))
        : await api.createBoardPaper(portal, payload('DRAFT', values));
      if (!result?.paper?.id) throw new Error('Draft was not confirmed by the server. Please retry before uploading PDFs.');
      // Creation is intentionally draft-only. If an administrator requested
      // publication, make a separate confirmed state transition and never
      // claim success until the persisted response says PUBLISHED.
      if (!paper && status === 'PUBLISHED') result = await api.updateBoardPaper(portal, result.paper.id, payload('PUBLISHED', values));
      if (status === 'PUBLISHED' && result.paper.status !== 'PUBLISHED') throw new Error('The server saved a draft but did not publish the examination. Review the validation message and retry.');
      const pendingUploads = { ...queuedFiles };
      select(result.paper, true);
      await onReload();
      if (status === 'DRAFT' && Object.keys(pendingUploads).length) {
        let uploadPaper = result.paper;
        let allUploadsSucceeded = true;
        for (const [kind, file] of Object.entries(pendingUploads) as [AssetKind, File][]) {
          const outcome = await upload(kind, file, uploadPaper);
          allUploadsSucceeded = allUploadsSucceeded && outcome.success;
          if (outcome.paper) uploadPaper = outcome.paper;
          // Structured MCQ extraction is local/admin-side and must not be
          // blocked by optional private storage being unavailable. The PDF is
          // still reported as an upload failure and can be retried separately.
          if (!outcome.success && !outcome.extractionCompleted && kind === 'QUESTION_PAPER') await importQuestionsFromPdf(file, uploadPaper);
          if (!outcome.success && !outcome.extractionCompleted && kind === 'ANSWER_KEY') await importAnswersFromPdf(file, uploadPaper);
        }
        setNotice(allUploadsSucceeded
          ? `Draft saved: ${result.paper.paperCode} · ID ${result.paper.id}. Selected PDFs were uploaded and verified.`
          : `Draft saved: ${result.paper.paperCode} · ID ${result.paper.id}. Retry any PDF that could not be uploaded.`);
      } else {
        setNotice(result.paper.status === 'PUBLISHED' ? `Paper ${result.paper.paperCode} published successfully.` : `Draft saved: ${result.paper.paperCode} · ID ${result.paper.id}. Private PDF uploads are now enabled.`);
      }
    } catch (cause: any) {
      setError(cause.message || 'Unable to save the paper.');
    } finally {
      setBusy(false);
      saveInFlight.current = false;
    }
  };

  const validatePdf = async (file: File) => {
    if ((file.type && file.type !== 'application/pdf') || !file.name.toLowerCase().endsWith('.pdf') || file.size > 15 * 1024 * 1024) {
      throw new Error('Choose a PDF file no larger than 15 MB.');
    }
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (String.fromCharCode(...signature) !== '%PDF') throw new Error('The file does not have a valid PDF signature.');
  };

  const upload = async (kind: AssetKind, file?: File, targetPaper = paperRef.current): Promise<{ success: boolean; paper?: any; extractionFailed?: boolean; extractionCompleted?: boolean }> => {
    if (!file || !targetPaper) return { success: false };
    if (uploadPromises.current[kind]) return uploadPromises.current[kind]!;
    let extractionFailed = false;
    let extractionCompleted = false;
    const task = (async () => {
      try {
        setRetryFiles((old) => ({ ...old, [kind]: file }));
        setUploadState((old) => ({ ...old, [kind]: 'Validating PDF signature…' }));
        setUploadErrors((old) => { const { [kind]: _previous, ...rest } = old; return rest; });
        await validatePdf(file);
        setProgress((old) => { const { [kind]: _failed, ...rest } = old; return rest; });
        setError('');
        // Parse the administrator's local file before contacting private
        // storage. A slow/misconfigured Cloudinary service must not prevent the
        // number-wise MCQ editor from being populated immediately.
        if (kind === 'QUESTION_PAPER') { setUploadState((old) => ({ ...old, [kind]: 'Extracting text for review…' })); extractionCompleted = await importQuestionsFromPdf(file, targetPaper); extractionFailed = !extractionCompleted; }
        setUploadState((old) => ({ ...old, [kind]: 'Uploading private PDF…' }));
        const complete = await api.uploadBoardPaperAsset(portal, targetPaper.id, kind, file, (percent) => setProgress((old) => ({ ...old, [kind]: percent })));
        const savedPaper = applyPersistedPaper({ ...targetPaper, ...complete.paper });
        setQueuedFiles((old) => { const { [kind]: _uploaded, ...rest } = old; return rest; });
        setUploadState((old) => ({ ...old, [kind]: 'Storage verified' }));
        if (kind === 'ANSWER_KEY') { setUploadState((old) => ({ ...old, [kind]: 'Mapping answers by question number…' })); extractionCompleted = await importAnswersFromPdf(file, savedPaper); extractionFailed = !extractionCompleted; }
        setProgress((old) => ({ ...old, [kind]: 100 }));
        setUploadState((old) => ({ ...old, [kind]: extractionFailed ? 'Review required' : 'Ready' }));
        setUploadErrors((old) => { const { [kind]: _completed, ...rest } = old; return rest; });
        setNotice(extractionFailed
          ? `${assetLabels[kind]} uploaded and verified, but text extraction needs manual review. The PDF remains available and the editable fields were preserved.`
          : `${assetLabels[kind]} uploaded and verified.`);
        void onReload().catch(() => undefined);
        return { success: true, paper: savedPaper, extractionFailed };
      } catch (cause: any) {
        setProgress((old) => ({ ...old, [kind]: 0 }));
        const message = cause.message || 'Upload failed. Retry the selected file.';
        setUploadState((old) => ({ ...old, [kind]: `Failed: ${message}` }));
        setUploadErrors((old) => ({ ...old, [kind]: message }));
        // Online MCQ exams can run from the structured questions alone. If
        // extraction succeeded but optional private storage is unavailable,
        // do not trap the administrator in an endless Retry state.
        if (extractionCompleted && kind === 'QUESTION_PAPER' && formRef.current.examinationMode === 'ONLINE_MCQ') {
          setRetryFiles((old) => { const { [kind]: _retry, ...rest } = old; return rest; });
          setQueuedFiles((old) => { const { [kind]: _queued, ...rest } = old; return rest; });
          setProgress((old) => { const { [kind]: _failed, ...rest } = old; return rest; });
          setError('');
          setNotice(`Questions extracted successfully. Optional private PDF storage is unavailable: ${message} You can continue configuring this online MCQ exam.`);
        } else setError(message);
        return { success: false, extractionFailed, extractionCompleted };
      }
    })();
    uploadPromises.current[kind] = task;
    try { return await task; } finally { delete uploadPromises.current[kind]; }
  };

  const chooseFile = async (kind: AssetKind, file?: File) => {
    if (!file) return;
    try { await validatePdf(file); } catch (cause: any) { setError(cause.message); return; }
    setQueuedFiles((old) => ({ ...old, [kind]: file }));
    setUploadState((old) => ({ ...old, [kind]: 'File selected' }));
    setError('');
    try {
      // Answers are mapped only after a question-paper workflow has settled.
      if (kind === 'ANSWER_KEY' && uploadPromises.current.QUESTION_PAPER) await uploadPromises.current.QUESTION_PAPER;
      const target = await ensureDraftForUpload();
      const outcome = await upload(kind, file, target);
      if (!outcome.success && !outcome.extractionCompleted && kind === 'QUESTION_PAPER') await importQuestionsFromPdf(file, target);
      if (!outcome.success && !outcome.extractionCompleted && kind === 'ANSWER_KEY') await importAnswersFromPdf(file, target);
    } catch (cause: any) {
      setError(cause.message || 'PDF is selected. Complete the highlighted fields or retry the upload.');
    }
  };

  // A PDF selected while details are incomplete remains in queuedFiles. As
  // soon as the administrator corrects the highlighted fields, finish the
  // same draft/upload flow automatically without another Save Draft click.
  const queuedDetailsReady = Boolean(
    formRef.current.subjectId
      && String(formRef.current.title || '').trim()
      && Number(formRef.current.maximumMarks) > 0
      && Number(formRef.current.durationMinutes) > 0,
  );
  useEffect(() => {
    if (!queuedDetailsReady || !Object.keys(queuedFiles).length || busy) return;
    const files = { ...queuedFiles };
    void (async () => {
      if (files.QUESTION_PAPER) await chooseFile('QUESTION_PAPER', files.QUESTION_PAPER);
      if (files.ANSWER_KEY) await chooseFile('ANSWER_KEY', files.ANSWER_KEY);
      if (files.MARKING_SCHEME) await chooseFile('MARKING_SCHEME', files.MARKING_SCHEME);
    })();
  }, [queuedDetailsReady, queuedFiles.QUESTION_PAPER, queuedFiles.ANSWER_KEY, queuedFiles.MARKING_SCHEME, busy]);

  const preview = async (kind: AssetKind) => {
    try {
      const response = await api.getBoardPaperAssetUrl(portal, paper.id, kind);
      window.open(response.url, '_blank', 'noopener,noreferrer');
    } catch (cause: any) {
      setError(cause.message || 'Unable to open the private PDF preview.');
    }
  };
  const paperPayload = (item: any, status: string) => ({
    ...item,
    status,
    instructions: Array.isArray(item.instructions) ? item.instructions : [],
    scheduledStartAt: item.scheduledStartAt || null,
    submissionDeadlineAt: item.submissionDeadlineAt || null,
    registrationOpenAt: item.registrationOpenAt || null,
    registrationCloseAt: item.registrationCloseAt || null,answerKeyReleaseAt:item.answerKeyReleaseAt||null,
    registrationRequired: item.registrationRequired !== false,
    questions: item.questions || [],
  });
  const publishExisting = async (item: any) => {
    if (!confirm(`Publish ${item.title}? Students will see it only according to its schedule.`)) return;
    setBusy(true); setError('');
    try { const result = await api.updateBoardPaper(portal, item.id, paperPayload(item, 'PUBLISHED')); if (result?.paper?.status !== 'PUBLISHED') throw new Error('The server saved the paper but did not confirm PUBLISHED status.'); select(result.paper); await onReload(); setNotice(`${item.paperCode} published and synchronized to the student dashboard.`); }
    catch (cause: any) { setError(cause.message || 'Unable to publish this paper.'); }
    finally { setBusy(false); }
  };
  const launchExisting = async (item: any) => {
    if (!confirm(`Go Live Now for ${item.title}? The server will start the configured duration immediately.`)) return;
    setBusy(true); setError('');
    try { const result = await api.launchBoardPaperNow(portal, item.id); if (result?.paper?.status !== 'PUBLISHED') throw new Error('The server did not confirm PUBLISHED status for this launch.'); select(result.paper); await onReload(); setNotice('Examination is LIVE NOW. New eligible students can join immediately.'); }
    catch (cause: any) { setError(cause.message || 'Unable to launch examination.'); }
    finally { setBusy(false); }
  };
  const stopExisting = async (item: any) => {
    if (!confirm(`Stop new entries for ${item.title}? Existing attempts will continue until their deadlines.`)) return;
    setBusy(true); setError('');
    try { const result = await api.stopBoardPaperLive(portal, item.id); select(result.paper); await onReload(); setNotice('New entries are closed. Existing attempts and submitted answer sheets are preserved.'); }
    catch (cause: any) { setError(cause.message || 'Unable to stop live entry.'); }
    finally { setBusy(false); }
  };
  const changePublication = async (item: any, status: 'DRAFT' | 'ARCHIVED') => {
    if (!confirm(`${status === 'ARCHIVED' ? 'Archive' : 'Unpublish'} ${item.title}?`)) return;
    setBusy(true); setError('');
    try { const result = await api.updateBoardPaper(portal, item.id, paperPayload(item, status)); if (result?.paper?.status !== status) throw new Error(`The server did not confirm ${status} status.`); select(result.paper); await onReload(); setNotice(`${item.paperCode} is now ${status}.`); }
    catch (cause: any) { setError(cause.message || `Unable to change ${item.paperCode}.`); }
    finally { setBusy(false); }
  };
  const duplicateExisting = async (item: any) => {
    try { setBusy(true); const result = await api.duplicateBoardPaper(portal, item.id, `${item.title} (Copy)`); select(result.paper); await onReload(); setNotice('Private draft copy created. Review it before publishing.'); }
    catch (cause: any) { setError(cause.message || 'Unable to duplicate question paper.'); } finally { setBusy(false); }
  };
  const deleteExisting = async (item: any) => {
    if (!confirm(`Delete ${item.title}? This only works before attempts or scheduled copies exist.`)) return;
    try { setBusy(true); await api.deleteBoardPaper(portal, item.id); if (paper?.id === item.id) create(); await onReload(); setNotice('Question paper deleted.'); }
    catch (cause: any) { setError(cause.message || 'Unable to delete question paper.'); } finally { setBusy(false); }
  };
  const openQuestions = (item: any) => { select(item); window.setTimeout(() => document.querySelector('[data-board-questions]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0); };
  const previewExisting = async (item: any) => { try { const response = await api.getBoardPaperAssetUrl(portal, item.id, 'QUESTION_PAPER'); window.open(response.url, '_blank', 'noopener,noreferrer'); } catch (cause: any) { setError(cause.message || 'Unable to preview this question paper.'); } };
  const openCopyChecking = (item: any) => { const match = submissions.find((submission: any) => submission.paper?.id === item.id); if (match) onOpenSubmission(match.id); else setNotice(`No submitted answer sheet is available yet for ${item.paperCode}.`); };

  const importQuestionsFromPdf = async (localFile?: File, targetPaper = paperRef.current): Promise<boolean> => {
    if (!localFile && !targetPaper?.questionPaperAvailable) { setError('Upload and verify the Question Paper PDF first.'); return false; }
    if (!targetPaper?.id) return false;
    const key = `questions:${targetPaper.id}:${localFile?.name || 'stored'}`;
    if (extracting.current.has(key)) return false;
    if (!localFile && formRef.current.questions.length && !confirm('Merge text extracted from the uploaded PDF? Reviewed answers will be preserved.')) return false;
    extracting.current.add(key);
    setBusy(true); setError('');
    try {
      const result = localFile
        ? await api.extractBoardPaperQuestionsFromFile(portal, targetPaper.id, localFile, (percent) => setProgress((old) => ({ ...old, QUESTION_PAPER: percent })))
        : await api.importBoardPaperQuestionsFromPdf(portal, targetPaper.id);
      if (!result.questions?.length) throw new Error(result.warning || 'No numbered questions were detected in this PDF. This may be a scanned document; use an OCR/text PDF or enter the questions manually.');
      let imported: any[] = [];
      // Re-importing a question PDF must never erase already reviewed answers.
      // Update the ref and state together so a queued Answer Key upload can be
      // mapped immediately after question extraction, without a stale render.
      const reviewedByNumber = new Map<string, any>((formRef.current.questions || []).map((question: any) => [String(question.questionNumber), question] as [string, any]));
      imported = result.questions.map((question: any) => {
        const reviewed = reviewedByNumber.get(String(question.questionNumber));
        return reviewed?.correctOption ? { ...question, correctOption: reviewed.correctOption, markingGuidance: reviewed.markingGuidance || question.markingGuidance } : question;
      });
      const nextForm = { ...formRef.current, questions: imported };
      formRef.current = nextForm;
      setForm(nextForm);
      const optionCount = imported.reduce((total: number, question: any) => total + ['optionA', 'optionB', 'optionC', 'optionD'].filter((field) => Boolean(question[field])).length, 0);
      const reviewCount = imported.filter((question: any) => !question.title || ['optionA', 'optionB', 'optionC', 'optionD'].some((field) => !question[field])).length;
      setNotice(`Extracted ${imported.length} question(s) and ${optionCount} option(s). ${reviewCount ? `${reviewCount} question(s) require review.` : 'Review and save the imported questions.'}`);
      if (targetPaper.answerKeyAvailable) await importAnswersFromPdf(undefined, targetPaper);
      return true;
    } catch (cause: any) { setError(cause.message || 'Question extraction failed.'); return false; } finally { extracting.current.delete(key); setBusy(false); }
  };
  const importAnswersFromPdf = async (localFile?: File, targetPaper = paperRef.current): Promise<boolean> => {
    if (!localFile && !targetPaper?.answerKeyAvailable) { setError('Upload and verify the private Answer Key PDF first.'); return false; }
    if (!targetPaper?.id) return false;
    const key = `answers:${targetPaper.id}:${localFile?.name || 'stored'}`;
    if (extracting.current.has(key)) return false;
    extracting.current.add(key);
    setBusy(true); setError('');
    try {
      const result = localFile
        ? await api.extractBoardAnswerKeyFromFile(portal, targetPaper.id, localFile, (percent) => setProgress((old) => ({ ...old, ANSWER_KEY: percent })))
        : await api.extractBoardAnswerKey(portal, targetPaper.id);
      const byNumber = new Map((result.answers || []).map((answer: any) => [String(answer.questionNumber), answer.correctOption]));
      const currentQuestions = formRef.current.questions || [];
      const conflicts = currentQuestions.filter((question: any) => question.correctOption && byNumber.has(String(question.questionNumber)) && question.correctOption !== byNumber.get(String(question.questionNumber))).map((question: any) => question.questionNumber);
      updateForm((old: any) => ({ ...old, questions: old.questions.map((question: any) => {
        const extracted = byNumber.get(String(question.questionNumber));
        // A reviewer-selected answer is authoritative. Never silently replace
        // it with an OCR/PDF guess; surface the conflict for explicit review.
        return extracted && !question.correctOption ? { ...question, correctOption: extracted } : question;
      }) }));
      const questionNumbers = new Set(currentQuestions.map((question: any) => String(question.questionNumber)));
      const mapped = (result.answers || []).filter((answer: any) => questionNumbers.has(String(answer.questionNumber)) && !currentQuestions.find((question: any) => String(question.questionNumber) === String(answer.questionNumber))?.correctOption).length;
      const missing = currentQuestions.filter((question: any) => !byNumber.has(String(question.questionNumber))).map((question: any) => question.questionNumber);
      setNotice(`Answer key extracted: ${result.statistics?.answersExtracted || 0} · mapped to unanswered questions: ${mapped} · missing: ${missing.length} · conflicts preserved: ${conflicts.length} · duplicates/invalid: ${(result.warnings || []).length}. Review mappings, then Save All Questions.`);
      return true;
    } catch (cause: any) { setError(cause.message || 'Answer-key extraction failed.'); return false; } finally { extracting.current.delete(key); setBusy(false); }
  };
  useEffect(() => {
    if (!paper?.questionPaperAvailable || !mcqMode) return;
    const hasStructuredContent = form.questions.some((question: any) => String(question.title || '').trim()
      || ['optionA', 'optionB', 'optionC', 'optionD'].some((key) => String(question[key] || '').trim()));
    if (hasStructuredContent || busy) return;
    void importQuestionsFromPdf(undefined, paper);
  }, [paper?.id, paper?.questionPaperAvailable, mcqMode]);
  const updateQuestion = (index: number, key: string, value: any) => set('questions', form.questions.map((question: any, row: number) => row === index ? { ...question, [key]: value } : question));
  const addQuestion = () => set('questions', [...form.questions, { questionNumber: String(form.questions.length + 1), title: '', optionA: '', optionB: '', optionC: '', optionD: '', maximumMarks: 1, correctOption: '', markingGuidance: '' }]);
  const deleteQuestion = (index: number) => set('questions', form.questions.filter((_: any, row: number) => row !== index).map((question: any, row: number) => ({ ...question, questionNumber: String(row + 1) })));
  const duplicateQuestion = (index: number) => set('questions', [...form.questions.slice(0, index + 1), { ...form.questions[index], questionNumber: String(index + 2) }, ...form.questions.slice(index + 1)].map((question: any, row: number) => ({ ...question, questionNumber: String(row + 1) })));
  const moveQuestion = (index: number, direction: -1 | 1) => { const target = index + direction; if (target < 0 || target >= form.questions.length) return; const next = [...form.questions]; [next[index], next[target]] = [next[target], next[index]]; set('questions', next.map((question: any, row: number) => ({ ...question, questionNumber: String(row + 1) }))); };
  const previewQuestions = () => {
    const body = form.questions.map((question: any, index: number) => `<article><h3>${index + 1}. ${String(question.title || '').replace(/[<>]/g, '')}</h3><p>A. ${String(question.optionA || '').replace(/[<>]/g, '')}</p><p>B. ${String(question.optionB || '').replace(/[<>]/g, '')}</p><p>C. ${String(question.optionC || '').replace(/[<>]/g, '')}</p><p>D. ${String(question.optionD || '').replace(/[<>]/g, '')}</p></article>`).join('');
    const previewWindow = window.open('', '_blank');
    if (previewWindow) { previewWindow.document.write(`<title>${form.title || 'Question paper preview'}</title><style>body{font-family:Arial;max-width:900px;margin:32px auto}article{border-bottom:1px solid #ddd;padding:12px 0}</style><h1>${form.title || 'Question paper preview'}</h1>${body}`); previewWindow.document.close(); }
  };

  const basicFields = [
    ['title', 'Examination title'], ['examinationYear', 'Examination year'], ['maximumMarks', 'Maximum marks'], ['durationMinutes', 'Duration (minutes)'],
  ];
  const uploadOpensAt = form.submissionDeadlineAt
    ? toIstInput(new Date(new Date(`${form.submissionDeadlineAt}:00+05:30`).getTime() - Number(form.finalUploadWindowSeconds || 0) * 1_000))
    : '';

  const importButton = <div className="flex flex-wrap justify-end gap-2">{paper?.questionPaperAvailable && <button type="button" onClick={() => void importQuestionsFromPdf()} disabled={busy} className="rounded bg-indigo-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Extract questions from uploaded PDF</button>}{paper?.answerKeyAvailable && <button type="button" onClick={() => void importAnswersFromPdf()} disabled={busy} className="rounded bg-violet-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Extract answers from uploaded PDF</button>}</div>;
  if (monitoringPaper) return <UpBoardLiveMonitoring paper={monitoringPaper} portal={portal} onBack={() => setMonitoringPaper(null)} />;
  if (portal === 'up-board-class-10' && managementSection === 'weekly') return <UpBoardWeeklyManager papers={papers} onBack={() => setManagementSection('papers')} onReload={onReload} />;
  return <div className="space-y-5">
    {section===8&&portal === 'up-board-class-10' && <nav className="flex flex-wrap gap-2 rounded-xl bg-white p-2 ring-1 ring-slate-200"><button onClick={() => setManagementSection('papers')} className="rounded-lg bg-[#111B35] px-3 py-2 text-sm font-bold text-white">Question Paper Bank</button><button onClick={() => setManagementSection('weekly')} className="rounded-lg px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100">Weekly Test Management</button></nav>}
    {loadError && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"><span>{loadError}</span>{loadErrors && <span className="ml-2 text-xs">{Object.entries(loadErrors).map(([name, message]) => `${name}: ${message}`).join(' · ')}</span>}{onRetry && <button type="button" onClick={() => void onRetry()} className="ml-3 rounded border border-red-300 bg-white px-3 py-1 font-bold">Retry subjects and papers</button>}</div>}
    {isLoading && <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">Loading examination data… available records remain usable while the dashboard refreshes.</div>}
    {!subjects.length && !loadError && !isLoading && <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">No subjects are available yet. Create one or retry before creating a paper.</div>}
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">{boardLabel}</p><h2 className="text-2xl font-bold text-slate-900">Examination Management</h2></div>
      <div className="flex flex-wrap gap-2"><button onClick={create} className="rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-bold text-white">+ Create New Examination</button>{paper && <button onClick={() => duplicateExisting(paper)} disabled={busy} className="rounded-lg border px-4 py-2.5 text-sm font-bold disabled:opacity-50">Duplicate</button>}{paper && <button onClick={() => deleteExisting(paper)} disabled={busy} className="rounded-lg border border-red-200 px-4 py-2.5 text-sm font-bold text-red-700 disabled:opacity-50">Delete</button>}</div>
    </header>
    {paper && <div className="flex justify-end"><button type="button" onClick={() => setMonitoringPaper(paper)} className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white">Live Student Monitoring</button></div>}
    {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
    {mcqMode && <div className={`rounded-lg border px-4 py-3 text-sm ${mcqReady ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
      <b>{mcqReady && manualAnswerKeyAllowed ? 'Manual answer key saved. Answer Key PDF is optional.' : 'MCQ publication readiness'}</b>
      <span className="ml-2">Questions {mcqQuestions.length} · options {mcqQuestions.filter((question: any) => ['optionA', 'optionB', 'optionC', 'optionD'].every((key) => String(question[key] || '').trim())).length}/{mcqQuestions.length} · answers {mcqQuestions.filter((question: any) => ['A', 'B', 'C', 'D'].includes(String(question.correctOption || '').toUpperCase())).length}/{mcqQuestions.length} · marks {mcqMarksTotal}/{Number(form.maximumMarks || 0)} · schedule {mcqScheduleConfigured ? (mcqScheduleValid ? 'valid' : 'invalid') : 'not set (Launch Now available)'}</span>
      {!mcqContentReady && <p className="mt-1">Complete every question, all four options, marks, and correct answers before publishing.</p>}
      {section===8 && mcqContentReady && !mcqScheduleConfigured && <p className="mt-1">Choose a future IST start time to enable Publish &amp; Schedule, or use Launch Now after saving the draft.</p>}
      {mcqContentReady && mcqScheduleConfigured && !mcqScheduleValid && <p className="mt-1">The deadline must equal start time plus duration.</p>}
    </div>}
    {mcqMode && (paper?.questionPaperAvailable || mcqQuestions.length > 0) && <section className="rounded-xl border border-slate-200 bg-white p-4 ring-1 ring-slate-100"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wide text-emerald-700">Admin review workspace</p><h3 className="mt-1 text-lg font-bold text-slate-900">Question Paper PDF</h3><p className="mt-1 text-sm text-slate-600">Only authorized administrators can replace the PDF or edit extracted question text, options, marks, and answers.</p></div><span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">{mcqContentReady ? 'Ready for review' : 'Needs review'}</span></div><div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><div><p className="text-sm text-slate-500">Questions extracted</p><p className="text-2xl font-bold text-slate-900">{mcqQuestions.length}</p></div><div><p className="text-sm text-slate-500">Options extracted</p><p className="text-2xl font-bold text-slate-900">{mcqQuestions.reduce((count: number, question: any) => count + ['optionA', 'optionB', 'optionC', 'optionD'].filter((key) => String(question[key] || '').trim()).length, 0)}/{mcqQuestions.length * 4}</p></div><div><p className="text-sm text-slate-500">Correct answers</p><p className="text-2xl font-bold text-slate-900">{mcqQuestions.filter((question: any) => ['A', 'B', 'C', 'D'].includes(String(question.correctOption || '').toUpperCase())).length}/{mcqQuestions.length}</p></div><div><p className="text-sm text-slate-500">Maximum marks</p><p className="text-2xl font-bold text-slate-900">{form.maximumMarks}</p></div></div><div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => document.querySelector('[data-board-questions]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="rounded-lg bg-[#111B35] px-4 py-2.5 text-sm font-bold text-white">Edit Questions &amp; Options</button><label htmlFor={"QUESTION_PAPER-" + (paper?.id || "new")} className="cursor-pointer rounded-lg border border-blue-300 px-4 py-2.5 text-sm font-bold text-blue-700">Replace Question Paper PDF</label></div></section>}
    <div className="space-y-5">
      <aside className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><p className="mb-3 text-sm font-bold">Saved examinations</p>{papers.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{papers.map((item) => { const liveStatus = item.lifecycleStatus || item.status; const isLive = liveStatus === 'LIVE'; const isPublished = item.status === 'PUBLISHED'; return <article key={item.id} className={`rounded-xl border p-3 text-sm ${paper?.id === item.id ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white'}`}><button onClick={() => select(item)} className="w-full text-left"><b className="block">{item.title}</b><span className="block text-xs text-slate-500">{item.subject?.name} · {item.paperCode}</span><span className="mt-1 block text-xs">{item.totalQuestions || item.questions?.length || 0} questions · {item.maximumMarks} marks · {item.durationMinutes} min · {item.examinationMode}</span><span className="mt-1 block text-xs font-bold">{liveStatus} · {item.registeredStudentsCount ?? item._count?.registrations ?? 0} registered · {item.participatingStudentsCount || 0} attempting · {item.submittedAnswerSheetsCount || 0} submitted</span></button><div className="mt-3 flex flex-wrap gap-1.5"><button type="button" onClick={() => select(item)} className="rounded border px-2 py-1 text-[11px] font-bold">Edit Test</button><button type="button" onClick={() => openQuestions(item)} className="rounded border px-2 py-1 text-[11px] font-bold">Questions</button><button type="button" onClick={() => previewExisting(item)} disabled={!item.questionPaperAvailable} className="rounded border px-2 py-1 text-[11px] font-bold disabled:opacity-40">Preview</button><><button type="button" onClick={() => { select(item); setNotice('Edit the IST start, registration and duration fields, then click Publish & Schedule.'); }} className="rounded border px-2 py-1 text-[11px] font-bold">Schedule</button>{!isPublished && <button type="button" onClick={() => publishExisting(item)} disabled={busy} className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white disabled:opacity-40">Publish</button>}{isPublished && !isLive && <button type="button" onClick={() => publishExisting(item)} disabled={busy} className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white disabled:opacity-40">Publish</button>}{!isLive && <button type="button" onClick={() => launchExisting(item)} disabled={busy || item.status === 'ARCHIVED'} className="rounded bg-orange-600 px-2 py-1 text-[11px] font-bold text-white disabled:opacity-40">Go Live Now</button>}{isLive && <button type="button" onClick={() => stopExisting(item)} disabled={busy} className="rounded bg-slate-800 px-2 py-1 text-[11px] font-bold text-white disabled:opacity-40">Stop Live</button>}{isPublished && !isLive && <button type="button" onClick={() => changePublication(item, 'DRAFT')} disabled={busy} className="rounded border px-2 py-1 text-[11px] font-bold">Unpublish</button>}</><button type="button" onClick={() => openCopyChecking(item)} className="rounded border px-2 py-1 text-[11px] font-bold">Copy Checking</button><button type="button" onClick={() => setNotice(`Results for ${item.paperCode} are available after evaluation and result publication.`)} className="rounded border px-2 py-1 text-[11px] font-bold">Results</button><button type="button" onClick={() => setNotice(`Live monitoring for ${item.paperCode}: ${item.participatingStudentsCount || 0} attempting, ${item.submittedAnswerSheetsCount || 0} submitted.`)} className="rounded border px-2 py-1 text-[11px] font-bold">Live Monitoring</button>{item.status !== 'ARCHIVED' && <button type="button" onClick={() => changePublication(item, 'ARCHIVED')} className="rounded border border-amber-300 px-2 py-1 text-[11px] font-bold text-amber-800">Archive</button>}</div></article>; })}</div> : <p className="p-2 text-sm text-slate-500">No papers yet.</p>}</aside>
      <main className="min-w-0 overflow-hidden rounded-xl bg-white p-4 sm:p-6 ring-1 ring-slate-200">
        <div className="mb-5 flex items-center justify-between"><div><h3 className="text-lg font-bold">{paper ? 'Edit question paper' : 'Create question paper draft'}</h3><p className="text-sm text-slate-500">All schedule entries are saved in IST.</p></div><span className="rounded bg-slate-100 px-2 py-1 text-xs font-bold">{paper?.status || 'NEW'}</span></div>
        <nav aria-label="Examination workflow" className="mb-5 grid gap-2 sm:grid-cols-5">{['Basic details', 'Add questions', 'Settings', 'Access & schedule', 'Preview & publish'].map((label, index) => <button key={label} type="button" onClick={() => setStep(index + 1)} className={`rounded-lg border px-3 py-2 text-left text-xs font-bold ${step === index + 1 ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600'}`}>{index + 1}. {label}</button>)}</nav>
        {form.examinationMode==='ONLINE_MCQ'&&<div className="my-4"><label><input type="checkbox" checked={!!form.shuffle} onChange={e=>set('shuffle',e.target.checked)}/> Shuffle questions per student</label><details><summary>Choose from Question Bank</summary>
 {eligibleBankQuestions.map(q=><button type="button" key={q.id} className="block text-left p-2 text-blue-700" onClick={()=>set('questions',[...form.questions,{title:q.title,optionA:q.options[0],optionB:q.options[1],optionC:q.options[2],optionD:q.options[3],correctOption:q.answer,maximumMarks:q.marks,questionNumber:String(form.questions.length+1)}])}>+ {q.chapter} · {q.title}</button>)}{eligibleBankQuestions.length === 100 && <p className="p-2 text-xs text-slate-500">Showing the first 100 matching bank questions. Refine the subject/chapter in Question Bank for larger sets.</p>}</details></div>}
        <section className="rounded-xl border border-slate-200 p-4"><p className="mb-3 text-xs font-bold uppercase tracking-wide text-blue-700">1. Basic examination details</p><div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-semibold text-slate-700">Subject<div className="mt-1 flex gap-2"><select value={form.subjectId} onChange={(event) => setSubject(event.target.value)} className={`min-w-0 flex-1 rounded-lg border p-2.5 text-sm ${fieldErrors.subjectId ? 'border-red-500 bg-red-50' : 'border-slate-300'}`}><option value="">Select enabled subject</option>{subjects.filter((subject) => subject.isEnabled !== false).map((subject) => <option key={subject.id} value={subject.id}>{subject.name} · {subject.code}</option>)}</select>{onManageSubjects && <button type="button" onClick={onManageSubjects} className="shrink-0 rounded-lg border border-blue-300 px-3 text-sm font-bold text-blue-700">Add subject</button>}</div>{fieldErrors.subjectId && <span className="mt-1 block text-xs font-medium text-red-700">{fieldErrors.subjectId}</span>}</label><label className="text-sm font-semibold text-slate-700">Chapter / unit<div className="mt-1 flex gap-2"><select disabled={!form.subjectId} value={form.chapter || ''} onChange={(event) => set('chapter', event.target.value)} className="min-w-0 flex-1 rounded-lg border border-slate-300 p-2.5 text-sm disabled:bg-slate-100"><option value="">Full syllabus / no chapter</option>{selectedChapters.map((chapter: any) => <option key={chapter.id} value={chapter.title}>{chapter.position ? `${chapter.position}. ` : ''}{chapter.title}</option>)}</select>{onManageSubjects && <button type="button" onClick={onManageSubjects} className="shrink-0 rounded-lg border border-blue-300 px-3 text-sm font-bold text-blue-700">Add chapter</button>}</div>{form.subjectId && !selectedChapters.length && <span className="mt-1 block text-xs text-amber-700">No published chapters in the active academic session. Use Add chapter to create one.</span>}</label><label className="text-sm font-semibold text-slate-700">Medium<select value={form.medium} onChange={(event) => set('medium', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="HINDI">Hindi</option><option value="ENGLISH">English</option><option value="BILINGUAL">Bilingual</option></select></label>{basicFields.map(([key, label]) => <label key={key} className="text-sm font-semibold text-slate-700">{label}<input required value={form[key]} onChange={(event) => set(key, event.target.value)} type={['examinationYear', 'maximumMarks', 'durationMinutes'].includes(key) ? 'number' : 'text'} className={`mt-1 w-full rounded-lg border p-2.5 text-sm ${fieldErrors[key] ? 'border-red-500 bg-red-50' : 'border-slate-300'}`} />{fieldErrors[key] && <span className="mt-1 block text-xs font-medium text-red-700">{fieldErrors[key]}</span>}</label>)}</div><p className="mt-3 text-xs text-slate-500">Paper code is generated securely by the server when the first draft is saved{paper?.paperCode ? `: ${paper.paperCode}` : '.'}</p></section>
        {(section === 8 || form.scheduledStartAt || form.registrationRequired) && <section className="mt-5 rounded-xl border border-slate-200 p-4"><p className="mb-3 text-xs font-bold uppercase tracking-wide text-blue-700">4. Access and scheduling</p><div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-semibold text-slate-700">Start time (IST)<input type="datetime-local" value={form.scheduledStartAt} onChange={(event) => set('scheduledStartAt', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label><label className="text-sm font-semibold text-slate-700">Submission deadline (IST)<input type="datetime-local" readOnly={mcqMode} value={form.submissionDeadlineAt} onChange={(event) => set('submissionDeadlineAt', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm read-only:bg-slate-50" /></label><label className="text-sm font-semibold text-slate-700">Registration opens (IST)<input type="datetime-local" value={form.registrationOpenAt} onChange={(event) => set('registrationOpenAt', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label><label className="text-sm font-semibold text-slate-700">Registration closes (IST)<input type="datetime-local" value={form.registrationCloseAt} onChange={(event) => set('registrationCloseAt', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>{mcqMode && <label className="text-sm font-semibold text-slate-700">Answer key release (IST)<input type="datetime-local" value={form.answerKeyReleaseAt||''} onChange={(event) => set('answerKeyReleaseAt', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>}</div></section>}
        {!mcqMode && uploadOpensAt && <p className="mt-2 text-xs font-medium text-slate-600">Final answer-sheet upload opens at <b>{uploadOpensAt.replace('T', ' ')} IST</b> and the deadline is calculated from the selected duration.</p>}
        <label className="mt-4 flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-950"><input type="checkbox" checked={Boolean(form.cameraMonitoringEnabled)} onChange={(event) => set('cameraMonitoringEnabled', event.target.checked)} /><span><b>Live Camera Monitoring</b><span className="ml-2 font-normal text-emerald-800">Ask the student for consent and show a live video preview to authorised administrators. No audio, recording or storage.</span></span></label>
        <section className="mt-4 rounded-xl border border-blue-100 bg-blue-50/50 p-4"><p className="mb-3 text-xs font-bold uppercase tracking-wide text-blue-700">3. Examination settings</p><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><label className="text-sm font-semibold text-slate-700">Examination mode<select value={form.examinationMode} onChange={(event) => set('examinationMode', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="ONLINE_MCQ">Online MCQ examination</option><option value="WRITTEN">Written / subjective examination</option><option value="WRITTEN_MCQ">Hybrid MCQ with answer-sheet upload</option></select></label><label className="flex items-center gap-2 pt-6 text-sm font-semibold text-slate-700"><input type="checkbox" checked={form.registrationRequired !== false} onChange={(event) => set('registrationRequired', event.target.checked)} />Require registration</label>{mcqMode ? <><label className="flex items-center gap-2 pt-6 text-sm font-semibold text-slate-700"><input type="checkbox" checked={Boolean(form.negativeMarkingEnabled)} onChange={(event) => set('negativeMarkingEnabled', event.target.checked)} />Enable negative marking</label><label className="text-sm font-semibold text-slate-700">Negative marks per incorrect answer<input disabled={!form.negativeMarkingEnabled} min="0" step="0.25" type="number" value={form.negativeMarks} onChange={(event) => set('negativeMarks', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm disabled:bg-slate-100" /></label></> : <><label className="text-sm font-semibold text-slate-700">Reading time (minutes)<input min="0" type="number" value={form.readingTimeMinutes} onChange={(event) => set('readingTimeMinutes', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label><label className="text-sm font-semibold text-slate-700">Final answer-sheet window (seconds)<input min="30" max="3600" type="number" value={form.finalUploadWindowSeconds} onChange={(event) => set('finalUploadWindowSeconds', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label><label className="text-sm font-semibold text-slate-700">Upload grace (minutes)<input min="0" max="60" type="number" value={form.uploadGraceMinutes} onChange={(event) => set('uploadGraceMinutes', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label></>}</div></section>
        <label className="mt-4 block text-sm font-semibold text-slate-700">Instructions<textarea value={form.instructions} onChange={(event) => set('instructions', event.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" placeholder="One instruction per line" /></label>
        {['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(form.examinationMode) && <section data-board-questions className="mt-6 rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h4 className="font-bold">MCQ question editor — administrator only</h4><p className="text-sm text-slate-500">Question text and options are editable. Correct answers stay private and are never sent to students.</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={addQuestion} className="rounded border border-blue-300 px-3 py-2 text-sm font-bold text-blue-700">Add Question</button><button type="button" onClick={() => save('DRAFT')} disabled={busy} className="rounded bg-[#111B35] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Save All Questions</button><button type="button" onClick={previewQuestions} className="rounded border border-slate-300 px-3 py-2 text-sm font-bold">Preview Question Paper</button></div></div><div className="mt-4 flex flex-wrap gap-1">{form.questions.map((_: any, index: number) => <button key={index} type="button" onClick={() => document.getElementById(`question-row-${index}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className="h-8 w-8 rounded border text-xs font-bold">{index + 1}</button>)}</div>{form.questions.length > 0 && <div className="mt-4 max-h-[620px] space-y-3 overflow-auto pr-1">{form.questions.map((question: any, index: number) => <div id={`question-row-${index}`} key={index} className="rounded-lg border border-slate-200 p-3"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><b>Question {index + 1}</b><div className="flex gap-1"><button type="button" onClick={() => moveQuestion(index, -1)} className="rounded border px-2 py-1 text-xs">↑</button><button type="button" onClick={() => moveQuestion(index, 1)} className="rounded border px-2 py-1 text-xs">↓</button><button type="button" onClick={() => duplicateQuestion(index)} className="rounded border px-2 py-1 text-xs">Duplicate</button><button type="button" onClick={() => deleteQuestion(index)} className="rounded border border-red-200 px-2 py-1 text-xs text-red-700">Delete</button></div></div><textarea value={question.title || ''} onChange={(event) => updateQuestion(index, 'title', event.target.value)} rows={2} placeholder="Complete question text" className="mb-2 w-full rounded border p-2 text-sm" /><div className="grid gap-2 sm:grid-cols-2"><input value={question.optionA || ''} onChange={(event) => updateQuestion(index, 'optionA', event.target.value)} placeholder="Option A" className="rounded border p-2 text-sm" /><input value={question.optionB || ''} onChange={(event) => updateQuestion(index, 'optionB', event.target.value)} placeholder="Option B" className="rounded border p-2 text-sm" /><input value={question.optionC || ''} onChange={(event) => updateQuestion(index, 'optionC', event.target.value)} placeholder="Option C" className="rounded border p-2 text-sm" /><input value={question.optionD || ''} onChange={(event) => updateQuestion(index, 'optionD', event.target.value)} placeholder="Option D" className="rounded border p-2 text-sm" /></div><div className="mt-2 grid gap-2 sm:grid-cols-3"><select value={question.correctOption || ''} onChange={(event) => updateQuestion(index, 'correctOption', event.target.value)} className="rounded border p-2 text-sm"><option value="">Correct answer</option>{['A', 'B', 'C', 'D'].map((option) => <option key={option}>{option}</option>)}</select><input min="0" step="0.25" type="number" value={question.maximumMarks ?? 1} onChange={(event) => updateQuestion(index, 'maximumMarks', event.target.value)} className="rounded border p-2 text-sm" placeholder="Maximum marks" /><input value={question.markingGuidance || ''} onChange={(event) => updateQuestion(index, 'markingGuidance', event.target.value)} className="rounded border p-2 text-sm" placeholder="Optional explanation" /></div></div>)}</div>}{form.questions.length > 0 && !mcqReady && <p className="mt-3 text-sm text-amber-800">Complete the configured question set and validation checks before publication. The Answer Key PDF remains optional for UP Board only when every answer is reviewed.</p>}</section>}
        <section className="mt-6"><div className="mb-3"><h4 className="text-base font-bold">Private PDF uploads</h4><p className="text-sm text-slate-500">{paper ? `Saved draft: ${paper.paperCode} · Secure ID ${paper.id}` : 'Selecting a valid PDF creates one draft automatically when the highlighted examination details are complete.'}</p></div><div className="grid gap-3 md:grid-cols-3">{(Object.keys(assetLabels) as AssetKind[]).map((kind) => <div key={kind} className="rounded-xl border border-slate-300 p-4" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); chooseFile(kind, event.dataTransfer.files?.[0]); }}><b className="block text-sm">{assetLabels[kind]}</b><p className="my-2 text-xs text-slate-500">PDF · 15 MB maximum · {available(kind) ? 'Verified' : progress[kind] !== undefined && progress[kind] < 100 ? `Uploading/extracting ${progress[kind]}%` : uploadErrors[kind] ? `Storage upload failed: ${uploadErrors[kind]}` : queuedFiles[kind] ? 'Selected — waiting for required details or retry' : kind === 'QUESTION_PAPER' && form.examinationMode === 'ONLINE_MCQ' ? 'Optional private PDF storage for online MCQ' : kind === 'QUESTION_PAPER' ? 'Required before publishing written exams' : 'Optional private administration file'}</p><input id={`${kind}-${paper?.id || 'new'}`} type="file" accept="application/pdf" className="hidden" onChange={(event) => chooseFile(kind, event.target.files?.[0])} /><div className="flex flex-wrap gap-2"><label htmlFor={`${kind}-${paper?.id || 'new'}`} className="cursor-pointer rounded bg-[#2563EB] px-3 py-2 text-xs font-bold text-white">{available(kind) ? 'Replace PDF' : paper ? 'Upload PDF' : 'Select PDF'}</label>{available(kind) && <button onClick={() => preview(kind)} className="rounded border px-3 py-2 text-xs font-bold">Preview</button>}{retryFiles[kind] && progress[kind] === 0 && <button onClick={() => chooseFile(kind, retryFiles[kind])} className="rounded border border-amber-300 px-3 py-2 text-xs font-bold text-amber-800">Retry storage upload</button>}</div>{progress[kind] !== undefined && <div className="mt-3 h-2 overflow-hidden rounded bg-slate-100"><div className="h-full bg-blue-600" style={{ width: `${progress[kind]}%` }} /></div>}</div>)}</div></section>
        <footer className="sticky bottom-0 z-10 mt-6 flex flex-wrap gap-3 border-t bg-white/95 py-4 backdrop-blur">{paper?.status === 'ARCHIVED' && <button disabled={busy} onClick={() => save('DRAFT')} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">Restore to Draft</button>}<button disabled={busy} onClick={() => save('DRAFT')} className="rounded-lg bg-[#111B35] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">Save Draft</button><button disabled={!paper?.questionPaperAvailable} onClick={() => preview('QUESTION_PAPER')} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-800 disabled:opacity-50">Preview PDF</button><button title={publishBlocked ? 'Complete the readiness checks shown above.' : undefined} disabled={busy || publishBlocked || (!['WRITTEN_MCQ', 'ONLINE_MCQ'].includes(form.examinationMode) && !paper?.questionPaperAvailable)} onClick={() => save('PUBLISHED')} className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{mcqScheduleConfigured?'Publish & Schedule':'Publish'}</button>{paper && <button disabled={busy || !mcqContentReady || paper.status === 'ARCHIVED'} onClick={async () => { if (!confirm('Launch this examination now? This uses the server time and starts the configured duration immediately.')) return; setBusy(true); try { const result = await api.launchBoardPaperNow(portal, paper.id); if (result?.paper?.status !== 'PUBLISHED') throw new Error('The server did not confirm PUBLISHED status.'); select(result.paper); await onReload(); setNotice('Examination launched now. Eligible students can join during the active window.'); } catch (cause: any) { setError(cause.message || 'Unable to launch examination.'); } finally { setBusy(false); } }} className="rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">Launch Exam Now</button>}{paper && <button disabled={busy} onClick={() => save('ARCHIVED')} className="rounded-lg border border-amber-300 px-4 py-2.5 text-sm font-bold text-amber-800 disabled:opacity-50">Archive</button>}</footer>
      </main>
    </div>
  </div>;
}
