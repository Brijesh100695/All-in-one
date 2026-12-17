import {BoardSupport} from './BoardSupport'
import { BoardSchedule, BoardBilling } from "./BoardSchedule";
import { BoardLearning, learningStats } from "./BoardLearning";
import { api } from "../api";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Library,
  NotebookText,
  ListChecks,
  Radio,
  ClipboardList,
  PenLine,
  Files,
  CalendarDays,
  Medal,
  ChartColumn,
  BookMarked,
  CreditCard,
  UserRound,
  CircleHelp,
  Bell,
  Menu,
  X,
  ChevronDown,
  LogOut,
  Flame,
  BookOpen,
  Target,
  Timer,
} from "lucide-react";
import "./board-workspace.css";
export type StudentActions = {
  user: any;
  language: "en" | "hi";
  setLanguage: (v: "en" | "hi") => void;
  logout: () => void;
  profile: () => void;
  pricing: () => void;
  legal: (type: "terms" | "privacy" | "refund" | "support") => void;
};
const labels = [
  "Dashboard",
  "My Subjects",
  "Study Notes",
  "Chapter-wise Practice",
  "Live Exams",
  "Mock Tests",
  "Written Exams",
  "PYQ & Model Papers",
  "Exam Calendar",
  "My Results",
  "Performance Analytics",
  "Mistake Notebook",
  "Plans & Subscription",
  "Student Profile",
  "Help & Support",
  "Daily Quiz",
];
const hindi = [
  "डैशबोर्ड",
  "मेरे विषय",
  "अध्ययन नोट्स",
  "अध्यायवार अभ्यास",
  "लाइव परीक्षाएँ",
  "मॉक टेस्ट",
  "लिखित परीक्षाएँ",
  "पुराने और मॉडल पेपर",
  "परीक्षा कैलेंडर",
  "मेरे परिणाम",
  "प्रदर्शन विश्लेषण",
  "गलती नोटबुक",
  "योजनाएँ और सदस्यता",
  "छात्र प्रोफ़ाइल",
  "सहायता",
  "दैनिक क्विज़",
];
const routes = [
  "dashboard",
  "subjects",
  "notes",
  "practice",
  "live",
  "mock",
  "written",
  "papers",
  "calendar",
  "results",
  "analytics",
  "mistakes",
  "plans",
  "profile",
  "help",
  "quiz",
];
const icons = [
  LayoutDashboard,
  Library,
  NotebookText,
  ListChecks,
  Radio,
  ClipboardList,
  PenLine,
  Files,
  CalendarDays,
  Medal,
  ChartColumn,
  BookMarked,
  CreditCard,
  UserRound,
  CircleHelp,
  Timer,
];
const groups = [
  "Learning Space",
  "Examination Center",
  "My Performance",
  "Account & Support",
];
// Daily Quiz is intentionally in Learning Space even though its route was
// added after the original sidebar. Keeping explicit IDs prevents a label
// array from silently dropping a real, published feature from navigation.
const navigationGroups = [[0, 1, 2, 3, 15], [4, 5, 6, 7, 8], [9, 10, 11], [12, 13, 14]];
const bounds = [0, 4, 9, 12, 15];
const date = (d: string) =>
  new Date(d).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }) + " IST";
const countdown = (ms: number) =>
  [
    Math.floor(ms / 3600000),
    Math.floor(ms / 60000) % 60,
    Math.floor(ms / 1000) % 60,
  ]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
