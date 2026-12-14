import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/prisma";
import { generateToken } from "../src/middleware/auth";

async function run() {
  const db = new URL(process.env.DATABASE_URL || "");
  assert(
    ["localhost", "127.0.0.1"].includes(db.hostname) &&
      db.searchParams.get("schema") === "boardtest",
    "Use an isolated local boardtest schema.",
  );
  const suffix = randomUUID();
  const password = "Practice9!" + suffix;
  async function call(
    path: string,
    token = "",
    body?: unknown,
    status = 200,
    method = body ? "POST" : "GET",
  ) {
    const response = await fetch("http://localhost:5000/api/" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    const result = await response.text();
    assert.equal(
      response.status,
      status,
      path +
        " " +
        response.status +
        " " +
        (response.ok ? "" : result.slice(0, 120)),
    );
    return result ? JSON.parse(result) : null;
  }
  const admin = await prisma.user.create({
    data: {
      role: "ADMIN",
      name: "Test administrator",
      email: suffix + "@example.invalid",
    },
  });
  const staff = generateToken(admin as any);
  for (const board of ["UP_BOARD_CLASS_10", "CBSE_CLASS_10"] as const) {
    const up = board === "UP_BOARD_CLASS_10",
      slug = up ? "up-board-class-10" : "cbse-class-10",
      other = up ? "cbse-class-10" : "up-board-class-10";
    const email = board + suffix + "@example.invalid";
    const { user } = await call(
      "auth/register",
      "",
      {
        name: "Ananya",
        email,
        password,
        boardAssignment: board,
        targetExamId: slug,
      },
      201,
    );
    const { token } = await call("auth/login", "", { email, password });
    const base = slug + "/";
    for (const path of ["papers", "attempts", "learning", "notes"])
      await call(other + "/" + path, token, undefined, 403);
    await call(base + "admin/learning", token, undefined, 403);
    await call(base + "public");
    const subject = await prisma.boardSubject.upsert({
      where: { board_code: { board, code: "QA" } },
      create: { board, code: "QA", name: "Mathematics" },
      update: {},
    });
    const term = {
      session: "2026–27",
      examAt: "2027-03-01T04:00:00Z",
      action: "term",
    };
    await call(base + "admin/learning", staff, term);
    const lesson = await call(base + "admin/learning", staff, {
      session: term.session,
      subjectId: subject.id,
      chapter: "Real numbers",
      kind: "MCQ",
      title: "Which number is prime?",
      medium: "BILINGUAL",
      difficulty: "Easy",
      options: ["2", "4", "6", "8"],
      answer: "A",
      explanation: "Only 2 has exactly two factors.",
      published: true,
    });
    assert.equal(
      (await call(base + "learning", token)).lessons.find(
        (l: any) => l.id === lesson.id,
      ).answer,
      undefined,
    );
    const response = await call(base + "learning", token, {
      resource: lesson.id,
      action: "answer",
      value: "B",
    });
    assert.equal(response.correct, false);
    const paper = await prisma.boardExamPaper.create({
      data: {
        board,
        subjectId: subject.id,
        title: "Algebra practice",
        paperCode: randomUUID(),
        status: "PUBLISHED",
        maximumMarks: 1,
        durationMinutes: 30,
        examinationMode: "ONLINE_MCQ",
        accessType: "premium",
        questions: {
          create: {
            title: "2+2",
            questionNumber: "1",
            optionA: "4",
            optionB: "5",
            optionC: "6",
            optionD: "7",
            correctOption: "A",
            maximumMarks: 1,
          },
        },
      },
    });
    const start = base + "papers/" + paper.id + "/start";
    await call(start, token, {}, 403);
    const plan = await prisma.subscriptionPlan.create({
      data: {
        name: "Test plan",
        description: "Fixture",
        price: 10,
        code: randomUUID(),
        examSlug: slug,
        includedPapersJson: "invalid",
      },
    });
    const payment = await prisma.payment.create({
      data: {
        userId: user.id,
        planId: plan.id,
        status: "SUCCESS",
        orderId: randomUUID(),
        paymentId: randomUUID(),
        receipt: randomUUID(),
        amount: 10,
      },
    });
    await prisma.subscription.create({
      data: { userId: user.id, planId: plan.id, paymentId: payment.id },
    });
    await call(start, token, {}, 403);
    await prisma.subscriptionPlan.update({
      where: { id: plan.id },
      data: { includedPapersJson: JSON.stringify([paper.id]) },
    });
    const edit = (data: any) =>
      prisma.boardExamPaper.update({ where: { id: paper.id }, data });
    await edit({
      scheduledStartAt: new Date(Date.now() + 3600000),
      registrationRequired: true,
    });
    await call(start, token, {}, 409);
    await call(base + "papers/" + paper.id + "/register", token, {}, 201);
    await edit({ scheduledStartAt: new Date(Date.now() - 1000) });
    const session = await call(start, token, {});
    assert(!JSON.stringify(session).includes("correctOption"));
    const attempt = base + "attempts/" + session.attempt.id,
      answers = { answers: { [session.paper.questions[0].id]: "A" } };
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: "REFUNDED" },
    });
    await call(start, token, {}, 403);
    await call(attempt + "/answers", token, answers, 403, "PUT");
    await call(attempt + "/submit", token, answers, 403);
    await edit({ accessType: "free" });
    await call(attempt + "/answers", token, answers, 200, "PUT");
    await call(attempt + "/submit", token, answers);
    assert.equal(
      (await call(attempt + "/result", token)).result.percentage,
      100,
    );
    await call(
      base + "admin/submissions/" + session.attempt.id + "/unpublish",
      staff,
      {},
    );
    await call(attempt + "/result", token, undefined, 404);
    const direct = await prisma.boardExamPaper.create({
      data: {
        board,
        subjectId: subject.id,
        title: "Number theory",
        paperCode: randomUUID(),
        status: "PUBLISHED",
        maximumMarks: 1,
        durationMinutes: 20,
        registrationRequired: false,
        examinationMode: "ONLINE_MCQ",
        scheduledStartAt: new Date(Date.now() - 1000),
        questions: {
          create: {
            questionNumber: "1",
            title: "Prime number",
            optionA: "2",
            optionB: "4",
            optionC: "6",
            optionD: "8",
            correctOption: "A",
            maximumMarks: 1,
          },
        },
      },
    });
    const directAttempt = await call(
      base + "papers/" + direct.id + "/start",
      token,
      {},
    );
    await call(
      base + "attempts/" + directAttempt.attempt.id + "/submit",
      token,
      { answers: { [directAttempt.paper.questions[0].id]: "B" } },
    );
    const mistakes = async () =>
      (await call(base + "learning", token)).mistakes;
    assert.equal((await mistakes()).length, 0);
    await prisma.boardExamPaper.update({
      where: { id: direct.id },
      data: {
        scheduledStartAt: new Date(Date.now() - 3600000),
        answerKeyReleaseAt: new Date(),
      },
    });
    const [mistake] = await mistakes();
    assert.equal(mistake.answer, "A");
    assert.equal(
      (
        await call(base + "learning", token, {
          resource: mistake.id,
          action: "answer",
          value: "A",
        })
      ).correct,
      true,
    );
    const written = await prisma.boardExamPaper.create({
      data: {
        board,
        subjectId: subject.id,
        title: "Written practice",
        paperCode: randomUUID(),
        status: "PUBLISHED",
        maximumMarks: 5,
        durationMinutes: 30,
        uploadGraceMinutes: 4,
      },
    });
    const copy = await call(
      base + "papers/" + written.id + "/start",
      token,
      {},
    );
    assert.equal(
      Date.parse(copy.attempt.uploadDeadlineAt) -
        Date.parse(copy.attempt.writingEndsAt),
      360000,
    );
    await call(
      base + "attempts/" + copy.attempt.id + "/upload-intent",
      token,
      {},
      409,
    );
    await call(
      base + "attempts/" + copy.attempt.id + "/submit",
      token,
      {},
      400,
    );
    const copyId = copy.attempt.id;
    const question = await prisma.boardExamQuestion.create({
      data: {
        paperId: written.id,
        questionNumber: "1",
        maximumMarks: 5,
        title: "Show your work",
      },
    });
    await prisma.boardExamAttempt.update({
      where: { id: copyId },
      data: { writingEndsAt: new Date(Date.now() - 1000) },
    });
    await call(
      base + "attempts/" + copyId + "/upload-intent",
      token,
      { contentType: "text/plain", filename: "bad.txt", byteSize: 10 },
      400,
    );
    const storage = await call(base + "admin/storage/status", staff);
    if (storage.configured === false) {
      for (let i = 0; i < 2; i++)
        await call(
          base + "attempts/" + copyId + "/upload-intent",
          token,
          {
            contentType: "application/pdf",
            filename: "copy.pdf",
            byteSize: 1024,
          },
          503,
        );
      assert.equal(
        (
          await prisma.boardExamAttempt.findUniqueOrThrow({
            where: { id: copyId },
          })
        ).submittedAt,
        null,
      );
    }
    // Isolate evaluation from the private storage adapter.
    await prisma.boardExamAttempt.update({
      where: { id: copyId },
      data: { submittedAt: new Date(), status: "SUBMITTED" },
    });
    const review = base + "admin/submissions/" + copyId;
    await call(review + "/evaluation", token, {}, 403);
    await call(
      review + "/evaluation",
      staff,
      { marks: [{ questionId: question.id, obtainedMarks: 6 }] },
      400,
    );
    await call(review + "/evaluation", staff, {
      marks: [{ questionId: question.id, obtainedMarks: 4, status: "PARTIAL" }],
      overallFeedback: "Explain the last step.",
    });
    await call(base + "attempts/" + copyId + "/result", token, undefined, 404);
    await call(review + "/publish", staff, {});
    const report = await call(base + "attempts/" + copyId + "/result", token);
    assert.equal(report.result.percentage, 80);
    assert.equal(report.evaluation.overallFeedback, "Explain the last step.");
    const draft = await call(
      base + "admin/notes",
      staff,
      { subjectId: subject.id, title: "Proofs", chapter: "Real numbers" },
      201,
    );
    await call(
      base + "admin/notes/" + draft.note.id,
      staff,
      { isPublished: true },
      400,
      "PATCH",
    );
    await call(
      base + "notes/" + draft.note.id + "/file",
      token,
      undefined,
      404,
    );
    const daily = await call(base + "admin/learning", staff, {
      ...lesson,
      id: undefined,
      kind: "Daily quiz",
      title: "Choose a prime number.",
    });
    const answer = await call(base + "learning", token, {
      resource: daily.id,
      action: "answer",
      value: "A",
    });
    assert.equal(answer.correct, true);
    await call(base + "learning", token, {
      resource: daily.id,
      action: "complete",
    });
    await call(base + "learning", token, {
      action: "subjects",
      ids: [subject.id],
    });
    assert(
      (await call(base + "learning", token)).activity.some(
        (a: any) => a.action === "complete",
      ),
    );
    console.log(board, "passed");
  }
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
