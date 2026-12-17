import { useEffect, useMemo, useState } from "react";
import { api } from "../api";

type Props = {
  portal: "up-board-class-10" | "cbse-class-10";
  subjects: any[];
  chapters: any[];
  onManageSubjects: () => void;
};

const blank = (subjectId = "") => ({
  subjectId,
  chapterId: "",
  chapter: "",
  title: "",
  description: "",
  medium: "BILINGUAL",
  premium: false,
  allowDownload: true,
});

async function isPdf(file: File) {
  if (file.type !== "application/pdf" || file.size > 15 * 1024 * 1024) return false;
  return String.fromCharCode(...new Uint8Array(await file.slice(0, 4).arrayBuffer())) === "%PDF";
}

export function BoardNotesManager({ portal, subjects, chapters, onManageSubjects }: Props) {
  const [notes, setNotes] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState<any>(blank(subjects[0]?.id));
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState("");

  const availableChapters = useMemo(
    () => chapters.filter((chapter) => chapter.subjectId === form.subjectId && chapter.status !== "ARCHIVED"),
    [chapters, form.subjectId],
  );
  const load = async () => {
    const response = await api.getUpBoardAdminNotes(portal);
    setNotes(response.notes || []);
  };
  useEffect(() => {
    void load().catch((cause) => setError(cause.message || "Unable to load notes."));
    void api.getBoardStorageStatus(portal).then((status) => {
      setStorageError(status.configured ? "" : `Private storage is not configured (${(status.missing || []).join(", ")}). PDF uploads are unavailable.`);
    }).catch((cause) => setStorageError(cause.message || "Private storage configuration could not be verified."));
  }, [portal]);

  const start = (note?: any) => {
    setError(""); setProgress(0); setFile(null); setSelected(note || null);
    setForm(note ? { subjectId: note.subjectId, chapterId: note.chapterId || "", chapter: note.chapter, title: note.title, description: note.description || "", medium: note.medium || "BILINGUAL", premium: !!note.premium, allowDownload: note.allowDownload !== false } : blank(subjects[0]?.id));
  };
  const save = async (publish: boolean) => {
    try {
      setBusy(true); setError(""); setProgress(0);
      if (!form.subjectId || !form.chapter || !form.title.trim()) throw new Error("Subject, chapter, and notes title are required.");
      if (file && !(await isPdf(file))) throw new Error("Choose a valid PDF up to 15 MB.");
      const draft = { ...form, isPublished: false };
      let note = (selected ? await api.updateUpBoardNote(portal, selected.id, draft) : await api.createUpBoardNote(portal, draft)).note;
      setSelected(note);
      if (file) {
        note = (await api.uploadUpBoardNotePdf(portal, note.id, file, setProgress)).note;
        setSelected(note); setFile(null);
      }
      if (publish) {
        if (!note.pdfAvailable) throw new Error("The draft was saved, but it cannot be published until a PDF is uploaded and verified.");
        note = (await api.updateUpBoardNote(portal, note.id, { ...form, isPublished: true })).note;
        setSelected(note);
      }
      await load();
    } catch (cause: any) {
      setError(cause.message || "Unable to save the note. The draft was retained where possible.");
    } finally { setBusy(false); }
  };
  const updatePublication = async (note: any, isPublished: boolean) => {
    try { setBusy(true); setError(""); await api.updateUpBoardNote(portal, note.id, { isPublished }); await load(); }
    catch (cause: any) { setError(cause.message || "Unable to update publication status."); }
    finally { setBusy(false); }
  };
  const preview = async (note: any) => {
    try { setError(""); window.open((await api.getUpBoardAdminNoteUrl(portal, note.id)).url, "_blank", "noopener,noreferrer"); }
    catch (cause: any) { setError(cause.message || "Unable to open the private PDF."); }
  };

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">{portal === "cbse-class-10" ? "CBSE" : "UP Board"} · active academic session</p><h2 className="text-2xl font-bold">Study Notes Management</h2></div><button onClick={() => start()} className="rounded border px-3 py-2 text-sm font-bold">+ New note</button></div>
    {error && <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {storageError && <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{storageError}</p>}
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_410px]">
      <section className="rounded-xl bg-white p-5 ring-1 ring-slate-200"><div className="mb-3 flex items-center justify-between"><h3 className="font-bold">Saved notes</h3><span className="text-sm text-slate-500">{notes.length}</span></div>{notes.map((note) => <article key={note.id} className="flex flex-wrap items-center justify-between gap-3 border-t py-3"><button onClick={() => start(note)} className="text-left"><b>{note.title}</b><p className="text-sm text-slate-500">{note.subject?.name} · {note.chapter} · {note.medium} · {note.isPublished ? "Published" : "Draft"}</p></button><div className="flex flex-wrap gap-2"><button disabled={!note.pdfAvailable} onClick={() => preview(note)} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-40">Preview</button><button disabled={busy || !note.pdfAvailable} onClick={() => updatePublication(note, !note.isPublished)} className="rounded border px-2 py-1 text-xs font-bold">{note.isPublished ? "Unpublish" : "Publish"}</button><button disabled={busy} onClick={async () => { if (!confirm(`Archive ${note.title}?`)) return; try { await api.deleteUpBoardNote(portal, note.id); if (selected?.id === note.id) start(); await load(); } catch (cause: any) { setError(cause.message || "Unable to archive note."); } }} className="rounded border border-red-200 px-2 py-1 text-xs font-bold text-red-700">Archive</button></div></article>)}{!notes.length && <p className="text-sm text-slate-500">No notes yet. Create a draft and attach a PDF.</p>}</section>
      <aside className="rounded-xl bg-white p-5 ring-1 ring-slate-200"><h3 className="font-bold">{selected ? "Edit note" : "Create note"}</h3><div className="mt-4 space-y-3">{!subjects.length ? <button onClick={onManageSubjects} className="w-full rounded border border-blue-300 p-3 text-sm font-bold text-blue-700">Add Subject first</button> : <><label className="block text-sm font-semibold">Subject<select value={form.subjectId} onChange={(event) => setForm({ ...form, subjectId: event.target.value, chapterId: "", chapter: "" })} className="mt-1 w-full rounded border p-2"><option value="">Select subject</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select></label><label className="block text-sm font-semibold">Chapter<select value={form.chapterId} onChange={(event) => { const chapter = availableChapters.find((item) => item.id === event.target.value); setForm({ ...form, chapterId: event.target.value, chapter: chapter?.title || "" }); }} className="mt-1 w-full rounded border p-2"><option value="">Select chapter</option>{availableChapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}</select></label>{form.subjectId && !availableChapters.length && <button onClick={onManageSubjects} className="text-sm font-bold text-blue-700">+ Add chapter</button>}<label className="block text-sm font-semibold">Notes title<input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="mt-1 w-full rounded border p-2"/></label><label className="block text-sm font-semibold">Description<textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} rows={3} className="mt-1 w-full rounded border p-2"/></label><label className="block text-sm font-semibold">Language<select value={form.medium} onChange={(event) => setForm({ ...form, medium: event.target.value })} className="mt-1 w-full rounded border p-2"><option value="BILINGUAL">Bilingual</option><option value="HINDI">Hindi</option><option value="ENGLISH">English</option></select></label><label className="block cursor-pointer rounded border border-dashed p-3 text-center text-sm font-bold text-blue-700">{selected ? "Replace PDF" : "Upload PDF"}<input type="file" accept="application/pdf" className="hidden" onChange={(event) => { setFile(event.target.files?.[0] || null); setProgress(0); }}/></label>{file && <p className="text-xs text-blue-800">{file.name} · {(file.size / 1048576).toFixed(2)} MB {progress > 0 && `· Uploading ${progress}%`}</p>}<label className="block text-sm"><input type="checkbox" checked={!!form.premium} onChange={(event) => setForm({ ...form, premium: event.target.checked })}/> Premium access</label><label className="block text-sm"><input type="checkbox" checked={form.allowDownload !== false} onChange={(event) => setForm({ ...form, allowDownload: event.target.checked })}/> Allow student downloads</label><div className="grid grid-cols-2 gap-2"><button disabled={busy} onClick={() => save(false)} className="rounded border px-3 py-2 text-sm font-bold disabled:opacity-50">Save Draft</button><button disabled={busy || !!storageError} onClick={() => save(true)} className="rounded bg-[#2563EB] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? "Saving…" : "Save & Publish"}</button></div></>}</div></aside>
    </div>
  </div>;
}
