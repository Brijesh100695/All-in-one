import { useState, useEffect } from "react";
import { api } from "../api";
export function BoardSupport({ portal }: { portal: string }) {
  const [tickets, set] = useState<any[]>([]),
    [error, fail] = useState(""),
    [busy, lock] = useState(false);
  async function load() {
    try {
      set((await api.boardSupport(portal)).tickets);
      fail("");
    } catch (e: any) {
      fail(e.message);
    }
  }
  useEffect(() => {
    void load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [portal]);
  return (
    <article>
      <h2>Private support requests</h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          lock(true);
          try {
            await api.boardSupport(
              portal,
              Object.fromEntries(new FormData(form)),
            );
            form.reset();
            await load();
          } catch (e: any) {
            fail(e.message);
          } finally {
            lock(false);
          }
        }}
      >
        <p>Do not include passwords, payment details or personal documents.</p>
        <select name="category" aria-label="Issue category">
          {["Exam", "Payment", "Upload", "Question", "Technical"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <textarea
          name="message"
          className="block w-full my-3"
          placeholder="Describe the issue"
          maxLength={2000}
          required
        />
        <button disabled={busy} className="primary">
          Send request
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {tickets.map((t) => (
        <details key={t.id}>
          <summary>
            {t.category} · {t.status} ·{" "}
            {new Date(t.createdAt).toLocaleDateString("en-IN")}
          </summary>
          <p>{t.message}</p>
          {t.reply && <p>Support reply · {t.reply}</p>}
        </details>
      ))}
    </article>
  );
}
