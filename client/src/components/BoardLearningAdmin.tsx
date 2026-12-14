import { useEffect, useState } from "react";
import { api } from "../api";
const empty = {
  title: "",
  chapter: "",
  difficulty: "Easy",
  medium: "BILINGUAL",
  kind: "MCQ",
  options: ["", "", "", ""],
  answer: "",
  explanation: "",
  published: false,
};
export function BoardLearningAdmin({
  portal,
  subjects,
  submissions,
}: {
  portal: string;
  subjects: any[];
  submissions: any[];
}) {
  const [data, set] = useState<any>(),
    [term, configure] = useState<any>({ session: "", examAt: "" }),
    [item, edit] = useState<any>(empty),
    [message, show] = useState(""),
    [busy, lock] = useState(false);
  async function load() {
    try {
      const d = await api.boardLearning(portal, true);
      set(d);
      if (d.term)
        configure({
          session: d.term.session,
          examAt: d.term.examAt
            ? new Date(Date.parse(d.term.examAt) + 19800000)
                .toISOString()
                .slice(0, 16)
            : "",
        });
    } catch (e: any) {
      show(e.message);
    }
  }
  useEffect(() => {
    load();
  }, [portal]);
  async function save(body: any) {
    lock(true);
    show("");
    try {
      if (body.unpublish)
        await api.unpublishBoardResult(portal, body.unpublish);
      else await api.boardLearning(portal, true, body);
      await load();
      edit(empty);
      show("Saved. Refresh submissions to see changed result status.");
    } catch (e: any) {
      show(e.message);
    } finally {
      lock(false);
    }
  }
  const select = (key: string, options: string[]) => (
    <label>
      {key}
      <select
        value={item[key]}
        onChange={(e) => edit({ ...item, [key]: e.target.value })}
      >
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  return (
    <details className="bg-white p-4 rounded-xl text-sm text-slate-800 [&_button]:p-2 [&_button]:text-blue-700 [&_input]:p-2 [&_select]:p-2 [&_textarea]:p-2 [&_input]:border [&_textarea]:border [&_select]:border">
      <summary className="cursor-pointer font-bold">
        Academic session, chapters, practice & reports
      </summary>
      {message && <p role="status">{message}</p>}
      <fieldset disabled={busy}>
        <div className="flex flex-wrap gap-3 my-4">
          <label>
            Session{" "}
            <input
              value={term.session}
              onChange={(e) => configure({ ...term, session: e.target.value })}
            />
          </label>
          <label>
            Board exam (IST){" "}
            <input
              type="datetime-local"
              value={term.examAt}
              onChange={(e) => configure({ ...term, examAt: e.target.value })}
            />
          </label>
          <button
            onClick={() =>
              save({
                ...term,
                action: "term",
                examAt: term.examAt ? term.examAt + ":00+05:30" : null,
              })
            }
          >
            Save session
          </button>
        </div>
        {data?.term && (
          <>
            <h3>Learning materials · {data.term.session}</h3>
            <div className="grid gap-2 md:grid-cols-2">
              <select
                value={item.subjectId || ""}
                onChange={(e) => edit({ ...item, subjectId: e.target.value })}
              >
                <option value="">Choose subject</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                placeholder="Chapter"
                value={item.chapter}
                onChange={(e) => edit({ ...item, chapter: e.target.value })}
              />
              {select("kind", [
                "MCQ",
                "Short answer",
                "Long answer",
                "PYQ",
                "Revision",
                "Formula",
                "Diagram",
                "Video",
                "Daily quiz",
              ])}
              {select("medium", ["BILINGUAL", "HINDI", "ENGLISH"])}
              {select("difficulty", ["Easy", "Medium", "Hard"])}
              <textarea
                placeholder="Title or question"
                value={item.title}
                onChange={(e) => edit({ ...item, title: e.target.value })}
              />
              {["MCQ", "Daily quiz"].includes(item.kind) &&
                ["A", "B", "C", "D"].map((o, i) => (
                  <input
                    key={o}
                    placeholder={"Option " + o}
                    value={item.options[i] || ""}
                    onChange={(e) => {
                      const options = [...item.options];
                      options[i] = e.target.value;
                      edit({ ...item, options });
                    }}
                  />
                ))}
              <textarea
                placeholder="A–D, model answer, revision text or HTTPS link"
                value={item.answer}
                onChange={(e) => edit({ ...item, answer: e.target.value })}
              />
              <textarea
                placeholder="Explanation"
                value={item.explanation}
                onChange={(e) => edit({ ...item, explanation: e.target.value })}
              />
            </div>
            <details>
              <summary>Preview</summary>
              <strong>{item.title}</strong>
              <p>{item.options.join(" · ")}</p>
              {item.answer} {item.explanation}
            </details>
            <button onClick={() => edit(empty)}>New</button>
            {[false, true].map((published) => (
              <button
                key={String(published)}
                onClick={() =>
                  save({ ...item, session: data.term.session, published })
                }
              >
                {published ? "Save & Publish" : "Save draft / Unpublish"}
              </button>
            ))}
            {data.lessons.map((l: any) => (
              <div key={l.id}>
                {l.session} · {l.subject.name} · {l.chapter} · {l.title} ·{" "}
                {l.published ? "Published" : "Draft"}{" "}
                <button onClick={() => edit(l)}>Edit</button>
              </div>
            ))}
          </>
        )}
        <h3>Issue reports</h3>
        {data?.reports.map((r: any, i: number) => (
          <p key={i}>
            {data.lessons.find((l: any) => l.id === r.resource)?.title ||
              r.resource}{" "}
            · {r.value}
          </p>
        ))}
        {submissions
          .filter((s) => s.status === "RESULT_PUBLISHED")
          .map((s) => (
            <button
              key={s.id}
              onClick={() => {
                if (confirm("Withdraw this result?")) save({ unpublish: s.id });
              }}
            >
              Unpublish {s.paper.title} · {s.user.name}
            </button>
          ))}
      </fieldset>
    </details>
  );
}
