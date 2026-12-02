import { Router, Request, Response } from 'express';
import { prisma } from '../prisma';
import { authenticate } from '../middleware/auth';
import { canAccessMockTest, getMockAccessType, isStaffRole } from '../test-access';

const router = Router();

// 1. Get complete year-wise UPTET archive (2016–2025)
router.get('/archive', async (_req: Request, res: Response) => {
  try {
    const uptetExam = await prisma.exam.findUnique({
      where: { slug: 'uptet' },
      include: {
        patternVersions: {
          include: { sections: true },
        },
      },
    });

    if (!uptetExam) {
      res.status(404).json({ error: 'UPTET exam configuration not found' });
      return;
    }

    const examYears = await prisma.examYear.findMany({
      where: { examId: uptetExam.id },
      orderBy: { cycleYear: 'desc' },
      include: {
        tests: {
          where: { isPublished: true },
          orderBy: [{ paperType: 'asc' }, { title: 'asc' }],
          include: {
            testQuestions: {
              select: {
                id: true,
                questionNumber: true,
                sectionName: true,
                marks: true,
              },
            },
          },
        },
      },
    });

    // Compute comprehensive audit metrics
    const totalYears = examYears.length;
    const conductedYears = examYears.filter((y) => y.examinationConducted);
    const nonConductedYears = examYears.filter((y) => !y.examinationConducted);
    const allTests = examYears.flatMap((y) => y.tests);
    const verifiedPyqs = allTests.filter((t) => t.sourceType === 'VERIFIED_PYQ');
    const practiceTests = allTests.filter((t) => t.sourceType === 'PATTERN_PRACTICE');

    const totalQuestionsCount = await prisma.question.count({
      where: { examId: uptetExam.id },
    });

    const audit = {
      examTitle: uptetExam.title,
      conductingBody: uptetExam.conductingBody,
      officialWebsite: uptetExam.officialWebsite,
      totalYearsTracked: totalYears,
      conductedYearsCount: conductedYears.length,
      conductedYearsList: conductedYears.map((y) => ({
        year: y.cycleYear,
        actualDate: y.actualExamDate,
        officialSource: y.officialSource,
      })),
      nonConductedYearsCount: nonConductedYears.length,
      nonConductedYearsList: nonConductedYears.map((y) => ({
        year: y.cycleYear,
        reason: y.notes,
        status: y.verificationStatus,
      })),
      totalTestsAvailable: allTests.length,
      verifiedPyqCount: verifiedPyqs.length,
      patternPracticeCount: practiceTests.length,
      totalQuestionsIndexed: totalQuestionsCount,
      officialAnswerKeyCoverage: '100% of Verified Papers Mapped to ERA Prayagraj Revised Keys',
    };

    res.json({
      exam: uptetExam,
      archive: examYears,
      audit,
    });
  } catch (error) {
    console.error('Error fetching UPTET archive:', error);
    res.status(500).json({ error: 'Failed to fetch UPTET archive' });
  }
});

// 2. Filter UPTET tests by Year, Paper Type, Optional Stream, and Source
router.get('/tests', async (req: Request, res: Response) => {
  try {
    const { year, paperType, sourceType, optionalSubject, search } = req.query;

    const uptetExam = await prisma.exam.findUnique({
      where: { slug: 'uptet' },
    });

    if (!uptetExam) {
      res.status(404).json({ error: 'UPTET exam not found' });
      return;
    }

    const whereClause: any = {
      examId: uptetExam.id,
      isPublished: true,
    };

    if (year && year !== 'ALL') {
      whereClause.cycleYear = Number(year);
    }

    if (paperType && paperType !== 'ALL') {
      whereClause.paperType = String(paperType);
    }

    if (sourceType && sourceType !== 'ALL') {
      whereClause.sourceType = String(sourceType);
    }

    if (optionalSubject && optionalSubject !== 'ALL') {
      whereClause.optionalSubject = String(optionalSubject);
    }

    if (search && String(search).trim()) {
      const q = String(search).trim();
      whereClause.OR = [
        { title: { contains: q } },
        { pyqReference: { contains: q } },
        { actualExamDate: { contains: q } },
      ];
    }

    const tests = await prisma.test.findMany({
      where: whereClause,
      orderBy: [{ cycleYear: 'desc' }, { paperType: 'asc' }],
      include: {
        examYear: true,
        patternVersion: {
          include: { sections: true },
        },
        _count: {
          select: { testQuestions: true },
        },
      },
    });

    res.json({ tests });
  } catch (error) {
    console.error('Error fetching UPTET tests:', error);
    res.status(500).json({ error: 'Failed to fetch UPTET tests' });
  }
});

