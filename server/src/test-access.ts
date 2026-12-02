import { prisma } from './prisma';

export type MockAccessType = 'free' | 'premium';

export type AccessControlledTest = {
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

// Retained as a named alias for existing Super TET administration/catalog
// modules. It has the same strict parsing behaviour as the shared policy.
export const parseIncludedMockTestIds = includedTestIds;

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

/**
 * Resolve the persisted access configuration without making an unsafe default.
 *
 * A missing or unrecognised value must never turn protected content into a
 * free paper. Older records can still be explicitly FREE when both legacy
 * fields say FREE; this preserves administrator-configured free papers while
 * treating incomplete and conflicting rows as premium until corrected.
 */
export function getMockAccessType(test: AccessControlledTest): MockAccessType {
  const accessType = String(test.accessType || '').trim().toLowerCase();
  const accessLevel = String(test.accessLevel || '').trim().toLowerCase();
  const accessMode = String(test.accessMode || '').trim().toLowerCase();
  const isPremiumValue = (value: string) => value === 'premium' || value === 'paid';
  const isFreeValue = (value: string) => value === 'free';

  if (isPremiumValue(accessType) || isPremiumValue(accessLevel) || isPremiumValue(accessMode)) return 'premium';
  if (accessType === 'free') {
    // A canonical FREE value can be trusted only when legacy fields do not
    // contradict it. Empty legacy columns are expected on newer records.
    return (!accessLevel || isFreeValue(accessLevel)) && (!accessMode || isFreeValue(accessMode))
      ? 'free'
      : 'premium';
  }
  // Pre-accessType records are free only when both legacy fields explicitly
  // agree. Every other missing, invalid, or conflicting configuration fails
  // closed as premium.
  return !accessType && isFreeValue(accessLevel) && isFreeValue(accessMode) ? 'free' : 'premium';
}

export function isStaffRole(role?: string): boolean {
  return role === 'ADMIN' || role === 'CONTENT_REVIEWER';
}

export type MockAccessDecision = {
  allowed: boolean;
  reason: 'FREE' | 'STAFF' | 'PLAN_INCLUDED' | 'LOCKED';
  subscriptionId?: string;
  planCode?: string;
  testsRemaining?: number | null;
};

/**
 * Server-side source of truth. It evaluates every active subscription so a
 * student can own separate plans for separate exam portals. Normal student
 * access deliberately ignores legacy/direct Entitlement records: only a
 * verified paid Subscription with an explicit saved test mapping can unlock a
 * premium paper. Staff preview remains role-gated by the database-backed
 * authentication middleware and is never inferred from browser state.
 */
export async function getMockAccessDecision(
  userId: string,
  role: string | undefined,
  test: AccessControlledTest,
): Promise<MockAccessDecision> {
  if (getMockAccessType(test) === 'free') return { allowed: true, reason: 'FREE' };
  if (isStaffRole(role)) return { allowed: true, reason: 'STAFF' };

  const now = new Date();
  const activeSubscriptions = await prisma.subscription.findMany({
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
            refundStatus: true,
            refundedAt: true,
          },
        },
      },
    orderBy: { createdAt: 'desc' },
  });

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
      && String(payment.currency || '').toUpperCase() === String(plan.currency || 'INR').toUpperCase()
      && !payment.refundStatus
      && !payment.refundedAt,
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
