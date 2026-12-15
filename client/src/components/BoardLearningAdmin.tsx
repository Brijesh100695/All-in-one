import { useState } from "react";
import { api } from "../api";
import { Records } from "./BoardReports";
import type { ConsoleProps } from "./BoardAdmin";
const base = {
  title: "",
  chapter: "",
  difficulty: "Easy",
  medium: "BILINGUAL",
  kind: "MCQ",
  options: ["", "", "", ""],
  answer: "",
  explanation: "",
  marks: 1,
};
export function BoardLearningAdmin({ portal, data, page, run }: ConsoleProps) {
  const quiz = page === 6;
  const empty = { ...base, kind: quiz ? "Daily quiz" : "MCQ" };
  const [item, edit] = useState<any>(empty),
    [search, find] = useState(""),
    [batch, prepare] = useState("");
  const set = (key: string, value: any) => edit({ ...item, [key]: value });
  const mcq = ["MCQ", "Daily quiz"].includes(item.kind);
  const lessons = data.bank.filter(
    (l: any) =>
      !l.archived &&
      (l.kind === "Daily quiz") === quiz &&
      [l.title, l.chapter, l.kind]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const save = async (published: boolean, archive = false) => {
    if (
      await run(() =>
        api.boardLearning(portal, true, {
          ...item,
          archived: archive,
          session: data.session,
          published,
        }),
      )
    )
      edit(empty);
  };
  const select = (label: string, k: string, values: string[]) => (
    <label>
      {label}
      <select value={item[k] || ""} onChange={(e) => set(k, e.target.value)}>
        {values.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  async function bulk() {
    await run(async () => {
      const rows = JSON.parse(batch);
      if (
        !Array.isArray(rows) ||
        !rows.length ||
        rows.length > 100 ||
        !item.subjectId ||
        !item.chapter
      )
        throw Error(
          "Choose a subject and chapter, then supply 1–100 JSON questions.",
        );
      for (const row of rows)
        if (
          !row.title ||
          !Array.isArray(row.options) ||
          row.options.length !== 4 ||
          row.options.some((o: any) => typeof o !== "string" || !o.trim()) ||
          !["A", "B", "C", "D"].includes(row.answer)
        )
          throw Error(
            "Every question needs a title, four options and an A–D answer.",
          );
      for (const row of rows)
        await api.boardLearning(portal, true, {
          ...base,
          subjectId: item.subjectId,
          chapter: item.chapter,
          session: data.session,
          title: row.title,
          options: row.options,
          answer: row.answer,
          explanation: row.explanation || "",
          published: false,
        });
      prepare("");
    }, "Drafts imported for review.");
  }
  return (
    <>
      <section className="ba-card ba-form">
        <h2>
          {item.id ? "Edit" : "Create"}{" "}
          {quiz ? "daily quiz" : "question or chapter material"}
        </h2>
        <div className="ba-fields">
          <label>
            Subject
            <select
              value={item.subjectId || ""}
              onChange={(e) =>
                edit({
                  ...item,
                  subjectId: e.target.value,
                  chapter: "",
                  chapterId: null,
                })
              }
            >
              <option value="">Choose subject</option>
              {data.subjects.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Chapter
            <select
              value={item.chapter || ""}
              onChange={(e) =>
                edit({ ...item, chapter: e.target.value, chapterId: null })
              }
            >
              <option value="">Choose chapter</option>
              {data.chapters
                .filter(
                  (c: any) =>
                    c.subjectId === item.subjectId && c.status !== "ARCHIVED",
                )
                .map((c: any) => (
                  <option key={c.id}>{c.title}</option>
                ))}
              {item.chapter &&
                !data.chapters.some((c: any) => c.title === item.chapter) && (
                  <option>{item.chapter}</option>
                )}
            </select>
          </label>
          {quiz ? (
            <label>
              Publication date (IST)
              <input
                type="date"
                value={item.quizDate || ""}
                onChange={(e) => set("quizDate", e.target.value)}
              />
            </label>
          ) : (
            select("Type", "kind", [
              "MCQ",
              "Short answer",
              "Long answer",
              "PYQ",
              "Revision",
              "Formula",
              "Diagram",
              "Video",
            ])
          )}
          {select("Medium", "medium", ["BILINGUAL", "HINDI", "ENGLISH"])}
          {select("Difficulty", "difficulty", ["Easy", "Medium", "Hard"])}
          <label>
            Marks
            <input
              type="number"
              min=".25"
              step=".25"
              value={item.marks}
              onChange={(e) => set("marks", e.target.value)}
            />
          </label>
          {!quiz && (
            <label>
              Previous exam year (optional)
              <input
                type="number"
                value={item.previousYear || ""}
                onChange={(e) => set("previousYear", e.target.value)}
              />
            </label>
          )}
        </div>
        <label>
          Title or question
          <textarea
            value={item.title}
            onChange={(e) => set("title", e.target.value)}
          />
        </label>
        {mcq ? (
          <div className="ba-fields">
            {["A", "B", "C", "D"].map((v, i) => (
              <label key={v}>
                Option {v}
                <input
                  value={item.options[i] || ""}
                  onChange={(e) => {
                    const options = [...item.options];
                    options[i] = e.target.value;
                    set("options", options);
                  }}
                />
              </label>
            ))}
            {select("Correct option", "answer", ["", "A", "B", "C", "D"])}
          </div>
        ) : (
          <label>
            Model answer, revision text or HTTPS resource URL
            <textarea
              value={item.answer}
              onChange={(e) => set("answer", e.target.value)}
            />
          </label>
        )}
        <label>
          Explanation
          <textarea
            value={item.explanation}
            onChange={(e) => set("explanation", e.target.value)}
          />
        </label>
        <details>
          <summary>Preview</summary>
          <strong>{item.title}</strong>
          <p>{item.options.join(" · ")}</p>
          <p>
            {item.answer} · {item.explanation}
          </p>
        </details>
        <div className="ba-actions">
          <button onClick={() => edit(empty)}>New</button>
          <button onClick={() => save(false)}>Save draft / unpublish</button>
          {item.id && (
            <button onClick={() => save(false, true)}>Archive</button>
          )}
          <button
            className="ba-btn"
            disabled={quiz && !item.quizDate}
            onClick={() => save(true)}
          >
            Publish
          </button>
        </div>
        {!quiz && (
          <details>
            <summary>Bulk import MCQs as drafts</summary>
            <p>
              Choose a subject and chapter above. Paste a JSON array with title,
              options (four strings), answer (A–D), and explanation for each
              question.
            </p>
            <textarea
              rows={5}
              value={batch}
              onChange={(e) => prepare(e.target.value)}
            />
            <button onClick={bulk}>Validate and import</button>
          </details>
        )}
      </section>
      <article className="ba-card">
        <input
          placeholder="Search by chapter, title or type"
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        <Records
          columns={["Title", "Chapter", "Type", "Status", "Action"]}
          rows={lessons.map((l: any) => [
            l.title,
            l.chapter,
            l.kind,
            l.published ? "Published" : "Draft",
            <button onClick={() => edit(l)}>Edit</button>,
          ])}
        />
      </article>
    </>
  );
}
