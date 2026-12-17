import type { Request, Router } from "express";
import type { BoardAssignment } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "../prisma";
import { requireRole } from "../middleware/auth";
import { BOARD_PORTALS, ensureBoardPortalRegistry } from "../board-portal";
import { MAX_FILE_BYTES } from "../services/board-storage";

const admin = requireRole(["ADMIN"]);
const str = (v: unknown, max = 150) =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const valid = (v: unknown, values: string[]) =>
  typeof v === "string" && values.includes(v);
export const sessionWhere = (session: string) => ({
  OR: [{ session: null }, { session }],
});
export const boardDay = () =>
  new Date(Date.now() + 19800000).toISOString().slice(0, 10);
export const settingsOf = (term: any) => term?.settings || {};
export async function boardRegistrationOpen(board: BoardAssignment) {
  const term = await prisma.boardTerm.findUnique({ where: { board } });
  const s = settingsOf(term);
  const now = Date.now();
  const opens = s.registrationOpenAt ? Date.parse(s.registrationOpenAt) : NaN;
  const closes = s.registrationCloseAt ? Date.parse(s.registrationCloseAt) : NaN;
  return s.registration !== false && s.status === "ACTIVE" && !s.comingSoon &&
    (!Number.isFinite(opens) || now >= opens) &&
    (!Number.isFinite(closes) || now <= closes);
}
export function isPaid(sub: any, slug: string) {
  const p = sub.payment;
  return (
    sub.plan.examSlug === slug &&
    sub.plan.price > 0 &&
    sub.status === "ACTIVE" &&
    sub.startDate <= new Date() &&
    (!sub.endDate || sub.endDate > new Date()) &&
    p?.status === "SUCCESS" &&
    p.planId === sub.planId &&
    p.userId === sub.userId &&
    p.amount > 0 &&
    !!p.orderId &&
    !!p.paymentId &&
    !p.refundedAt &&
    !p.refundStatus
  );
}
export async function hasBoardPlan(userId: string, board: BoardAssignment) {
  const slug = BOARD_PORTALS[board].slug;
  const subs = await prisma.subscription.findMany({
    where: { userId, plan: { examSlug: slug }, status: "ACTIVE" },
    include: { plan: true, payment: true },
  });
  return subs.some((s) => isPaid(s, slug));
}
export async function visibleChapters(board: BoardAssignment, session: string) {
  return prisma.boardChapter.findMany({
    where: {
      subject: { board, isEnabled: true },
      session,
      status: "PUBLISHED",
    },
    orderBy: { position: "asc" },
  });
}
export function registerBoardAdmin(
  router: Router,
  scope: (req: Request) => BoardAssignment,
) {
  router.use(async (req, res, next) => {
    const board = scope(req),
      user = req.user!;
    const term = await prisma.boardTerm.findUnique({ where: { board } });
    const session = term?.session || "",
      settings = settingsOf(term);
    res.locals.boardTerm = term;
    res.locals.session = session;
    res.locals.settings = settings;
    if (req.path.startsWith("/admin/")) {
      if (user.role !== "ADMIN")
        return void res
          .status(403)
          .json({ error: "Board administration requires an administrator." });
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        const path = req.path.split("/").filter(Boolean);
        const verb = [
          "publish",
          "unpublish",
          "term",
          "plan",
          "chapter",
          "account",
          "notice",
          "ticket",
          "cancel",
          "finalize",
          "settings",
          "paper",
        ].includes(req.body?.action)
          ? req.body.action
          : "";
        const status = [
          "DRAFT",
          "PUBLISHED",
          "ARCHIVED",
          "ACTIVE",
          "FINAL",
        ].includes(req.body?.status)
          ? req.body.status
          : req.body?.isPublished === true || req.body?.published === true
            ? "PUBLISHED"
            : "";
        const action = [req.method, path[1], path[3], verb, status]
          .filter(Boolean)
          .join(" ");
        const target = str(path[2] || req.body?.id, 100) || null;
        res.once("finish", () => {
          if (res.statusCode >= 200 && res.statusCode < 300)
            void prisma.boardAudit
              .create({
                data: { board, session, actorId: user.id, action, target },
              })
              .catch(() => console.error("Board audit write failed"));
        });
      }
    } else if (user.role === "STUDENT") {
      if (settings.status !== "ACTIVE" || settings.comingSoon)
        return void res
          .status(403)
          .json({ error: "This Board portal is not open yet." });
      res.locals.planRequired =
        settings.accessMode === "PREMIUM" &&
        !(await hasBoardPlan(user.id, board));
      if (req.path === "/notes" || req.path.startsWith("/notes/")) {
        if (res.locals.planRequired || settings.hidden?.includes("notes"))
          return void res
            .status(403)
            .json({ error: "Notes are currently unavailable." });
        const ids = (await visibleChapters(board, session)).map((c) => c.id);
        const paid = await hasBoardPlan(user.id, board);
        res.locals.notesWhere = {
          archived: false,
          ...(paid ? {} : { premium: false }),
          AND: [
            sessionWhere(session),
            { OR: [{ chapterId: null }, { chapterId: { in: ids } }] },
          ],
        };
      }
    }
    next();
  });
  router.get("/support", async (req, res) => {
    const tickets = await prisma.boardTicket.findMany({
      where: { board: scope(req), userId: req.user!.id },
      orderBy: { updatedAt: "desc" },
    });
    res.json({ tickets });
  });
  router.post("/support", async (req, res) => {
    const category = str(req.body.category),
      message = str(req.body.message, 2000);
    if (
      !valid(category, [
        "Exam",
        "Payment",
        "Upload",
        "Question",
        "Technical",
      ]) ||
      !message
    )
      return void res
        .status(400)
        .json({ error: "Choose a category and describe your issue." });
    const board = scope(req),
      userId = req.user!.id;
    if (
      (await prisma.boardTicket.count({
        where: {
          board,
          userId,
          createdAt: { gt: new Date(Date.now() - 3600000) },
        },
      })) >= 10
    )
      return void res
        .status(429)
        .json({ error: "Please wait before submitting another request." });
    res.status(201).json(
      await prisma.boardTicket.create({
        data: {
          board,
          userId,
          category,
          message,
          session: res.locals.session,
        },
      }),
    );
  });
  router.get("/admin/console", admin, async (req, res) => {
    const board = scope(req),
      slug = BOARD_PORTALS[board].slug,
      term = res.locals.boardTerm;
    const portal = await ensureBoardPortalRegistry(board);
    if (Array.isArray(portal)) return void res.sendStatus(500);
    const session = str(req.query.session, 40) || res.locals.session;
    const scoped = { board, ...sessionWhere(session) };
    const [
      students,
      chapters,
      notes,
      papers,
      tickets,
      notices,
      logs,
      plans,
      subscriptions,
      payments,
      lessonTerms,
      paperTerms,
      chapterTerms,
      attempts,
      registrations,
      activity,
    ] = await Promise.all([
      prisma.user.findMany({
        where: {
          role: "STUDENT",
          boardAssignment: board,
          OR: [{ boardSession: null }, { boardSession: session }],
        },
        select: {
          id: true,
          name: true,
          studentId: true,
          boardSuspended: true,
          boardSession: true,
          createdAt: true,
          lastSeenAt: true,
          lastLoginAt: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.boardChapter.findMany({
        where: { session, subject: { board } },
        orderBy: { position: "asc" },
      }),
      prisma.boardStudyNote.findMany({
        where: scoped,
        select: {
          id: true,
          title: true,
          subjectId: true,
          isPublished: true,
          archived: true,
          premium: true,
          chapter: true,
        },
      }),
      prisma.boardExamPaper.findMany({
        where: scoped,
        select: {
          id: true,
          title: true,
          subjectId: true,
          chapter: true,
          paperType: true,
          examinationMode: true,
          scheduledStartAt: true,
          submissionDeadlineAt: true,
          entryClosedAt: true,
          status: true,
          weeklyStatus: true,
          registrationRequired: true,
          registrationOpenAt: true,
          registrationCloseAt: true,
          accessType: true,
          durationMinutes: true,
          maximumMarks: true,
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.boardTicket.findMany({
        where: { board, session },
        orderBy: { updatedAt: "desc" },
        include: { user: { select: { name: true, studentId: true } } },
      }),
      prisma.boardNotice.findMany({
        where: { board, session },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.boardAudit.findMany({
        where: { board, ...(session ? { session } : {}) },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
      prisma.subscriptionPlan.findMany({
        where: { examSlug: slug },
        orderBy: { name: "asc" },
      }),
      prisma.subscription.findMany({
        where: { user: { boardAssignment: board }, plan: { examSlug: slug } },
        include: { plan: true, payment: true },
      }),
      prisma.payment.findMany({
        where: {
          user: { boardAssignment: board },
          OR: [
            { examSlug: slug },
            { examSlug: null, plan: { examSlug: slug } },
          ],
        },
        select: {
          id: true,
          planId: true,
          userId: true,
          status: true,
          amount: true,
          createdAt: true,
          refundStatus: true,
          refundedAt: true,
          refundAmount: true,
          currency: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.boardLesson.findMany({
        where: { subject: { board } },
        distinct: ["session"],
        select: { session: true },
      }),
      prisma.boardExamPaper.findMany({
        where: { board },
        distinct: ["session"],
        select: { session: true },
      }),
      prisma.boardChapter.findMany({
        where: { subject: { board } },
        distinct: ["session"],
        select: { session: true },
      }),
      prisma.boardExamAttempt.findMany({
        where: { paper: scoped },
        select: {
          id: true,
          paperId: true,
          userId: true,
          status: true,
          receiptCode: true,
          startedAt: true,
          submittedAt: true,
          result: {
            select: {
              percentage: true,
              obtainedMarks: true,
              maximumMarks: true,
            },
          },
          evaluation: {
            select: {
              status: true,
              totalMarks: true,
              questionMarks: { select: { questionId: true, status: true } },
            },
          },
        },
        orderBy: { startedAt: "desc" },
      }),
      prisma.boardExamRegistration.findMany({
        where: { paper: scoped },
        select: {
          userId: true,
          paperId: true,
          status: true,
          registeredAt: true,
        },
      }),
      prisma.boardLesson.findMany({
        where: { subject: { board }, session },
        select: { id: true, subjectId: true, chapter: true },
      }),
    ]);
    const attemptsByLesson = await prisma.boardActivity.groupBy({
      by: ["resource", "correct"],
      where: {
        board,
        action: "answer",
        correct: { not: null },
        resource: { in: activity.map((a) => a.id) },
      },
      _count: true,
    });
    const now = new Date(),
      recent = new Date(+now - 30 * 86400000);
    const paid = subscriptions.filter((s) => isPaid(s, slug));
    const ids = new Set(students.map((s) => s.id));
    const premium = new Set(
      paid.filter((s) => ids.has(s.userId)).map((s) => s.userId),
    );
    const published = papers.filter(
      (p) => p.status === "PUBLISHED" && p.weeklyStatus !== "CANCELLED",
    );
    const stats = {
      students: students.length,
      active: students.filter(
        (s) =>
          !s.boardSuspended &&
          (s.lastSeenAt || s.lastLoginAt || s.createdAt) >= recent,
      ).length,
      published: published.length,
      drafts: papers.filter((p) => p.status === "DRAFT").length,
      upcoming: published.filter(
        (p) =>
          p.scheduledStartAt && p.scheduledStartAt > now && !p.entryClosedAt,
      ).length,
      live: published.filter(
        (p) =>
          p.scheduledStartAt &&
          p.scheduledStartAt <= now &&
          !p.entryClosedAt &&
          +now <
            Math.min(
              +p.scheduledStartAt + p.durationMinutes * 60000,
              p.submissionDeadlineAt ? +p.submissionDeadlineAt : Infinity,
            ),
      ).length,
      pending: attempts.filter(
        (a) =>
          a.submittedAt && ["SUBMITTED", "UNDER_EVALUATION"].includes(a.status),
      ).length,
      notes: notes.filter((n) => n.isPublished && !n.archived).length,
      free: students.length - premium.size,
      premium: premium.size,
      revenue: payments
        .filter(
          (p) =>
            p.status === "SUCCESS" &&
            p.currency === "INR" &&
            !p.refundedAt &&
            !p.refundStatus,
        )
        .reduce((n, p) => n + p.amount, 0),
      open: tickets.filter((t) => t.status !== "Resolved").length,
    };
    res.json({
      session,
      term,
      serverNow: now,
      portal: {
        title: portal.title,
        description: portal.description,
        status: portal.status,
        comingSoon: portal.isComingSoon,
        accessMode: portal.accessMode,
      },
      sessions: [
        ...new Set(
          [
            term?.session,
            ...[...lessonTerms, ...paperTerms, ...chapterTerms].map(
              (s) => s.session,
            ),
          ].filter(Boolean),
        ),
      ],
      stats,
      students,
      chapters,
      notes,
      papers,
      tickets,
      notices,
      logs,
      plans,
      payments,
      registrations,
      attempts,
      activity,
      attemptsByLesson,
      subscriptions: subscriptions.map((s) => ({
        userId: s.userId,
        planId: s.planId,
        status: s.status,
        endDate: s.endDate,
        paid: isPaid(s, slug),
      })),
    });
  });
  router.post("/admin/console", admin, async (req, res) => {
    const board = scope(req),
      slug = BOARD_PORTALS[board].slug,
      b = req.body,
      id = str(b.id),
      session = res.locals.session;
    const bad = (error: string) => {
      res.status(400).json({ error });
    };
    if (b.action === "settings" || b.action === "publish") {
      const title = str(b.title),
        nextSession = str(b.session, 40),
        description = str(b.description, 2000);
      const examAt = b.examAt ? new Date(b.examAt) : null;
      const duration = Number(b.duration || 60),
        uploadMB = Number(b.uploadMB || Math.floor(MAX_FILE_BYTES / 1048576));
      if (
        !title ||
        !nextSession ||
        !valid(b.status, ["ACTIVE", "DRAFT", "COMING_SOON", "ARCHIVED"]) ||
        !valid(b.accessMode, ["FREE", "PREMIUM"]) ||
        !Number.isInteger(duration) ||
        duration < 2 ||
        duration > 600 ||
        !Number.isInteger(uploadMB) ||
        uploadMB < 1 ||
        uploadMB * 1048576 > MAX_FILE_BYTES ||
        (examAt && !Number.isFinite(+examAt))
      )
        return bad("Check title, session, date, duration and upload limit.");
      const sessionStartAt = b.sessionStartAt ? new Date(b.sessionStartAt) : null;
      const sessionEndAt = b.sessionEndAt ? new Date(b.sessionEndAt) : null;
      const registrationOpenAt = b.registrationOpenAt ? new Date(b.registrationOpenAt) : null;
      const registrationCloseAt = b.registrationCloseAt ? new Date(b.registrationCloseAt) : null;
      if ([sessionStartAt, sessionEndAt, registrationOpenAt, registrationCloseAt].some((value) => value && !Number.isFinite(+value)) ||
        (sessionStartAt && sessionEndAt && sessionEndAt <= sessionStartAt) ||
        (registrationOpenAt && registrationCloseAt && registrationCloseAt <= registrationOpenAt))
        return bad("Check the academic-session and registration dates.");
      const dashboardSource = b.dashboard && typeof b.dashboard === "object" ? b.dashboard : {};
      const dashboard = {
        welcomeTitle: str(dashboardSource.welcomeTitle, 120),
        banner: str(dashboardSource.banner, 500),
        sectionOrder: Array.isArray(dashboardSource.sectionOrder) ? dashboardSource.sectionOrder.filter((value: unknown) => typeof value === "string").slice(0, 12) : [],
        quickAccess: Array.isArray(dashboardSource.quickAccess) ? dashboardSource.quickAccess.filter((value: unknown) => typeof value === "string").slice(0, 8) : [],
        featuredSubjectIds: Array.isArray(dashboardSource.featuredSubjectIds) ? dashboardSource.featuredSubjectIds.filter((value: unknown) => typeof value === "string").slice(0, 8) : [],
        featuredNoteIds: Array.isArray(dashboardSource.featuredNoteIds) ? dashboardSource.featuredNoteIds.filter((value: unknown) => typeof value === "string").slice(0, 8) : [],
        featuredPaperIds: Array.isArray(dashboardSource.featuredPaperIds) ? dashboardSource.featuredPaperIds.filter((value: unknown) => typeof value === "string").slice(0, 8) : [],
      };
      const settings = {
        title,
        description,
        session: nextSession,
        examAt: examAt?.toISOString() || null,
        status: b.status,
        accessMode: b.accessMode,
        comingSoon: b.status === "COMING_SOON" || b.comingSoon === true,
        registration: b.registration !== false,
        sessionStartAt: sessionStartAt?.toISOString() || null,
        sessionEndAt: sessionEndAt?.toISOString() || null,
        registrationOpenAt: registrationOpenAt?.toISOString() || null,
        registrationCloseAt: registrationCloseAt?.toISOString() || null,
        welcome: str(b.welcome, 250),
        announcement: str(b.announcement, 500),
        language: b.language === "hi" ? "hi" : "en",
        duration,
        uploadMB,
        hidden: [
          "notes",
          "practice",
          "quiz",
          "mock",
          "written",
          "live",
          "papers",
        ].filter((k) => Array.isArray(b.hidden) && b.hidden.includes(k)),
        dashboard,
      };
      const publish = b.action === "publish";
      const portal = await ensureBoardPortalRegistry(board);
      if (Array.isArray(portal)) return bad("Invalid portal");
      await prisma.$transaction(async (tx) => {
        const data = publish
          ? { settings, draft: settings, session: nextSession, examAt }
          : { draft: settings };
        await tx.boardTerm.upsert({
          where: { board },
          create: { board, session: publish ? nextSession : session, ...data },
          update: data,
        });
        if (publish)
          await tx.exam.update({
            where: { id: portal.id },
            data: {
              title,
              description,
              status: settings.status === "ARCHIVED" ? "ARCHIVED" : settings.status === "ACTIVE" ? "ACTIVE" : "DRAFT",
              isComingSoon: settings.comingSoon,
              accessMode: settings.accessMode,
              portalHeadline: settings.welcome,
              latestNotification: settings.announcement,
            },
          });
      });
      return void res.json({ published: publish });
    }
    if (b.action === "chapter") {
      const subjectId = str(b.subjectId),
        title = str(b.title, 180),
        position = Number(b.position || 0);
      if (
        !session ||
        !title ||
        !Number.isInteger(position) ||
        position < 0 ||
        !valid(b.medium, ["HINDI", "ENGLISH", "BILINGUAL"]) ||
        !valid(b.status, ["DRAFT", "PUBLISHED", "ARCHIVED"]) ||
        !(await prisma.boardSubject.findFirst({
          where: { board, id: subjectId },
        }))
      )
        return bad("Check session, subject, chapter, order and status.");
      if (
        id &&
        !(await prisma.boardChapter.findFirst({
          where: { id, subjectId, session, subject: { board } },
        }))
      )
        return bad("Chapter unavailable.");
      const data = {
        subjectId,
        title,
        session,
        position,
        medium: b.medium,
        status: b.status,
      };
      try {
        const chapter = await prisma.$transaction(async (tx) => {
          const saved = id
            ? await tx.boardChapter.update({ where: { id }, data })
            : await tx.boardChapter.create({ data });
          if (id) {
            await tx.boardStudyNote.updateMany({
              where: { board, chapterId: id },
              data: { chapter: title },
            });
            await tx.boardLesson.updateMany({
              where: { subjectId, chapterId: id },
              data: { chapter: title },
            });
          }
          return saved;
        });
        return void res.json(chapter);
      } catch {
        return bad("Could not save chapter. Check for a duplicate name.");
      }
    }
    if (b.action === "notice") {
      const title = str(b.title),
        message = str(b.message, 1500),
        category = str(b.category);
      if (
        !title ||
        !message ||
        !valid(category, ["Academic", "Exam", "Result", "Material"]) ||
        (id &&
          !(await prisma.boardNotice.findFirst({
            where: { id, board, session },
          })))
      )
        return bad("Check notice details.");
      const data = {
        board,
        title,
        message,
        category,
        session,
        published: b.published === true,
      };
      return void res.json(
        id
          ? await prisma.boardNotice.update({ where: { id }, data })
          : await prisma.boardNotice.create({ data }),
      );
    }
    if (b.action === "ticket") {
      if (!valid(b.status, ["Open", "In Progress", "Resolved"]))
        return bad("Invalid status.");
      const changed = await prisma.boardTicket.updateMany({
        where: { id, board, session },
        data: { reply: str(b.reply, 2000), status: b.status },
      });
      if (!changed.count) return bad("Request unavailable.");
      return void res.json(changed);
    }
    if (b.action === "account") {
      if (typeof b.suspended !== "boolean")
        return bad("Invalid account state.");
      const changed = await prisma.user.updateMany({
        where: { id, role: "STUDENT", boardAssignment: board },
        data: { boardSuspended: b.suspended },
      });
      if (!changed.count) return bad("Student unavailable.");
      return void res.json(changed);
    }
    if (b.action === "plan") {
      const name = str(b.name),
        description = str(b.description, 2000),
        price = Number(b.price),
        durationDays = Number(b.durationDays);
      const papers: string[] = Array.isArray(b.papers)
        ? Array.from(new Set<string>(b.papers))
        : [];
      if (
        !name ||
        !Number.isFinite(price) ||
        price < 0 ||
        price > 1000000 ||
        !Number.isInteger(durationDays) ||
        durationDays < 0 ||
        durationDays > 3650 ||
        papers.some((p) => typeof p !== "string") ||
        (price > 0 && !papers.length) ||
        (await prisma.boardExamPaper.count({
          where: { board, id: { in: papers } },
        })) !== papers.length
      )
        return bad("Check price, validity and mapped board papers.");
      if (
        id &&
        !(await prisma.subscriptionPlan.findFirst({
          where: { id, examSlug: slug },
        }))
      )
        return bad("Plan unavailable.");
      const data = {
        name,
        description,
        price: Math.round(price * 100) / 100,
        pricePaise: Math.round(price * 100),
        durationDays,
        isPublished: b.isPublished === true,
        includedPapersJson: JSON.stringify(papers),
      };
      return void res.json(
        id
          ? await prisma.subscriptionPlan.update({ where: { id }, data })
          : await prisma.subscriptionPlan.create({
              data: { ...data, examSlug: slug, code: "BOARD_" + randomUUID() },
            }),
      );
    }
    if (b.action === "cancel") {
      const changed = await prisma.boardExamPaper.updateMany({
        where: { board, id, attempts: { none: {} } },
        data: {
          status: "ARCHIVED",
          weeklyStatus: "CANCELLED",
          cancelledAt: new Date(),
        },
      });
      if (!changed.count)
        return bad(
          "Cannot cancel an exam with attempts. Close new entries instead.",
        );
      return void res.json(changed);
    }
    if (b.action === "finalize") {
      const changed = await prisma.boardEvaluation.updateMany({
        where: {
          status: "DRAFT",
          attempt: { id, paper: { board }, status: "UNDER_EVALUATION" },
        },
        data: { status: "FINAL" },
      });
      if (!changed.count) return bad("Save the evaluation before finalizing.");
      return void res.json(changed);
    }
    bad("Unknown Board operation.");
  });
}
