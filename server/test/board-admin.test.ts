import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/prisma";
import { generateToken } from "../src/middleware/auth";

function pdf(label: string) {
  let source = "%PDF-1.4\n";
  const stream = "BT /F1 12 Tf 40 750 Td (" + label + ") Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let xref = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((o, i) => {
    xref += String(source.length).padStart(10, "0") + " 00000 n \n";
    source += i + 1 + " 0 obj\n" + o + "\nendobj\n";
  });
  return Buffer.from(
    source +
      xref +
      "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
      source.length +
      "\n%%EOF",
  );
}
const local = "http://localhost:5000/api/";
async function call(
  path: string,
  token: string,
  body?: any,
  status = 200,
  method = body ? "POST" : "GET",
) {
  const file = Buffer.isBuffer(body);
  const r = await fetch(local + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": file ? "application/pdf" : "application/json",
      "X-Board-Filename": "practice.pdf",
    },
    body: file ? body : JSON.stringify(body),
  });
  const text = await r.text();
  assert.equal(
    r.status,
    status,
    path + " returned " + r.status + " " + (r.ok ? "" : text.slice(0, 160)),
  );
  return text && JSON.parse(text);
}
async function read(url: string, expected: Buffer) {
  assert.equal(new URL(url).hostname, "127.0.0.1");
  assert(new URL(url).searchParams.has("X-Amz-Signature"));
  const r = await fetch(url);
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), expected);
}
async function run() {
  const db = new URL(process.env.DATABASE_URL || "");
  assert.equal(db.hostname, "127.0.0.1");
  assert.equal(db.searchParams.get("schema"), "boardtest");
  assert.equal(process.env.BOARD_STORAGE_ENDPOINT, "http://127.0.0.1:4569");
  const suffix = randomUUID(),
    session = "2026–27";
  const admin = await prisma.user.create({
    data: {
      role: "ADMIN",
      name: "Board administrator",
      email: suffix + "@example.invalid",
    },
  });
  const staff = generateToken(admin as any);
  for (const board of ["UP_BOARD_CLASS_10", "CBSE_CLASS_10"] as const) {
    const up = board === "UP_BOARD_CLASS_10",
      slug = up ? "up-board-class-10" : "cbse-class-10",
      base = slug + "/",
      other = up ? "cbse-class-10/" : "up-board-class-10/";
    const manage = (body?: any, status = 200) =>
      call(base + "admin/console", staff, body, status);
    const settings = {
      session,
      title: up ? "UP Board Class 10" : "CBSE Class 10",
      status: "ACTIVE",
      description: "Local test session",
      accessMode: "FREE",
      examAt: "2027-03-01T04:00:00Z",
      registration: true,
      welcome: "Choose your next chapter",
      uploadMB: 10,
    };
    await manage({ ...settings, action: "publish" });
    const { user, token } = await call(
      "auth/register",
      "",
      {
        name: "Ananya",
        email: board + suffix + "@example.invalid",
        password: "Practice9!" + suffix,
        targetExamId: slug,
        boardAssignment: board,
      },
      201,
    );
    await call(base + "admin/console", token, undefined, 403);
    await call(other + "support", token, undefined, 403);
    await manage({
      ...settings,
      action: "settings",
      welcome: "Not yet visible",
    });
    assert.equal(
      (await call(base + "public", token)).settings.welcome,
      settings.welcome,
    );
    assert(
      !JSON.stringify(await call(base + "learning", token)).includes(
        "Not yet visible",
      ),
    );
    const subject = (
      await call(
        base + "admin/subjects",
        staff,
        { name: "Science", code: suffix.slice(0, 8), icon: "FlaskConical" },
        201,
      )
    ).subject;
    const chapter = await manage({
      action: "chapter",
      title: "Light and reflection",
      subjectId: subject.id,
      status: "DRAFT",
      medium: "BILINGUAL",
      position: 1,
    });
    const note = (
      await call(
        base + "admin/notes",
        staff,
        {
          title: "Reflection notes",
          subjectId: subject.id,
          chapter: chapter.title,
          chapterId: chapter.id,
        },
        201,
      )
    ).note;
    const path = base + "admin/notes/" + note.id,
      notes = pdf("Class 10 notes");
    await call(path + "/pdf/upload", staff, notes, 201);
    await call(path, staff, { isPublished: true }, 200, "PATCH");
    const file = base + "notes/" + note.id + "/file";
    await call(file, token, undefined, 404);
    await manage({ ...chapter, action: "chapter", status: "PUBLISHED" });
    await read((await call(file, token)).url, notes);
    await call(
      other + "admin/notes/" + note.id + "/file",
      staff,
      undefined,
      404,
    );
    await call(path, staff, { premium: true }, 200, "PATCH");
    await call(file, token, undefined, 404);
    await call(path, staff, { premium: false }, 200, "PATCH");
    await manage({ ...settings, action: "publish", accessMode: "PREMIUM" });
    await call(file, token, undefined, 403);
    assert.equal((await call(base + "learning", token)).notes.length, 0);
    await manage({ ...settings, action: "publish" });
    const quiz = await call(base + "admin/learning", staff, {
      session,
      chapter: chapter.title,
      chapterId: chapter.id,
      subjectId: subject.id,
      title: "Which surface reflects?",
      options: ["Mirror", "Paper", "Cloth", "Wood"],
      answer: "A",
      kind: "Daily quiz",
      medium: "ENGLISH",
      difficulty: "Easy",
      published: true,
      quizDate: "2099-01-01",
    });
    assert(
      !(await call(base + "learning", token)).lessons.some(
        (item: any) => item.id === quiz.id,
      ),
    );
    await call(
      base + "learning",
      token,
      { resource: quiz.id, action: "answer", value: "A" },
      404,
    );
    const title = "Optics · Written practice";
    const payload = {
      subjectId: subject.id,
      title,
      chapter: chapter.title,
      paperCode: suffix.slice(0, 12),
      maximumMarks: 10,
      durationMinutes: 3,
      finalUploadWindowSeconds: 175,
      uploadGraceMinutes: 2,
      examinationMode: "WRITTEN",
      accessType: "free",
      status: "DRAFT",
      questions: [
        { title: "Explain reflection", questionNumber: "1", maximumMarks: 10 },
      ],
    };
    const paper = (await call(base + "admin/papers", staff, payload, 201))
      .paper;
    const edit = base + "admin/papers/" + paper.id,
      start = base + "papers/" + paper.id + "/start";
    await call(start, token, {}, 404);
    const paperPdf = pdf("Explain reflection");
    await call(edit + "/assets/upload", staff, paperPdf, 201);
    await call(edit, staff, { ...payload, status: "PUBLISHED" }, 200, "PATCH");
    const test = await call(start, token, {});
    await read(test.questionPaperUrl, paperPdf);
    const a = base + "attempts/" + test.attempt.id,
      copy = pdf("Student answer");
    const meta = {
      filename: "answer.pdf",
      contentType: "application/pdf",
      byteSize: copy.length,
    };
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.max(0, Date.parse(test.attempt.writingEndsAt) - Date.now() + 100),
      ),
    );
    const intent = await call(a + "/upload-intent", token, meta);
    assert.equal(new URL(intent.uploadUrl).hostname, "127.0.0.1");
    assert.equal(
      (
        await fetch(intent.uploadUrl, {
          method: "PUT",
          headers: intent.requiredHeaders,
          body: copy,
        })
      ).ok,
      true,
    );
    const { page } = await call(
      a + "/pages",
      token,
      { ...meta, storageKey: intent.storageKey },
      201,
    );
    const receipt = await call(a + "/submit", token, {});
    assert(receipt.receipt);
    const review = base + "admin/submissions/" + test.attempt.id;
    await call(review, token, undefined, 403);
    const { attempt } = await call(review, staff);
    await read((await call(a + "/file/" + page.id, staff)).url, copy);
    const evaluation = {
      marks: [
        {
          questionId: attempt.paper.questions[0].id,
          obtainedMarks: 8,
          status: "PARTIAL",
          remarks: "Check the angle.",
        },
      ],
      overallFeedback: "Good diagram.",
    };
    await call(review + "/evaluation", staff, evaluation);
    const checked = pdf("Eight out of ten");
    await call(review + "/checked-copy/upload", staff, checked, 201);
    await manage({ action: "finalize", id: test.attempt.id });
    await call(a + "/result", token, undefined, 404);
    await call(review + "/publish", staff, {});
    const report = await call(a + "/result", token);
    assert.equal(report.result.percentage, 80);
    assert.equal(report.evaluation.overallFeedback, evaluation.overallFeedback);
    await read(report.checkedCopyUrl, checked);
    await call(review + "/evaluation", staff, evaluation, 409);
    await call(review + "/checked-copy/upload", staff, checked, 409);
    assert.equal(
      (await call(base + "attempts", token)).attempts.find(
        (v: any) => v.id === test.attempt.id,
      ).result.percentage,
      80,
    );
    const ticket = await call(
      base + "support",
      token,
      { category: "Upload", message: "Please confirm my submission." },
      201,
    );
    await manage({
      action: "ticket",
      id: ticket.id,
      reply: "Received.",
      status: "Resolved",
    });
    assert.equal(
      (await call(base + "support", token)).tickets[0].reply,
      "Received.",
    );
    await manage({
      action: "notice",
      category: "Academic",
      title: "Revision week",
      message: "Review your feedback.",
      published: true,
    });
    assert(
      (await call(base + "learning", token)).notices.some(
        (n: any) => n.title === "Revision week",
      ),
    );
    const dash = await manage();
    assert(
      dash.attempts.some(
        (v: any) => v.id === test.attempt.id && v.result.percentage === 80,
      ),
    );
    assert(
      dash.logs.some(
        (l: any) =>
          l.target === test.attempt.id && l.action.includes("evaluation"),
      ),
    );
    assert(!JSON.stringify(dash.logs).includes("Good diagram."));
    assert(!dash.students.some((s: any) => s.email || s.passwordHash));
    await manage({ action: "account", id: user.id, suspended: true });
    await call(base + "learning", token, undefined, 403);
    await manage({ action: "account", id: user.id, suspended: false });
    await call(base + "learning", token);
    console.log(
      board,
      "admin -> private PDFs -> student -> manual evaluation -> analytics passed",
    );
  }
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
