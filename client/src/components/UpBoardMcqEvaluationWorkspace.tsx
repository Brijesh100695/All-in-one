import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Download, RotateCw, Save, Send, ZoomIn, ZoomOut } from 'lucide-react';
import { api } from '../api';

export function UpBoardMcqEvaluationWorkspace({ attempt, onBack, portal }: { attempt: any; onBack: () => void; portal: string }) {
  const pages = attempt.answerSheet?.pages || [];
  const [pageIndex, setPageIndex] = useState(0);
  const [pageUrl, setPageUrl] = useState('');
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries((attempt.evaluation?.questionMarks || []).map((mark: any) => [mark.questionId, mark.studentAnswer || 'UNATTEMPTED'])));
  const [feedback, setFeedback] = useState(attempt.evaluation?.overallFeedback || '');
  const [notice, setNotice] = useState('');
  const checkedCopyInput = useRef<HTMLInputElement>(null);
  const [checkedCopyProgress, setCheckedCopyProgress] = useState(0);

  useEffect(() => { const page = pages[pageIndex]; if (page) api.getBoardPageUrl(portal, attempt.id, page.id).then((response) => setPageUrl(response.url)).catch((error) => setNotice(error.message)); }, [pageIndex, attempt.id, portal]);
  const stats = useMemo(() => attempt.paper.questions.reduce((out: any, question: any) => {
    const answer = answers[question.id] || 'UNATTEMPTED';
    if (answer === 'UNATTEMPTED') out.unattempted += 1;
    else if (answer === question.correctOption) { out.correct += 1; out.total += Number(question.maximumMarks); }
    else { out.incorrect += 1; if (attempt.paper.negativeMarkingEnabled) out.total -= Number(attempt.paper.negativeMarks || 0); }
    return out;
  }, { correct: 0, incorrect: 0, unattempted: 0, total: 0 }), [answers, attempt.paper]);

  const save = async (publish = false) => {
    try {
      await api.saveBoardEvaluation(portal, attempt.id, { overallFeedback: feedback, marks: attempt.paper.questions.map((question: any) => ({ questionId: question.id, studentAnswer: answers[question.id] || 'UNATTEMPTED' })) });
      if (publish) { if (!confirm('Publish the administrator-confirmed MCQ result to this student?')) return; await api.publishBoardResult(portal, attempt.id); setNotice('Result published.'); }
      else setNotice('MCQ evaluation draft saved.');
    } catch (error: any) { setNotice(error.message || 'Unable to save MCQ evaluation.'); }
  };
  const uploadCheckedCopy = async (file?: File) => {
    if (!file) return;
    if (file.type !== 'application/pdf') { setNotice('Checked answer sheet must be a PDF.'); return; }
    try {
      setCheckedCopyProgress(1);
      const result = await api.uploadBoardCheckedCopy(portal, attempt.id, file, setCheckedCopyProgress);
      setNotice(result.message || 'Checked answer sheet uploaded and verified.');
    } catch (error: any) { setNotice(error.message || 'Unable to upload the checked answer sheet.'); setCheckedCopyProgress(0); }
    finally { if (checkedCopyInput.current) checkedCopyInput.current.value = ''; }
  };

  return <div className="fixed inset-0 z-50 overflow-auto bg-[#F8FAFC] p-3 lg:p-5"><header className="mb-4 flex flex-wrap items-center justify-between gap-3"><button onClick={onBack} className="flex items-center gap-1 text-sm font-bold"><ChevronLeft size={18}/> Back to queue</button><div><b>{attempt.user.name}</b><span className="mx-2 text-slate-400">·</span>{attempt.paper.title}</div><div className="text-sm font-bold text-blue-700">{stats.total}/{attempt.paper.maximumMarks} · {Math.max(0, stats.total / attempt.paper.maximumMarks * 100).toFixed(2)}%</div></header>{notice && <div className="mb-3 rounded bg-blue-50 p-2 text-sm text-blue-800">{notice}</div>}<div className="grid min-h-[calc(100vh-110px)] gap-4 xl:grid-cols-[minmax(0,1fr)_560px]"><section className="min-w-0 rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200"><div className="mb-3 flex flex-wrap items-center gap-2"><div className="flex gap-2 overflow-auto">{pages.map((page: any, index: number) => <button key={page.id} onClick={() => setPageIndex(index)} className={`rounded border px-3 py-2 text-sm ${index === pageIndex ? 'border-blue-600 bg-blue-50 text-blue-700' : ''}`}>Page {index + 1}</button>)}</div><div className="ml-auto flex gap-2"><button onClick={() => setZoom((value) => Math.max(60, value - 10))} aria-label="Zoom out"><ZoomOut size={18}/></button><button onClick={() => setZoom((value) => Math.min(160, value + 10))} aria-label="Zoom in"><ZoomIn size={18}/></button><button onClick={() => setRotation((value) => (value + 90) % 360)} aria-label="Rotate"><RotateCw size={18}/></button>{pageUrl && <a href={pageUrl} download className="rounded border px-2 py-1" title="Download private answer sheet"><Download size={18}/></a>}</div></div>{pageUrl ? <div className="h-[75vh] overflow-auto rounded border bg-slate-100"><iframe title="Handwritten answer sheet" src={pageUrl} className="h-full min-w-full origin-top-left bg-white" style={{ width: `${zoom}%`, transform: `rotate(${rotation}deg)` }} /></div> : <div className="flex h-64 items-center justify-center text-slate-500">Select an uploaded page</div>}</section><aside className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200"><div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-bold">Manual MCQ copy checking</h2><p className="text-xs text-slate-500">Select the answer seen on the handwritten sheet. The server calculates marks from the approved private key.</p></div><button onClick={() => api.getBoardPaperAssetUrl(portal, attempt.paper.id, 'ANSWER_KEY').then((response) => window.open(response.url, '_blank', 'noopener,noreferrer')).catch((error) => setNotice(error.message))} className="rounded border px-2 py-1 text-xs font-bold text-blue-700">Open private key</button></div><label className="mt-3 flex cursor-pointer items-center justify-between rounded border border-dashed border-slate-300 p-2 text-xs font-bold text-blue-700">Upload checked answer sheet PDF<input ref={checkedCopyInput} type="file" accept="application/pdf" className="hidden" onChange={(event) => uploadCheckedCopy(event.target.files?.[0])}/></label>{checkedCopyProgress > 0 && <div className="mt-2 h-1.5 overflow-hidden rounded bg-slate-100"><div className="h-full bg-blue-600" style={{ width: `${checkedCopyProgress}%` }}/></div>}<div className="my-3 grid grid-cols-4 gap-2 text-center text-xs"><span className="rounded bg-emerald-50 p-2">Correct<br/><b>{stats.correct}</b></span><span className="rounded bg-red-50 p-2">Incorrect<br/><b>{stats.incorrect}</b></span><span className="rounded bg-slate-100 p-2">Unattempted<br/><b>{stats.unattempted}</b></span><span className="rounded bg-blue-50 p-2">Marks<br/><b>{stats.total}</b></span></div><div className="max-h-[48vh] overflow-auto pr-1"><table className="w-full text-sm"><thead className="sticky top-0 bg-white text-left text-slate-500"><tr><th className="p-2">Q</th><th>Correct</th><th>Student answer</th><th>Marks</th></tr></thead><tbody>{attempt.paper.questions.map((question: any) => { const answer = answers[question.id] || 'UNATTEMPTED'; const amount = answer === 'UNATTEMPTED' ? 0 : answer === question.correctOption ? question.maximumMarks : attempt.paper.negativeMarkingEnabled ? -Number(attempt.paper.negativeMarks || 0) : 0; return <tr key={question.id} className="border-t"><td className="p-2 font-semibold">{question.questionNumber}</td><td className="font-bold text-blue-700">{question.correctOption}</td><td><select value={answer} onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })} className="rounded border p-1"><option value="UNATTEMPTED">Not attempted</option>{['A', 'B', 'C', 'D'].map((option) => <option key={option}>{option}</option>)}</select></td><td>{amount}</td></tr>; })}</tbody></table></div><textarea value={feedback} onChange={(event) => setFeedback(event.target.value)} className="mt-4 w-full rounded border p-2 text-sm" placeholder="Teacher remarks" rows={3} /><div className="mt-3 grid grid-cols-2 gap-2"><button onClick={() => save(false)} className="flex items-center justify-center gap-1 rounded bg-slate-700 px-3 py-2 text-sm font-bold text-white"><Save size={16}/> Save draft</button><button onClick={() => save(true)} className="flex items-center justify-center gap-1 rounded bg-emerald-600 px-3 py-2 text-sm font-bold text-white"><Send size={16}/> Publish result</button></div></aside></div></div>;
}
