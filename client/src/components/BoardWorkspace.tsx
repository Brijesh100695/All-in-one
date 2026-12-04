import React, { useEffect, useState } from 'react';
import { BarChart3, BookOpen, ClipboardList, FileCheck2, FileText, HelpCircle, Home, Megaphone, RefreshCw, Upload } from 'lucide-react';
import { api } from '../api';
import { UpBoardWrittenPortal } from './UpBoardWrittenPortal';

type BoardView = 'dashboard' | 'subjects' | 'model-papers' | 'previous-papers' | 'examinations' | 'upload' | 'answer-sheets' | 'results' | 'performance' | 'announcements' | 'help';
const views: Array<[BoardView, string, any]> = [
  ['dashboard', 'Dashboard', Home], ['subjects', 'Subjects', BookOpen], ['model-papers', 'Model Papers', FileText], ['previous-papers', 'Previous Year Papers', ClipboardList], ['examinations', 'My Examinations', FileCheck2], ['upload', 'Upload Answer Sheet', Upload], ['answer-sheets', 'My Answer Sheets', FileCheck2], ['results', 'My Results', FileCheck2], ['performance', 'Performance', BarChart3], ['announcements', 'Announcements', Megaphone], ['help', 'Help & Support', HelpCircle],
];
const validView = (value: string): value is BoardView => views.some(([key]) => key === value);
const viewFromHash = (): BoardView => { const candidate = window.location.hash.replace('#/', '').split('/')[1] || 'dashboard'; return validView(candidate) ? candidate : 'dashboard'; };

