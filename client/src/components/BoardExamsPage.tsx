import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, GraduationCap, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { User } from '../types';

const boards = [
  { assignment: 'UP_BOARD_CLASS_10' as const, portal: 'up-board-class-10', name: 'UP Board Class 10', body: 'Uttar Pradesh Madhyamik Shiksha Parishad (UPMSP)', subjects: 'Hindi, English, Mathematics, Science, Social Science and Sanskrit' },
  { assignment: 'CBSE_CLASS_10' as const, portal: 'cbse-class-10', name: 'CBSE Board Class 10', body: 'Central Board of Secondary Education (CBSE)', subjects: 'Mathematics Basic/Standard, Science, Social Science, English, Hindi and applicable electives' },
];

export function BoardExamsPage({ currentUser, onAuthenticate, onOpenPortal }: { currentUser: User | null; onAuthenticate: (board: typeof boards[number]) => void; onOpenPortal: (portal: string) => void }) {
  const [selected, setSelected] = useState<typeof boards[number] | null>(null);
  const [availableBoards, setAvailableBoards] = useState<typeof boards>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    api.getExamDirectory().then(({ exams }) => {
      const published = new Set((exams || []).filter((exam) => (exam.slug === 'up-board-class-10' || exam.slug === 'cbse-class-10') && exam.status === 'ACTIVE' && !exam.isComingSoon && exam.accessMode !== 'DISABLED').map((exam) => exam.slug));
      setAvailableBoards(boards.filter((board) => published.has(board.portal)));
    }).catch(() => setError('Board availability could not be loaded. Please refresh and try again.'));
  }, []);
  const continueToBoard = async () => {
    if (!selected || !confirmed) return setError('Select a board and explicitly confirm your choice.');
    if (!currentUser) return onAuthenticate(selected);
    if (currentUser.boardAssignment && currentUser.boardAssignment !== selected.assignment) return setError(`Your account is registered with ${currentUser.boardAssignment === 'UP_BOARD_CLASS_10' ? 'UP Board Class 10' : 'CBSE Board Class 10'}. Please continue to your assigned board.`);
    setLoading(true); setError('');
    try { const response = await api.enrollBoard(selected.assignment); localStorage.setItem('examverse_token', response.token); localStorage.setItem('token', response.token); localStorage.setItem('examverse_user', JSON.stringify(response.user)); localStorage.setItem('user', JSON.stringify(response.user)); onOpenPortal(response.portal); }
    catch (e: any) { setError(e.message || 'Unable to confirm board enrollment.'); } finally { setLoading(false); }
  };
  return <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900"><div className="mx-auto max-w-5xl"><div className="text-center"><p className="text-xs font-bold uppercase tracking-[.18em] text-blue-600">All in One CBT Station</p><h1 className="mt-2 text-3xl font-extrabold">Board Exams — Class 10</h1><p className="mx-auto mt-3 max-w-2xl text-sm text-slate-600">Written model papers, handwritten answer sheet submission, manual copy checking and performance reports.</p></div><div className="mx-auto mt-7 max-w-3xl rounded-xl border border-amber-200 bg-amber-50 p-4 text-center text-sm font-semibold text-amber-900">Please select your board carefully. Your selected board cannot be changed after registration.</div>{error && <div className="mx-auto mt-4 max-w-3xl rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}<div className="mt-7 grid gap-5 md:grid-cols-2">{availableBoards.map((board) => <button type="button" key={board.assignment} onClick={() => { setSelected(board); setConfirmed(false); setError(''); }} className={`rounded-2xl border-2 bg-white p-6 text-left shadow-sm transition ${selected?.assignment === board.assignment ? 'border-[#2563EB] ring-4 ring-blue-100' : 'border-slate-200 hover:border-blue-300'}`}><div className="flex justify-between gap-3"><div className="flex items-center gap-3"><span className="rounded-xl bg-[#111B35] p-3 text-white"><GraduationCap size={22}/></span><div><h2 className="font-extrabold">{board.name}</h2><p className="text-xs text-slate-500">Class 10</p></div></div>{selected?.assignment === board.assignment && <CheckCircle2 className="text-emerald-600"/>}</div><p className="mt-5 text-sm text-slate-600">{board.body}</p><p className="mt-4 border-t pt-4 text-xs leading-5 text-slate-600"><b>Written examination:</b> model papers, timer, mobile uploads, manual copy checking, results and performance reports.</p><p className="mt-3 text-xs font-semibold text-slate-700">{board.subjects}</p></button>)}</div>{availableBoards.length === 0 && !error && <p className="mt-7 rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">Board examination portals are currently unavailable.</p>}{selected && <div className="mx-auto mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><label className="flex cursor-pointer items-start gap-3 text-sm text-slate-700"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-1 h-4 w-4"/><span>I confirm <b>{selected.name}</b> is my board. I understand it cannot be changed through my account settings.</span></label><button disabled={!confirmed || loading} onClick={continueToBoard} className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 text-sm font-bold text-white disabled:opacity-50"><ShieldCheck size={18}/>{loading ? 'Confirming…' : currentUser ? `Confirm & Continue to ${selected.name}` : `Sign in or register for ${selected.name}`}<ArrowRight size={17}/></button></div>}</div></main>;
}