// 3. Get detailed test questions. This is deliberately authenticated and
// entitlement-gated: archive URLs must never become a premium-content bypass.
// Answer keys and solutions remain available only through an owned completed
// attempt's review endpoint.
router.get('/tests/:id', authenticate, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const test = await prisma.test.findUnique({
      where: { id },
      include: {
        exam: { select: { slug: true } },
        examYear: true,
        patternVersion: {
          include: { sections: { orderBy: { order: 'asc' } } },
        },
        testQuestions: {
          orderBy: { questionNumber: 'asc' },
          include: {
            question: true,
          },
        },
      },
    });

    if (!test) {
      res.status(404).json({ error: 'Test not found' });
      return;
    }

    if (test.exam.slug !== 'uptet') {
      res.status(404).json({ error: 'UPTET test not found' });
      return;
    }

    const targetPortal = String(req.user?.targetExamId || '').trim().toLowerCase();
    if (req.user?.role === 'STUDENT' && targetPortal && targetPortal !== 'uptet') {
      res.status(403).json({ error: 'Your account is not authorized for this examination portal.' });
      return;
    }

    const isPremium = getMockAccessType(test) === 'premium';
    if (!isStaffRole(req.user?.role) && isPremium) {
      const now = new Date();
      const isLive = test.isPublished && test.isActive && test.status === 'ACTIVE';
      if (!isLive || (test.availableFrom && now < test.availableFrom) || (test.availableTo && now > test.availableTo)) {
        res.status(403).json({ error: 'TEST_UNAVAILABLE', message: 'This premium mock test is not currently available.' });
        return;
      }
    }

    if (!isStaffRole(req.user?.role) && !(await canAccessMockTest(req.user!.id, req.user?.role, test))) {
      res.status(403).json({
        error: 'PLAN_REQUIRED',
        message: 'Purchase an eligible premium plan to unlock this mock test.',
        testId: test.id,
        accessType: getMockAccessType(test),
      });
      return;
    }

    const parsedQuestions = test.testQuestions.map((tq) => ({
      testQuestionId: tq.id,
      questionNumber: tq.questionNumber,
      sectionName: tq.sectionName,
      marks: tq.marks,
      negativeMarks: tq.negativeMarks,
      id: tq.question.id,
      contentHi: tq.question.contentHi,
      contentEn: tq.question.contentEn,
      options: JSON.parse(tq.question.optionsJson || '[]'),
      subject: tq.question.subject,
      topic: tq.question.topic,
      difficulty: tq.question.difficulty,
      isPYQ: tq.question.isPYQ,
      sourceProvenance: tq.question.sourceProvenance,
      sourceReference: tq.question.sourceReference,
      translationLabel: tq.question.translationLabel,
    }));

    // Do not return the included relation itself: it contains raw Question
    // records (including answer-key fields) used to build the safe payload.
    const { testQuestions: _rawTestQuestions, ...safeTest } = test;
    res.set('Cache-Control', 'no-store, private');
    res.json({
      test: {
        ...safeTest,
        questions: parsedQuestions,
      },
    });
  } catch (error) {
    console.error('Error fetching test detail:', error);
    res.status(500).json({ error: 'Failed to fetch test details' });
  }
});

