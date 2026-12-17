import { useState } from "react";
import type { ConsoleProps } from "./BoardAdmin";
import { Records, formatTime } from "./BoardReports";
import { api } from "../api";

const ist = (value: string) =>
  value
    ? new Date(Date.parse(value) + 19800000).toISOString().slice(0, 16)
    : "";
function parseList(text: string) {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
export function AdminForms({ data, page, portal, save, run }: ConsoleProps) {
  const term = data.term;
  const current = term?.draft || term?.settings || {};
  const [config, configure] = useState<any>({
    duration: 60,
    language: "en",
    uploadMB: 15,
    registration: true,
    hidden: [],
    ...data.portal,
    ...current,
    session: current.session || term?.session || "",
    examAt: ist(current.examAt || term?.examAt),
    sessionStartAt: ist(current.sessionStartAt),
    sessionEndAt: ist(current.sessionEndAt),
    registrationOpenAt: ist(current.registrationOpenAt),
    registrationCloseAt: ist(current.registrationCloseAt),
    dashboard: current.dashboard || {},
  });
  const [item, set] = useState<any>({}),
    [mode, choose] = useState("subject"),
    [preview, show] = useState(false),
    [filter, select] = useState("");
  const settings = page === 1;
  const form = settings ? config : item;
  const field = (name: string, value: any) =>
    settings
      ? configure({ ...config, [name]: value })
      : set({ ...item, [name]: value });
  const input = (
    name: string,
    label: string,
    type = "text",
    defaultValue: any = "",
  ) => (
    <label>
      {label}
      <input
        type={type}
        value={form[name] ?? defaultValue}
        onChange={(e) => field(name, e.target.value)}
      />
    </label>
  );
  const check = (name: string, label: string, defaultValue = false) => (
    <label className="ba-check">
      <input
        type="checkbox"
        checked={form[name] ?? defaultValue}
        onChange={(e) => field(name, e.target.checked)}
      />
      {label}
    </label>
  );
  const options = (name: string, label: string, values: string[]) => (
    <label>
      {label}
      <select
        value={form[name] || values[0]}
        onChange={(e) => field(name, e.target.value)}
      >
        {values.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  const area = (name: string, label: string) => (
    <label>
      {label}
      <textarea
        rows={3}
        value={form[name] || ""}
        onChange={(e) => field(name, e.target.value)}
      />
    </label>
  );
  const submit = async (body: any) => {
    if (await save(body)) set({});
  };
  const subject = (id: string) =>
    data.subjects.find((s: any) => s.id === id)?.name;
  if (page === 19) {
    const dashboard = config.dashboard || {};
    const setDashboard = (name: string, value: any) =>
      configure({ ...config, dashboard: { ...dashboard, [name]: value } });
    const store = (action: string) =>
      save({
        ...config,
        action,
        examAt: config.examAt ? config.examAt + ":00+05:30" : null,
        sessionStartAt: config.sessionStartAt ? config.sessionStartAt + ":00+05:30" : null,
        sessionEndAt: config.sessionEndAt ? config.sessionEndAt + ":00+05:30" : null,
        registrationOpenAt: config.registrationOpenAt ? config.registrationOpenAt + ":00+05:30" : null,
        registrationCloseAt: config.registrationCloseAt ? config.registrationCloseAt + ":00+05:30" : null,
        dashboard: {
          ...dashboard,
          quickAccess: typeof dashboard.quickAccess === "string" ? dashboard.quickAccess.split(",").map((v: string) => v.trim()).filter(Boolean) : dashboard.quickAccess,
          sectionOrder: typeof dashboard.sectionOrder === "string" ? dashboard.sectionOrder.split(",").map((v: string) => v.trim()).filter(Boolean) : dashboard.sectionOrder,
        },
      });
    return (
      <article className="ba-card ba-form">
        <h2>Student dashboard settings</h2>
        <p>Changes are scoped to this board and academic session. Hidden features are also denied by the student API.</p>
        <div className="ba-fields">
          <label>Welcome title<input value={dashboard.welcomeTitle || ""} onChange={(e) => setDashboard("welcomeTitle", e.target.value)} /></label>
          <label>Dashboard banner<input value={dashboard.banner || ""} onChange={(e) => setDashboard("banner", e.target.value)} /></label>
          <label>Quick Access routes<input value={Array.isArray(dashboard.quickAccess) ? dashboard.quickAccess.join(", ") : dashboard.quickAccess || "notes, mock, written, papers, quiz, results"} onChange={(e) => setDashboard("quickAccess", e.target.value)} /></label>
          <label>Section order<input value={Array.isArray(dashboard.sectionOrder) ? dashboard.sectionOrder.join(", ") : dashboard.sectionOrder || "subjects, notes, exams, results, notices"} onChange={(e) => setDashboard("sectionOrder", e.target.value)} /></label>
        </div>
        <h3>Enabled student features</h3>
        <div className="ba-row">{["notes", "practice", "quiz", "live", "mock", "written", "papers"].map((key) => <label key={key} className="ba-check"><input type="checkbox" checked={!config.hidden.includes(key)} onChange={() => configure({ ...config, hidden: config.hidden.includes(key) ? config.hidden.filter((value: string) => value !== key) : [...config.hidden, key] })}/>{key}</label>)}</div>
        {preview && <div className="ba-preview"><small>{config.session || "Unpublished session"}</small><h2>{dashboard.welcomeTitle || config.welcome || "Welcome"}</h2><p>{dashboard.banner || "No banner configured."}</p></div>}
        <div className="ba-actions"><button onClick={() => configure({ ...config, dashboard: {} })}>Reset to default</button><button onClick={() => show(!preview)}>Preview</button><button onClick={() => store("settings")}>Save draft</button><button className="ba-btn" onClick={() => store("publish")}>Publish dashboard</button></div>
      </article>
    );
  }
  if (settings) {
    const store = (action: string) =>
      save({
        ...config,
        action,
        examAt: config.examAt ? config.examAt + ":00+05:30" : null,
        sessionStartAt: config.sessionStartAt ? config.sessionStartAt + ":00+05:30" : null,
        sessionEndAt: config.sessionEndAt ? config.sessionEndAt + ":00+05:30" : null,
        registrationOpenAt: config.registrationOpenAt ? config.registrationOpenAt + ":00+05:30" : null,
        registrationCloseAt: config.registrationCloseAt ? config.registrationCloseAt + ":00+05:30" : null,
      });
    return (
      <article className="ba-card ba-form">
        <h2>Portal and academic session</h2>
        <div className="ba-fields">
          {input("title", "Portal name")}
          {input("session", "Academic session")}
          {options("status", "Status", ["ACTIVE", "DRAFT", "COMING_SOON", "ARCHIVED"])}
          {options("accessMode", "Portal access", ["FREE", "PREMIUM"])}
          {input("examAt", "Board exam start (IST)", "datetime-local")}
          {input("sessionStartAt", "Session start (IST)", "datetime-local")}
          {input("sessionEndAt", "Session end (IST)", "datetime-local")}
          {input("registrationOpenAt", "Registration opens (IST)", "datetime-local")}
          {input("registrationCloseAt", "Registration closes (IST)", "datetime-local")}
          {options("language", "Default language", ["en", "hi"])}
          {input("duration", "Default exam duration (minutes)", "number")}
          {input(
            "uploadMB",
            "Upload limit (MB, within storage maximum)",
            "number",
          )}
          {check("registration", "Allow new Board registrations", true)}
          {check("comingSoon", "Coming soon")}
        </div>
        {area("description", "Portal description")}
        {input("welcome", "Welcome message")}
        {area("announcement", "Important announcement")}
        <h2>Visible student features</h2>
        <div className="ba-row">
          {[
            "notes",
            "practice",
            "quiz",
            "live",
            "mock",
            "written",
            "papers",
          ].map((k) => (
            <label key={k} className="ba-check">
              <input
                type="checkbox"
                checked={!config.hidden.includes(k)}
                onChange={() =>
                  field(
                    "hidden",
                    config.hidden.includes(k)
                      ? config.hidden.filter((v: string) => v !== k)
                      : [...config.hidden, k],
                  )
                }
              />
              {k}
            </label>
          ))}
        </div>
        {preview && (
          <div className="ba-preview">
            <small>
              {config.session} · {config.status}
            </small>
            <h2>{config.title}</h2>
            <strong>{config.welcome}</strong>
            <p>{config.description}</p>
            <p>{config.announcement}</p>
          </div>
        )}
        <div className="ba-actions">
          <button onClick={() => store("settings")}>Save draft</button>
          <button onClick={() => show(!preview)}>Preview</button>
          <button className="ba-btn" onClick={() => store("publish")}>
            Publish changes
          </button>
        </div>
      </article>
    );
  }
  if (page === 2) {
    const change = (m: string, v: any = {}) => {
      choose(m);
      set(v);
    };
    const write = async () => {
      const payload = {
        ...item,
        displayOrder: Number(item.displayOrder || 0),
        icon: item.icon || "BookOpen",
        isEnabled: item.isEnabled ?? true,
      };
      if (mode === "subject") {
        if (
          await run(() =>
            item.id
              ? api.updateBoardSubject(portal, item.id, payload)
              : api.createBoardSubject(portal, payload),
          )
        )
          set({});
      } else
        await submit({
          medium: "BILINGUAL",
          status: "DRAFT",
          ...item,
          action: "chapter",
        });
    };
    return (
      <>
        <section className="ba-card ba-form">
          <div className="ba-row">
            <button
              className={mode === "subject" ? "ba-btn" : ""}
              onClick={() => change("subject")}
            >
              Subject
            </button>
            <button
              className={mode === "chapter" ? "ba-btn" : ""}
              onClick={() => change("chapter")}
            >
              Chapter
            </button>
          </div>
          <div className="ba-fields">
            {mode === "subject" ? (
              <>
                {input("name", "Subject name")}
                {!item.id && input("code", "Subject code")}
                {input("nameHindi", "Hindi name")}
                {options("icon", "Subject icon", [
                  "BookOpen",
                  "Calculator",
                  "FlaskConical",
                  "Globe",
                  "Languages",
                  "Palette",
                ])}
                {input("displayOrder", "Display order", "number", 0)}
                {check("isEnabled", "Published", true)}
              </>
            ) : (
              <>
                <label>
                  Subject
                  <select
                    disabled={!!item.id}
                    value={item.subjectId || ""}
                    onChange={(e) => field("subjectId", e.target.value)}
                  >
                    <option value="">Choose subject</option>
                    {data.subjects.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                {input("title", "Chapter title")}
                {input("position", "Chapter order", "number", 0)}
                {options("medium", "Medium", ["BILINGUAL", "HINDI", "ENGLISH"])}
                {options("status", "Publication", [
                  "DRAFT",
                  "PUBLISHED",
                  "ARCHIVED",
                ])}
              </>
            )}
          </div>
          <div className="ba-actions">
            <button onClick={() => set({})}>Clear</button>
            <button className="ba-btn" onClick={write}>
              {item.id ? "Update" : "Add"} {mode}
            </button>
          </div>
        </section>
        <article className="ba-card">
          <h2>Subjects</h2>
          <Records
            columns={["Subject", "Code", "Status", "Actions"]}
            rows={data.subjects.map((s: any) => [
              s.name,
              s.code,
              s.isEnabled ? "Published" : "Inactive",
              <>
                <button onClick={() => change("subject", s)}>Edit</button>
                <button
                  onClick={() =>
                    run(() =>
                      api.updateBoardSubject(portal, s.id, {
                        isEnabled: !s.isEnabled,
                      }),
                    )
                  }
                >
                  {s.isEnabled ? "Archive" : "Restore"}
                </button>
              </>,
            ])}
          />
        </article>
        <article className="ba-card">
          <h2>Chapters · {data.session}</h2>
          <Records
            columns={[
              "Order",
              "Chapter",
              "Subject",
              "Medium",
              "Status",
              "Actions",
            ]}
            rows={data.chapters.map((c: any) => [
              c.position,
              c.title,
              subject(c.subjectId),
              c.medium,
              c.status,
              <>
                <button onClick={() => change("chapter", c)}>Edit</button>
                <button
                  onClick={() =>
                    save({
                      ...c,
                      action: "chapter",
                      status: c.status === "ARCHIVED" ? "DRAFT" : "ARCHIVED",
                    })
                  }
                >
                  {c.status === "ARCHIVED" ? "Restore" : "Archive"}
                </button>
              </>,
            ])}
          />
        </article>
      </>
    );
  }
  if (page === 15)
    return (
      <>
        <section className="ba-card ba-form">
          <h2>{item.id ? "Edit plan" : "New plan"}</h2>
          <div className="ba-fields">
            {input("name", "Plan name")}
            {input("price", "Price (INR)", "number")}
            {input(
              "durationDays",
              "Validity in days (0 for lifetime)",
              "number",
            )}
            {check("isPublished", "Available for purchase")}
          </div>
          {area("description", "Benefits")}
          <h3>Included exams</h3>
          <div className="ba-fields">
            {data.papers.map((p: any) => (
              <label className="ba-check" key={p.id}>
                <input
                  type="checkbox"
                  checked={(item.papers || []).includes(p.id)}
                  onChange={(e) =>
                    field(
                      "papers",
                      e.target.checked
                        ? [...(item.papers || []), p.id]
                        : item.papers.filter((x: string) => x !== p.id),
                    )
                  }
                />
                {p.title} · {p.accessType}
              </label>
            ))}
          </div>
          <div className="ba-actions">
            <button onClick={() => set({})}>New</button>
            <button
              className="ba-btn"
              onClick={() => submit({ ...item, action: "plan" })}
            >
              Save plan
            </button>
          </div>
        </section>
        <section className="ba-card">
          <h2>Board plans</h2>
          <Records
            columns={["Plan", "Price", "Validity", "Status", "Action"]}
            rows={data.plans.map((p: any) => [
              p.name,
              "₹" + p.price,
              p.durationDays || "Lifetime",
              p.isPublished ? "Active" : "Inactive",
              <button
                onClick={() =>
                  set({ ...p, papers: parseList(p.includedPapersJson) })
                }
              >
                Edit
              </button>,
            ])}
          />
        </section>
        <section className="ba-card">
          <h2>Subscriptions</h2>
          <Records
            columns={[
              "Student",
              "Plan",
              "Expires",
              "Payment & access",
              "Mapped exams",
            ]}
            rows={data.subscriptions.map((s: any) => {
              const plan = data.plans.find((p: any) => p.id === s.planId);
              return [
                data.students.find((u: any) => u.id === s.userId)?.name,
                plan?.name,
                formatTime(s.endDate),
                s.paid ? "Verified active" : s.status + " · No paid access",
                s.paid
                  ? data.papers
                      .filter((p: any) =>
                        parseList(plan?.includedPapersJson).includes(p.id),
                      )
                      .map((p: any) => p.title)
                      .join(", ")
                  : "—",
              ];
            })}
          />
        </section>
      </>
    );
  if (page === 17)
    return (
      <>
        <article className="ba-card ba-form">
          {input("title", "Notice title")}
          {options("category", "Category", [
            "Academic",
            "Exam",
            "Material",
            "Result",
          ])}
          {area("message", "Announcement")}
          <div className="ba-actions">
            <button onClick={() => set({})}>New</button>
            {[false, true].map((published) => (
              <button
                key={String(published)}
                className={published ? "ba-btn" : ""}
                onClick={() =>
                  submit({
                    category: "Academic",
                    ...item,
                    action: "notice",
                    published,
                  })
                }
              >
                {published ? "Publish" : "Save draft / unpublish"}
              </button>
            ))}
          </div>
        </article>
        <article className="ba-card">
          <Records
            columns={["Title", "Category", "Visibility", "Action"]}
            rows={data.notices.map((n: any) => [
              n.title,
              n.category,
              n.published ? "Published" : "Draft",
              <button onClick={() => set(n)}>Edit</button>,
            ])}
          />
        </article>
      </>
    );
  return (
    <section className="ba-card ba-form">
      <label>
        Filter by status
        <select value={filter} onChange={(e) => select(e.target.value)}>
          <option value="">All requests</option>
          <option>Open</option>
          <option>In Progress</option>
          <option>Resolved</option>
        </select>
      </label>
      <Records
        columns={["Student", "Category", "Opened", "Status", "Action"]}
        rows={data.tickets
          .filter((t: any) => !filter || t.status === filter)
          .map((t: any) => [
            t.user.name,
            t.category,
            formatTime(t.createdAt),
            t.status,
            <button onClick={() => set(t)}>Review</button>,
          ])}
      />
      {item.id && (
        <>
          <h3>
            {item.user.name} · {item.category}
          </h3>
          <p>{item.message}</p>
          {area("reply", "Private reply")}
          {options("status", "Status", ["Open", "In Progress", "Resolved"])}
          <button
            className="ba-btn"
            onClick={() => submit({ ...item, action: "ticket" })}
          >
            Save reply
          </button>
        </>
      )}
    </section>
  );
}
