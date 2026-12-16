import { useState, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  LayoutDashboard,
  PanelsTopLeft,
  Library,
  NotebookText,
  ListChecks,
  Files,
  Timer,
  ClipboardList,
  Radio,
  PenLine,
  CalendarDays,
  FileCheck,
  Medal,
  ChartColumn,
  Users,
  CreditCard,
  Wallet,
  Bell,
  MessagesSquare,
  Settings,
  History,
  ChevronDown,
  LogOut,
  ArrowLeft,
  Menu,
  X,
  PanelLeft,
  RefreshCw,
  ArrowUpRight,
} from "lucide-react";
import { api } from "../api";
import { BoardNotesManager } from "./BoardNotesManager";
import { UpBoardPaperEditor } from "./UpBoardPaperEditor";
import { BoardLearningAdmin } from "./BoardLearningAdmin";
import { AdminForms } from "./BoardAdminForms";
import { Reports, Records, formatTime, examState } from "./BoardReports";
import "./board-admin.css";

const labels = [
  "Admin Dashboard",
  "Board & Academic Session",
  "Subjects & Chapters",
  "Study Notes",
  "Question Bank",
  "PYQ & Model Papers",
  "Daily Quiz",
  "Mock Tests",
  "Live Examinations",
  "Written Examinations",
  "Exam Calendar",
  "Manual Evaluation",
  "Results Management",
  "Performance Analytics",
  "Student Management",
  "Plans & Subscriptions",
  "Answer Sheet Management",
  "Notices & Notifications",
  "Support Requests",
  "Student Dashboard Settings",
  "Activity Logs",
];
const icons = [
  LayoutDashboard,
  PanelsTopLeft,
  Library,
  NotebookText,
  ListChecks,
  Files,
  Timer,
  ClipboardList,
  Radio,
  PenLine,
  CalendarDays,
  FileCheck,
  Medal,
  ChartColumn,
  Users,
  CreditCard,
  Wallet,
  Bell,
  MessagesSquare,
  Settings,
  History,
];
const groups = [
  "Overview",
  "Content Management",
  "Examination Management",
  "Evaluation & Reports",
  "Student & Business",
  "System",
];
const boundaries = [0, 2, 7, 11, 14, 19, 21];
const quick = [
  "Create Mock Test",
  "Schedule Live Exam",
  "Create Written Exam",
  "Upload Study Notes",
  "Evaluate Answer Sheets",
  "Publish Notice",
  "Manage Students",
];
const boards = {
  "up-board-class-10": "UP Board Class 10",
  "cbse-class-10": "CBSE Class 10",
};
type Portal = keyof typeof boards;
export type ConsoleProps = {
  data: any;
  portal: Portal;
  page: number;
  go: (n: number) => void;
  run: (task: () => Promise<unknown>, message?: string) => Promise<boolean>;
  save: (body: any) => Promise<boolean>;
  open: (id: string) => void;
  busy: boolean;
};
export function BoardAdmin({
  initialPortal,
  back,
  evaluation,
}: {
  initialPortal: Portal;
  back: () => void;
  evaluation: (item: any, portal: Portal, exit: () => void) => ReactNode;
}) {
  const [portal, switchTo] = useState(initialPortal);
  const [session, select] = useState("");
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return createPortal(
    <Workspace
      key={portal + session}
      {...{ portal, session, back, evaluation }}
      change={(p, s) => {
        switchTo(p);
        select(s);
      }}
    />,
    document.body,
  );
}
function Workspace({
  portal,
  session,
  back,
  evaluation,
  change,
}: {
  portal: Portal;
  session: string;
  back: () => void;
  evaluation: (item: any, portal: Portal, exit: () => void) => ReactNode;
  change: (p: Portal, s: string) => void;
}) {
  const [page, setPage] = useState(0),
    [closed, collapse] = useState<number[]>([]),
    [drawer, toggle] = useState(false),
    [compact, shrink] = useState(false),
    [data, setData] = useState<any>(),
    [selected, review] = useState<any>(),
    [error, fail] = useState(""),
    [info, show] = useState(""),
    [busy, lock] = useState(false);
  const main = useRef<HTMLDivElement>(null),
    generation = useRef(0);
  async function load() {
    const g = ++generation.current;
    try {
      const [dashboard, subjects, papers, learning] = await Promise.all([
        api.boardConsole(portal, session),
        api.getBoardSubjects(portal),
        api.getBoardAdminPapers(portal),
        api.boardLearning(portal, true),
      ]);
      if (g !== generation.current) return;
      setData({
        ...dashboard,
        subjects: subjects.subjects,
        bank: learning.lessons.filter(
          (l: any) => l.session === dashboard.session,
        ),
        details: papers.papers.filter((p: any) =>
          dashboard.papers.some((x: any) => x.id === p.id),
        ),
      });
      fail("");
    } catch (e: any) {
      if (g === generation.current) fail(e.message);
    }
  }
  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [portal, session]);
  function go(n: number) {
    toggle(false);
    setPage(n);
    show("");
    fail("");
    main.current?.scrollTo(0, 0);
    if (data) void load();
  }
  async function run(task: () => Promise<unknown>, message = "Saved") {
    if (busy) return false;
    lock(true);
    fail("");
    show("");
    try {
      await task();
      await load();
      show(message);
      return true;
    } catch (e: any) {
      fail(e.message);
      return false;
    } finally {
      lock(false);
    }
  }
  const save = (body: any) =>
    run(() => api.boardConsole(portal, session, body));
  const open = async (id: string) => {
    try {
      review((await api.getBoardSubmission(portal, id)).attempt);
    } catch (e: any) {
      fail(e.message);
    }
  };
  const props: ConsoleProps = { portal, page, go, data, run, save, open, busy };
  const historical = session && session !== data?.term?.session;
  const section = groups[boundaries.findIndex((n) => n > page) - 1];
  const papers = data?.details.filter((p: any) =>
    page === 8
      ? !!p.scheduledStartAt
      : page === 9
        ? p.examinationMode !== "ONLINE_MCQ"
        : page === 7
          ? p.examinationMode === "ONLINE_MCQ"
          : true,
  );
  if (selected)
    return (
      <div className="ba-eval">
        {evaluation(selected, portal, () => {
          review(null);
          void load();
        })}
      </div>
    );
  return (
    <div
      className={
        "ba " + (compact ? "ba-compact " : "") + (drawer ? "ba-open" : "")
      }
    >
      {drawer && (
        <button
          aria-label="Close navigation"
          className="ba-shade"
          onClick={() => toggle(false)}
        />
      )}
      <aside className="ba-side">
        <div className="ba-logo">
          <img src="/logo.jpg" alt="" />
          <span>
            All in One <small>Board Examinations</small>
          </span>
          <button
            aria-label="Close"
            className="ba-mobile"
            onClick={() => toggle(false)}
          >
            <X />
          </button>
        </div>
        <nav>
          {groups.map((name, i) => (
            <section key={i}>
              <button
                className="ba-group"
                aria-expanded={!closed.includes(i)}
                onClick={() =>
                  collapse(
                    closed.includes(i)
                      ? closed.filter((j) => j !== i)
                      : [...closed, i],
                  )
                }
              >
                {name}
                <ChevronDown size={14} />
              </button>
              {(!closed.includes(i) || compact) &&
                labels.map((label, n) => {
                  const Icon = icons[n];
                  return (
                    n >= boundaries[i] &&
                    n < boundaries[i + 1] && (
                      <button
                        key={label}
                        title={label}
                        aria-current={page === n ? "page" : undefined}
                        onClick={() => go(n)}
                      >
                        <Icon size={17} />
                        <span>{label}</span>
                      </button>
                    )
                  );
                })}
            </section>
          ))}
        </nav>
        <button title="Back to Global Admin" onClick={back}>
          <ArrowLeft size={18} />
          <span>Back to Global Admin</span>
        </button>
        <button
          title="Sign Out"
          onClick={() => {
            api.logout();
            location.assign("/");
          }}
        >
          <LogOut size={18} />
          <span>Sign Out</span>
        </button>
      </aside>
      <div className="ba-main" ref={main}>
        <header className="ba-bar">
          <button
            aria-label="Menu"
            className="ba-mobile"
            onClick={() => toggle(true)}
          >
            <Menu />
          </button>
          <button
            aria-label="Collapse sidebar"
            className="ba-desktop"
            onClick={() => shrink(!compact)}
          >
            <PanelLeft size={20} />
          </button>
          <strong>Board Examinations</strong>
          <button aria-label="Refresh" onClick={() => load()}>
            <RefreshCw size={17} />
          </button>
          <select
            aria-label="Board"
            value={portal}
            disabled={busy}
            onChange={(e) => change(e.target.value as Portal, "")}
          >
            {Object.entries(boards).map(([s, t]) => (
              <option key={s} value={s}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label="Academic session"
            disabled={busy}
            value={session}
            onChange={(e) =>
              e.target.value === "new" ? go(1) : change(portal, e.target.value)
            }
          >
            <option value="">
              {data?.term?.session || "Set session"} · Current
            </option>
            {data?.sessions
              .filter((s: string) => s !== data.term?.session)
              .map((s: string) => (
                <option key={s}>{s}</option>
              ))}
            <option value="new">Manage sessions</option>
          </select>
        </header>
        <main className="ba-body">
          <div className="ba-heading">
            <div>
              <small>
                {boards[portal]} / {section}
              </small>
              <h1>{labels[page]}</h1>
            </div>
            {data && <small>Updated {formatTime(data.serverNow)}</small>}
          </div>
          {error && (
            <div className="ba-error" role="alert">
              {error} <button onClick={() => load()}>Retry</button>
            </div>
          )}
          {info && !error && (
            <div role="status" className="ba-success">
              {info}
            </div>
          )}
          {!data ? (
            !error && (
              <div className="ba-card animate-pulse">
                Loading board records…
              </div>
            )
          ) : (
            <>
              {historical && (
                <div className="ba-card">
                  Viewing {session} in read-only mode.{" "}
                  <button onClick={() => change(portal, "")}>
                    Return to current session
                  </button>
                </div>
              )}
              {!data.term?.session && page !== 1 && (
                <button className="ba-btn" onClick={() => go(1)}>
                  Configure the academic session
                </button>
              )}
              <fieldset
                disabled={!!historical || busy}
                className="ba-content"
                key={page}
              >
                {page === 0 && <Overview {...props} />}
                {[1, 2, 15, 17, 18, 19].includes(page) && (
                  <AdminForms {...props} />
                )}
                {page === 3 && (
                  <BoardNotesManager
                    portal={portal}
                    subjects={data.subjects}
                    chapters={data.chapters}
                    onManageSubjects={() => go(2)}
                  />
                )}
                {[4, 6].includes(page) && <BoardLearningAdmin {...props} />}
                {[5, 7, 8, 9].includes(page) && (
                  <>
                    <Reports {...props} />
                    <UpBoardPaperEditor
                      key={page}
                      section={page}
                      duration={data.term?.settings?.duration || 60}
                      bank={data.bank}
                      portal={portal}
                      subjects={data.subjects}
                      chapters={data.chapters}
                      academicSession={data.term?.session || ""}
                      papers={papers}
                      submissions={data.attempts
                        .filter((a: any) => a.submittedAt)
                        .map((a: any) => ({ ...a, paper: { id: a.paperId } }))}
                      onReload={load}
                      onOpenSubmission={open}
                      onManageSubjects={() => go(2)}
                    />
                  </>
                )}
                {[10, 11, 12, 13, 14, 16, 20].includes(page) && (
                  <Reports {...props} />
                )}
              </fieldset>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
function Overview({ data, go }: ConsoleProps) {
  const stats = data.stats;
  const summary = [
    "Registered students",
    "Active in 30 days",
    "Published exams",
    "Draft exams",
    "Upcoming live",
    "Live now",
    "Pending evaluations",
    "Published notes",
    "Free students",
    "Paid subscribers",
    "Revenue (INR)",
    "Open requests",
  ];
  const values = [
    stats.students,
    stats.active,
    stats.published,
    stats.drafts,
    stats.upcoming,
    stats.live,
    stats.pending,
    stats.notes,
    stats.free,
    stats.premium,
    "₹" + stats.revenue.toLocaleString("en-IN"),
    stats.open,
  ];
  const months = Array.from({ length: 6 }, (_, i) => {
    const date = new Date(Date.parse(data.serverNow) + 19800000);
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - 5 + i);
    const id = date.toISOString().slice(0, 7);
    return {
      id,
      name: date.toLocaleString("en-IN", { timeZone: "UTC", month: "short" }),
      count: data.students.filter((s: any) =>
        new Date(Date.parse(s.createdAt) + 19800000)
          .toISOString()
          .startsWith(id),
      ).length,
    };
  });
  const recent = data.papers
    .filter((p: any) => p.scheduledStartAt && p.status === "PUBLISHED")
    .sort(
      (a: any, b: any) =>
        Date.parse(b.scheduledStartAt) - Date.parse(a.scheduledStartAt),
    );
  return (
    <>
      <div className="ba-stats">
        {summary.map((name, i) => {
          const n = [14, 14, 7, 7, 10, 8, 11, 3, 14, 15, 16, 18][i],
            Icon = icons[n];
          return (
            <button key={name} onClick={() => go(n)}>
              <Icon size={18} />
              <b>{values[i]}</b>
              <span>{name}</span>
            </button>
          );
        })}
      </div>
      <section className="ba-card">
        <h2>Quick actions</h2>
        <div className="ba-quick">
          {[7, 8, 9, 3, 11, 17, 14].map((n, i) => {
            const Icon = icons[n];
            return (
              <button key={n} onClick={() => go(n)}>
                <Icon size={17} />
                {quick[i]}
                <ArrowUpRight size={14} />
              </button>
            );
          })}
        </div>
      </section>
      <div className="ba-cols">
        <article className="ba-card">
          <h2>Student registrations</h2>
          <div className="ba-chart">
            {months.map((m) => (
              <div key={m.id}>
                <b>{m.count}</b>
                <i
                  style={{
                    height:
                      (100 * m.count) /
                        Math.max(1, ...months.map((x) => x.count)) +
                      "px",
                  }}
                />
                {m.name}
              </div>
            ))}
          </div>
        </article>
        <article className="ba-card">
          <h2>Recent activity</h2>
          {!data.logs.length && <p>No recorded changes yet.</p>}
          {data.logs.slice(0, 4).map((l: any) => (
            <p className="ba-line" key={l.id}>
              {l.action}
              <small>{formatTime(l.createdAt)}</small>
            </p>
          ))}
          <button onClick={() => go(20)}>View activity logs →</button>
        </article>
      </div>
      <article className="ba-card">
        <h2>Scheduled examinations</h2>
        <Records
          columns={["Title", "Start (IST)", "Status"]}
          rows={recent
            .slice(0, 5)
            .map((p: any) => [
              p.title,
              formatTime(p.scheduledStartAt),
              examState(p, data),
            ])}
        />
      </article>
    </>
  );
}
