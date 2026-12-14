import { useState, type ReactNode } from "react";
import type { ConsoleProps } from "./BoardAdmin";
import { api } from "../api";
export const formatTime = (value: string) =>
  value
    ? new Date(value).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
export function Records({
  columns,
  rows,
}: {
  columns: string[];
  rows: ReactNode[][];
}) {
  return !rows.length ? (
    <p>No matching records.</p>
  ) : (
    <div className="ba-table">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} data-label={columns[j]}>
                  <div>{cell ?? "—"}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function examState(p: any, data: any) {
  const now = Date.parse(data.serverNow);
  const attempts = data.attempts.filter((a: any) => a.paperId === p.id);
  if (p.weeklyStatus === "CANCELLED") return "Cancelled";
  if (p.status !== "PUBLISHED") return p.status;
  if (p.scheduledStartAt && Date.parse(p.scheduledStartAt) > now)
    return p.registrationRequired &&
      (!p.registrationOpenAt || Date.parse(p.registrationOpenAt) <= now) &&
      (!p.registrationCloseAt || Date.parse(p.registrationCloseAt) > now)
      ? "Registration open"
      : "Scheduled";
  if (
    p.scheduledStartAt &&
    !p.entryClosedAt &&
    now <
      Math.min(
        Date.parse(p.scheduledStartAt) + p.durationMinutes * 60000,
        Date.parse(p.submissionDeadlineAt) || Infinity,
      )
  )
    return "Live";
  if (
    attempts.some((a: any) => a.submittedAt && a.status !== "RESULT_PUBLISHED")
  )
    return "Evaluation pending";
  if (attempts.some((a: any) => a.status === "RESULT_PUBLISHED"))
    return "Results published";
  return p.entryClosedAt || p.scheduledStartAt ? "Closed" : "Available";
}
function download(rows: any[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((v) => {
          const text = String(v ?? "");
          return (
            '"' +
            (/^[\s]*[-=+@]/.test(text) ? "'" : "") +
            text.replaceAll('"', '""') +
            '"'
          );
        })
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "board-results.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const ratio = (a: number, b: number) =>
  b ? Math.round((100 * a) / b) + "%" : "—";
export function Reports({ data, portal, page, run, open, save }: ConsoleProps) {
  const [search, find] = useState(""),
    [paper, select] = useState(""),
    [subject, choose] = useState(""),
    [student, view] = useState(""),
    [report, show] = useState<any>();
  const users = new Map<string, any>(data.students.map((s: any) => [s.id, s]));
  const papers = new Map<string, any>(data.papers.map((p: any) => [p.id, p]));
  const titles = new Map<string, string>(
    data.subjects.map((s: any) => [s.id, s.name]),
  );
  const matches = (v: string) =>
    v.toLowerCase().includes(search.trim().toLowerCase());
  const attempts = data.attempts.filter(
    (a: any) =>
      (!paper || a.paperId === paper) &&
      (!subject || papers.get(a.paperId)?.subjectId === subject) &&
      (!student || a.userId === student) &&
      matches(
        [
          users.get(a.userId)?.name,
          users.get(a.userId)?.studentId,
          a.receiptCode,
          papers.get(a.paperId)?.title,
        ].join(" "),
      ),
  );
  const results = attempts.filter(
    (a: any) => a.status === "RESULT_PUBLISHED" && a.result,
  );
  const avg = (rows: any[]) =>
    rows.length
      ? (
          rows.reduce((n, a) => n + a.result.percentage, 0) / rows.length
        ).toFixed(1) + "%"
      : "—";
  const box = (
    <input
      value={search}
      placeholder="Search name, ID or title"
      onChange={(e) => find(e.target.value)}
    />
  );
  const filters = (
    <div className="ba-row">
      {box}
      <select value={subject} onChange={(e) => choose(e.target.value)}>
        <option value="">All subjects</option>
        {data.subjects.map((s: any) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <select value={paper} onChange={(e) => select(e.target.value)}>
        <option value="">All exams</option>
        {data.papers.map((p: any) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </select>
    </div>
  );
  if (page === 20)
    return (
      <section className="ba-card">
        {box}
        <Records
          columns={["Date (IST)", "Activity", "Resource ID", "Admin ID"]}
          rows={data.logs
            .filter((l: any) => matches(l.action + " " + l.target))
            .map((l: any) => [
              formatTime(l.createdAt),
              l.action,
              l.target,
              l.actorId,
            ])}
        />
      </section>
    );
  if (page === 16)
    return (
      <section className="ba-card">
        {box}
        <Records
          columns={["Date (IST)", "Student", "Plan", "Amount", "Status"]}
          rows={data.payments
            .filter((p: any) =>
              matches([users.get(p.userId)?.name, p.status].join(" ")),
            )
            .map((p: any) => [
              formatTime(p.createdAt),
              users.get(p.userId)?.name,
              data.plans.find((v: any) => v.id === p.planId)?.name,
              p.currency + " " + p.amount,
              p.refundStatus || p.status,
            ])}
        />
      </section>
    );
  if (page === 14)
    return (
      <>
        <section className="ba-card">
          {box}
          <Records
            columns={[
              "Student",
              "Identifier",
              "Registration",
              "Account",
              "Subscription",
              "Actions",
            ]}
            rows={data.students
              .filter((s: any) => matches(s.name + " " + s.studentId))
              .map((s: any) => [
                s.name,
                s.studentId,
                formatTime(s.createdAt),
                s.boardSuspended ? "Suspended" : "Active",
                data.subscriptions.some((v: any) => v.paid && v.userId === s.id)
                  ? "Premium"
                  : "Free",
                <>
                  <button
                    onClick={() => {
                      view(s.id);
                      find("");
                    }}
                  >
                    History
                  </button>
                  <button
                    onClick={() => {
                      if (confirm("Change Board access for " + s.name + "?"))
                        save({
                          action: "account",
                          id: s.id,
                          suspended: !s.boardSuspended,
                        });
                    }}
                  >
                    {s.boardSuspended ? "Activate" : "Deactivate"}
                  </button>
                </>,
              ])}
          />
        </section>
        {student && (
          <section className="ba-card">
            <h2>{users.get(student)?.name} · Exam history</h2>
            <Records
              columns={["Exam", "Started", "Status", "Marks"]}
              rows={attempts.map((a: any) => [
                papers.get(a.paperId)?.title,
                formatTime(a.startedAt),
                a.status,
                a.status === "RESULT_PUBLISHED" ? a.result?.obtainedMarks : "—",
              ])}
            />
          </section>
        )}
      </>
    );
  if (page === 13) {
    const marked = results.flatMap(
      (a: any) => a.evaluation?.questionMarks || [],
    );
    const chapters = new Map<string, { correct: number; total: number }>();
    for (const row of data.attemptsByLesson) {
      const lesson = data.activity.find((l: any) => l.id === row.resource);
      if (!lesson || (subject && subject !== lesson.subjectId)) continue;
      const label = titles.get(lesson.subjectId) + " · " + lesson.chapter;
      const v = chapters.get(label) || { correct: 0, total: 0 };
      v.total += row._count;
      if (row.correct) v.correct += row._count;
      chapters.set(label, v);
    }
    return (
      <>
        <article className="ba-card">
          {filters}
          <h2>Exam performance</h2>
          <p>
            {attempts.length} attempts ·{" "}
            {ratio(
              attempts.filter((a: any) => a.submittedAt).length,
              attempts.length,
            )}{" "}
            completed · {avg(results)} average published score
          </p>
          <Records
            columns={["Subject", "Attempts", "Average", "Completion"]}
            rows={data.subjects
              .filter((s: any) => !subject || subject === s.id)
              .map((s: any) => {
                const rows = attempts.filter(
                  (a: any) => papers.get(a.paperId)?.subjectId === s.id,
                );
                return [
                  s.name,
                  rows.length,
                  avg(rows.filter((r: any) => results.includes(r))),
                  ratio(
                    rows.filter((r: any) => r.submittedAt).length,
                    rows.length,
                  ),
                ];
              })}
          />
        </article>
        <article className="ba-card">
          <h2>Practice accuracy by chapter</h2>
          <Records
            columns={["Chapter", "Responses", "Accuracy", "Revision"]}
            rows={[...chapters].map(([c, v]) => [
              c,
              v.total,
              ratio(v.correct, v.total),
              v.correct / v.total < 0.6
                ? "Weak"
                : v.correct / v.total >= 0.8
                  ? "Strong"
                  : "Developing",
            ])}
          />
        </article>
        <article className="ba-card">
          <h2>Student progress</h2>
          <Records
            columns={["Student ID", "Average", "Latest minus first"]}
            rows={[...new Set<string>(results.map((a: any) => a.userId))].map(
              (id) => {
                const rows = results.filter((a: any) => a.userId === id);
                return [
                  users.get(id)?.studentId,
                  avg(rows),
                  rows.length > 1
                    ? (
                        rows[0].result.percentage -
                        rows.at(-1).result.percentage
                      ).toFixed(1) + " points"
                    : "Need two scores",
                ];
              },
            )}
          />
        </article>
        <article className="ba-card">
          <h2>Question accuracy</h2>
          <Records
            columns={["Exam", "Question", "Correct"]}
            rows={[
              ...new Set<string>(marked.map((q: any) => q.questionId)),
            ].map((id) => {
              const rows = marked.filter((q: any) => q.questionId === id),
                p = data.details.find((e: any) =>
                  e.questions.some((q: any) => q.id === id),
                );
              return [
                p?.title,
                p?.questions.find((q: any) => q.id === id)?.questionNumber,
                ratio(
                  rows.filter((q: any) => q.status === "CORRECT").length,
                  rows.length,
                ),
              ];
            })}
          />
        </article>
      </>
    );
  }
  if (page === 11 || page === 12) {
    const rows = attempts.filter(
      (a: any) =>
        a.submittedAt &&
        (page === 12 ||
          papers.get(a.paperId)?.examinationMode !== "ONLINE_MCQ"),
    );
    const finals = rows.filter((a: any) => a.evaluation?.status === "FINAL");
    return (
      <>
        <section className="ba-card">
          {filters}
          {page === 12 && (
            <div className="ba-row">
              <button
                onClick={() =>
                  download([
                    ["Student ID", "Exam", "Marks", "Maximum", "Percentage"],
                    ...results.map((a: any) => [
                      users.get(a.userId)?.studentId,
                      papers.get(a.paperId)?.title,
                      a.result.obtainedMarks,
                      a.result.maximumMarks,
                      a.result.percentage,
                    ]),
                  ])
                }
              >
                Export published CSV
              </button>
              <button
                className="ba-btn"
                disabled={!finals.length}
                onClick={() => {
                  if (
                    confirm("Publish " + finals.length + " final evaluations?")
                  )
                    run(async () => {
                      for (const a of finals)
                        await api.publishBoardResult(portal, a.id);
                    }, "Final results published");
                }}
              >
                Publish final results ({finals.length})
              </button>
            </div>
          )}
          <Records
            columns={[
              "Student",
              "Exam",
              "Submission",
              "Status",
              "Score",
              "Actions",
            ]}
            rows={rows.map((a: any) => [
              users.get(a.userId)?.name,
              papers.get(a.paperId)?.title,
              <>
                {a.receiptCode}
                <br />
                {formatTime(a.submittedAt)}
              </>,
              a.evaluation?.status || a.status,
              a.evaluation?.totalMarks,
              a.status === "RESULT_PUBLISHED" ? (
                <>
                  <button
                    onClick={() =>
                      run(
                        async () =>
                          show({
                            ...(await api.getBoardResult(portal, a.id)),
                            student: users.get(a.userId)?.name,
                          }),
                        "Report ready",
                      )
                    }
                  >
                    Report
                  </button>
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          "Withdraw this result for an audited correction?",
                        )
                      )
                        run(
                          () => api.unpublishBoardResult(portal, a.id),
                          "Withdrawn for correction",
                        );
                    }}
                  >
                    Withdraw
                  </button>
                </>
              ) : (
                <>
                  <button onClick={() => open(a.id)}>Evaluate</button>
                  {a.evaluation && (
                    <button
                      onClick={() =>
                        run(
                          () => api.publishBoardResult(portal, a.id),
                          "Published",
                        )
                      }
                    >
                      Publish
                    </button>
                  )}
                </>
              ),
            ])}
          />
        </section>
        {report && (
          <article className="ba-card ba-report">
            <h2>
              {report.student} · {report.attempt.paper.title}
            </h2>
            <p>
              {report.result.obtainedMarks} / {report.result.maximumMarks} ·{" "}
              {report.result.percentage}%
            </p>
            <p>{report.evaluation.overallFeedback}</p>
            {report.evaluation.questionMarks.map((m: any) => (
              <p key={m.id}>
                Q{m.question.questionNumber} · {m.obtainedMarks} · {m.remarks}
              </p>
            ))}
            <button onClick={() => window.print()}>Print / Save PDF</button>
            <button onClick={() => show(null)}>Close</button>
          </article>
        )}
      </>
    );
  }
  const list = data.papers.filter(
    (p: any) =>
      matches(p.title) &&
      (!subject || subject === p.subjectId) &&
      (!paper || paper === p.id) &&
      (page === 7
        ? p.examinationMode === "ONLINE_MCQ"
        : page === 9
          ? p.examinationMode !== "ONLINE_MCQ"
          : page === 8 || page === 10
            ? p.scheduledStartAt
            : true),
  );
  return (
    <section className="ba-card">
      <h2>Examinations</h2>
      {filters}
      <Records
        columns={["Title", "Start (IST)", "Status", "Submitted", "Actions"]}
        rows={list.map((p: any) => [
          p.title,
          formatTime(p.scheduledStartAt),
          examState(p, data),
          data.attempts.filter((a: any) => a.paperId === p.id && a.submittedAt)
            .length,
          <>
            <button onClick={() => select(paper ? "" : p.id)}>
              {paper ? "Show all" : "Participants"}
            </button>
            {p.status !== "ARCHIVED" && (
              <>
                <button
                  onClick={() => {
                    if (confirm("Launch immediately with direct entry?"))
                      run(
                        () => api.launchBoardPaperNow(portal, p.id),
                        "Launched",
                      );
                  }}
                >
                  Start
                </button>
                {p.status === "PUBLISHED" && (
                  <button
                    onClick={() =>
                      run(
                        () => api.stopBoardPaperLive(portal, p.id),
                        "Closed to new entries",
                      )
                    }
                  >
                    Close entry
                  </button>
                )}
                <button
                  onClick={() => {
                    if (confirm("Cancel and archive this examination?"))
                      save({ action: "cancel", id: p.id });
                  }}
                >
                  Cancel
                </button>
              </>
            )}
          </>,
        ])}
      />
      {paper && (
        <>
          <h3>Participation</h3>
          <Records
            columns={["Student", "Registration", "Attempt"]}
            rows={[
              ...new Set<string>(
                [...data.registrations, ...data.attempts]
                  .filter((a: any) => a.paperId === paper)
                  .map((a: any) => a.userId),
              ),
            ].map((uid) => [
              users.get(uid)?.name,
              data.registrations.find(
                (r: any) => r.userId === uid && r.paperId === paper,
              )?.status || "Direct",
              data.attempts.find(
                (r: any) => r.userId === uid && r.paperId === paper,
              )?.status,
            ])}
          />
        </>
      )}
    </section>
  );
}
