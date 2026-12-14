import { useState, useEffect } from "react";
import { api } from "../api";
const iso = (d: number) => new Date(d + 19800000).toISOString().slice(0, 10);
export function BoardSchedule({
  papers,
  now,
  notice,
}: {
  papers: any[];
  now: number;
  notice: string;
}) {
  const [month, set] = useState(iso(now).slice(0, 7)),
    [type, filter] = useState("");
  const events = papers
    .flatMap((p) =>
      [
        ["Exam", p.scheduledStartAt],
        ["Registration closes", p.registrationCloseAt],
        ["Answer key release", p.answerKeyReleaseAt],
      ]
        .filter(([, v]) => v)
        .map(([title, d]) => ({
          title: title + " · " + p.title,
          day: iso(Date.parse(d)),
          time: Date.parse(d),
          mode: p.examinationMode,
          status: p.status,
        })),
    )
    .filter((e) => e.day.startsWith(month) && (!type || e.mode === type))
    .sort((a, b) => a.time - b.time);
  const start = new Date(month + "-01T00:00Z");
  const days = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return (
    <article>
      <div className="bw-row">
        <input
          type="month"
          value={month}
          onChange={(e) => {
            if (e.target.value) set(e.target.value);
          }}
        />
        <select onChange={(e) => filter(e.target.value)}>
          <option value="">All types</option>
          <option>ONLINE_MCQ</option>
          <option>WRITTEN</option>
          <option>WRITTEN_MCQ</option>
        </select>
      </div>
      <div className="hidden md:grid grid-cols-7">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <strong key={d}>{d}</strong>
        ))}
        {Array.from({ length: days }, (_, i) => {
          const d = month + "-" + String(i + 1).padStart(2, "0");
          return (
            <div
              className="min-h-16 border border-slate-100 p-1"
              key={d}
              style={{ gridColumnStart: i ? undefined : start.getUTCDay() + 1 }}
            >
              {i + 1}
              {events
                .filter((e) => e.day === d)
                .map((e, j) => (
                  <div className="text-xs text-blue-700" key={j}>
                    {e.title}
                  </div>
                ))}
            </div>
          );
        })}
      </div>
      {events.length ? (
        events.map((e, i) => (
          <p key={i}>
            {new Date(e.time).toLocaleString("en-IN", {
              timeZone: "Asia/Kolkata",
            })}{" "}
            IST · {e.title} · {e.status}
          </p>
        ))
      ) : (
        <p>No events this month.</p>
      )}
      <p>{notice}</p>
    </article>
  );
}
export function BoardBilling({ portal }: { portal: string }) {
  const [summary, set] = useState<any>(),
    [error, fail] = useState("");
  useEffect(() => {
    function load() {
      Promise.all([api.getMySubscription(), api.getMyPayments()])
        .then(([s, p]) => {
          set({ ...s, ...p });
          fail("");
        })
        .catch((e) => fail(e.message));
    }
    load();
    window.addEventListener("subscription-updated", load);
    return () => window.removeEventListener("subscription-updated", load);
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!summary) return <p>Loading your plan…</p>;
  const plan = summary.effectivePlan;
  return (
    <article>
      <h3>
        {plan?.examSlug && plan.examSlug !== portal
          ? "Account plan"
          : "Current plan"}{" "}
        · {plan?.name}
      </h3>
      {summary.subscription?.endDate && (
        <p>
          Valid through{" "}
          {new Date(summary.subscription.endDate).toLocaleDateString("en-IN", {
            timeZone: "Asia/Kolkata",
          })}
        </p>
      )}
      <h3>Payment history</h3>
      {summary.payments
        .filter(
          (p: any) => p.examSlug === portal || p.plan?.examSlug === portal,
        )
        .map((p: any) => (
          <p key={p.id}>
            {new Date(p.createdAt).toLocaleDateString("en-IN")} · ₹{p.amount} ·{" "}
            {p.status}
          </p>
        ))}
    </article>
  );
}
