import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, BookOpen, Clock, ExternalLink, FileCheck2, Filter, Lock, Play, Search, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { Exam, User } from '../types';

type Paper = {
  id: string; title: string; cycleYear?: number | null; actualExamDate?: string | null; examShift?: string | null;
  paperType?: string | null; totalQuestions: number; totalMarks: number; durationMinutes: number; accessType?: string;
  isBilingual: boolean; verificationStatus?: string | null; answerKeyStatus?: string | null; isSourceVerified?: boolean;
  isEntitled?: boolean; attemptStatus?: string | null;
};
type SourceItem = { year: number; status: string; sourceUrl?: string; sourceNote: string; officialAnswerKeyAvailable: boolean; importStatus: string };
type YearSummary = { year: number; identifiedPapers: number; verifiedPapers: number; status: string; sourceStatus: string; sourceNote: string };
type Availability = {
  verifiedPapers: number; totalVerifiedQuestions: number; publishedPapers: number; freePapers: number; premiumPapers: number;
  byYear: YearSummary[]; inventory: SourceItem[]; note: string;
};
type Filters = { year: string; tier: string; shift: string; date: string; access: string; attempted: string; language: string; verification: string; query: string };

export function SscCglPortal({ exam, currentUser: _currentUser, language, onStartExam, onOpenPricingModal, onBackToAllExams }: {
  exam: Exam; currentUser: User | null; language: 'en' | 'hi'; onStartExam: (testId: string) => void;
  onOpenPricingModal: (lockedTest?: { id: string; title: string } | null, examSlug?: string) => void; onBackToAllExams: () => void;
}) {
  const [tab, setTab] = useState<'OVERVIEW' | 'PAPERS' | 'PATTERN' | 'REPORT'>('OVERVIEW');
  const [papers, setPapers] = useState<Paper[]>([]);
  const [report, setReport] = useState<Availability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({ year: '', tier: '', shift: '', date: '', access: '', attempted: '', language: '', verification: '', query: '' });
  const years = useMemo(() => Array.from({ length: 26 }, (_, number) => 2025 - number), []);
  const pattern = exam.patternVersions?.[0];

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key === 'query' ? 'q' : key, value); });
      const [catalog, availability] = await Promise.all([api.getSscCglCatalog(params), api.getSscCglAvailabilityReport()]);
      setPapers(catalog.papers || []); setReport(availability);
    } catch (caught: any) {
      setError(caught?.message || 'SSC CGL records could not be loaded.');
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [filters.year, filters.tier, filters.shift, filters.date, filters.access, filters.attempted, filters.language, filters.verification]);
  const update = (name: keyof Filters, value: string) => setFilters((previous) => ({ ...previous, [name]: value }));
  const openPaper = (paper: Paper) => {
    if ((paper.accessType || 'free').toLowerCase() === 'premium' && !paper.isEntitled) {
      onOpenPricingModal({ id: paper.id, title: paper.title }, 'ssc-cgl-tier1');
      return;
    }
    onStartExam(paper.id);
  };

  return <div className="max-w-7xl mx-auto space-y-6 pb-16">
    <div className="flex items-center justify-between text-xs">
      <button onClick={onBackToAllExams} className="inline-flex min-h-10 items-center gap-1.5 text-slate-600 hover:text-tn-navy font-medium"><ArrowLeft className="w-3.5 h-3.5" />All Examinations</button>
      <span className="text-slate-400">All in One • <strong className="text-slate-700">SSC CGL Portal</strong></span>
    </div>
    <section className="bg-white rounded-xl border border-tn-border p-5 sm:p-6 shadow-subtle" style={{ borderLeftWidth: '5px', borderLeftColor: '#1E3A8A' }}>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-2 max-w-3xl"><p className="text-[11px] font-semibold text-slate-500">STAFF SELECTION COMMISSION</p><h1 className="text-xl sm:text-2xl font-extrabold text-tn-navy tracking-tight">SSC CGL Previous-Year Papers & CBT Practice</h1><p className="text-xs sm:text-sm text-slate-600 leading-relaxed">Only complete papers with a recorded permitted source and verified final answer key are published. This is an independent practice portal, not an official SSC service.</p></div>
        <div className="grid grid-cols-3 gap-2.5 shrink-0 text-center text-xs"><Metric label="Verified papers" value={report?.verifiedPapers ?? '—'} /><Metric label="Verified questions" value={report?.totalVerifiedQuestions ?? '—'} /><Metric label="Years reviewed" value="26" /></div>
      </div>
    </section>
    <nav className="flex items-center gap-1.5 overflow-x-auto border-b border-tn-border pb-1">{[
      ['OVERVIEW', 'SSC CGL Overview', BookOpen], ['PAPERS', 'Previous-Year Papers', FileCheck2], ['PATTERN', 'Tier-I Pattern', Clock], ['REPORT', 'Availability Report', ShieldCheck],
    ].map(([id, label, Icon]: any) => <button key={id} onClick={() => setTab(id)} className={`min-h-10 px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 flex items-center gap-1.5 whitespace-nowrap ${tab === id ? 'border-tn-blue text-tn-blue bg-white' : 'border-transparent text-slate-600 hover:text-tn-navy hover:bg-slate-50'}`}><Icon className="w-3.5 h-3.5" />{label}</button>)}</nav>
    {error && <section className="p-5 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-900 flex gap-2"><AlertTriangle className="w-5 h-5 shrink-0" />{error}</section>}
    {tab === 'OVERVIEW' && <div className="grid grid-cols-1 lg:grid-cols-12 gap-6"><section className="lg:col-span-8 bg-white rounded-xl border border-tn-border p-5 shadow-subtle space-y-4"><div className="flex items-center justify-between border-b border-slate-100 pb-3"><h2 className="text-sm font-bold text-tn-navy">Published verified previous-year papers</h2><button onClick={() => setTab('PAPERS')} className="text-xs font-semibold text-tn-blue hover:underline">Browse archive →</button></div>{loading ? <Empty text="Checking paper verification records…" /> : report?.publishedPapers ? <PaperList papers={papers.slice(0, 5)} onOpen={openPaper} /> : <Empty text="No complete SSC CGL paper is published yet. Unlicensed, incomplete and candidate-login-only source material stays unavailable." />}</section><aside className="lg:col-span-4 bg-slate-50 rounded-xl border border-slate-200 p-5 space-y-3"><h2 className="text-sm font-bold text-tn-navy">Access policy</h2><p className="text-xs text-slate-600 leading-relaxed">Free papers remain available. Locked premium papers open only after a verified plan includes that exact paper.</p><div className="text-xs space-y-1"><p>Free verified papers: <strong>{report?.freePapers ?? 0}</strong></p><p>Premium verified papers: <strong>{report?.premiumPapers ?? 0}</strong></p><p>Default language: <strong>{language === 'hi' ? 'Hindi' : 'English'}</strong></p></div></aside></div>}
    {tab === 'PAPERS' && <section className="space-y-4"><FiltersPanel filters={filters} years={years} update={update} apply={load} /><div className="bg-white rounded-xl border border-tn-border p-5">{loading ? <Empty text="Loading published source-verified papers…" /> : papers.length ? <PaperList papers={papers} onOpen={openPaper} /> : <Empty text="No published paper matches these filters. Drafts and incomplete source records are intentionally excluded." />}</div></section>}
    {tab === 'PATTERN' && <section className="bg-white rounded-xl border border-tn-border p-5 space-y-4"><h2 className="text-base font-bold text-tn-navy">{pattern?.versionName || 'SSC CGL pattern awaiting verification'}</h2><p className="text-xs text-slate-600">Each imported paper links to its own historical pattern. This table is the configured modern Tier-I pattern, not a blanket rule for earlier papers.</p><div className="overflow-x-auto"><table className="w-full text-xs border-collapse border border-slate-200"><thead className="bg-slate-50"><tr><th className="p-2.5 border">Section</th><th className="p-2.5 border">Questions</th><th className="p-2.5 border">Marks</th><th className="p-2.5 border">Negative</th></tr></thead><tbody>{(pattern?.sections || []).map((section) => <tr key={section.id}><td className="p-2.5 border font-medium">{section.name}</td><td className="p-2.5 border">{section.totalQuestions}</td><td className="p-2.5 border">{section.totalQuestions * section.marksPerCorrect}</td><td className="p-2.5 border">-{section.negativeMarks}</td></tr>)}<tr className="font-bold bg-slate-50"><td className="p-2.5 border">Total</td><td className="p-2.5 border">{pattern?.totalQuestions ?? '—'}</td><td className="p-2.5 border">{pattern?.totalMarks ?? '—'}</td><td className="p-2.5 border">Duration: {pattern?.durationMinutes ?? '—'} min</td></tr></tbody></table></div></section>}
    {tab === 'REPORT' && <section className="space-y-5"><div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm text-amber-950 flex gap-3"><AlertTriangle className="w-5 h-5 shrink-0" /><div><strong>Year-wise evidence ledger.</strong><p className="mt-1 text-xs leading-relaxed">{report?.note || 'Loading report…'}</p></div></div><div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">{report?.byYear.map((item) => <div key={item.year} className={`p-3 rounded-lg border ${item.verifiedPapers ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}><p className="font-bold text-xs">{item.year}</p><p className="text-[11px] text-slate-600 mt-1">{item.verifiedPapers ? `${item.verifiedPapers} verified paper${item.verifiedPapers === 1 ? '' : 's'}` : 'No published verified paper'}</p><p className="text-[10px] mt-1 text-slate-500">{item.sourceStatus.replaceAll('_', ' ')}</p></div>)}</div><div className="bg-white rounded-xl border border-tn-border p-5"><h2 className="font-bold text-sm text-tn-navy mb-3">Source inventory</h2><div className="space-y-2">{report?.inventory.map((item) => <div key={item.year} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-2 border-b border-slate-100 text-xs"><div><strong>{item.year}</strong><span className="ml-2 text-slate-500">{item.sourceNote}</span></div>{item.sourceUrl && <a className="text-tn-blue hover:underline inline-flex gap-1 items-center" href={item.sourceUrl} target="_blank" rel="noreferrer">Reference <ExternalLink className="w-3 h-3" /></a>}</div>)}</div></div></section>}
  </div>;
}

function FiltersPanel({ filters, years, update, apply }: { filters: Filters; years: number[]; update: (name: keyof Filters, value: string) => void; apply: () => Promise<void> }) {
  return <div className="bg-white rounded-xl border border-tn-border p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"><div className="relative sm:col-span-2"><Search className="absolute left-3 top-3 w-4 h-4 text-slate-400" /><input value={filters.query} onChange={(event) => update('query', event.target.value)} onKeyDown={(event) => event.key === 'Enter' && void apply()} placeholder="Search date, shift or paper title" className="w-full min-h-11 pl-9 pr-3 border border-slate-300 rounded-lg text-sm" /></div><FilterSelect label="Year" value={filters.year} change={(value) => update('year', value)} options={[['', 'All years'], ...years.map((value) => [String(value), String(value)])]} /><FilterSelect label="Tier" value={filters.tier} change={(value) => update('tier', value)} options={[['', 'All tiers'], ['TIER_I', 'Tier-I'], ['TIER_II', 'Tier-II']]} /><input aria-label="Shift" value={filters.shift} onChange={(event) => update('shift', event.target.value)} placeholder="Shift" className="min-h-11 px-3 border border-slate-300 rounded-lg text-sm" /><input aria-label="Exam date" value={filters.date} onChange={(event) => update('date', event.target.value)} placeholder="Exam date (verified)" className="min-h-11 px-3 border border-slate-300 rounded-lg text-sm" /><FilterSelect label="Access" value={filters.access} change={(value) => update('access', value)} options={[['', 'Free & premium'], ['free', 'Free papers'], ['premium', 'Premium papers']]} /><FilterSelect label="Attempt" value={filters.attempted} change={(value) => update('attempted', value)} options={[['', 'All attempts'], ['attempted', 'Attempted'], ['unattempted', 'Unattempted']]} /><FilterSelect label="Language" value={filters.language} change={(value) => update('language', value)} options={[['', 'English & Hindi'], ['en', 'English'], ['hi', 'Hindi available']]} /><FilterSelect label="Verification" value={filters.verification} change={(value) => update('verification', value)} options={[['', 'All verification'], ['VERIFIED_OFFICIAL', 'Officially verified']]} /><button onClick={() => void apply()} className="min-h-11 px-4 rounded-lg bg-tn-navy text-white text-sm font-semibold flex items-center justify-center gap-1.5"><Filter className="w-4 h-4" />Apply filters</button></div>;
}
function FilterSelect({ label, value, change, options }: { label: string; value: string; change: (value: string) => void; options: string[][] }) { return <select aria-label={label} value={value} onChange={(event) => change(event.target.value)} className="min-h-11 px-3 border border-slate-300 rounded-lg text-sm bg-white">{options.map(([optionValue, optionLabel]) => <option key={optionValue || optionLabel} value={optionValue}>{optionLabel}</option>)}</select>; }
function Metric({ label, value }: { label: string; value: string | number }) { return <div className="px-3 py-2.5 rounded-lg border bg-slate-50 border-slate-200"><span className="text-[10px] text-slate-500 block">{label}</span><span className="font-bold text-tn-navy">{value}</span></div>; }
function Empty({ text }: { text: string }) { return <div className="p-7 rounded-lg bg-slate-50 border border-slate-200 text-center text-xs text-slate-600">{text}</div>; }
function PaperList({ papers, onOpen }: { papers: Paper[]; onOpen: (paper: Paper) => void }) { return <div className="space-y-2.5">{papers.map((paper) => { const premium = (paper.accessType || '').toLowerCase() === 'premium'; const locked = premium && !paper.isEntitled; return <div key={paper.id} className="p-3.5 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"><div className="space-y-1"><div className="flex flex-wrap items-center gap-2"><span className="font-bold text-tn-navy">{paper.title}</span>{paper.isSourceVerified && paper.verificationStatus === 'VERIFIED_OFFICIAL' ? <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">SOURCE VERIFIED</span> : <span className="px-2 py-0.5 rounded bg-slate-50 text-slate-600 border border-slate-200 text-[10px] font-bold">SOURCE REVIEW</span>}{premium ? <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${locked ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>{locked ? 'PREMIUM LOCKED' : 'PREMIUM UNLOCKED'}</span> : <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold">FREE</span>}</div><p className="text-[11px] text-slate-500">{paper.cycleYear} • {paper.actualExamDate || 'Date in source record'}{paper.examShift ? ` • ${paper.examShift}` : ''} • {paper.paperType} • {paper.totalQuestions} questions • {paper.totalMarks} marks • {paper.durationMinutes} min</p></div><button onClick={() => onOpen(paper)} className={`min-h-11 px-4 py-2 rounded-lg text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 ${locked ? 'bg-tn-blue hover:bg-tn-blue-hover' : 'bg-tn-navy hover:bg-slate-800'}`}>{locked ? <Lock className="w-3 h-3" /> : <Play className="w-3 h-3" />}{locked ? 'Unlock premium test' : paper.attemptStatus === 'COMPLETED' ? 'View / re-attempt' : 'Start test'}</button></div>; })}</div>; }