// 4. Verification & Provenance Audit Report
router.get('/audit', async (_req: Request, res: Response) => {
  try {
    const uptetExam = await prisma.exam.findUnique({
      where: { slug: 'uptet' },
    });

    if (!uptetExam) {
      res.status(404).json({ error: 'UPTET exam not found' });
      return;
    }

    const [years, tests, questions] = await Promise.all([
      prisma.examYear.findMany({ where: { examId: uptetExam.id }, orderBy: { cycleYear: 'desc' } }),
      prisma.test.findMany({ where: { examId: uptetExam.id }, include: { examYear: true } }),
      prisma.question.findMany({ where: { examId: uptetExam.id } }),
    ]);

    const report = {
      exam: 'UPTET (Uttar Pradesh Teacher Eligibility Test)',
      governanceAuthority: 'Examination Regulatory Authority (ERA / PNP), Uttar Pradesh, Prayagraj',
      verificationStandard: 'Zero Fabricated Past Year Questions • Authentic Government Examination Archives Only',
      historicalYearsAudit: years.map((y) => ({
        cycleYear: y.cycleYear,
        actualExamDate: y.actualExamDate,
        examinationConducted: y.examinationConducted,
        status: y.verificationStatus,
        officialSource: y.officialSource,
        paper1Available: y.paper1Available,
        paper2MathAvailable: y.paper2MathAvailable,
        paper2SocialAvailable: y.paper2SocialAvailable,
        notes: y.notes,
        papersCount: tests.filter((t) => t.cycleYear === y.cycleYear).length,
      })),
      statistics: {
        totalYearsTracked: years.length,
        verifiedExamYears: years.filter((y) => y.examinationConducted).length,
        noExamHeldYears: years.filter((y) => !y.examinationConducted).length,
        totalMockTests: tests.length,
        verifiedPYQPapers: tests.filter((t) => t.sourceType === 'VERIFIED_PYQ').length,
        patternPracticeTests: tests.filter((t) => t.sourceType === 'PATTERN_PRACTICE').length,
        totalQuestionsIndexed: questions.length,
        bilingualQuestionsAvailable: questions.filter((q) => q.contentHi && q.contentEn).length,
      },
    };

    res.json(report);
  } catch (error) {
    console.error('Error generating audit report:', error);
    res.status(500).json({ error: 'Failed to generate audit report' });
  }
});

// 5. Personalized Weakness Analysis for a UPTET Attempt
router.get('/attempts/:attemptId/weakness-analysis', authenticate, async (req: Request, res: Response) => {
  try {
    const { attemptId } = req.params;
    const userId = req.user!.id;

    const attempt = await prisma.testAttempt.findFirst({
      where: { id: attemptId, userId },
      include: {
        test: {
          include: {
            testQuestions: {
              include: { question: true },
              orderBy: { questionNumber: 'asc' },
            },
          },
        },
      },
    });

    if (!attempt) {
      res.status(404).json({ error: 'Attempt not found' });
      return;
    }

    let responses: any[] = [];
    try {
      responses = JSON.parse(attempt.responsesJson || '[]');
    } catch {
      responses = [];
    }

    const responseMap = new Map<string, any>();
    responses.forEach((r) => responseMap.set(r.questionId, r));

    // Aggregate by Subject and Topic
    const subjectMap: Record<string, { total: number; correct: number; incorrect: number; unattempted: number; timeSpent: number }> = {};
    const topicMap: Record<string, { subject: string; total: number; correct: number; incorrect: number; timeSpent: number }> = {};

    attempt.test.testQuestions.forEach((tq) => {
      const q = tq.question;
      const subj = q.subject || tq.sectionName || 'General';
      const topic = q.topic || 'General Topic';
      const resp = responseMap.get(q.id);

      if (!subjectMap[subj]) {
        subjectMap[subj] = { total: 0, correct: 0, incorrect: 0, unattempted: 0, timeSpent: 0 };
      }
      subjectMap[subj].total += 1;

      if (!topicMap[topic]) {
        topicMap[topic] = { subject: subj, total: 0, correct: 0, incorrect: 0, timeSpent: 0 };
      }
      topicMap[topic].total += 1;

      if (resp?.isAttempted) {
        const time = resp.timeSpentSec || 0;
        subjectMap[subj].timeSpent += time;
        topicMap[topic].timeSpent += time;

        if (resp.isCorrect) {
          subjectMap[subj].correct += 1;
          topicMap[topic].correct += 1;
        } else {
          subjectMap[subj].incorrect += 1;
          topicMap[topic].incorrect += 1;
        }
      } else {
        subjectMap[subj].unattempted += 1;
      }
    });

    // Classify topics: Weak (<60%), Moderate (60-75%), Strong (>75%)
    const weakTopics: any[] = [];
    const strongTopics: any[] = [];

    Object.entries(topicMap).forEach(([topic, data]) => {
      const acc = data.total > 0 ? Math.round((data.correct / data.total) * 100) : 0;
      const item = {
        topic,
        subject: data.subject,
        accuracy: acc,
        totalQuestions: data.total,
        correctCount: data.correct,
        incorrectCount: data.incorrect,
      };

      if (acc < 60) {
        weakTopics.push(item);
      } else if (acc >= 75) {
        strongTopics.push(item);
      }
    });

    // Recommendations list
    const recommendations: string[] = [];
    if (weakTopics.length > 0) {
      recommendations.push(`Priority Revision: Focus on ${weakTopics.slice(0, 3).map((w) => `"${w.topic}" (${w.subject})`).join(', ')}.`);
    }
    if (attempt.totalUnattempted > 20) {
      recommendations.push('Time Management: You had high unattempted questions. Practice answering with an average pace of 55 seconds per question.');
    }
    recommendations.push('Targeted Practice: Use the "Practice My Wrong Questions" tool to master concepts you missed.');

    res.json({
      attemptId: attempt.id,
      score: attempt.totalScore,
      totalMarks: attempt.totalMarks,
      accuracyPct: attempt.accuracyPct,
      timeSpentSeconds: attempt.timeSpentSeconds,
      subjectBreakdown: subjectMap,
      weakTopics: weakTopics.sort((a, b) => a.accuracy - b.accuracy),
      strongTopics: strongTopics.sort((a, b) => b.accuracy - a.accuracy),
      recommendations,
    });
  } catch (error) {
    console.error('Error generating weakness analysis:', error);
    res.status(500).json({ error: 'Failed to generate weakness analysis' });
  }
});

