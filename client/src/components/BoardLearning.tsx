import { useState, useEffect } from "react";
import { api } from "../api";
import {BookOpen, Bookmark, CheckCircle, Calculator,FlaskConical,Globe,Languages,Palette} from "lucide-react";

const unique = (a: string[]) => [...new Set(a)];
const key = (l: any) => JSON.stringify([l.subjectId, l.chapter]);
const day = (d: number) => Math.floor((d + 19800000) / 86400000);
export function learningStats(data: any, attempts: any[], now: number) {
  const list: any[] = [...(data?.lessons || []), ...(data?.notes || [])];
  const activity: any[] = data?.activity || [];
  const byId = new Map(list.map((l) => [l.id, l]));
  const chapter = (id: string) => byId.get(id);
  const grouped = new Map<string, any[]>();
  for (const a of activity) {
    const item = chapter(a.resource);
    if (!item) continue;
    const c = key(item);
    if (!grouped.has(c)) grouped.set(c, []);
    grouped.get(c)!.push(a);
  }
  const history = (c: string) => grouped.get(c) || [];
  const complete = (c: string) =>
    history(c).find((a) => ["complete", "reopen"].includes(a.action))
      ?.action === "complete";
  const chapterList=(data?.chapters||[]).map((c:any)=>({...c,chapter:c.title}))
  const chapters = unique([...chapterList,...list].map(key));
  const days = new Set(
    [
      ...activity
        .filter((a) => ["complete", "answer"].includes(a.action))
        .map((a) => a.createdAt),
      ...attempts.map((a) => a.submittedAt).filter(Boolean),
    ].map((d) => day(Date.parse(d))),
  );
  let streak = 0;
  for (let n = day(now) - (days.has(day(now)) ? 0 : 1); days.has(n); n--)
    streak++;
  const accuracy = (c: string) => {
    const rows = history(c).filter((a) => a.correct != null);
    return rows.length
      ? Math.round((100 * rows.filter((a) => a.correct).length) / rows.length)
      : null;
  };
  return {
    list,
    mistakes: data?.mistakes || [],
    activity,
    chapters,chapterList,
    complete,
    streak,
    accuracy,
    progress: chapters.length
      ? Math.round((chapters.filter(complete).length * 100) / chapters.length) +
        "%"
      : "—",
  };
}
export function BoardLearning({
  page,
  subjects,
  portal,
  stats,
  go,
  refresh,
  now,
  attempts,
}: any) {
  const [subject, setSubject] = useState(""),
    [chapter, setChapter] = useState(""),
    [search, setSearch] = useState(""),
    [medium, setMedium] = useState(""),
    [difficulty, setDifficulty] = useState(""),
    [kind, setKind] = useState(""),
    [saved, setSaved] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [deadline, setDeadline] = useState(0),
    [answers, setAnswers] = useState<Record<string, string>>({}),
    [preview, setPreview] = useState("");
  const { chapters, complete, accuracy } = stats;
  const list = page === 11 ? [...stats.list, ...stats.mistakes] : stats.list;
  const activity =
    page === 11
      ? [
          ...stats.activity,
          ...stats.mistakes.map((m: any) => ({
            resource: m.id,
            id: m.id,
            action: "answer",
            value: m.original,
            correct: false,
            createdAt: m.createdAt,
          })),
        ]
      : stats.activity;
  useEffect(() => {
    const item = sessionStorage.getItem("board-focus");
    sessionStorage.removeItem("board-focus");
    if (item) {
      const [s, c] = JSON.parse(item);
      setSubject(s);
      setChapter(c);
    }
  }, [page]);
  function focus(s: string, c = "") {
    if (page === 1) {
      setSubject(s);
      setChapter(c);
    } else {
      sessionStorage.setItem("board-focus", JSON.stringify([s, c]));
      go(1);
    }
  }
  const latest = (id: string, actions: string[]) =>
    activity.find((a: any) => a.resource === id && actions.includes(a.action));
  const bookmarked = (id: string) =>
    latest(id, ["bookmark", "remove"])?.action === "bookmark";
  async function action(resource: string, action: string, value = "") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "pdf" || action === "pdf-download") {
        const file = await api.boardNote(portal, resource, action === "pdf-download");
        if (action === "pdf-download") {
          const link = document.createElement("a");
          link.href = file.url;
          link.download = "study-notes.pdf";
          link.rel = "noreferrer";
          document.body.appendChild(link);
          link.click();
          link.remove();
        } else setPreview(file.url);
      } else {
        await api.boardLearning(portal, false, { resource, action, value });
        await refresh();
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const name = (id: string) => subjects.find((s: any) => s.id === id)?.name;
  const cards = (
    <div className="bw-grid">
      {subjects.map((s: any) => {
        const Icon=({BookOpen,Calculator,FlaskConical,Globe,Languages,Palette} as any)[s.icon]||BookOpen
        const units = chapters.filter((c: string) => JSON.parse(c)[0] === s.id),
          done = units.filter(complete).length;
        return (
          <article key={s.id}>
            <Icon />
            <h3>{s.name}</h3>
            {units.length ? (
              <>
                <p>
                  {done} of {units.length} chapters ·{" "}
                  {Math.round((100 * done) / units.length)}%
                </p>
                <progress value={done} max={units.length} />
              </>
            ) : (
              <p>No chapters published yet.</p>
            )}
            <div>
              <button onClick={() => focus(s.id)}>Continue Learning →</button>
            </div>
          </article>
        );
      })}
      {!subjects.length && <p>Subjects will appear when published.</p>}
    </div>
  );
  const recent = activity
    .map((a: any) => list.find((l: any) => l.id === a.resource))
    .find(Boolean);
  const performance = chapters
    .filter((c: string) => accuracy(c) != null)
    .sort((a: string, b: string) => accuracy(a) - accuracy(b));
  const weak = performance.filter((c: string) => accuracy(c) < 60);
  const recommendations = (
    <>
      <h2>Recommended revision</h2>
      {weak.length ? (
        weak.map((c: string) => {
          const [s, ch] = JSON.parse(c);
          return (
            <button key={c} onClick={() => focus(s, ch)}>
              {name(s)} · {ch} · {accuracy(c)}%
            </button>
          );
        })
      ) : (
        <p>Chapters with practice accuracy below 60% will appear here.</p>
      )}
    </>
  );
  if (page === 0)
    return (
      <>
        {cards}
        <h2>Continue Learning</h2>
        {recent ? (
          <button onClick={() => focus(recent.subjectId, recent.chapter)}>
            {name(recent.subjectId)} · {recent.chapter} →
          </button>
        ) : (
          <p>Choose a subject and complete your first chapter.</p>
        )}
        {recommendations}
      </>
    );
  if (page === 10)
    return (
      <>
        {recommendations}
        <h2>Chapter accuracy</h2>
        {performance.length ? (
          performance.map((c: string) => {
            const [s, ch] = JSON.parse(c);
            return (
              <article key={c}>
                {name(s)} · {ch} · {accuracy(c)}%{" "}
                {accuracy(c) >= 80 ? " · Strong" : ""}
                <div>
                  <progress value={accuracy(c)} max="100" />
                </div>
              </article>
            );
          })
        ) : (
          <p>Attempt chapter MCQs to measure accuracy.</p>
        )}
        <h2>Score history</h2>
        {attempts.length >= 2 ? (
          <article>
            {[...attempts].reverse().map((a: any) => (
              <p key={a.id}>
                {a.paper.subject.name} · {a.paper.title}{" "}
                <progress value={Math.max(0, a.result.percentage)} max="100" />{" "}
                {a.result.percentage}%
              </p>
            ))}
            {performance.length > 0 && (
              <p>
                Estimated readiness ·{" "}
                {Math.round(
                  (attempts.reduce(
                    (n: number, a: any) => n + a.result.percentage,
                    0,
                  ) /
                    attempts.length +
                    performance.reduce(
                      (n: number, c: string) => n + accuracy(c),
                      0,
                    ) /
                      performance.length) /
                    2,
                )}
                %. Equal weight for average exam score and chapter accuracy.
                This estimate cannot predict official marks.
              </p>
            )}
          </article>
        ) : (
          <p>Complete two graded exams to compare scores.</p>
        )}
      </>
    );
  if (page === 1 && !subject) return cards;
  const resources = ["Revision", "Video", "Diagram", "Formula"];
  const quiz = list.filter((l: any) => l.kind === "Daily quiz");
  const todays=quiz.filter((q:any)=>q.quizDate)

  const rows = list.filter(
    (l: any) =>
      (page === 1 ||
        (page === 2 && !l.kind) ||
        (page === 3 && l.kind && !resources.includes(l.kind)) ||
        (page === 15 && (todays.length?todays.includes(l):l === quiz[day(now) % quiz.length])) ||
        (page === 11 &&
          activity.some(
            (a: any) => a.resource === l.id && a.correct === false,
          ))) &&
      (!subject || l.subjectId === subject) &&
      (!chapter || l.chapter === chapter) &&
      (!medium || l.medium === medium || l.medium === "BILINGUAL") &&
      (!difficulty || l.difficulty === difficulty) &&
      (!kind || l.kind === kind) &&
      (!saved || bookmarked(l.id)) &&
      (l.title + " " + l.chapter).toLowerCase().includes(search.toLowerCase()),
  );
  const timed = page === 3 || page === 15;
  const filter = (
    label: string,
    items: string[],
    v: string,
    set: (s: string) => void,
  ) => (
    <select aria-label={label} value={v} onChange={(e) => set(e.target.value)}>
      <option value="">All {label}</option>
      {items.map((i) => (
        <option key={i}>{i}</option>
      ))}
    </select>
  );
  return (
    <>
      {page===1&&<div className="bw-row">{stats.chapterList.filter((c:any)=>c.subjectId===subject).map((c:any)=><button key={c.id} className={chapter===c.title?'primary':''} onClick={()=>setChapter(chapter===c.title?'':c.title)}>{c.title} · {c.medium}</button>)}</div>}
      {page !== 15 && (
        <div className="bw-row">
          <select
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setChapter("");
            }}
          >
            <option value="">All subjects</option>
            {subjects.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {filter(
            "chapters",
            unique(
              list
                .filter((l: any) => !subject || l.subjectId === subject)
                .map((l: any) => l.chapter),
            ),
            chapter,
            setChapter,
          )}
          {filter("media", ["HINDI", "ENGLISH"], medium, setMedium)}
          {page === 3 && (
            <>
              {filter(
                "levels",
                ["Easy", "Medium", "Hard"],
                difficulty,
                setDifficulty,
              )}
              {filter(
                "types",
                ["MCQ", "Short answer", "Long answer", "PYQ"],
                kind,
                setKind,
              )}
            </>
          )}
          <input
            placeholder="Search materials"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button
            className={saved ? "primary" : ""}
            onClick={() => setSaved(!saved)}
          >
            Bookmarks
          </button>
        </div>
      )}
      {timed && (
        <button onClick={() => setDeadline(deadline ? 0 : now + 300000)}>
          {deadline
            ? Math.max(0, Math.ceil((deadline - now) / 1000)) + "s · Stop timer"
            : "Start 5-minute practice"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {!rows.length && (
        <p>
          {page === 11
            ? "Incorrect practice answers will appear here."
            : "No matching material has been published."}
        </p>
      )}
      {unique(rows.map(key)).map((c) => {
        const items = rows.filter((l: any) => key(l) === c);
        return (
          <section key={c}>
            <h2>
              {name(items[0].subjectId)} · {items[0].chapter}{" "}
              {accuracy(c) != null && " · " + accuracy(c) + "% accuracy"}
            </h2>
            <button
              disabled={busy}
              onClick={() =>
                action(items[0].id, complete(c) ? "reopen" : "complete")
              }
            >
              {complete(c) ? "✓ Completed · Reopen" : "Mark as Completed"}
            </button>
            {items.map((l: any) => {
              const id = l.id,
                history = activity.filter(
                  (a: any) => a.resource === id && a.action === "answer",
                ),
                last = history[0],
                mcq = ["MCQ", "Daily quiz"].includes(l.kind);
              return (
                <article key={id}>
                  <small>
                    {l.kind || "Study Notes"} · {l.medium} {l.difficulty}
                  </small>
                  <h3>{l.title}</h3>
                  {page === 11 && (
                    <p>
                      Original response · {history.at(-1)?.value} ·{" "}
                      {history.filter((a: any) => a.correct === false).length}{" "}
                      incorrect attempts
                    </p>
                  )}
                  <p>{l.description}</p>
                  {!l.kind ? (
                    <div className="bw-row">
                      <button className="primary" onClick={() => action(id, "pdf")}>Read PDF</button>
                      {l.allowDownload && <button disabled={busy} onClick={() => action(id, "pdf-download")}>Download PDF</button>}
                    </div>
                  ) : resources.includes(l.kind) ? (
                    ["Video", "Diagram"].includes(l.kind) ? (
                      <a target="_blank" rel="noreferrer" href={l.answer}>
                        Open {l.kind}
                      </a>
                    ) : (
                      <p>{l.answer}</p>
                    )
                  ) : (
                    <>
                      {mcq ? (
                        <div className="bw-row">
                          {l.options.map((o: string, i: number) => (
                            <button
                              className="primary"
                              key={i}
                              disabled={busy || (!!deadline && now >= deadline)}
                              onClick={() => action(id, "answer", "ABCD"[i])}
                            >
                              {"ABCD"[i]} · {o}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <>
                          <textarea
                            placeholder="Write your response"
                            value={answers[id] || ""}
                            onChange={(e) =>
                              setAnswers({ ...answers, [id]: e.target.value })
                            }
                          />
                          <button
                            disabled={
                              busy ||
                              !answers[id] ||
                              (!!deadline && now >= deadline)
                            }
                            onClick={() => action(id, "answer", answers[id])}
                          >
                            Compare with model answer
                          </button>
                        </>
                      )}
                      {last && (
                        <>
                          <p>
                            {mcq
                              ? last.correct
                                ? "Correct"
                                : "Incorrect"
                              : "Self-review"}{" "}
                            · You answered {last.value}
                          </p>
                          <p>
                            Answer · {l.answer} {l.explanation}
                          </p>
                          <details>
                            <summary>
                              Attempt history ({history.length})
                            </summary>
                            {history.map((a: any) => (
                              <p key={a.id}>
                                {new Date(a.createdAt).toLocaleString("en-IN", {
                                  timeZone: "Asia/Kolkata",
                                })}{" "}
                                · {a.value}
                              </p>
                            ))}
                          </details>
                        </>
                      )}
                    </>
                  )}
                  <div className="bw-row">
                    <button
                      aria-label="Bookmark"
                      disabled={busy}
                      onClick={() =>
                        action(id, bookmarked(id) ? "remove" : "bookmark")
                      }
                    >
                      <Bookmark
                        fill={bookmarked(id) ? "currentColor" : "none"}
                        size={18}
                      />
                    </button>
                    {page === 11 && (
                      <button
                        disabled={busy}
                        onClick={() => action(id, "revised")}
                      >
                        <CheckCircle size={15} />
                        {
                          activity.filter(
                            (a: any) =>
                              a.resource === id && a.action === "revised",
                          ).length
                        }{" "}
                        revisions · Mark as Revised
                      </button>
                    )}
                    <button
                      disabled={busy}
                      onClick={() => {
                        const message = prompt(
                          "Describe the issue. Omit personal details.",
                        );
                        if (message) action(id, "report", message);
                      }}
                    >
                      Report issue
                    </button>
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}
      {preview && (
        <div className="overlay">
          <article>
            <iframe title="Study PDF" src={preview} width="100%" height="450" />
            <a target="_blank" rel="noreferrer" href={preview}>
              Open PDF in a new tab
            </a>
            <button onClick={() => setPreview("")}>Close</button>
          </article>
        </div>
      )}
    </>
  );
}
