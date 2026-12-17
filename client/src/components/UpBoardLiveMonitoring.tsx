import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CameraOff, ChevronLeft, Expand, Loader2, RefreshCw, Search, ShieldCheck, Wifi, WifiOff } from 'lucide-react';
import { api } from '../api';

type StudentCamera = { attemptId: string; studentId: string; studentName: string; email: string; cameraSessionId: string | null; offer: string | null; cameraStatus: string; connectionStatus: string; deviceType?: string; startedAt: string; submittedAt: string | null; examinationStatus: string; answeredQuestions: number; totalQuestions?: number | null; lastSeenAt: string | null };
type MonitorData = { title: string; examinationMode: string; cameraMonitoringEnabled: boolean; serverNow: string; scheduledStartAt?: string | null; submissionDeadlineAt?: string | null; stats: { registered: number; takingExam: number; cameraOn: number; cameraOff: number; submitted: number }; students: StudentCamera[]; iceServers: any[] };

function waitForIceGathering(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; peer.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (peer.iceGatheringState === 'complete') finish(); };
    peer.addEventListener('icegatheringstatechange', check); window.setTimeout(finish, 5000);
  });
}

export function UpBoardLiveMonitoring({ paper, portal = 'up-board-class-10', onBack }: { paper: any; portal?: 'up-board-class-10' | 'cbse-class-10'; onBack: () => void }) {
  const [data, setData] = useState<MonitorData | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [cameraFilter, setCameraFilter] = useState('ALL');
  const [updatedAt, setUpdatedAt] = useState('');
  const [clock, setClock] = useState(Date.now());
  const [connectionOverrides, setConnectionOverrides] = useState<Record<string, string>>({});
  const peers = useRef<Record<string, RTCPeerConnection>>({});
  const videos = useRef<Record<string, HTMLVideoElement | null>>({});
  const offers = useRef<Record<string, string>>({});
  const failedOffers = useRef<Record<string, string>>({});

  const disconnectPeer = (sessionId: string) => { peers.current[sessionId]?.close(); delete peers.current[sessionId]; delete offers.current[sessionId]; if (videos.current[sessionId]) videos.current[sessionId]!.srcObject = null; };
  const connectStudent = async (student: StudentCamera, iceServers: any[]) => {
    if (!student.cameraSessionId || !student.offer || peers.current[student.cameraSessionId] || offers.current[student.cameraSessionId] === student.offer || failedOffers.current[student.cameraSessionId] === student.offer) return;
    const sessionId = student.cameraSessionId; offers.current[sessionId] = student.offer;
    try {
      const peer = new RTCPeerConnection({ iceServers: iceServers || [{ urls: 'stun:stun.l.google.com:19302' }] });
      peers.current[sessionId] = peer;
      peer.ontrack = (event) => { const target = videos.current[sessionId]; if (target && event.streams[0]) { target.srcObject = event.streams[0]; void target.play().catch(() => undefined); } };
      peer.onconnectionstatechange = () => { setConnectionOverrides((old) => ({ ...old, [sessionId]: peer.connectionState.toUpperCase() })); };
      await peer.setRemoteDescription({ type: 'offer', sdp: student.offer });
      const answer = await peer.createAnswer(); await peer.setLocalDescription(answer); await waitForIceGathering(peer);
      await api.answerBoardCameraSession(portal, sessionId, peer.localDescription?.sdp || answer.sdp || '');
    } catch (cause: any) {
      failedOffers.current[sessionId] = student.offer;
      disconnectPeer(sessionId); setConnectionOverrides((old) => ({ ...old, [sessionId]: 'FAILED' })); setError(`Camera SDP could not be applied for ${student.studentName}. A fresh student signalling session is required: ${cause.message || 'Unable to connect to a student camera.'}`);
    }
  };

  const refresh = async () => {
    try { const next = await api.getBoardCameraSessions(portal, paper.id); setData(next); setUpdatedAt(new Date().toLocaleTimeString('en-IN')); setError(''); } catch (cause: any) { setError(cause.message || 'Unable to load live camera monitoring.'); }
  };
  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 4000); return () => window.clearInterval(timer); }, [paper.id, portal]);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    if (!data) return;
    const current = new Set<string>();
    data.students.forEach((student) => { if (student.cameraSessionId) { current.add(student.cameraSessionId); void connectStudent(student, data.iceServers); } });
    Object.keys(peers.current).forEach((sessionId) => { if (!current.has(sessionId)) disconnectPeer(sessionId); });
  }, [data]);
  useEffect(() => () => { Object.keys(peers.current).forEach(disconnectPeer); }, []);

  const visibleStudents = useMemo(() => (data?.students || []).filter((student) => {
    const needle = query.trim().toLowerCase();
    const status = connectionOverrides[student.cameraSessionId || ''] || student.connectionStatus;
    return (!needle || student.studentName.toLowerCase().includes(needle) || student.studentId.toLowerCase().includes(needle))
      && (statusFilter === 'ALL' || student.examinationStatus === statusFilter)
      && (cameraFilter === 'ALL' || (cameraFilter === 'ON' ? student.cameraStatus === 'ON' : student.cameraStatus !== 'ON'));
  }), [data, query, statusFilter, cameraFilter, connectionOverrides]);
  const serverOffset = data ? new Date(data.serverNow).getTime() - clock : 0;
  const timeLeft = data?.submissionDeadlineAt ? Math.max(0, new Date(data.submissionDeadlineAt).getTime() - (clock + serverOffset)) : 0;
  const timeLabel = `${Math.floor(timeLeft / 3_600_000).toString().padStart(2, '0')}:${Math.floor((timeLeft % 3_600_000) / 60_000).toString().padStart(2, '0')}:${Math.floor((timeLeft % 60_000) / 1_000).toString().padStart(2, '0')}`;

  if (!data) return <section className="rounded-xl bg-white p-6 ring-1 ring-slate-200"><button type="button" onClick={onBack} className="mb-4 flex items-center gap-1 text-sm font-bold text-slate-700"><ChevronLeft size={18}/> Back to examinations</button>{error ? <p className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="animate-spin" size={16}/> Loading live monitoring…</p>}</section>;
  return <section className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 ring-1 ring-slate-200"><div><button type="button" onClick={onBack} className="mb-2 flex items-center gap-1 text-sm font-bold text-slate-600"><ChevronLeft size={17}/> Back</button><p className="text-xs font-bold uppercase tracking-wide text-blue-700">{portal === 'cbse-class-10' ? 'CBSE Class 10' : 'UP Board Class 10'}</p><h2 className="text-xl font-bold text-slate-900">Live Student Monitoring</h2><p className="text-sm text-slate-500">{data.title} · {data.examinationMode === 'ONLINE_MCQ' ? 'Online MCQ' : 'Written'} · Updated {updatedAt}</p></div><div className="flex items-center gap-3"><div className="rounded-lg bg-blue-50 px-3 py-2 text-sm font-bold text-blue-900">Time left {timeLabel}</div><button type="button" onClick={() => void refresh()} className="flex items-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-bold text-white"><RefreshCw size={16}/> Refresh</button></div></header>
    {!data.cameraMonitoringEnabled && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Live camera monitoring is disabled for this examination. Enable it in the exam settings before students join.</div>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{[['Registered', data.stats.registered, 'bg-blue-50 text-blue-900'], ['Taking exam', data.stats.takingExam, 'bg-indigo-50 text-indigo-900'], ['Camera ON', data.stats.cameraOn, 'bg-emerald-50 text-emerald-900'], ['Camera OFF', data.stats.cameraOff, 'bg-red-50 text-red-900'], ['Submitted', data.stats.submitted, 'bg-violet-50 text-violet-900']].map(([label, value, style]) => <div key={String(label)} className={`rounded-xl p-4 ${style}`}><p className="text-xs font-bold uppercase tracking-wide">{label}</p><p className="mt-1 text-3xl font-black">{value}</p></div>)}</div>
    <div className="flex flex-wrap gap-2 rounded-xl bg-white p-3 ring-1 ring-slate-200"><label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border px-3 py-2 text-sm"><Search size={16} className="text-slate-400"/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student name or roll number" className="min-w-0 flex-1 outline-none"/></label><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="ALL">All exam status</option><option value="IN_PROGRESS">Taking exam</option><option value="SUBMITTED">Submitted</option><option value="EXPIRED">Expired</option></select><select value={cameraFilter} onChange={(event) => setCameraFilter(event.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="ALL">All cameras</option><option value="ON">Camera ON</option><option value="OFF">Camera OFF</option></select></div>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{visibleStudents.length ? visibleStudents.map((student) => { const connection = connectionOverrides[student.cameraSessionId || ''] || student.connectionStatus; const videoId = student.cameraSessionId || student.attemptId; return <article key={student.attemptId} className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200"><div className="relative aspect-video bg-slate-900"><video ref={(node) => { videos.current[videoId] = node; }} className="h-full w-full object-cover" autoPlay playsInline muted /><span className={`absolute left-2 top-2 rounded-full px-2 py-1 text-xs font-bold text-white ${student.cameraStatus === 'ON' ? 'bg-emerald-600' : 'bg-red-600'}`}>{student.cameraStatus === 'ON' ? <><Camera className="mr-1 inline" size={13}/>Camera ON</> : <><CameraOff className="mr-1 inline" size={13}/>Camera OFF</>}</span>{student.cameraSessionId && <button type="button" onClick={() => videos.current[videoId]?.requestFullscreen?.()} className="absolute right-2 top-2 rounded bg-slate-900/70 p-1.5 text-white" title="Full screen"><Expand size={15}/></button>}{!student.cameraSessionId && <div className="absolute inset-0 flex flex-col items-center justify-center text-sm font-semibold text-slate-300"><CameraOff size={28}/><span className="mt-2">Camera not available</span></div>}</div><div className="p-3"><div className="flex items-start justify-between gap-2"><div><p className="font-bold text-slate-900">{student.studentName}</p><p className="text-xs text-slate-500">Roll / ID: {student.studentId}</p></div><span className={`rounded px-2 py-1 text-[11px] font-bold ${student.examinationStatus === 'SUBMITTED' ? 'bg-violet-50 text-violet-800' : 'bg-blue-50 text-blue-800'}`}>{student.examinationStatus.replaceAll('_', ' ')}</span></div><p className="mt-1 text-xs text-slate-500">Device: {student.deviceType || 'Unknown'}</p><p className="mt-2 text-xs text-slate-600">Progress: {student.totalQuestions ? `${student.answeredQuestions}/${student.totalQuestions}` : student.answeredQuestions ? `${student.answeredQuestions} answered` : 'Written paper'}{student.totalQuestions ? ` (${Math.round((student.answeredQuestions / student.totalQuestions) * 100)}%)` : ''}</p><p className={`mt-2 flex items-center gap-1 text-xs font-semibold ${connection === 'CONNECTED' ? 'text-emerald-700' : 'text-slate-500'}`}>{connection === 'CONNECTED' ? <Wifi size={14}/> : <WifiOff size={14}/>} {connection === 'CONNECTED' ? 'Connected' : connection === 'ENDED' ? 'Ended' : connection === 'FAILED' ? 'Connection failed' : 'Disconnected / waiting'}</p><p className="mt-2 flex items-center gap-1 text-[11px] text-slate-500"><ShieldCheck size={13}/> Live only · no recording</p></div></article>; }) : <p className="col-span-full rounded-xl bg-white p-6 text-center text-sm text-slate-500">No students match the current filters.</p>}</div>
  </section>;
}