type Props = StudentActions & {
  portal: string;
  data: any;
  papers: any[];
  attempts: any[];
  now: number;
  start: (p: any) => void;
  register: (p: any) => void;
  viewResult: (p: any) => void;
  result: any;
  closeResult: () => void;
  error: string;
  refresh: () => void;
  busyPaperId: string;
};
export function BoardWorkspace(props: Props) {
  const {
    user,
    portal,
    data,
    papers,
    attempts,
    now,
    language,
    setLanguage,
    error,
    result,
    busyPaperId,
  } = props;
  const read = () =>
    Math.max(0, routes.indexOf(location.hash.split("/").pop() || ""));
  const [page, setPage] = useState(read),
    [drawer, open] = useState(false),
    [bell, notify] = useState(false),
    [closed, collapse] = useState<number[]>([]);
  const [subject, choose] = useState(""),
    [search, find] = useState(""),
    [year, selectYear] = useState(""),
    [tab, select] = useState(0),
    [confirm, inspect] = useState<any>(null);
  const hidden:string[]=data?.settings?.hidden||[]
  const available=(i:number)=>!hidden.includes(({2:'notes',3:'practice',4:'live',5:'mock',6:'written',7:'papers',15:'quiz'} as Record<number,string>)[i])
  useEffect(()=>{if(data?.settings?.language) setLanguage(data.settings.language)},[data?.settings?.language])
  const names = language === "hi" ? hindi : labels;
  const go = (id: number) => {
    location.hash = "/" + portal + "/" + routes[id];
    open(false);
    notify(false);
  };
  useEffect(() => {
    function change() {
      setPage(read());
      open(false);
      notify(false);
      select(0);
      find("");
      selectYear("");
      choose("");
      inspect(null);
      props.closeResult();
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  const board = portal.startsWith("cbse") ? "CBSE" : "UP Board";
  const dashboard = data?.settings?.dashboard || {};
  const allSubjects: any[] = data?.subjects || [];
  const scheduled = papers.filter((p) => p.scheduledStartAt);
  const upcoming = scheduled.filter((p) =>
    ["LIVE", "UPCOMING"].includes(p.status),
  );
  const live = upcoming.some(
    (p) =>
      p.status === "LIVE" &&
      p.access === "allowed" &&
      p.isRegistered &&
      now < Date.parse(p.scheduledStartAt) + p.durationMinutes * 60000 &&
      (!p.submissionDeadlineAt || Date.parse(p.submissionDeadlineAt) > now),
  );
  const published = attempts.filter(
    (a) => a.result && a.status === "RESULT_PUBLISHED",
  );
  const avg = published.length
    ? Math.round(
        published.reduce((sum, a) => sum + a.result.percentage, 0) /
          published.length,
      ) + "%"
    : "—";
  const [learning, setLearning] = useState<any>(null),
    [failure, fail] = useState("");
  const selected: string[] = JSON.parse(
    learning?.activity.find((a: any) => a.action === "subjects")?.value || "[]",
  );
  const subjects = allSubjects.filter(
    (s) => !selected.length || selected.includes(s.id),
  );
  const notices = [
  ...(learning?.notices||[]).map((n:any)=>n.title+' · '+n.message),
    ...(learning?.notes || [])
      .slice(0, 2)
      .map((n: any) => "Study Notes · " + n.title),
    data?.portal?.officialNotice,
    ...upcoming.map((p) => p.title + " · " + date(p.scheduledStartAt)),
    ...published.slice(0, 3).map((a) => "Result published · " + a.paper.title),
  ].filter(Boolean);
  const tabs =
    page === 4
      ? ["Upcoming", "Live", "Completed"]
      : page === 7
        ? ["Previous Year Papers", "Model Papers", "Full Syllabus Papers"]
        : [];
  const filtered = papers.filter(
    (p) =>
      (!subject || p.subjectId === subject) &&
      (!year || String(p.examinationYear) === year) &&
      p.title.toLowerCase().includes(search.toLowerCase()) &&
      (page === 4
        ? p.scheduledStartAt &&
          (tab === 2
            ? !["LIVE", "UPCOMING"].includes(p.status)
            : p.status === ["UPCOMING", "LIVE"][tab])
        : page === 5
          ? !p.scheduledStartAt && p.examinationMode === "ONLINE_MCQ"
          : page === 6
            ? p.examinationMode !== "ONLINE_MCQ"
            : page === 7
              ? p.paperType ===
                ["PREVIOUS_YEAR", "MODEL_PAPER", "FULL_SYLLABUS"][tab]
              : !!p.scheduledStartAt),
  );
  const [file, setFile] = useState(""),
    [fileError, fileFail] = useState("");
  async function asset(id: string, kind: string) {
    try {
      fileFail("");
      setFile((await api.boardResource(portal, id, kind)).url);
    } catch (e: any) {
      fileFail(e.message);
    }
  }
  function exams(items: any[]) {
    return items.length ? (
      <div className="bw-grid">
        {items.map((p) => {
          const locked = p.access !== "allowed",
            waiting = p.status === "UPCOMING",
            needs = p.registrationRequired && !p.isRegistered && !p.attempt;
          const ended = [
            "COMPLETED",
            "CANCELLED",
            "ENTRY_CLOSED",
            "SUBMITTED",
            "RESULT_PUBLISHED",
          ].includes(p.status);
          const canRegister =
            needs &&
            (!p.registrationOpenAt ||
              Date.parse(p.registrationOpenAt) <= now) &&
            (!p.registrationCloseAt ||
              Date.parse(p.registrationCloseAt) >= now);
          return (
            <article key={p.id}>
              <small>
                {p.subject.name} · {p.status.replaceAll("_", " ")} ·{" "}
                {p.accessType}
              </small>
              <h3>{p.title}</h3>
              <p>
                {p.paperType === "PREVIOUS_YEAR" &&
                p.sourceType?.startsWith("OFFICIAL_")
                  ? "Verified Official Previous Year Paper"
                  : p.paperType === "MODEL_PAPER"
                    ? "Practice Model Paper"
                    : p.paperType.replaceAll("_", " ")}{" "}
                · {p.examinationYear}
              </p>
              <p>
                {p.examinationMode.replaceAll("_", " ")} · {p.durationMinutes}{" "}
                min · {p.maximumMarks} marks · {p.totalQuestions} questions
              </p>
              {p.scheduledStartAt && (
                <p>
                  {date(p.scheduledStartAt)}{" "}
                  {waiting &&
                    countdown(
                      Math.max(0, Date.parse(p.scheduledStartAt) - now),
                    )}
                </p>
              )}
              {p.registrationRequired && (
                <p>
                  {p.isRegistered ? "Registered" : "Registration required"}{" "}
                  {p.registrationCloseAt &&
                    " · Closes " + date(p.registrationCloseAt)}
                </p>
              )}
              {page === 7 && !locked && (
                <div>
                  {p.allowPaperDownload &&
                    p.questionPaperAvailable &&
                    !p.scheduledStartAt && (
                      <button onClick={() => asset(p.id, "paper")}>
                        Preview PDF
                      </button>
                    )}
                  {p.answerKeyReleaseAt &&
                    Date.parse(p.answerKeyReleaseAt) <= now &&
                    p.answerKeyAvailable && (
                      <button onClick={() => asset(p.id, "key")}>
                        Answer key
                      </button>
                    )}
                </div>
              )}
              {!ended && (
                <button
                  className="primary"
                  disabled={
                    !!busyPaperId ||
                    (!locked && (needs ? !canRegister : waiting))
                  }
                  onClick={() =>
                    locked ? go(12) : needs ? props.register(p) : inspect(p)
                  }
                >
                  {locked
                    ? "View plans"
                    : needs
                      ? "Register Now"
                      : waiting
                        ? "Upcoming"
                        : p.attempt
                          ? "Resume Test"
                          : "Start Exam"}
                </button>
              )}
            </article>
          );
        })}
      </div>
    ) : (
      <p>No matching exams. Check the calendar for new dates.</p>
    );
  }
  const history = (items: any[]) =>
    items.length ? (
      items.map((a) => (
        <article key={a.id}>
          <small>
            {a.paper.subject.name} · {a.status.replaceAll("_", " ")}
          </small>
          <h3>{a.paper.title}</h3>
          <p>
            {a.receiptCode} {a.submittedAt && date(a.submittedAt)}
          </p>
          {a.status === "RESULT_PUBLISHED" && a.result && (
            <button
              className="primary"
              disabled={!!busyPaperId}
              onClick={() => props.viewResult({ ...a.paper, attempt: a })}
            >
              {a.result.obtainedMarks}/{a.result.maximumMarks} · View report
            </button>
          )}
        </article>
      ))
    ) : (
      <p>Your attempts will appear here.</p>
    );
  async function reload() {
    try {
      setLearning(await api.boardLearning(portal));
      fail("");
    } catch (e: any) {
      fail(e.message);
    }
  }
  useEffect(() => {
    if (data) reload();
  }, [data]);
  useEffect(() => {
    // Lightweight refresh keeps externally published board content current
    // without making browser storage authoritative or reloading the page.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void props.refresh();
        void reload();
      }
    }, 45_000);
    return () => window.clearInterval(timer);
  }, [portal]);
  const stats = learningStats(
    selected.length
      ? {
          ...learning,
          chapters:learning.chapters?.filter((c:any)=>selected.includes(c.subjectId)),
          lessons: learning.lessons.filter((l: any) =>
            selected.includes(l.subjectId),
          ),
          notes: learning.notes.filter((l: any) =>
            selected.includes(l.subjectId),
          ),
        }
      : learning,
    attempts,
    now,
  );
  const term = learning?.term;
  const session = term?.session || "Session not announced";
  const subjectCards = failure ? (
    <article role="alert">
      {failure}
      <button onClick={reload}>Retry</button>
    </article>
  ) : !learning ? (
    <p>Loading study materials…</p>
  ) : (
    <BoardLearning
      key={page}
      {...{ page, subjects, portal, stats, go, now }}
      attempts={published}
      refresh={reload}
    />
  );
  const logo = (
    <>
      <img src="/logo.jpg" alt="" width="34" height="34" />
      <strong>All in One CBT Station</strong>
    </>
  );
  const active = (i: number) => page >= bounds[i] && page < bounds[i + 1];
  return (
    <div className="bw">
      {drawer && (
        <button
          aria-label="Dismiss"
          className="shade"
          onClick={() => open(false)}
        />
      )}
      <aside className={drawer ? "shown" : ""}>
        <div className="bw-row">
          {logo}
          <button
            className="mobile"
            aria-label="Close"
            onClick={() => open(false)}
          >
            <X />
          </button>
        </div>
        <p>
          {board} · Class 10 · {session}
        </p>
        <nav>
          {groups.map((g, i) => (
            <section key={g}>
              <button
                aria-expanded={!closed.includes(i)}
                className="group-title"
                onClick={() =>
                  collapse(
                    closed.includes(i)
                      ? closed.filter((n) => n !== i)
                      : [...closed, i],
                  )
                }
              >
                {g}
                <ChevronDown size={14} />
              </button>
              {!closed.includes(i) &&
                navigationGroups[i].map((j) => {
                  if(!available(j))return null;const Icon = icons[j];
                  return (
                    <button
                      key={j}
                      aria-current={page === j ? "page" : undefined}
                      onClick={() => go(j)}
                    >
                      <Icon size={18} />
                      {names[j]}
                      {j === 4 && live && <b>LIVE</b>}
                    </button>
                  );
                })}
            </section>
          ))}
        </nav>
        <button onClick={() => setLanguage(language === "en" ? "hi" : "en")}>
          English / हिंदी
        </button>
        <button onClick={props.logout}>
          <LogOut size={17} /> Sign Out
        </button>
      </aside>
      <header>
        <button className="mobile" aria-label="Menu" onClick={() => open(true)}>
          <Menu />
        </button>
        {logo}
        <button aria-label="Notifications" onClick={() => notify(!bell)}>
          <Bell size={20} />
        </button>
        <button className="avatar" onClick={() => go(13)}>
          {user.name?.[0]}
        </button>
      </header>
      <main>
        {bell && (
          <article>
            <h2>Notifications</h2>
            {notices.length
              ? notices.map((n, i) => <p key={i}>{n}</p>)
              : "No notices yet."}
          </article>
        )}
        {error && (
          <article role="alert">
            {error} <button onClick={props.refresh}>Retry</button>
          </article>
        )}
        {!data ? (
          !error && (
            <article className="animate-pulse">
              Loading your subjects and examinations…
            </article>
          )
        ) : (
          <>
            {page === 0 ? (
              <>
                <article className="welcome">
                  <small>
                    {board} · Class 10 · {session}
                  </small>
                  <h1>{dashboard.welcomeTitle || (language === "hi" ? "स्वागत है" : "Welcome back")}, {user.name}</h1>
                  {learning?.planRequired && <small className="block">Open Plans &amp; Subscription to unlock study materials and exams.</small>}
                  {data.settings?.welcome&&<small className="block">{data.settings.welcome}</small>}
                  {dashboard.banner && <small className="block">{dashboard.banner}</small>}
                  {term?.examAt && Date.parse(term.examAt) > now && (
                    <small>
                      {Math.ceil((Date.parse(term.examAt) - now) / 86400000)}{" "}
                      days to board exams · {date(term.examAt)}
                    </small>
                  )}
                </article>
                <div className="stats">
                  {[
                    attempts.filter((a) => a.submittedAt).length,
                    avg,
                    stats.progress,
                    learning
                      ? stats.streak + (stats.streak === 1 ? " day" : " days")
                      : "—",
                  ].map((v, i) => {
                    const Icon = [ListChecks, Target, BookOpen, Flame][i];
                    return (
                      <article key={i}>
                        <Icon />
                        <h2>{v}</h2>
                        <p>
                          {
                            [
                              "Tests completed",
                              "Average marks",
                              "Syllabus completion",
                              "Study streak",
                            ][i]
                          }
                        </p>
                      </article>
                    );
                  })}
                </div>
                <h2>Quick Access</h2>
                <div className="quick">
                  {(Array.isArray(dashboard.quickAccess) && dashboard.quickAccess.length ? dashboard.quickAccess.map((route: string) => routes.indexOf(route)).filter((i: number) => i >= 0) : [2, 5, 6, 7, 15, 9]).filter(available).map((i) => {
                    const Icon = icons[i];
                    return (
                      <button key={i} onClick={() => go(i)}>
                        <Icon />
                        {i === 15
                          ? "Daily Quiz"
                          : i === 7
                            ? "PYQ Papers"
                            : names[i]}
                      </button>
                    );
                  })}
                </div>
                <h2>Upcoming Examinations</h2>
                {exams(upcoming.slice(0, 3))}
                <h2>My Subjects</h2>
                {subjectCards}
                <h2>Recent Results</h2>
                {history(published.slice(0, 2))}
                <h2>Important Notices</h2>
                {(learning?.notices||[]).map((n:any)=><p key={n.id}><strong>{n.title}</strong> · {n.message}</p>)}
                <p>{data.portal.officialNotice || "No new announcements."}</p>
                <h2>Recent Activity</h2>
                {history(attempts.slice(0, 3))}
              </>
            ) : (
              <h1>{names[page] || "Daily Quiz"}</h1>
            )}
            {!available(page)&&<p>This feature is currently unavailable.</p>} {available(page)&&[1, 2, 3, 10, 11, 15].includes(page) && subjectCards}
            {available(page)&&page >= 4 && page <= 8 && (
              <>
                <div className="bw-row">
                  {tabs.map((t, i) => (
                    <button
                      key={t}
                      className={tab === i ? "primary" : ""}
                      onClick={() => select(i)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <div className="bw-row">
                  <select
                    value={subject}
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="">All subjects</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="Search papers"
                    value={search}
                    onChange={(e) => find(e.target.value)}
                  />
                  <select
                    value={year}
                    onChange={(e) => selectYear(e.target.value)}
                  >
                    <option value="">All years</option>
                    {[...new Set(papers.map((p) => p.examinationYear))].map(
                      (y) => (
                        <option key={y}>{y}</option>
                      ),
                    )}
                  </select>
                </div>
                {page === 8 && (
                  <BoardSchedule
                    papers={filtered}
                    now={now}
                    notice={data.portal.officialNotice}
                  />
                )}
                {exams(filtered)}
                {page === 6 && (
                  <>
                    <h2>My answer sheets</h2>
                    {history(
                      attempts.filter(
                        (a) => a.paper.examinationMode !== "ONLINE_MCQ",
                      ),
                    )}
                  </>
                )}
              </>
            )}
            {page === 9 && history(attempts)}
            {page === 10 && (
              <>
                <article>
                  Average score · {avg} across {published.length} published
                  results
                </article>
                <h2>Subject scores and time spent</h2>
                {allSubjects.map((s) => {
                  const rows = published.filter(
                    (a) => a.paper.subjectId === s.id,
                  );
                  if (!rows.length) return null;
                  return (
                    <article key={s.id}>
                      <h3>{s.name}</h3>
                      <p>
                        {Math.round(
                          rows.reduce(
                            (sum, a) => sum + a.result.percentage,
                            0,
                          ) / rows.length,
                        )}
                        % across {rows.length} tests ·{" "}
                        {Math.round(
                          rows.reduce(
                            (sum, a) =>
                              sum +
                              Math.max(
                                0,
                                Date.parse(a.submittedAt) -
                                  Date.parse(a.startedAt),
                              ),
                            0,
                          ) / 60000,
                        )}{" "}
                        minutes including upload time
                      </p>
                    </article>
                  );
                })}
                {history(published)}
              </>
            )}
            {page === 12 && <BoardBilling portal={portal} />}
            {page === 12 && (
              <article>
                <h3>Free and premium access</h3>
                <p>
                  {papers
                    .filter((p) => p.access === "allowed")
                    .map((p) => p.title)
                    .join(" · ") || "No unlocked papers yet."}
                </p>
                <button className="primary" onClick={props.pricing}>
                  Compare plans
                </button>
              </article>
            )}
            {page === 13 && (
              <article>
                <h3>{user.name}</h3>
                <p>
                  {board} · Class 10 · {session} · {user.email}
                </p>
                {learning && (
                  <form
                    key={selected.join()}
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const ids = new FormData(e.currentTarget).getAll(
                        "subjects",
                      );
                      try {
                        await api.boardLearning(portal, false, {
                          action: "subjects",
                          ids,
                        });
                        await reload();
                      } catch (err: any) {
                        fail(err.message);
                      }
                    }}
                  >
                    <h3>My subjects</h3>
                    <p>Leave all unchecked to follow the full syllabus.</p>
                    {allSubjects.map((s) => (
                      <label className="bw-row" key={s.id}>
                        <input
                          name="subjects"
                          type="checkbox"
                          value={s.id}
                          defaultChecked={selected.includes(s.id)}
                        />
                        {s.name}
                      </label>
                    ))}
                    <button className="primary">Save subjects</button>
                  </form>
                )}
                {failure && <p role="alert">{failure}</p>}
                <button onClick={props.profile}>Edit profile & settings</button>
              </article>
            )}
            {page===14&&<BoardSupport portal={portal}/>}{page === 14 && (
              <article>
                {[
                  [
                    "How do I join an exam?",
                    "Register before the deadline if required. Open Live Exams at the scheduled time.",
                  ],
                  [
                    "How do I submit written work?",
                    "Upload clear images or a PDF during the final upload window. Confirm submission and keep your receipt.",
                  ],
                  [
                    "Payment pending?",
                    "Keep your order reference and contact support before paying again.",
                  ],
                ].map(([q, a]) => (
                  <details key={q}>
                    <summary>{q}</summary>
                    <p>{a}</p>
                  </details>
                ))}
                <button
                  className="primary"
                  onClick={() => props.legal("support")}
                >
                  Contact support or report an issue
                </button>
              </article>
            )}
            {fileError && <p role="alert">{fileError}</p>}
            {file && (
              <div className="overlay">
                <article>
                  <iframe title="Paper" width="100%" height="440" src={file} />
                  <a href={file} target="_blank" rel="noreferrer">
                    Open / download
                  </a>
                  <button onClick={() => setFile("")}>Close</button>
                </article>
              </div>
            )}
            {confirm && (
              <div className="overlay">
                <article>
                  <h2>{confirm.title}</h2>
                  <p>
                    {confirm.durationMinutes} minutes · {confirm.maximumMarks}{" "}
                    marks
                  </p>
                  {Array.isArray(confirm.instructions) &&
                    confirm.instructions.map((v: string) => <p key={v}>{v}</p>)}
                  <button onClick={() => inspect(null)}>Cancel</button>
                  <button
                    className="primary"
                    onClick={() => {
                      props.start(confirm);
                      inspect(null);
                    }}
                  >
                    Begin exam
                  </button>
                </article>
              </div>
            )}
            {result && (
              <div className="overlay">
                <article>
                  <h2>{result.paper.title}</h2>
                  <h3>
                    {result.result.obtainedMarks}/{result.result.maximumMarks} ·{" "}
                    {result.result.percentage}%
                  </h3>
                  <p>{result.evaluation.overallFeedback}</p>
                  {["CORRECT", "INCORRECT", "UNATTEMPTED"].map((status) => (
                    <p key={status}>
                      {status} ·{" "}
                      {
                        result.evaluation.questionMarks.filter(
                          (m: any) => m.status === status,
                        ).length
                      }
                    </p>
                  ))}
                  {result.evaluation.questionMarks.map((m: any) => (
                    <p key={m.id}>
                      Q{m.question.questionNumber} · {m.obtainedMarks}/
                      {m.question.maximumMarks} · {m.status} {m.remarks}
                    </p>
                  ))}
                  {result.checkedCopyUrl && (
                    <a
                      href={result.checkedCopyUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Evaluated copy
                    </a>
                  )}
                  <button onClick={() => print()}>Print / Save PDF</button>
                  <button onClick={props.closeResult}>Close</button>
                </article>
              </div>
            )}
          </>
        )}
        <footer>
          All in One CBT Station{" "}
          <button onClick={() => go(14)}>Help & Support</button>
          {(["privacy", "terms", "refund"] as const).map((t) => (
            <button key={t} onClick={() => props.legal(t)}>
              {t}
            </button>
          ))}
        </footer>
      </main>
      <div className="bottom mobile">
        {["Home", "Learn", "Exams", "Results", "Profile"].map((t, i) => {
          const j = [0, 1, [4,5,6,7,8].find(available)??8, 9, 13][i],
            Icon = icons[j];
          return (
            <button
              key={t}
              className={
                (
                  i === 0
                    ? page === 0
                    : i === 1
                      ? (active(0) && page !== 0) || page === 15
                      : active(i - 1)
                )
                  ? "current"
                  : ""
              }
              onClick={() => go(j)}
            >
              <Icon size={18} />
              {t}
            </button>
          );
        })}
      </div>
    </div>
  );
}
