import {
  boardDay,
  visibleChapters,
  sessionWhere,
  hasBoardPlan,
} from "./board-admin";
import type { Router, Request } from "express";
import type { BoardAssignment } from "@prisma/client";
import { prisma } from "../prisma";
import { requireRole } from "../middleware/auth";

const available = (
  l: { kind: string; quizDate?: string | null },
  hidden: string[],
) =>
  l.kind === "Daily quiz"
    ? !hidden.includes("quiz") && (!l.quizDate || l.quizDate === boardDay())
    : !hidden.includes("practice") ||
      ["Revision", "Formula", "Diagram", "Video"].includes(l.kind);
const admin = requireRole(["ADMIN"]);
const text = (v: unknown, n = 500) =>
  typeof v === "string" ? v.trim().slice(0, n) : "";
const kinds = [
  "MCQ",
  "Short answer",
  "Long answer",
  "PYQ",
  "Revision",
  "Formula",
  "Diagram",
  "Video",
  "Daily quiz",
];
// A released mistake is derived each time, so withdrawing a result or moving
// the release date immediately removes access, including on reattempt.
async function releasedMistakes(
  userId: string,
  board: BoardAssignment,
  id?: string,
) {
  const now = new Date();
  const marks = await prisma.boardQuestionMark.findMany({
    where: {
      id,
      status: "INCORRECT",
      evaluation: {
        status: "PUBLISHED",
        attempt: {
          userId,
          status: "RESULT_PUBLISHED",
          paper: {
            board,
            status: "PUBLISHED",
            answerKeyReleaseAt: { lte: now },
          },
        },
      },
    },
    include: {
      question: true,
      evaluation: { include: { attempt: { include: { paper: true } } } },
    },
  });
  return marks.flatMap((m) => {
    const p = m.evaluation.attempt.paper,
      q = m.question;
    if (
      q.paperId !== p.id ||
      !q.correctOption ||
      (p.scheduledStartAt &&
        +now <
          Math.max(
            +p.scheduledStartAt + p.durationMinutes * 60000,
            Number(p.submissionDeadlineAt),
          ))
    )
      return [];
    return [
      {
        id: "exam-" + m.id,
        subjectId: p.subjectId,
        chapter: p.chapter || p.title,
        title: q.title,
        kind: "MCQ",
        medium: p.medium,
        options: [q.optionA, q.optionB, q.optionC, q.optionD],
        answer: q.correctOption,
        explanation: m.remarks || "",
        original: m.studentAnswer,
        createdAt: m.createdAt,
      },
    ];
  });
}
export function registerLearning(
  router: Router,
  scope: (req: Request) => BoardAssignment,
) {
  router.get("/admin/learning", admin, async (req, res) => {
    const board = scope(req);
    const [term, lessons, reports] = await Promise.all([
      prisma.boardTerm.findUnique({ where: { board } }),
      prisma.boardLesson.findMany({
        where: { subject: { board } },
        include: { subject: true },
        orderBy: { chapter: "asc" },
      }),
      prisma.boardActivity.findMany({
        where: { board, action: "report" },
        select: { resource: true, value: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);
    res.json({ term, lessons, reports });
  });
  router.post("/admin/learning", admin, async (req, res) => {
    const board = scope(req),
      b = req.body;
    if (b.action === "term") {
      const session = text(b.session, 40),
        examAt = b.examAt ? new Date(b.examAt) : null;
      if (!session || (examAt && !Number.isFinite(+examAt)))
        return void res
          .status(400)
          .json({ error: "Check session and exam date." });
      return void res.json(
        await prisma.boardTerm.upsert({
          where: { board },
          create: { board, session, examAt },
          update: { session, examAt },
        }),
      );
    }
    const subjectId = text(b.subjectId),
      id = text(b.id);
    const subject = await prisma.boardSubject.findFirst({
      where: { board, id: subjectId },
    });
    if (
      !subject ||
      (id &&
        !(await prisma.boardLesson.findFirst({
          where: { id, subject: { board } },
        })))
    )
      return void res.sendStatus(404);
    const options: string[] = Array.isArray(b.options)
        ? b.options.slice(0, 4).map((o: unknown) => text(o))
        : [],
      kind = text(b.kind),
      answer = text(b.answer, 4000);
    const mapped = await prisma.boardChapter.findFirst({
      where: {
        subjectId,
        session: text(b.session, 40),
        title: text(b.chapter, 180),
      },
    });
    const marks = Number(b.marks ?? 1),
      previousYear = b.previousYear ? Number(b.previousYear) : null,
      quizDate = text(b.quizDate, 10) || null;
    if (
      !Number.isFinite(marks) ||
      marks <= 0 ||
      marks > 1000 ||
      (previousYear !== null &&
        (!Number.isInteger(previousYear) ||
          previousYear < 1900 ||
          previousYear > 2100)) ||
      (quizDate && !/^\d{4}-\d{2}-\d{2}$/.test(quizDate)) ||
      (b.chapterId && mapped?.id !== b.chapterId)
    )
      return void res
        .status(400)
        .json({ error: "Invalid chapter, marks, year or date." });
    const data = {
      marks,
      previousYear,
      quizDate,
      chapterId: mapped?.id || null,
      archived: b.archived === true,
      subjectId,
      chapter: text(b.chapter, 180),
      title: text(b.title, 2000),
      medium: text(b.medium),
      difficulty: text(b.difficulty),
      kind,
      answer,
      explanation: text(b.explanation, 4000),
      options,
      published: b.published === true,
      session: text(b.session, 40),
    };
    if (
      !data.title ||
      !data.session ||
      !data.chapter ||
      !kinds.includes(kind) ||
      !["Easy", "Medium", "Hard"].includes(data.difficulty) ||
      !["HINDI", "ENGLISH", "BILINGUAL"].includes(data.medium) ||
      (["MCQ", "Daily quiz"].includes(kind)
        ? options.length !== 4 ||
          options.some((o) => !o) ||
          !/^([A-D])$/.test(answer)
        : !answer) ||
      (["Video", "Diagram"].includes(kind) &&
        !/^https:\/\/[^\s]+$/.test(answer))
    )
      return void res.status(400).json({
        error:
          "Check chapter, title, session and answer. MCQs need four options and A–D. Links must use HTTPS.",
      });
    res.json(
      id
        ? await prisma.boardLesson.update({ where: { id }, data })
        : await prisma.boardLesson.create({ data }),
    );
  });
  router.get("/learning", async (req, res) => {
    const board = scope(req),
      userId = req.user!.id;
    const term = await prisma.boardTerm.findUnique({ where: { board } });
    const session = term?.session || "",
      hidden: string[] = res.locals.settings.hidden || [];
    const chapters = await visibleChapters(board, session);
    const chapterFilter = {
      OR: [
        { chapterId: null },
        { chapterId: { in: chapters.map((c) => c.id) } },
      ],
    };
    const notices = await prisma.boardNotice.findMany({
      where: { board, session, published: true },
      orderBy: { updatedAt: "desc" },
    });
    const paid = await hasBoardPlan(userId, board);
    const [mistakes, lessons, activity, notes] = await Promise.all([
      releasedMistakes(userId, board),
      prisma.boardLesson.findMany({
        where: {
          subject: { board, isEnabled: true },
          session: term?.session || "",
          archived: false,
          ...chapterFilter,
          published: true,
        },
        orderBy: { id: "asc" },
      }),
      prisma.boardActivity.findMany({
        where: { userId, board },
        orderBy: { createdAt: "desc" },
      }),
      prisma.boardStudyNote.findMany({
        where: {
          board,
          archived: false,
          AND: [sessionWhere(session), chapterFilter],
          ...(paid ? {} : { premium: false }),
          isPublished: true,
          subject: { board, isEnabled: true },
        },
        select: {
          id: true,
          title: true,
          description: true,
          medium: true,
          allowDownload: true,
          chapter: true,
          subjectId: true,
        },
        orderBy: { updatedAt: "desc" },
      }),
    ]);
    const answered = new Set(
      activity.filter((a) => a.action === "answer").map((a) => a.resource),
    );
    res.json({
      mistakes,
      chapters,
      notices,
      term: term
        ? { session, examAt: term.examAt, settings: term.settings }
        : null,
      planRequired: res.locals.planRequired,
      notes: res.locals.planRequired || hidden.includes("notes") ? [] : notes,
      activity,
      lessons: lessons
        .filter((l) => !res.locals.planRequired && available(l, hidden))
        .map((l) =>
          answered.has(l.id) ||
          ["Video", "Diagram", "Revision", "Formula"].includes(l.kind)
            ? l
            : { ...l, answer: undefined, explanation: undefined },
        ),
    });
  });
  router.post("/learning", async (req, res) => {
    const board = scope(req),
      userId = req.user!.id,
      resource = text(req.body.resource),
      action = text(req.body.action),
      value = text(req.body.value, 1000);
    const term = await prisma.boardTerm.findUnique({ where: { board } });
    if (action === "subjects") {
      const selected = Array.isArray(req.body.ids)
        ? [
            ...new Set<string>(
              req.body.ids.filter((v: unknown) => typeof v === "string"),
            ),
          ]
        : [];
      if (
        selected.length > 50 ||
        (await prisma.boardSubject.count({
          where: { board, isEnabled: true, id: { in: selected } },
        })) !== selected.length
      )
        return void res.status(400).json({ error: "Invalid subjects." });
      return void res.json(
        await prisma.boardActivity.create({
          data: {
            userId,
            board,
            action,
            resource: "profile",
            value: JSON.stringify(selected),
          },
        }),
      );
    }
    if (res.locals.planRequired)
      return void res
        .status(403)
        .json({ error: "An active Board plan is required." });
    const chapterIds = (await visibleChapters(board, term?.session || "")).map(
      (c) => c.id,
    );
    const chapterFilter = {
      OR: [{ chapterId: null }, { chapterId: { in: chapterIds } }],
    };
    const lesson = resource.startsWith("exam-")
      ? (await releasedMistakes(userId, board, resource.slice(5)))[0]
      : await prisma.boardLesson.findFirst({
          where: {
            id: resource,
            archived: false,
            ...chapterFilter,
            session: term?.session || "",
            published: true,
            subject: { board, isEnabled: true },
          },
        });
    const hidden: string[] = res.locals.settings.hidden || [];
    if (
      (lesson && !available(lesson, hidden)) ||
      (!lesson && hidden.includes("notes"))
    )
      return void res.status(404).json({ error: "Resource unavailable." });
    if (
      !lesson &&
      !(await prisma.boardStudyNote.findFirst({
        where: {
          id: resource,
          board,
          archived: false,
          AND: [sessionWhere(term?.session || ""), chapterFilter],
          ...((await hasBoardPlan(userId, board)) ? {} : { premium: false }),
          isPublished: true,
          subject: { board, isEnabled: true },
        },
      }))
    )
      return void res.status(404).json({ error: "Material unavailable." });
    const mcq = lesson && ["MCQ", "Daily quiz"].includes(lesson.kind);
    if (
      ![
        "bookmark",
        "remove",
        "complete",
        "reopen",
        "answer",
        "revised",
        "report",
      ].includes(action) ||
      (action === "answer" &&
        (!lesson || !value || (mcq && !/^[A-D]$/.test(value)))) ||
      (action === "report" && !value)
    )
      return void res.status(400).json({ error: "Check your response." });
    if (action === "report")
      await prisma.boardTicket.create({
        data: {
          board,
          session: term?.session || "",
          userId,
          category: "Question",
          message: resource + " · " + value,
        },
      });
    const correct = action === "answer" && mcq ? lesson.answer === value : null;
    res.json(
      await prisma.boardActivity.create({
        data: { board, userId, resource, action, value, correct },
      }),
    );
  });
}