export function BoardWorkspace({ publicOnly = false, onLogin }: { publicOnly?: boolean; onLogin?: () => void }) {
  const [view, setView] = useState<BoardView>(viewFromHash);
  useEffect(() => { const sync = () => setView(viewFromHash()); window.addEventListener('hashchange', sync); return () => window.removeEventListener('hashchange', sync); }, []);
  if (publicOnly) return <UpBoardWrittenPortal publicOnly onLogin={onLogin} />;
  const navigate = (next: BoardView) => { window.location.hash = `/up-board-class-10/${next}`; };
  return <div className="min-h-screen bg-[#F5F7FB] lg:flex"><aside className="w-full bg-[#111B35] p-3 text-white lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:w-64 lg:p-5"><div className="mb-5 flex items-center gap-3 px-2"><img src="/logo.jpg" className="h-9 w-9 rounded-lg" alt="All in One"/><div><p className="font-bold">UP Board Class 10</p><p className="text-[10px] uppercase tracking-wider text-slate-400">Written practice</p></div></div><nav className="flex gap-1 overflow-x-auto lg:block lg:space-y-1">{views.map(([key, label, Icon]) => <button key={key} onClick={() => navigate(key)} className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold lg:w-full ${view === key ? 'bg-[#304C7C] text-white' : 'text-slate-300 hover:bg-[#1E3055]'}`}><Icon size={16}/>{label}</button>)}</nav></aside><main className="min-w-0 flex-1 lg:ml-64">{view === 'dashboard' ? <UpBoardWrittenPortal /> : <BoardPage view={view} onNavigate={navigate} />}</main></div>;
}

function useBoardResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<{ loading: boolean; data: T | null; error: string | null }>({ loading: true, data: null, error: null });
  const [retry, setRetry] = useState(0);
  useEffect(() => { let active = true; const controller = new AbortController(); const timer = window.setTimeout(() => controller.abort(), 12_000); setState({ loading: true, data: null, error: null }); load(controller.signal).then((data) => { if (active) setState({ loading: false, data, error: null }); }).catch((error: any) => { if (!active) return; const message = error?.name === 'AbortError' ? 'The request timed out. Please retry.' : String(error?.message || 'Unable to load this page.'); setState({ loading: false, data: null, error: /authentication|required|unauthorized/i.test(message) ? 'Your session has expired. Please sign in again.' : message }); }).finally(() => window.clearTimeout(timer)); return () => { active = false; controller.abort(); window.clearTimeout(timer); }; }, [retry]);
  return { ...state, retry: () => setRetry((value) => value + 1) };
}

function Loading() { return <div className="flex min-h-[45vh] items-center justify-center gap-2 text-sm text-slate-500"><RefreshCw className="animate-spin" size={18}/> Loading written-exam data…</div>; }
function ErrorState({ message, retry }: { message: string; retry: () => void }) { return <div className="mx-auto flex min-h-[45vh] max-w-md flex-col items-center justify-center gap-3 p-5 text-center"><h1 className="font-bold text-slate-900">This page could not be loaded</h1><p className="text-sm text-slate-600">{message}</p><button onClick={retry} className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white">Retry</button></div>; }

function BoardPage({ view, onNavigate }: { view: BoardView; onNavigate: (view: BoardView) => void }) {
  if (view === 'performance' || view === 'results') return <BoardPerformance resultsOnly={view === 'results'} onNavigate={onNavigate} />;
  if (view === 'subjects' || view === 'model-papers' || view === 'previous-papers') return <BoardLibrary view={view} onNavigate={onNavigate} />;
  if (view === 'announcements') return <SimplePage title="Announcements" body="No board announcements have been published yet." />;
  if (view === 'help') return <SimplePage title="Help & Support" body="For paper access, answer-sheet upload, or evaluation queries, contact platform support from the Help menu." />;
  return <BoardAttemptsPage view={view} onNavigate={onNavigate} />;
}

function SimplePage({ title, body }: { title: string; body: string }) { return <section className="mx-auto max-w-5xl p-5 sm:p-8"><div className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200"><h1 className="text-xl font-bold">{title}</h1><p className="mt-2 text-sm text-slate-600">{body}</p></div></section>; }

function BoardLibrary({ view, onNavigate }: { view: BoardView; onNavigate: (view: BoardView) => void }) {
  const publicData = useBoardResource((signal) => api.getBoardPublic(signal));
  const papers = useBoardResource((signal) => api.getBoardPapers(view === 'model-papers' ? { type: 'MODEL_PAPER' } : view === 'previous-papers' ? { type: 'PREVIOUS_YEAR' } : undefined, signal));
  if (publicData.loading || papers.loading) return <Loading/>; if (publicData.error) return <ErrorState message={publicData.error} retry={publicData.retry}/>; if (papers.error) return <ErrorState message={papers.error} retry={papers.retry}/>;
  if (view === 'subjects') return <section className="mx-auto max-w-5xl p-5 sm:p-8"><h1 className="text-2xl font-bold">Subjects</h1><div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{(publicData.data?.subjects || []).map((subject: any) => <div key={subject.id} className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200"><h2 className="font-bold">{subject.name}</h2><p className="mt-1 text-sm text-slate-500">{subject.nameHindi || subject.code}</p></div>)}</div></section>;
  const title = view === 'model-papers' ? 'Model Papers' : 'Previous Year Papers';
  return <section className="mx-auto max-w-5xl p-5 sm:p-8"><h1 className="text-2xl font-bold">{title}</h1><p className="mt-1 text-sm text-slate-600">Open a paper from your dashboard to start its server-timed written attempt.</p><div className="mt-5 grid gap-4 md:grid-cols-2">{(papers.data?.papers || []).map((paper: any) => <article key={paper.id} className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200"><h2 className="font-bold">{paper.title}</h2><p className="mt-1 text-sm text-slate-500">{paper.subject?.name} · {paper.maximumMarks} marks · {paper.durationMinutes} minutes</p><button onClick={() => onNavigate('dashboard')} className="mt-4 rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-semibold text-white">Open dashboard</button></article>)}{!(papers.data?.papers || []).length && <p className="text-sm text-slate-500">No published papers are available yet.</p>}</div></section>;
}

function BoardAttemptsPage({ view, onNavigate }: { view: BoardView; onNavigate: (view: BoardView) => void }) {
  const resource = useBoardResource((signal) => api.getBoardAttempts(signal));
  if (resource.loading) return <Loading/>; if (resource.error) return <ErrorState message={resource.error} retry={resource.retry}/>;
  const attempts = resource.data?.attempts || []; const eligible = attempts.filter((a: any) => ['IN_PROGRESS', 'UPLOAD_PENDING', 'RESUBMISSION_REQUIRED'].includes(a.status));
  const title = view === 'upload' ? 'Upload Answer Sheet' : view === 'answer-sheets' ? 'My Answer Sheets' : 'My Examinations'; const rows = view === 'upload' ? eligible : attempts;
  return <section className="mx-auto max-w-5xl p-5 sm:p-8"><h1 className="text-2xl font-bold">{title}</h1>{view === 'upload' && !eligible.length && <div className="mt-5 rounded-xl bg-white p-6 text-sm text-slate-600 shadow-sm ring-1 ring-slate-200">No examination is currently eligible for upload.</div>}<div className="mt-5 grid gap-3">{rows.map((attempt: any) => <div key={attempt.id} className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200"><div className="flex flex-wrap justify-between gap-3"><div><h2 className="font-bold">{attempt.paper.title}</h2><p className="text-sm text-slate-500">{attempt.paper.subject.name} · {attempt.answerSheet?.pageCount || 0} uploaded pages</p></div><span className="text-sm font-semibold text-blue-700">{attempt.status.replaceAll('_', ' ')}</span></div><button onClick={() => onNavigate('dashboard')} className="mt-4 rounded-lg border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700">Open examination</button></div>)}{!rows.length && view !== 'upload' && <p className="text-sm text-slate-500">No written examinations yet. Explore Model Papers to begin.</p>}</div></section>;
}

function BoardPerformance({ resultsOnly, onNavigate }: { resultsOnly: boolean; onNavigate: (view: BoardView) => void }) {
  const resource = useBoardResource((signal) => api.getBoardPerformance(signal));
  if (resource.loading) return <Loading/>; if (resource.error) return <ErrorState message={resource.error} retry={resource.retry}/>;
  const data = resource.data; const results = data?.results || [];
  if (!results.length) return <section className="mx-auto flex min-h-[55vh] max-w-xl flex-col items-center justify-center p-5 text-center"><BarChart3 className="h-10 w-10 text-blue-600"/><h1 className="mt-4 text-xl font-bold">No evaluated papers yet.</h1><p className="mt-2 text-sm text-slate-600">{data?.summary?.pendingEvaluations ? 'Your answer sheet is under evaluation.' : 'Complete a written examination to receive your performance report.'}</p><button onClick={() => onNavigate('model-papers')} className="mt-5 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white">Explore Model Papers</button></section>;
  return <section className="mx-auto max-w-5xl space-y-6 p-5 sm:p-8"><h1 className="text-2xl font-bold">{resultsOnly ? 'My Results' : 'Written Examination Performance'}</h1>{!resultsOnly && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[['Papers attempted', data.summary.totalPapersAttempted], ['Answer sheets submitted', data.summary.answerSheetsSubmitted], ['Pending evaluation', data.summary.pendingEvaluations], ['Published results', data.summary.publishedResults]].map(([label, value]) => <div key={String(label)} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200"><p className="text-2xl font-bold">{value}</p><p className="text-xs text-slate-500">{label}</p></div>)}</div>}{!resultsOnly && <div className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200"><h2 className="font-bold">Subject-wise performance</h2><div className="mt-3 space-y-2">{data.subjectPerformance.map((subject: any) => <div key={subject.subject} className="flex justify-between border-b py-2 text-sm"><span>{subject.subject}</span><span>{subject.obtained}/{subject.maximum} · {subject.percentage}%</span></div>)}</div></div>}<div className="space-y-4">{results.map((item: any) => <ResultCard key={item.attemptId} item={item}/>)}</div></section>;
}

function ResultCard({ item }: { item: any }) {
  const [busy, setBusy] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const openPublishedFiles = async () => {
    setBusy(true); setFileError(null);
    try {
      const result = await api.getBoardResult(item.attemptId);
      const url = result.checkedCopyUrl || result.resultPdfUrl;
      if (!url) { setFileError('The checked copy or result PDF has not been uploaded yet.'); return; }
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (error: any) { setFileError(String(error?.message || 'Unable to open the published file.')); }
    finally { setBusy(false); }
  };
  return <article className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200"><div className="flex flex-wrap justify-between gap-3"><div><h2 className="font-bold">{item.title}</h2><p className="text-sm text-slate-500">{item.subject} · Submitted {item.submittedAt ? new Date(item.submittedAt).toLocaleDateString() : '—'}</p></div><div className="text-right"><p className="text-xl font-bold">{item.result.obtainedMarks}/{item.result.maximumMarks}</p><p className="text-sm text-blue-700">{item.result.percentage}%</p></div></div><p className="mt-4 text-sm text-slate-700">{item.feedback.overall || 'No teacher feedback provided.'}</p>{item.feedback.suggestions && <p className="mt-2 text-sm text-slate-600"><b>Improvement suggestions:</b> {item.feedback.suggestions}</p>}<details className="mt-4 text-sm"><summary className="cursor-pointer font-semibold text-blue-700">Question-wise marks and remarks</summary><div className="mt-2 space-y-1">{item.questionMarks.map((mark: any) => <p key={mark.questionNumber}>Q{mark.questionNumber}: {mark.obtainedMarks}/{mark.maximumMarks} · {mark.status}{mark.remarks ? ` — ${mark.remarks}` : ''}</p>)}</div></details><button onClick={() => void openPublishedFiles()} disabled={busy} className="mt-4 rounded-lg border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700 disabled:opacity-50">{busy ? 'Opening…' : 'View checked copy / download result'}</button>{fileError && <p className="mt-2 text-sm text-slate-500">{fileError}</p>}</article>;
}
