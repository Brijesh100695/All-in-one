import { prisma } from './prisma';

export type MockAccessType = 'free' | 'premium';

type AccessControlledTest = {
  id: string;
  accessType?: string | null;
  accessLevel?: string | null;
  accessMode?: string | null;
  exam?: { slug?: string | null } | null;
};

type AccessPlan = {
  code: string;
  name?: string | null;
  currency?: string | null;
  isPublished?: boolean | null;
  examSlug?: string | null;
  includedExamsJson?: string | null;
  includedMockTestsJson?: string | null;
  testAccessLimit: number;
};

/**
 * The administrator-configured limit is the only source of truth.  Plan names,
 * prices and codes are display data and must never decide how many papers a
 * student can unlock.
 */
export function getRequiredAssignedPaperCount(plan: Pick<AccessPlan, 'code' | 'name' | 'testAccessLimit'>): number {
  return Math.max(0, Number(plan.testAccessLimit) || 0);
}

function jsonStringList(value?: string | null): string[] {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export function includedTestIds(plan: Pick<AccessPlan, 'includedMockTestsJson'>): string[] {
  return jsonStringList(plan.includedMockTestsJson);
}

/** True only when this plan's saved portal and test selection include the test. */
export function planAppliesToTest(plan: AccessPlan, test: AccessControlledTest): boolean {
  const selectedTests = includedTestIds(plan);
  const planPortal = String(plan.examSlug || '').trim().toLowerCase();
  const testPortal = String(test.exam?.slug || '').trim().toLowerCase();
  // A plan configured for one portal can never unlock a paper in another,
  // even if an invalid legacy row contains that test ID.
  if (planPortal && (!testPortal || planPortal !== testPortal)) return false;
  // Paid plan access is always an explicit allow-list. An empty assignment
  // must fail closed; it can never be interpreted as portal-wide all-access.
  return selectedTests.includes(test.id);
}

/** The new access_type is authoritative; old columns only preserve old records. */
export function getMockAccessType(test: AccessControlledTest): MockAccessType {
  if (String(test.accessType || '').toLowerCase() === 'premium') return 'premium';
  if (['premium', 'paid'].includes(String(test.accessLevel || '').toLowerCase())) return 'premium';
  if (['premium', 'paid'].includes(String(test.accessMode || '').toLowerCase())) return 'premium';
  return 'free';
}

export function isStaffRole(role?: string): boolean {
  return role === 'ADMIN' || role === 'CONTENT_REVIEWER';
}

export type MockAccessDecision = {
  allowed: boolean;
  reason: 'FREE' | 'STAFF' | 'DIRECT_ENTITLEMENT' | 'PLAN_INCLUDED' | 'PLAN_LIMIT_AVAILABLE' | 'LOCKED';
  subscriptionId?: string;
  planCode?: string;
  testsRemaining?: number | null;
};

/**
 * Server-side source of truth. It evaluates every active subscription so a
 * student can own separate packs for separate exam portals. Null/global
 * entitlements are never trusted by themselves because they carry no scope.
 */
export async function getMockAccessDecision(
  userId: string,
  role: string | undefined,
  test: AccessControlledTest,
): Promise<MockAccessDecision> {
  if (getMockAccessType(test) === 'free') return { allowed: true, reason: 'FREE' };
  if (isStaffRole(role)) return { allowed: true, reason: 'STAFF' };

  const now = new Date();
  const [directEntitlements, activeSubscriptions] = await Promise.all([
    prisma.entitlement.findMany({
      where: { userId, testId: test.id, isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      select: { planCode: true, source: true },
    }),
    prisma.subscription.findMany({
      where: {
        userId,
        status: 'ACTIVE',
        startDate: { lte: now },
        OR: [{ endDate: null }, { endDate: { gt: now } }],
      },
      include: {
        plan: true,
        // A paid subscription is never sufficient by itself.  It must be
        // linked to this user's verified Cashfree payment for this exact plan.
        payment: {
          select: {
            userId: true,
            planId: true,
            status: true,
            amount: true,
            currency: true,
            orderId: true,
            paymentId: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  // Individually purchased, admin-granted and referral test access is always
  // specific to this test. Plan entitlements must still pass plan scope below.
  if (directEntitlements.some((e) => ['TEST_PURCHASE', 'TEST_PACK', 'REFERRAL_CREDIT', 'ADMIN_GRANT'].includes(e.planCode) || ['TEST_PURCHASE', 'TEST_PACK', 'REFERRAL_CREDIT', 'ADMIN_GRANT'].includes(e.source))) {
    return { allowed: true, reason: 'DIRECT_ENTITLEMENT' };
  }

  for (const subscription of activeSubscriptions) {
    const plan = subscription.plan;
    // Publishing controls new checkout availability, not a verified purchaser's
    // existing contract. Refunds/revocations change subscription status and
    // therefore fail this query; archiving a plan alone must not erase valid
    // student access.
    if (plan.price <= 0 || plan.code.includes('FREE') || !planAppliesToTest(plan, test)) continue;

    const payment = subscription.payment;
    const isVerifiedPlanPayment = Boolean(
      payment
      && payment.status === 'SUCCESS'
      && payment.userId === userId
      && payment.planId === plan.id
      && Number(payment.amount) > 0
      && payment.orderId
      && payment.paymentId
      && String(payment.currency || '').toUpperCase() === String(plan.currency || 'INR').toUpperCase(),
    );
    if (!isVerifiedPlanPayment) continue;
    // Explicit assignments are available immediately. An assigned 5-test
    // Booster unlocks exactly its five selected papers, not a random five.
    const assignedIds = includedTestIds(plan);
    const requiredAssignedPaperCount = getRequiredAssignedPaperCount(plan);
    // Finite plans must have explicit assigned IDs. A legacy finite pack with
    // no assignment fails closed instead of accidentally becoming all-access.
    if (requiredAssignedPaperCount > 0 && assignedIds.length !== requiredAssignedPaperCount) continue;
    if (assignedIds.length > 0) return { allowed: true, reason: 'PLAN_INCLUDED', subscriptionId: subscription.id, planCode: plan.code, testsRemaining: subscription.testsRemaining };
  }
  return { allowed: false, reason: 'LOCKED' };
}

export async function canAccessMockTest(userId: string, role: string | undefined, test: AccessControlledTest): Promise<boolean> {
  return (await getMockAccessDecision(userId, role, test)).allowed;
}

/** Consume an open-ended pack slot exactly once. Fixed assigned packs do not consume slots. */
export async function consumeTestPackIfNeeded(userId: string, role: string | undefined, test: AccessControlledTest): Promise<boolean> {
  if (getMockAccessType(test) !== 'premium' || isStaffRole(role)) return true;
  const decision = await getMockAccessDecision(userId, role, test);
  if (!decision.allowed) return false;
  if (decision.reason !== 'PLAN_LIMIT_AVAILABLE' || !decision.subscriptionId) return true;

  const consumed = await prisma.subscription.updateMany({
    where: { id: decision.subscriptionId, status: 'ACTIVE', testsRemaining: { gt: 0 } },
    data: { testsRemaining: { decrement: 1 } },
  });
  if (consumed.count !== 1) return false;

  const consumedSubscription = await prisma.subscription.findUnique({
    where: { id: decision.subscriptionId },
    select: { endDate: true },
  });
  await prisma.entitlement.create({
    data: {
      id: `pack_${decision.subscriptionId}_${test.id}`,
      userId,
      testId: test.id,
      planCode: decision.planCode || 'TEST_PACK',
      source: 'TEST_PACK',
      expiresAt: consumedSubscription?.endDate || null,
    },
  });
  return true;
}
