import {
  User,
  ExamCategory,
  Exam,
  MistakeEntry,
  ReadinessData,
  TestAttemptReview,
  SubscriptionPlan,
  Subscription,
  Payment,
  Entitlement,
  ReferralStats,
  MonetizationOverview,
  UptetArchiveResponse,
  UptetTestSummary,
  UptetAuditReport,
  UptetWeaknessAnalysis,
  UptetWrongQuestionsResponse,
  SuperTetExam,
  SuperTetQuestion,
  SuperTetImportReport,
  AdminStudentActivityResponse,
  AdminStudentDetailResponse,
  AdminAttemptDetailResponse,
} from './types';

const getApiBase = (): string => {
  const envUrl = (import.meta as any).env?.VITE_API_BASE_URL || (import.meta as any).env?.VITE_API_URL;
  if (envUrl) {
    const clean = String(envUrl).replace(/\/+$/, '');
    return clean.endsWith('/api') ? clean : `${clean}/api`;
  }
  if (typeof window !== 'undefined') {
    // If running in production (e.g. Vercel deployment), point directly to live Render backend
    if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return 'https://all-in-one-japb.onrender.com/api';
    }
  }
  return '/api';
};

export const API_BASE = getApiBase();

const PLAN_CATALOG_SYNC_KEY = 'all_in_one_plan_catalog_updated_at';
const PLAN_CATALOG_SYNC_CHANNEL = 'all_in_one_plan_catalog';

// Saving a plan happens in an admin session, while students commonly keep a
// second tab (or window) open.  A DOM event reaches only the current window,
// so notify every same-origin tab as well. The pricing screens still poll as a
// fallback for different devices/browsers.
export function notifyPlanCatalogUpdated(): void {
  if (typeof window === 'undefined') return;
  const updatedAt = String(Date.now());
  window.dispatchEvent(new Event('plans-updated'));
  try { window.localStorage.setItem(PLAN_CATALOG_SYNC_KEY, updatedAt); } catch { /* current tab already refreshed */ }
  try {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(PLAN_CATALOG_SYNC_CHANNEL);
      channel.postMessage(updatedAt);
      channel.close();
    }
  } catch { /* polling remains available when browser storage is restricted */ }
}

export function subscribeToPlanCatalogUpdates(onUpdate: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key === PLAN_CATALOG_SYNC_KEY) onUpdate();
  };
  let channel: BroadcastChannel | null = null;
  try {
    channel = 'BroadcastChannel' in window
      ? new BroadcastChannel(PLAN_CATALOG_SYNC_CHANNEL)
      : null;
  } catch { /* polling remains available when browser storage is restricted */ }
  channel?.addEventListener('message', onUpdate);
  window.addEventListener('storage', onStorage);
  return () => {
    channel?.removeEventListener('message', onUpdate);
    channel?.close();
    window.removeEventListener('storage', onStorage);
  };
}

export function getStoredToken(): string | null {
  // Keep compatibility with older sessions that stored the JWT under
  // `token`. Admin and board XHR requests must use the same source of truth;
  // otherwise the UI can be authenticated while protected API calls are sent
  // without an Authorization header.
  return localStorage.getItem('examverse_token') || localStorage.getItem('token');
}

export function setStoredToken(token: string): void {
  localStorage.setItem('examverse_token', token);
  localStorage.setItem('token', token);
}

export function removeStoredToken(): void {
  localStorage.removeItem('examverse_token');
  localStorage.removeItem('token');
}

const waitBeforeRetry = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

// Render's free instances can take longer than the former three-second retry
// window to accept their first request after an idle period.  Keep retries
// limited to safe reads and authentication, but give a cold instance enough
// time to become available before reporting a failure to the student.
const RENDER_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 16000];

async function request<T>(endpoint: string, options: RequestInit = {}, retryCount = 0): Promise<T> {
  const token = getStoredToken();
  const isAuthEndpoint =
    endpoint.startsWith('/auth/login') ||
    endpoint.startsWith('/auth/register') ||
    endpoint.startsWith('/auth/google') ||
    endpoint.startsWith('/auth/admin-login');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  // Every authenticated content request carries the persisted active portal.
  // The backend treats this as an assertion and validates it against both the
  // requested record and the student's target examination.
  const activePortal = localStorage.getItem('selected_exam_slug')?.trim().toLowerCase();
  if (activePortal && !isAuthEndpoint && !headers['X-Portal-Slug']) {
    headers['X-Portal-Slug'] = activePortal;
  }

  const method = String(options.method || 'GET').toUpperCase();
  // Login is safe to retry because it does not create a new record. Keep
  // retries limited to reads and authentication so a transient Render wake-up
  // cannot duplicate a mutating request such as registration or an upload.
  const retryableRequest = method === 'GET' || endpoint.startsWith('/auth/login') || endpoint.startsWith('/auth/admin-login');
  let response: Response;

  try {
    response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      ...(method === 'GET' && /^\/(up-board|cbse)-class-10\//.test(endpoint) && !options.signal ? { signal: AbortSignal.timeout(20000) } : {}),
      headers,
    });
  } catch (error) {
    if (retryableRequest && retryCount < RENDER_RETRY_DELAYS_MS.length) {
      await waitBeforeRetry(RENDER_RETRY_DELAYS_MS[retryCount]);
      return request<T>(endpoint, options, retryCount + 1);
    }

    const onRender = API_BASE.includes('onrender.com');
    throw new Error(
      onRender
        ? 'Unable to reach the server. The Render backend may be waking up; wait a few seconds and try again.'
        : 'Unable to reach the server. Check your connection and try again.'
    );
  }

  if (retryableRequest && [502, 503, 504].includes(response.status) && retryCount < RENDER_RETRY_DELAYS_MS.length) {
    await waitBeforeRetry(RENDER_RETRY_DELAYS_MS[retryCount]);
    return request<T>(endpoint, options, retryCount + 1);
  }

  // If 401 Unauthorized occurs, clear stored token
  if (response.status === 401 && !isAuthEndpoint) {
    removeStoredToken();
    localStorage.removeItem('examverse_user');
    localStorage.removeItem('user');
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('auth-session-expired'));
  }

  const responseText = await response.text();
  let data: any = {};
  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      const onRender = API_BASE.includes('onrender.com');
      if (!response.ok && onRender && response.status >= 500) {
        throw new Error('The Render backend returned an invalid response while waking up. Wait a few seconds and try again.');
      }
      throw new Error('The server returned an invalid response. Please try again.');
    }
  }

  if (!response.ok) {
    if(response.status>=500 && /^\/(up-board|cbse)-class-10\//.test(endpoint))throw new Error(data.error || 'Board service unavailable. Please retry.');
    if (response.status >= 500 && API_BASE.includes('onrender.com')) {
      throw new Error('The Render backend is temporarily unavailable. Wait a few seconds for it to wake up, then try again.');
    }
    throw new Error(data.message || data.error || `Request failed (${response.status}). Please try again.`);
  }

  return data as T;
}