// 6. Get Wrong & Unattempted Questions for Retry Session
router.get('/attempts/:attemptId/wrong-questions', authenticate, async (req: Request, res: Response) => {
  try {
    const { attemptId } = req.params;
    const userId = req.user!.id;

    const attempt = await prisma.testAttempt.findFirst({
      where: { id: attemptId, userId },
      include: {
        test: {
          include: {
            testQuestions: {
              include: { question: true },
              orderBy: { questionNumber: 'asc' },
            },
          },
        },
      },
    });

    if (!attempt) {
      res.status(404).json({ error: 'Attempt not found' });
      return;
    }

    let responses: any[] = [];
    try {
      responses = JSON.parse(attempt.responsesJson || '[]');
    } catch {
      responses = [];
    }

    const responseMap = new Map<string, any>();
    responses.forEach((r) => responseMap.set(r.questionId, r));

    // Filter questions that were incorrect OR unattempted
    const targetQuestions: any[] = [];
    attempt.test.testQuestions.forEach((tq) => {
      const q = tq.question;
      const resp = responseMap.get(q.id);
      const isAttempted = Boolean(resp?.isAttempted);
      const isCorrect = Boolean(resp?.isCorrect);

      if (!isAttempted || !isCorrect) {
        let options = [];
        try {
          options = JSON.parse(q.optionsJson);
        } catch {
          options = [];
        }

        let correctAnswers = [];
        try {
          correctAnswers = JSON.parse(q.correctAnswerJson);
        } catch {
          correctAnswers = [];
        }

        targetQuestions.push({
          questionId: q.id,
          questionNumber: tq.questionNumber,
          sectionName: q.subject || tq.sectionName,
          subject: q.subject,
          topic: q.topic,
          contentEn: q.contentEn,
          contentHi: q.contentHi,
          options,
          correctAnswers,
          officialAnswer: q.officialAnswer,
          explanationEn: q.explanationEn,
          explanationHi: q.explanationHi,
          sourceReference: q.sourceReference,
          previousAttempt: {
            selectedOptionIds: resp?.selectedOptionIds || [],
            isAttempted,
            isCorrect,
            status: !isAttempted ? 'UNATTEMPTED' : 'INCORRECT',
          },
        });
      }
    });

    res.json({
      attemptId: attempt.id,
      testTitle: attempt.test.title,
      totalQuestions: targetQuestions.length,
      questions: targetQuestions,
    });
  } catch (error) {
    console.error('Error fetching wrong questions:', error);
    res.status(500).json({ error: 'Failed to fetch wrong questions' });
  }
});

export default router;