export const api = {
  // Auth
  login: async (email: string, password: string) => {
    const res = await request<{ user: User; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setStoredToken(res.token);
    return res;
  },

  adminLogin: async (email: string, password: string) => {
    const res = await request<{ user: User; token: string }>('/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setStoredToken(res.token);
    return res;
  },

  register: async (params: { name: string; email: string; password: string; confirmPassword?: string; targetExamId: string }) => {
    const res = await request<{ user: User; token: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    setStoredToken(res.token);
    return res;
  },

  googleAuth: async (payload: { idToken?: string; accessToken?: string }) => {
    const res = await request<{ user: User; token: string; requiresExamSelection: boolean; isNewUser: boolean; message: string }>('/auth/google', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.token) setStoredToken(res.token);
    return res;
  },

  selectTargetExam: async (targetExamId: string) => {
    const res = await request<{ user: User; token: string; message: string; targetExam: string; examSelectedAt: string }>('/auth/select-target-exam', {
      method: 'POST',
      body: JSON.stringify({ targetExamId }),
    });
    if (res.token) setStoredToken(res.token);
    return res;
  },

  updateTargetExam: async (targetExamId: string) => {
    const res = await request<{ user: User; token: string; message: string }>('/auth/target-exam', {
      method: 'PUT',
      body: JSON.stringify({ targetExamId }),
    });
    if (res.token) setStoredToken(res.token);
    return res;
  },

  logout: () => {
    removeStoredToken();
    localStorage.removeItem('examverse_user');
    localStorage.removeItem('user');
  },

  demoSwitch: async (role: string) => {
    const res = await request<{ user: User; token: string; message: string }>('/auth/demo-switch', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    setStoredToken(res.token);
    return res;
  },

  getCurrentUser: async () => {
    const res = await request<{ user: User; token?: string }>('/auth/me');
    if (res.token) {
      setStoredToken(res.token);
    }
    return res;
  },

  getAdminUsers: async (role?: string, search?: string) => {
    const params = new URLSearchParams();
    if (role) params.append('role', role);
    if (search) params.append('search', search);
    return request<{ users: any[]; total: number }>(`/admin/users?${params.toString()}`);
  },

  updateAdminUserRole: async (id: string, role: string) => {
    return request<{ success: boolean; user: any }>(`/admin/users/${id}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
    });
  },

  // Exams
  getCategories: async () => {
    return request<{ categories: ExamCategory[] }>('/exams/categories');
  },

  getExamDirectory: async (search?: string, category?: string) => {
    const params = new URLSearchParams();
    if (search) params.append('search', search);
    if (category) params.append('category', category);
    return request<{ exams: Exam[] }>(`/exams/directory?${params.toString()}`);
  },

  getExamProfile: async (slug: string) => {
    return request<{ exam: Exam; audit?: any }>(`/exams/${slug}`);
  },

  getSyllabusTree: async (slug: string) => {
    return request<any>(`/exams/${slug}/syllabus-tree`);
  },

  // SSC CGL has a separate source-verified catalogue. This endpoint is
  // intentionally scoped to the SSC CGL portal on both client and server.
  getSscCglCatalog: async (params = new URLSearchParams()) => {
    const query = params.toString();
    return request<{ papers: any[]; page: number; pageSize: number; total: number; totalPages: number }>(`/ssc-cgl/catalog${query ? `?${query}` : ''}`, {
      headers: { 'X-Portal-Slug': 'ssc-cgl-tier1' },
      cache: 'no-store',
    });
  },

  getSscCglAvailabilityReport: async () => {
    return request<any>('/ssc-cgl/availability-report', {
      headers: { 'X-Portal-Slug': 'ssc-cgl-tier1' },
      cache: 'no-store',
    });
  },

  // Tests
  getTestInfo: async (testId: string) => {
    return request<{ test: any; actualQuestionsCount: number }>(`/tests/${testId}/info`);
  },

  getExamTests: async (examId: string, portalSlug?: string) => {
    return request<{ tests: any[] }>(`/tests/exam/${examId}`, {
      ...(portalSlug ? { headers: { 'X-Portal-Slug': portalSlug }, cache: 'no-store' } : {}),
    });
  },

  getVisibleExamTests: async (examId: string, portalSlug: string) => {
    return request<{ tests: any[] }>(`/tests/exam/${examId}/visible`, {
      headers: { 'X-Portal-Slug': portalSlug },
      cache: 'no-store',
    });
  },

  startTest: async (testId: string) => {
    return request<{
      attemptId: string;
      startedAt: string;
      confirmedAt?: string | null;
      expiresAt?: string | null;
      timeSpentSeconds: number;
      test: any;
      questions: any[];
      savedResponses: any[];
    }>(`/tests/${testId}/start`, {
      method: 'POST',
    });
  },

  beginSscCglAttempt: async (attemptId: string) => {
    return request<{ confirmedAt: string; expiresAt: string; remainingSeconds: number }>(`/tests/attempts/${attemptId}/begin`, {
      method: 'POST',
    });
  },

  autosaveTest: async (attemptId: string, responses: any[], timeSpentSeconds: number) => {
    return request<{ success: boolean }>(`/tests/attempts/${attemptId}/autosave`, {
      method: 'POST',
      body: JSON.stringify({ responses, timeSpentSeconds }),
    });
  },

  submitTest: async (attemptId: string, responses: any[], timeSpentSeconds: number) => {
    return request<{
      success: boolean;
      attemptId: string;
      score: number;
      totalMarks: number;
      accuracyPct: number;
      percentile: number | null;
      totalCorrect: number;
      totalIncorrect: number;
      totalUnattempted: number;
      sectionBreakdown: any;
    }>(`/tests/attempts/${attemptId}/submit`, {
      method: 'POST',
      body: JSON.stringify({ responses, timeSpentSeconds }),
    });
  },

  getTestReview: async (attemptId: string) => {
    return request<TestAttemptReview>(`/tests/attempts/${attemptId}/review`);
  },

  getMyAttempts: async () => {
    return request<{ attempts: any[] }>('/tests/history/my-attempts');
  },

  // Mistakes
  getMistakes: async (params?: { status?: string; tag?: string; examId?: string; examSlug?: string }) => {
    const query = new URLSearchParams();
    if (params?.status) query.append('status', params.status);
    if (params?.tag) query.append('tag', params.tag);
    if (params?.examId) query.append('examId', params.examId);
    if (params?.examSlug) query.append('examSlug', params.examSlug);
    return request<{
      mistakes: MistakeEntry[];
      summary: {
        totalMistakes: number;
        statusCounts: Record<string, number>;
        tagCounts: Record<string, number>;
      };
    }>(`/mistakes?${query.toString()}`);
  },

  updateMistake: async (id: string, data: { mistakeTag?: string; userNotes?: string; revisionStatus?: string }) => {
    return request<{ success: boolean; entry: any }>(`/mistakes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  reAttemptMistake: async (id: string, data: { selectedOptionIds?: string[]; numericalValue?: number }) => {
    return request<{
      isCorrect: boolean;
      explanationEn: string;
      explanationHi?: string;
      entry: any;
    }>(`/mistakes/${id}/re-attempt`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Analytics
  getReadiness: async (examId?: string) => {
    const url = examId ? `/analytics/readiness?examId=${examId}` : '/analytics/readiness';
    return request<ReadinessData>(url);
  },

  // AI
  getDeepExplanation: async (questionId: string) => {
    return request<{ explanation: any }>('/ai/deep-explain', {
      method: 'POST',
      body: JSON.stringify({ questionId }),
    });
  },

  generateAIPracticeQuestion: async (params: { examId: string; topicId?: string; difficulty?: string }) => {
    return request<{
      question: any;
      duplicateDetected: boolean;
      validation: any;
    }>('/ai/generate-practice', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  // Admin
  getReviewQueue: async () => {
    return request<{ questions: any[] }>('/admin/review-queue');
  },

  reviewQuestion: async (id: string, action: 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED', comments: string) => {
    return request<{ success: boolean; question: any }>(`/admin/review-question/${id}`, {
      method: 'POST',
      body: JSON.stringify({ action, comments }),
    });
  },

  getCoverageAudit: async () => {
    return request<any>('/admin/coverage-audit');
  },

  // JEE Main PYQ Management
  getPYQQuestions: async (params?: { year?: string; shift?: string; subject?: string; status?: string }) => {
    const q = new URLSearchParams();
    if (params?.year) q.append('year', params.year);
    if (params?.shift) q.append('shift', params.shift);
    if (params?.subject) q.append('subject', params.subject);
    if (params?.status) q.append('status', params.status);
    return request<{ count: number; questions: any[] }>(`/admin/pyq/questions?${q.toString()}`);
  },

  updatePYQQuestion: async (id: string, data: any) => {
    return request<{ success: boolean; question: any }>(`/admin/pyq/questions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  updatePYQStatus: async (id: string, verificationStatus: string, isPublished: boolean) => {
    return request<{ success: boolean; question: any }>(`/admin/pyq/questions/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ verificationStatus, isPublished }),
    });
  },

  exportPYQQuestions: async (year?: string) => {
    const url = year ? `/api/admin/pyq/export?year=${year}` : '/api/admin/pyq/export';
    window.open(url, '_blank');
  },

  // Monetization & Subscription
  getMonetizationConfig: async () => {
    return request<{
      keyId: string;
      currency: string;
      isGatewayConfigured: boolean;
      supportedCurrencies: string[];
      activeGateway: string;
      supportedPaymentMethods?: string[];
    }>('/monetization/config');
  },

  getSubscriptionPlans: async (examSlug?: string) => {
    const q = examSlug ? `?examSlug=${encodeURIComponent(examSlug)}` : '';
    return request<{ plans: SubscriptionPlan[] }>(`/monetization/plans${q}`, { cache: 'no-store' });
  },

  getAdminExamPlans: async (examSlug: string) => {
    return request<{ success: boolean; examSlug: string; plans: SubscriptionPlan[] }>(
      `/monetization/admin/exam-plans/${encodeURIComponent(examSlug)}`
    );
  },

  validateCoupon: async (code: string, planId?: string, examSlug?: string) => {
    return request<{
      valid: boolean;
      code: string;
      discountPct: number;
      examSlug?: string;
      originalPrice?: number;
      discountedPrice?: number;
    }>('/monetization/validate-coupon', {
      method: 'POST',
      body: JSON.stringify({ code, planId, examSlug }),
    });
  },

  getMySubscription: async () => {
    return request<{
      user: User;
      subscription: Subscription | null;
      effectivePlan: SubscriptionPlan;
      entitlements: Entitlement[];
      recentPayments: Payment[];
      isPremium: boolean;
      testsRemaining: number;
      referralCredits: number;
      referralCode: string;
      activePlans?: Array<any>;
    }>('/monetization/my-subscription');
  },

  getTestEntitlements: async (testIds: string[], portalSlug?: string) => {
    return request<{ entitlements: Record<string, { entitled: boolean; accessType: 'free' | 'premium'; label: string; planCode?: string | null; testsRemainingInPack?: number | null }> }>('/monetization/test-entitlements', {
      method: 'POST',
      headers: portalSlug ? { 'X-Portal-Slug': portalSlug } : undefined,
      body: JSON.stringify({ testIds }),
    });
  },

  checkTestEntitlement: async (testId: string) => {
    return request<{
      entitled: boolean;
      accessLevel: 'FREE' | 'PREMIUM';
      reason: string;
      canUnlockWithPack?: boolean;
      testsRemainingInPack?: number;
      canRedeemCredit?: boolean;
      referralCredits?: number;
    }>(`/monetization/test-entitlement/${testId}`);
  },

  createPaymentOrder: async (planId: string, couponCode?: string, examSlug?: string, planCode?: string) => {
    return request<{
      orderId?: string;
      order_id?: string;
      paymentSessionId?: string;
      payment_session_id?: string;
      cashfreeMode?: 'sandbox' | 'production';
      gateway?: string;
      amount?: number;
      originalPrice?: number;
      discountAmount?: number;
      couponCode?: string;
      amountPaise?: number;
      currency?: string;
      keyId?: string;
      planName?: string;
      planCode?: string;
      description?: string;
      receipt?: string;
      paymentDbId?: string;
      isLiveGateway?: boolean;
      freePlanActivated?: boolean;
      message?: string;
    }>('/monetization/create-order', {
      method: 'POST',
      body: JSON.stringify({ planId, planCode, couponCode, examSlug }),
    });
  },

  verifyCashfreePayment: async (orderId: string) => {
    return request<{
      success: boolean;
      pending?: boolean;
      message: string;
      payment?: Payment;
      subscription?: Subscription;
    }>('/monetization/verify-cashfree', {
      method: 'POST',
      body: JSON.stringify({ orderId }),
    });
  },

  submitUpiPayment: async (data: {
    planId?: string;
    planCode?: string;
    testId?: string;
    utr: string;
    amount: number;
    examSlug?: string;
  }) => {
    return request<{
      success: boolean;
      message: string;
      payment?: Payment;
      subscription?: Subscription;
      purchasedTestId?: string;
    }>('/monetization/submit-upi-payment', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateMerchantUpi: async (upiId: string) => {
    return request<{ success: boolean; merchantUpiId: string; message: string }>('/monetization/admin/merchant-upi', {
      method: 'POST',
      body: JSON.stringify({ upiId }),
    });
  },

  updateCashfreeConfig: async (appId: string, secretKey: string, environment: string = 'PRODUCTION') => {
    return request<{ success: boolean; message: string; cashfreeAppId: string; cashfreeMode: string; isLive: boolean }>('/monetization/admin/cashfree-config', {
      method: 'POST',
      body: JSON.stringify({ appId, secretKey, environment }),
    });
  },

  verifyPayment: async (orderId: string, paymentId: string, signature?: string) => {
    return request<{
      success: boolean;
      message: string;
      payment: Payment;
      subscription: Subscription;
    }>('/monetization/verify-payment', {
      method: 'POST',
      body: JSON.stringify({ orderId, paymentId, signature }),
    });
  },

  getMyPayments: async () => {
    return request<{ payments: Payment[] }>('/monetization/my-payments');
  },

  getReferralStats: async () => {
    return request<ReferralStats>('/monetization/referral/me');
  },

  redeemReferralCredit: async (testId: string) => {
    return request<{
      success: boolean;
      message: string;
      remainingCredits: number;
    }>('/monetization/referral/redeem', {
      method: 'POST',
      body: JSON.stringify({ testId }),
    });
  },

  getAdminMonetizationOverview: async () => {
    return request<any>('/monetization/admin/overview');
  },

  getAdminDashboardSummary: async (params?: { range?: string; start?: string; end?: string; examId?: string }) => {
    const q = new URLSearchParams();
    if (params?.range) q.append('range', params.range);
    if (params?.start) q.append('start', params.start);
    if (params?.end) q.append('end', params.end);
    if (params?.examId && params.examId !== 'ALL') q.append('examId', params.examId);
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return request<any>(`/admin/dashboard-summary${suffix}`, { cache: 'no-store' });
  },

  getAdminTransactions: async (params?: { page?: number; limit?: number; status?: string; examSlug?: string; planId?: string; method?: string; from?: string; to?: string }) => {
    const q = new URLSearchParams();
    Object.entries(params || {}).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && value !== 'ALL') q.append(key, String(value));
    });
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return request<any>(`/monetization/admin/transactions${suffix}`, { cache: 'no-store' });
  },

  getContentPricing: async (params?: { type?: string; search?: string; accessMode?: string }) => {
    const q = new URLSearchParams();
    if (params?.type) q.append('type', params.type);
    if (params?.search) q.append('search', params.search);
    if (params?.accessMode) q.append('accessMode', params.accessMode);
    const qs = q.toString() ? `?${q.toString()}` : '';
    return request<{ exams: any[]; tests: any[] }>(`/monetization/admin/content-pricing${qs}`);
  },

  updateContentPricing: async (data: {
    contentType: 'EXAM' | 'TEST';
    contentId: string;
    accessMode: string;
    priceINR?: number;
    pricePaise?: number;
    originalPriceINR?: number;
    discountPercent?: number;
    isPublished?: boolean;
    notes?: string;
  }) => {
    return request<{ success: boolean; message: string; updated: any }>('/monetization/admin/content-pricing', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  createAdminPlan: async (data: any) => {
    return request<{ success: boolean; message: string; plan: any }>('/monetization/admin/plans', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateAdminPlan: async (id: string, data: any) => {
    return request<{ success: boolean; message: string; plan: SubscriptionPlan }>(`/monetization/admin/plans/${id}`, {
      method: 'PUT',
      body: JSON.stringify({
        ...data,
        price: data.priceINR !== undefined ? data.priceINR : data.price,
        originalPrice: data.originalPriceINR !== undefined ? data.originalPriceINR : data.originalPrice,
        discountPct: data.discountPercent !== undefined ? data.discountPercent : data.discountPct,
        isPublished: data.isActive !== undefined ? data.isActive : data.isPublished,
      }),
    });
  },

  deleteAdminPlan: async (id: string) => {
    return request<{ success: boolean; message: string }>(`/monetization/admin/plans/${id}`, {
      method: 'DELETE',
    });
  },

  getAdminAuditLogs: async (params?: { page?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.page) q.append('page', params.page.toString());
    if (params?.limit) q.append('limit', params.limit.toString());
    const qs = q.toString() ? `?${q.toString()}` : '';
    return request<{ auditLogs: any[]; total: number }>(`/monetization/admin/audit-logs${qs}`);
  },

  processAdminRefund: async (paymentId: string, reason?: string) => {
    return request<{ success: boolean; message: string; refundId: string }>('/monetization/admin/refund', {
      method: 'POST',
      body: JSON.stringify({ paymentId, reason }),
    });
  },

  // UPTET 2016-2025 Archive APIs
  getUptetArchive: async () => {
    return request<UptetArchiveResponse>('/uptet/archive');
  },

  getUptetTests: async (params?: {
    year?: number | string;
    paperType?: string;
    optionalSubject?: string;
    sourceType?: string;
    search?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.year) query.append('year', String(params.year));
    if (params?.paperType) query.append('paperType', params.paperType);
    if (params?.optionalSubject) query.append('optionalSubject', params.optionalSubject);
    if (params?.sourceType) query.append('sourceType', params.sourceType);
    if (params?.search) query.append('search', params.search);
    return request<{ tests: UptetTestSummary[]; total: number }>(`/uptet/tests?${query.toString()}`);
  },

  getUptetAudit: async () => {
    return request<UptetAuditReport>('/uptet/audit');
  },

  getUptetWeaknessAnalysis: async (attemptId: string) => {
    return request<UptetWeaknessAnalysis>(`/uptet/attempts/${attemptId}/weakness-analysis`);
  },

  getUptetWrongQuestions: async (attemptId: string) => {
    return request<UptetWrongQuestionsResponse>(`/uptet/attempts/${attemptId}/wrong-questions`);
  },

  // SUPER TET 2012-2025 Archive & Question Bank APIs
  getSuperTetYears: async () => {
    return request<{ archivePeriod: string; totalYearsTracked: number; conductedYears: number[]; years: SuperTetExam[] }>('/super-tet/years');
  },

  getSuperTetExams: async (includeUnpublished = false) => {
    return request<{ exams: SuperTetExam[] }>(`/super-tet/exams?includeUnpublished=${includeUnpublished}`);
  },

  getSuperTetExamByYear: async (year: number) => {
    return request<{ exam: SuperTetExam & { actualSubjectBreakdown?: Record<string, number> } }>(`/super-tet/exams/${year}`);
  },

  getSuperTetQuestions: async (
    year: number,
    params?: {
      subject?: string;
      search?: string;
      language?: string;
      verificationStatus?: string;
      isPractice?: boolean;
      sort?: string;
      page?: number;
      limit?: number | 'all';
    }
  ) => {
    const query = new URLSearchParams();
    if (params?.subject) query.append('subject', params.subject);
    if (params?.search) query.append('search', params.search);
    if (params?.language) query.append('language', params.language);
    if (params?.verificationStatus) query.append('verificationStatus', params.verificationStatus);
    if (params?.isPractice !== undefined) query.append('isPractice', String(params.isPractice));
    if (params?.sort) query.append('sort', params.sort);
    if (params?.page) query.append('page', String(params.page));
    query.append('limit', String(params?.limit ?? 'all'));
    return request<{ examYear: number; examName: string; totalCount: number; questions: SuperTetQuestion[] }>(
      `/super-tet/questions/${year}?${query.toString()}`
    );
  },

  getSuperTetPracticeTests: async () => {
    return request<{ note: string; practiceTests: SuperTetExam[] }>('/super-tet/practice-tests');
  },

  getSuperTetPaperMetadata: async (year: number, isPractice = false) => {
    return request<{ metadata: any }>(`/super-tet/papers/${year}/metadata?isPractice=${isPractice}`);
  },

  getSuperTetBookmarks: async () => {
    return request<{ bookmarks: Array<{ id: string; questionId: string; notes?: string; question: SuperTetQuestion }> }>('/super-tet/bookmarks');
  },

  addSuperTetBookmark: async (questionId: string, notes?: string) => {
    return request<{ message: string; bookmark: any }>('/super-tet/bookmarks', {
      method: 'POST',
      body: JSON.stringify({ questionId, notes }),
    });
  },

  removeSuperTetBookmark: async (questionId: string) => {
    return request<{ message: string }>(`/super-tet/bookmarks/${questionId}`, {
      method: 'DELETE',
    });
  },

  // SUPER TET Admin APIs
  upsertSuperTetYear: async (data: any) => {
    return request<{ message: string; exam: SuperTetExam }>('/super-tet/admin/years', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  importSuperTetQuestions: async (data: { examYear: number; isPracticePaper?: boolean; source: string; questions: any[]; publishIfComplete?: boolean }) => {
    return request<{ importReport: SuperTetImportReport }>('/super-tet/admin/import', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateSuperTetQuestion: async (id: string, data: any) => {
    return request<{ message: string; question: SuperTetQuestion }>(`/super-tet/admin/questions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  publishSuperTetExam: async (year: number, isPublished: boolean, isPracticePaper = false, allowPartial = false) => {
    return request<{ message: string; exam: SuperTetExam }>(`/super-tet/admin/exams/${year}/publish`, {
      method: 'PATCH',
      body: JSON.stringify({ isPublished, isPracticePaper, allowPartial }),
    });
  },

  getSuperTetAdminAudit: async (year: number, isPractice = false) => {
    return request<{
      exam: SuperTetExam;
      actualQuestionsCount: number;
      expectedQuestions: number;
      missingNumbers: number[];
      textDuplicates: Array<{ snippet: string; questionNumbers: number[] }>;
      questions: SuperTetQuestion[];
    }>(`/super-tet/admin/audit/${year}?isPractice=${isPractice}`);
  },
  // Multi-Exam Super Admin APIs
  getAdminExams: async () => {
    return request<{ categories: ExamCategory[]; exams: Exam[] }>('/admin/exams');
  },

  createAdminExam: async (data: any) => {
    return request<{ success: boolean; message: string; exam: Exam }>('/admin/exams', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateAdminExam: async (id: string, data: any) => {
    return request<{ success: boolean; exam: Exam }>(`/admin/exams/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  publishAdminExam: async (id: string, data: { status?: string; isComingSoon?: boolean; accessMode?: string }) => {
    return request<{ success: boolean; message: string; exam: Exam }>(`/admin/exams/${id}/publish`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  getAdminExamTests: async (examId: string) => {
    return request<{
      tests: any[];
      stats?: {
        total: number;
        active: number;
        published: number;
        draft: number;
        inactive: number;
        archived: number;
      };
    }>(`/admin/exams/${examId}/tests`);
  },

  createAdminTest: async (data: any) => {
    return request<{ success: boolean; test: any }>('/admin/tests', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateAdminTestAccess: async (testId: string, accessType: 'free' | 'premium') => {
    return request<{ success: boolean; test: any }>(`/admin/tests/${testId}/access`, {
      method: 'PATCH',
      body: JSON.stringify({ accessType }),
    });
  },
  updateAdminTest: async (testId: string, data: any) => request<{ success: boolean; test: any }>(`/admin/tests/${testId}`, { method: 'PUT', body: JSON.stringify(data) }),
  updateAdminQuestion: async (id: string, data: any) => request<{ success: boolean; question: any }>(`/admin/questions/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  publishAdminTest: async (testId: string, isPublished: boolean) => {
    return request<{ success: boolean; test: any }>(`/admin/tests/${testId}/publish`, {
      method: 'PATCH',
      body: JSON.stringify({ isPublished }),
    });
  },

  updateAdminTestStatus: async (
    testId: string,
    data: {
      status?: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED' | 'DRAFT' | 'PUBLISHED';
      isActive?: boolean;
      availableFrom?: string | null;
      availableTo?: string | null;
      singleActiveMode?: boolean;
    }
  ) => {
    return request<{ success: boolean; message: string; test: any }>(`/admin/tests/${testId}/status`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  getAdminTestQuestions: async (testId: string) => {
    return request<{ questions: any[] }>(`/admin/tests/${testId}/questions`);
  },

  createAdminQuestion: async (data: any) => {
    return request<{ success: boolean; question: any }>('/admin/questions', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  deleteAdminQuestion: async (id: string) => {
    return request<{ success: boolean; message: string }>(`/admin/questions/${id}`, {
      method: 'DELETE',
    });
  },

  reorderAdminTestQuestions: async (testId: string, testQuestionIdA: string, testQuestionIdB: string) => {
    return request<{ success: boolean; message: string }>(`/admin/tests/${testId}/reorder`, {
      method: 'POST',
      body: JSON.stringify({ testQuestionIdA, testQuestionIdB }),
    });
  },

  // Student Live Activity & Exam Attempt History
  getAdminStudentActivity: async (params?: { search?: string; examSlug?: string; status?: string; page?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.search) q.append('search', params.search);
    if (params?.examSlug) q.append('examSlug', params.examSlug);
    if (params?.status) q.append('status', params.status);
    if (params?.page) q.append('page', params.page.toString());
    if (params?.limit) q.append('limit', params.limit.toString());
    const queryStr = q.toString() ? `?${q.toString()}` : '';
    return request<AdminStudentActivityResponse>(`/admin/students/activity${queryStr}`);
  },

  getAdminStudentHistory: async (userId: string) => {
    return request<AdminStudentDetailResponse>(`/admin/students/${userId}/history`);
  },

  getAdminAttemptDetail: async (attemptId: string) => {
    return request<AdminAttemptDetailResponse>(`/admin/attempts/${attemptId}/detail`);
  },

  // =========================================================================
  // WEEKLY LIVE MOCK TEST MANAGEMENT & STUDENT API
  // =========================================================================
  getAdminLiveSchedules: async (params?: { examId?: string; status?: string; weekStart?: string; weekEnd?: string }) => {
    const q = new URLSearchParams();
    if (params?.examId) q.append('examId', params.examId);
    if (params?.status) q.append('status', params.status);
    if (params?.weekStart) q.append('weekStart', params.weekStart);
    if (params?.weekEnd) q.append('weekEnd', params.weekEnd);
    const qs = q.toString() ? `?${q.toString()}` : '';
    return request<{ schedules: any[]; serverTime: string; timezone: string }>(`/live-tests/admin/schedules${qs}`);
  },

  getAdminLiveCalendar: async (referenceDate?: string, examId?: string) => {
    const query = new URLSearchParams();
    if (referenceDate) query.append('referenceDate', referenceDate);
    if (examId) query.append('examId', examId);
    const qs = query.toString() ? `?${query.toString()}` : '';
    return request<{ weekStart: string; weekEnd: string; timezone: string; calendarDays: any[] }>(`/live-tests/admin/calendar${qs}`);
  },

  createLiveSchedule: async (data: any) => {
    return request<{ success: boolean; message: string; schedule: any }>('/live-tests/admin/schedules', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateLiveSchedule: async (id: string, data: any) => {
    return request<{ success: boolean; message: string; schedule: any }>(`/live-tests/admin/schedules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  cancelLiveSchedule: async (id: string, reason: string) => {
    return request<{ success: boolean; message: string; schedule: any }>(`/live-tests/admin/schedules/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  rescheduleLiveSchedule: async (id: string, data: { newStartAt: string; newEndAt?: string; newDate?: string; reason?: string }) => {
    return request<{ success: boolean; message: string; schedule: any }>(`/live-tests/admin/schedules/${id}/reschedule`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  duplicateLiveSchedule: async (id: string, data?: { newStartAt?: string; newTitle?: string }) => {
    return request<{ success: boolean; message: string; schedule: any }>(`/live-tests/admin/schedules/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
    });
  },

  createRecurringLiveSeries: async (data: any) => {
    return request<{ success: boolean; message: string; seriesId: string; schedules: any[] }>('/live-tests/admin/schedules/recurring', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  getLiveTestMonitor: async (id: string) => {
    return request<any>(`/live-tests/admin/schedules/${id}/monitor`);
  },

  publishLiveTestResults: async (id: string) => {
    return request<{ success: boolean; message: string; schedule: any }>(`/live-tests/admin/schedules/${id}/publish-results`, {
      method: 'POST',
    });
  },

  // Student API
  getStudentLiveSchedules: async (portalSlug: string) => {
    return request<{
      serverTime: string;
      timezone: string;
      categories: {
        liveNow: any[];
        registrationOpen: any[];
        myRegistered: any[];
        upcoming: any[];
        completed: any[];
      };
      allSchedules: any[];
    }>(`/live-tests/student/schedules?portalSlug=${encodeURIComponent(portalSlug)}`);
  },

  registerForLiveTest: async (id: string, portalSlug: string) => {
    return request<{ success: boolean; message: string; registration: any; startAtIST?: string }>(`/live-tests/student/schedules/${id}/register`, {
      method: 'POST',
      body: JSON.stringify({ portalSlug }),
    });
  },

  startLiveTestSession: async (id: string, portalSlug: string) => {
    return request<any>(`/live-tests/student/schedules/${id}/start`, {
      method: 'POST',
      body: JSON.stringify({ portalSlug }),
    });
  },

  getLiveTestResults: async (id: string, portalSlug: string) => {
    return request<any>(`/live-tests/student/schedules/${id}/results?portalSlug=${encodeURIComponent(portalSlug)}`);
  },

  getSystemTime: async () => {
    return request<{ serverTimeUTC: string; timestamp: number; timezone: string; istFormatted: string }>('/live-tests/time');
  },

  // Board Class 10 written-practice portals (separate from CBT APIs).
  boardLearning:(portal:string,admin=false,body?:unknown)=>request<any>(`/${portal}/${admin?'admin/':''}learning`,body?{method:'POST',body:JSON.stringify(body)}:{}),
  boardResource:(portal:string,id:string,kind:string)=>request<any>(`/${portal}/papers/${id}/resource/${kind}`),
  boardNote:(portal:string,id:string,download=false)=>request<any>(`/${portal}/notes/${id}/file${download ? '?download=1' : ''}`),
  unpublishBoardResult:(portal:string,id:string)=>request<any>(`/${portal}/admin/submissions/${id}/unpublish`,{method:'POST'}),
  getBoardPublic: (portal = 'up-board-class-10') => request<any>(`/${portal}/public`),
  getBoardPapers: (portal = 'up-board-class-10', params?: { type?: string; subjectId?: string }) => request<any>(`/${portal}/papers?${new URLSearchParams(params as Record<string, string> || {}).toString()}`),
  getBoardAttempts: (portal = 'up-board-class-10') => request<any>(`/${portal}/attempts`),
  registerBoardPaper: (portal: string, paperId: string) => request<any>(`/${portal}/papers/${paperId}/register`, { method: 'POST' }),
  startBoardPaper: (portal: string, paperId: string) => request<any>(`/${portal}/papers/${paperId}/start`, { method: 'POST' }),
  saveBoardAnswers: (portal: string, attemptId: string, answers: Record<string, string>) => request<any>(`/${portal}/attempts/${attemptId}/answers`, { method: 'PUT', body: JSON.stringify({ answers }) }),
  boardUploadIntent: (portal: string, attemptId: string, file: File) => request<any>(`/${portal}/attempts/${attemptId}/upload-intent`, { method: 'POST', body: JSON.stringify({ filename: file.name, contentType: file.type, byteSize: file.size }) }),
  completeBoardPage: (portal: string, attemptId: string, file: File, storageKey: string) => request<any>(`/${portal}/attempts/${attemptId}/pages`, { method: 'POST', body: JSON.stringify({ filename: file.name, contentType: file.type, byteSize: file.size, storageKey }) }),
  updateBoardPages: (portal: string, attemptId: string, pages: any[]) => request<any>(`/${portal}/attempts/${attemptId}/pages`, { method: 'PATCH', body: JSON.stringify({ pages }) }),
  deleteBoardPage: (portal: string, attemptId: string, pageId: string) => request<any>(`/${portal}/attempts/${attemptId}/pages/${pageId}`, { method: 'DELETE' }),
  // Include the current client snapshot on final submission.  This closes the
  // small but real race where the last autosave is still in flight when the
  // student clicks Submit; the server validates and persists this snapshot in
  // the same transaction as the final result.
  submitBoardAttempt: (portal: string, attemptId: string, answers?: Record<string, string>) => request<any>(`/${portal}/attempts/${attemptId}/submit`, { method: 'POST', ...(answers ? { body: JSON.stringify({ answers }) } : {}) }),
  createBoardCameraSession: (portal: string, attemptId: string, offer: string, deviceType?: 'MOBILE' | 'TABLET' | 'DESKTOP' | 'UNKNOWN') => request<any>(`/${portal}/attempts/${attemptId}/camera/session`, { method: 'POST', body: JSON.stringify({ offer, deviceType }) }),
  getBoardCameraSession: (portal: string, attemptId: string, sessionId: string) => request<any>(`/${portal}/attempts/${attemptId}/camera/session/${sessionId}`),
  updateBoardCameraSession: (portal: string, attemptId: string, sessionId: string, status: 'CONNECTED' | 'DISCONNECTED' | 'CLOSED') => request<any>(`/${portal}/attempts/${attemptId}/camera/session/${sessionId}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  closeBoardCameraSession: (portal: string, attemptId: string, sessionId: string) => request<any>(`/${portal}/attempts/${attemptId}/camera/session/${sessionId}`, { method: 'DELETE' }),
  getBoardCameraConfig: (portal: string, attemptId: string) => request<any>(`/${portal}/attempts/${attemptId}/camera/config`),
  getBoardPageUrl: (portal: string, attemptId: string, pageId: string) => request<any>(`/${portal}/attempts/${attemptId}/file/${pageId}`),
  getBoardResult: (portal: string, attemptId: string) => request<any>(`/${portal}/attempts/${attemptId}/result`),
  boardConsole:(portal:string,session='',body?:unknown)=>request<any>(`/${portal}/admin/console?session=${encodeURIComponent(session)}`,body?{method:'POST',body:JSON.stringify(body)}:{}),
  boardSupport:(portal:string,body?:unknown)=>request<any>(`/${portal}/support`,body?{method:'POST',body:JSON.stringify(body)}:{}),
  getBoardAdminOverview: (portal = 'up-board-class-10') => request<any>(`/${portal}/admin/overview`),
  getBoardSubjects: (portal = 'up-board-class-10') => request<any>(`/${portal}/admin/subjects`),
  createBoardSubject: (portal: string, data: any) => request<any>(`/${portal}/admin/subjects`, { method: 'POST', body: JSON.stringify(data) }),
  updateBoardSubject: (portal: string, id: string, data: any) => request<any>(`/${portal}/admin/subjects/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  getBoardAdminPapers: (portal = 'up-board-class-10') => request<any>(`/${portal}/admin/papers`),
  getBoardStorageStatus: (portal = 'up-board-class-10') => request<any>(`/${portal}/admin/storage/status`),
  createBoardPaper: (portal: string, data: any) => request<any>(`/${portal}/admin/papers`, { method: 'POST', body: JSON.stringify(data) }),
  updateBoardPaper: (portal: string, id: string, data: any) => request<any>(`/${portal}/admin/papers/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  duplicateBoardPaper: (portal: string, id: string, title?: string) => request<any>(`/${portal}/admin/papers/${id}/duplicate`, { method: 'POST', body: JSON.stringify({ title }) }),
  deleteBoardPaper: (portal: string, id: string) => request<void>(`/${portal}/admin/papers/${id}`, { method: 'DELETE' }),
  launchBoardPaperNow: (portal: string, id: string) => request<any>(`/${portal}/admin/papers/${id}/launch-now`, { method: 'POST' }),
  stopBoardPaperLive: (portal: string, id: string) => request<any>(`/${portal}/admin/papers/${id}/stop-live`, { method: 'POST' }),
  boardPaperAssetIntent: (portal: string, id: string, kind: 'QUESTION_PAPER' | 'ANSWER_KEY' | 'MARKING_SCHEME', file: File) => request<any>(`/${portal}/admin/papers/${id}/assets/upload-intent`, { method: 'POST', body: JSON.stringify({ kind, filename: file.name, contentType: file.type, byteSize: file.size }) }),
  uploadBoardPaperAsset: (portal: string, id: string, kind: 'QUESTION_PAPER' | 'ANSWER_KEY' | 'MARKING_SCHEME', file: File, onProgress?: (percent: number) => void) => new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/${portal}/admin/papers/${id}/assets/upload`);
    const token = getStoredToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/pdf');
    xhr.setRequestHeader('X-Board-Asset-Kind', kind);
    xhr.setRequestHeader('X-Board-Filename', file.name.slice(0, 120));
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.max(1, Math.round((event.loaded / event.total) * 100))); };
    xhr.onerror = () => reject(new Error('Network upload failed. Please retry the PDF.'));
    xhr.onload = () => { try { const body = JSON.parse(xhr.responseText || '{}'); if (xhr.status >= 200 && xhr.status < 300) resolve(body); else { const error: any = new Error(body.error || `Upload failed (${xhr.status}). Please retry.`); error.code = body.code; reject(error); } } catch { reject(new Error('Upload response was invalid. Please retry.')); } };
    xhr.send(file);
  }),
  completeBoardPaperAsset: (portal: string, id: string, kind: 'QUESTION_PAPER' | 'ANSWER_KEY' | 'MARKING_SCHEME', file: File, storageKey: string) => request<any>(`/${portal}/admin/papers/${id}/assets/complete`, { method: 'POST', body: JSON.stringify({ kind, filename: file.name, byteSize: file.size, storageKey }) }),
  importBoardPaperQuestionsFromPdf: (portal: string, id: string) => request<any>(`/${portal}/admin/papers/${id}/questions/import-pdf`, { method: 'POST' }),
  extractBoardPaperQuestionsFromFile: (portal: string, id: string, file: File, onProgress?: (percent: number) => void) => new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest(); xhr.open('POST', `${API_BASE}/${portal}/admin/papers/${id}/questions/import-pdf-file`);
    const token = getStoredToken(); if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`); xhr.setRequestHeader('Content-Type', 'application/pdf');
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.max(1, Math.round((event.loaded / event.total) * 100))); };
    xhr.onerror = () => reject(new Error('Network extraction request failed. Please retry the PDF.'));
    xhr.onload = () => { try { const body = JSON.parse(xhr.responseText || '{}'); if (xhr.status >= 200 && xhr.status < 300) resolve(body); else reject(new Error(body.error || `PDF extraction failed (${xhr.status}).`)); } catch { reject(new Error('PDF extraction response was invalid.')); } };
    xhr.send(file);
  }),
  extractBoardAnswerKey: (portal: string, id: string) => request<any>(`/${portal}/admin/papers/${id}/answer-key/extract`, { method: 'POST' }),
  extractBoardAnswerKeyFromFile: (portal: string, id: string, file: File, onProgress?: (percent: number) => void) => new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest(); xhr.open('POST', `${API_BASE}/${portal}/admin/papers/${id}/answer-key/extract-file`);
    const token = getStoredToken(); if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`); xhr.setRequestHeader('Content-Type', 'application/pdf');
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.max(1, Math.round((event.loaded / event.total) * 100))); };
    xhr.onerror = () => reject(new Error('Network answer-key extraction failed. Please retry the PDF.'));
    xhr.onload = () => { try { const body = JSON.parse(xhr.responseText || '{}'); if (xhr.status >= 200 && xhr.status < 300) resolve(body); else reject(new Error(body.error || `Answer-key extraction failed (${xhr.status}).`)); } catch { reject(new Error('Answer-key extraction response was invalid.')); } };
    xhr.send(file);
  }),
  getBoardPaperAssetUrl: (portal: string, id: string, kind: 'QUESTION_PAPER' | 'ANSWER_KEY' | 'MARKING_SCHEME') => request<any>(`/${portal}/admin/papers/${id}/assets/${kind}`),
  getUpBoardWeeklyTests: () => request<any>('/up-board-class-10/admin/weekly-tests'),
  createUpBoardWeeklyTest: (data: any) => request<any>('/up-board-class-10/admin/weekly-tests', { method: 'POST', body: JSON.stringify(data) }),
  publishUpBoardWeeklyTest: (id: string) => request<any>(`/up-board-class-10/admin/weekly-tests/${id}/publish`, { method: 'POST' }),
  rescheduleUpBoardWeeklyTest: (id: string, data: any) => request<any>(`/up-board-class-10/admin/weekly-tests/${id}/reschedule`, { method: 'POST', body: JSON.stringify(data) }),
  cancelUpBoardWeeklyTest: (id: string, reason?: string) => request<any>(`/up-board-class-10/admin/weekly-tests/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  getUpBoardNotes: (params?: { subjectId?: string; chapter?: string; search?: string }) => request<any>(`/up-board-class-10/notes?${new URLSearchParams(params as Record<string, string> || {}).toString()}`),
  getUpBoardNoteUrl: (id: string, download = false) => request<any>(`/up-board-class-10/notes/${id}/file${download ? '?download=1' : ''}`),
  getUpBoardAdminNotes: (portal='up-board-class-10') => request<any>(`/${portal}/admin/notes`),
  createUpBoardNote: (portal:string,data: any) => request<any>(`/${portal}/admin/notes`, { method: 'POST', body: JSON.stringify(data) }),
  updateUpBoardNote: (portal:string,id: string, data: any) => request<any>(`/${portal}/admin/notes/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteUpBoardNote: (portal:string,id: string) => request<void>(`/${portal}/admin/notes/${id}`, { method: 'DELETE' }),
  uploadUpBoardNotePdf: (portal:string,id: string, file: File, onProgress?: (percent: number) => void) => new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest(); xhr.open('POST', `${API_BASE}/${portal}/admin/notes/${id}/pdf/upload`);
    const token = getStoredToken(); if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`); xhr.setRequestHeader('Content-Type', 'application/pdf'); xhr.setRequestHeader('X-Board-Filename', file.name);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100)); };
    xhr.onerror = () => reject(new Error('Study-note upload failed. Please retry.'));
    xhr.onload = () => { try { const body = JSON.parse(xhr.responseText || '{}'); if (xhr.status >= 200 && xhr.status < 300) resolve(body); else reject(new Error(body.error || `Upload failed (${xhr.status}).`)); } catch { reject(new Error('Upload response was invalid.')); } };
    xhr.send(file);
  }),
  getUpBoardAdminNoteUrl: (portal:string,id: string) => request<any>(`/${portal}/admin/notes/${id}/file`),
  getBoardSubmissions: (portal = 'up-board-class-10', status?: string) => request<any>(`/${portal}/admin/submissions${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  getBoardCameraSessions: (portal: string, paperId: string) => request<any>(`/${portal}/admin/papers/${paperId}/camera/sessions`),
  answerBoardCameraSession: (portal: string, sessionId: string, answer: string) => request<any>(`/${portal}/admin/camera/sessions/${sessionId}/answer`, { method: 'POST', body: JSON.stringify({ answer }) }),
  // Legacy aliases retained for existing UP Board routes during rollout.
  getUpBoardCameraSessions: (paperId: string) => request<any>(`/up-board-class-10/admin/papers/${paperId}/camera/sessions`),
  answerUpBoardCameraSession: (sessionId: string, answer: string) => request<any>(`/up-board-class-10/admin/camera/sessions/${sessionId}/answer`, { method: 'POST', body: JSON.stringify({ answer }) }),
  getBoardSubmission: (portal: string, attemptId: string) => request<any>(`/${portal}/admin/submissions/${attemptId}`),
  saveBoardEvaluation: (portal: string, attemptId: string, data: any) => request<any>(`/${portal}/admin/submissions/${attemptId}/evaluation`, { method: 'POST', body: JSON.stringify(data) }),
  uploadBoardCheckedCopy: (portal: string, attemptId: string, file: File, onProgress?: (percent: number) => void) => new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/${portal}/admin/submissions/${attemptId}/checked-copy/upload`);
    const token = getStoredToken(); if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/pdf');
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.max(1, Math.round((event.loaded / event.total) * 100))); };
    xhr.onerror = () => reject(new Error('Network upload failed. Please retry the checked answer sheet.'));
    xhr.onload = () => { try { const body = JSON.parse(xhr.responseText || '{}'); if (xhr.status >= 200 && xhr.status < 300) resolve(body); else reject(new Error(body.error || `Upload failed (${xhr.status}).`)); } catch { reject(new Error('Upload response was invalid.')); } };
    xhr.send(file);
  }),
  saveBoardAnnotations: (portal: string, attemptId: string, data: any) => request<any>(`/${portal}/admin/submissions/${attemptId}/annotations`, { method: 'POST', body: JSON.stringify(data) }),
  publishBoardResult: (portal: string, attemptId: string) => request<any>(`/${portal}/admin/submissions/${attemptId}/publish`, { method: 'POST' }),
  requestBoardResubmission: (portal: string, attemptId: string, message: string) => request<any>(`/${portal}/admin/submissions/${attemptId}/resubmission`, { method: 'POST', body: JSON.stringify({ message }) }),
  enrollBoard: (boardAssignment: 'UP_BOARD_CLASS_10' | 'CBSE_CLASS_10') => request<any>('/auth/board-enrollment', { method: 'POST', body: JSON.stringify({ boardAssignment, confirmed: true }) }),
};
