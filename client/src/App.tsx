import React, { useState, useEffect } from 'react';
import { Header, NavTab } from './components/Header';
import { Footer } from './components/Footer';
import { LandingPage } from './components/LandingPage';
import { StudentDashboard } from './components/StudentDashboard';
import { MockTestLibrary } from './components/MockTestLibrary';
import { PracticeHub } from './components/PracticeHub';
import { PYQPapersArchive } from './components/PYQPapersArchive';
import { UptetArchiveModule } from './components/UptetArchiveModule';
import { SuperTetArchiveModule } from './components/SuperTetArchiveModule';
import { ReadinessAnalytics } from './components/ReadinessAnalytics';
import { AdminPortal } from './components/AdminPortal';
import { TestRunner } from './components/TestRunner';
import { TestScorecard } from './components/TestScorecard';
import { UptetCbtSimulator } from './components/UptetCbtSimulator';
import { UptetResultDashboard } from './components/UptetResultDashboard';
import { AuthModal } from './components/AuthModal';
import { ProfileSettingsModal } from './components/ProfileSettingsModal';
import { PricingModal } from './components/PricingModal';
import { ReferralModal } from './components/ReferralModal';
import { LegalModal } from './components/LegalModals';
import { AdminRoute } from './components/AdminRoute';
import { SelectExamPage } from './components/SelectExamPage';
import { ExamPortalView } from './components/ExamPortalView';
import { StudentLiveTests } from './components/StudentLiveTests';
import { UpBoardWrittenPortal } from './components/UpBoardWrittenPortal';
import { UpBoardNotesLibrary } from './components/UpBoardExtrasManager';
import { BoardExamsPage } from './components/BoardExamsPage';
import { User, UserRole } from './types';
import { api, getStoredToken } from './api';
import { trackEvent, trackPageView } from './analytics';
import { updateSpaSeo } from './seo';

const getInitialTab = (): NavTab => {
  try {
    const hash = window.location.hash.toLowerCase();
    const path = window.location.pathname.toLowerCase();
    if (hash.includes('control-center') || hash.includes('admin') || path.includes('control-center') || path.includes('admin')) {
      return 'control-center';
    }
    if (hash.includes('live-tests') || path.includes('live-tests')) {
      return 'live-tests';
    }
    if (hash.includes('up-board-class-10') || path.startsWith('/up-board-class-10')) {
      return 'up-board';
    }
    if (hash.includes('cbse-class-10') || path.startsWith('/cbse-class-10')) return 'cbse-board';
    if (hash.includes('board-exams') || path.startsWith('/board-exams')) return 'board-exams';
    if (hash.includes('select-exam') || path.includes('select-exam')) {
      return 'select-exam';
    }
  } catch {}
  return 'landing';
};

export const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>(getInitialTab());
  const [selectedExamSlug, setSelectedExamSlug] = useState<string>(() => {
    return localStorage.getItem('selected_exam_slug') || 'jee-main';
  });

  useEffect(() => {
    if (selectedExamSlug) {
      localStorage.setItem('selected_exam_slug', selectedExamSlug);
    }
  }, [selectedExamSlug]);
  const [activeTestId, setActiveTestId] = useState<string | null>(null);
  const [submittedAttemptId, setSubmittedAttemptId] = useState<string | null>(null);
  const [isUptetTest, setIsUptetTest] = useState<boolean>(false);
  const [language, setLanguage] = useState<'en' | 'hi'>('en');
  const [studentSidebarCollapsed, setStudentSidebarCollapsed] = useState<boolean>(() => localStorage.getItem('student_sidebar_collapsed') === 'true');
  const [notification, setNotification] = useState<string | null>(null);
  const [initializing, setInitializing] = useState<boolean>(true);

  // Protected admin/student requests clear stale credentials centrally. Keep
  // the React session in sync as well; otherwise AdminPortal remains visible
  // and its auto-refresh requests repeat "Missing Bearer token" forever.
  useEffect(() => {
    const handleSessionExpired = () => {
      setCurrentUser(null);
      setActiveTestId(null);
      setSubmittedAttemptId(null);
      if (window.location.hash.toLowerCase().includes('admin') || window.location.pathname.toLowerCase().includes('admin')) {
        setActiveTab('control-center');
      }
    };
    window.addEventListener('auth-session-expired', handleSessionExpired);
    return () => window.removeEventListener('auth-session-expired', handleSessionExpired);
  }, []);

  // Modals state
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');
  const [isProfileModalOpen, setIsProfileModalOpen] = useState<boolean>(false);
  const [profileModalTab, setProfileModalTab] = useState<'profile' | 'settings'>('profile');
  const [isPricingModalOpen, setIsPricingModalOpen] = useState<boolean>(false);
  const [pricingLockedTest, setPricingLockedTest] = useState<{ id: string; title: string } | null>(null);
  const [pricingExamSlug, setPricingExamSlug] = useState<string | undefined>(undefined);
  const [isReferralModalOpen, setIsReferralModalOpen] = useState<boolean>(false);
  const [legalModalType, setLegalModalType] = useState<'terms' | 'privacy' | 'refund' | 'support' | null>(null);

  const openAuthPage = (mode: 'login' | 'register') => {
    setAuthModalMode(mode);
    setIsAuthModalOpen(true);
    const authHash = `/${mode === 'login' ? 'login' : 'register'}`;
    if (window.location.hash.toLowerCase() !== `#${authHash}`) {
      window.location.hash = authHash;
    }
  };

  const closeAuthPage = () => {
    setIsAuthModalOpen(false);
    const hash = window.location.hash.toLowerCase();
    if (hash === '#/login' || hash === '#login' || hash === '#/register' || hash === '#register') {
      window.location.hash = '';
    }
  };

  const openLoginForExam = (examSlug?: string) => {
    const cleanExamSlug = examSlug?.trim().toLowerCase();
    if (cleanExamSlug) {
      setSelectedExamSlug(cleanExamSlug);
      // This is navigation intent only. It never changes the account's saved
      // target exam and lets an existing student use the same account.
      localStorage.setItem('pending_portal_slug', cleanExamSlug);
      localStorage.setItem('pending_target_exam', cleanExamSlug);
    }
    setActiveTestId(null);
    setSubmittedAttemptId(null);
    setActiveTab('landing');
    openAuthPage('login');
    // Keep the URL honest as well: a shared/direct portal link must not
    // render the portal while there is no authenticated session.
  };

  const openUpBoardPortal = () => {
    const target = 'up-board-class-10';
    if (getStoredToken()) {
      setSelectedExamSlug(target);
      setActiveTab('up-board');
      window.location.hash = '/up-board-class-10';
      return;
    }
    // Existing students always sign in first. The registration tab remains
    // available in the same full-screen form for genuinely new students.
    openLoginForExam(target);
  };
  const openBoardExams = () => { setActiveTab('board-exams'); window.location.hash = '/board-exams'; };
  const openBoardPortal = (portal: string) => { setSelectedExamSlug(portal); setActiveTab(portal === 'cbse-class-10' ? 'cbse-board' : 'up-board'); window.location.hash = `/${portal}`; };
  const openBoardAuth = (board: { assignment: 'UP_BOARD_CLASS_10' | 'CBSE_CLASS_10'; portal: string }) => { localStorage.setItem('pending_board_assignment', board.assignment); localStorage.setItem('pending_target_exam', board.portal); localStorage.setItem('pending_portal_slug', board.portal); setSelectedExamSlug(board.portal); openAuthPage('register'); };

  useEffect(() => {
    localStorage.setItem('student_sidebar_collapsed', String(studentSidebarCollapsed));
  }, [studentSidebarCollapsed]);

  useEffect(() => {
    const isPrivate = Boolean(currentUser) || activeTab === 'control-center' || activeTab === 'admin' || activeTab === 'test' || activeTab === 'select-exam';
    const isAuth = isAuthModalOpen;
    const isUpBoardLanding = ['up-board', 'cbse-board', 'board-exams'].includes(activeTab) && !currentUser;
    updateSpaSeo({
      title: isAuth ? 'Sign in or Register | All in One CBT Station' : isUpBoardLanding ? 'UP Board Class 10 Written Mock Tests | All in One CBT Station' : 'All in One CBT Station | Free Online Mock Tests, PYQs & CBT Exam Practice',
      description: isAuth
        ? 'Access your All in One CBT Station preparation workspace.'
        : isUpBoardLanding ? 'Practice Class 10 board written papers, submit handwritten answer sheets, and receive manual copy checking.' : 'Prepare for competitive examinations with CBT mock tests, previous year questions and exam-focused practice.',
      noindex: isPrivate || isAuth,
    });
    trackPageView(`${window.location.pathname}${window.location.hash}`);
  }, [activeTab, currentUser, isAuthModalOpen]);

  useEffect(() => {
    initAuth();

    const checkAppRoutes = () => {
      const hash = window.location.hash.toLowerCase();
      const path = window.location.pathname.toLowerCase();
      const isLoginRoute = hash === '#/login' || hash === '#login' || path === '/login';
      const isRegisterRoute = hash === '#/register' || hash === '#register' || path === '/register';
      const isControlRoute =
        hash.includes('admin-secure-dashboard') ||
        hash.includes('control-center') ||
        hash.includes('admin') ||
        path.includes('admin-secure-dashboard') ||
        path.includes('control-center') ||
        path.includes('admin');

      if (hash.startsWith('#/up-board-class-10') || path.startsWith('/up-board-class-10')) {
        setIsAuthModalOpen(false);
        setActiveTab('up-board');
      } else if (hash.startsWith('#/cbse-class-10') || path.startsWith('/cbse-class-10')) {
        setIsAuthModalOpen(false);
        setActiveTab('cbse-board');
      } else if (hash.startsWith('#/board-exams') || path.startsWith('/board-exams')) {
        setIsAuthModalOpen(false);
        setActiveTab('board-exams');
      } else if (isLoginRoute) {
        setAuthModalMode('login');
        setIsAuthModalOpen(true);
      } else if (isRegisterRoute) {
        setAuthModalMode('register');
        setIsAuthModalOpen(true);
      } else if (isControlRoute) {
        setIsAuthModalOpen(false);
        setActiveTab('control-center');
      } else if (hash === '#/dashboard' || hash === '#dashboard' || path === '/dashboard') {
        setIsAuthModalOpen(false);
        setActiveTab('dashboard');
      } else if (hash === '#/live-tests' || hash === '#live-tests' || path === '/live-tests') {
        setIsAuthModalOpen(false);
        setActiveTab('live-tests');
      } else if (hash === '#/select-exam' || hash === '#select-exam' || path === '/select-exam') {
        setIsAuthModalOpen(false);
        setActiveTab('select-exam');
      } else if (hash.startsWith('#/exams/') || path.startsWith('/exams/')) {
        setIsAuthModalOpen(false);
        const raw = hash.startsWith('#/exams/') ? hash.replace('#/exams/', '') : path.replace('/exams/', '');
        const slug = raw.split(/[?#]/)[0].trim().toLowerCase();
        if (slug) {
          if (!getStoredToken()) {
            openLoginForExam(slug);
            return;
          }
          setSelectedExamSlug(slug);
          setActiveTab('exam-portal');
        }
      } else if (hash.startsWith('#/student/')) {
        setIsAuthModalOpen(false);
        const parts = hash.replace('#/student/', '').split('/');
        const routeExam = parts[0]?.toLowerCase();
        const storedUser = (() => {
          try {
            return JSON.parse(localStorage.getItem('examverse_user') || 'null');
          } catch {
            return null;
          }
        })();
        if (storedUser?.role === 'STUDENT' && storedUser?.targetExamId && routeExam && routeExam !== storedUser.targetExamId.toLowerCase()) {
          const own = storedUser.targetExamId.toLowerCase();
          window.location.hash = `/student/${own}/dashboard`;
          setSelectedExamSlug(own);
          setActiveTab(own === 'super-tet' ? 'super-tet' : own === 'uptet' ? 'uptet' : 'dashboard');
          showToast('Redirected to your registered examination portal.');
          return;
        }
        if (routeExam === 'super-tet') {
          setSelectedExamSlug('super-tet');
          setActiveTab('super-tet');
        } else if (routeExam === 'uptet') {
          setSelectedExamSlug('uptet');
          setActiveTab('uptet');
        } else if (routeExam) {
          setSelectedExamSlug(routeExam);
          setActiveTab('dashboard');
        }
      } else {
        setIsAuthModalOpen(false);
        setActiveTab('landing');
      }
    };
    checkAppRoutes();
    window.addEventListener('hashchange', checkAppRoutes);
    window.addEventListener('popstate', checkAppRoutes);
    return () => {
      window.removeEventListener('hashchange', checkAppRoutes);
      window.removeEventListener('popstate', checkAppRoutes);
    };
  }, []);

  const initAuth = async () => {
    try {
      const hash = window.location.hash.toLowerCase();
      const path = window.location.pathname.toLowerCase();
      const isControlRoute =
        hash.includes('control-center') ||
        hash.includes('admin') ||
        path.includes('control-center') ||
        path.includes('admin');

      const token = getStoredToken();
      if (token) {
        try {
          const res = await api.getCurrentUser();
          setCurrentUser(res.user);
          if (res.user?.targetExamId) {
            setSelectedExamSlug(res.user.targetExamId.toLowerCase());
          }

          if (isControlRoute) {
            setActiveTab('control-center');
            return;
          }

          if (hash === '#/live-tests' || hash === '#live-tests' || path === '/live-tests') {
            setActiveTab('live-tests');
            return;
          }

          if (hash.startsWith('#/up-board-class-10') || path.startsWith('/up-board-class-10')) {
            setActiveTab('up-board');
            return;
          }
          if (hash.startsWith('#/cbse-class-10') || path.startsWith('/cbse-class-10')) { setActiveTab('cbse-board'); return; }
          if (hash.startsWith('#/board-exams') || path.startsWith('/board-exams')) { setActiveTab('board-exams'); return; }

          // Check for Cashfree Return URL query params
          const searchParams = new URLSearchParams(window.location.search);
          const returnOrderId = searchParams.get('cf_order_id') || searchParams.get('order_id');
          if (returnOrderId) {
            const cleanUrl = window.location.origin + window.location.pathname + window.location.hash;
            window.history.replaceState({}, document.title, cleanUrl);

            api.verifyCashfreePayment(returnOrderId)
              .then((vRes) => {
                if (vRes.success) {
                  import('canvas-confetti').then((m) => m.default({ particleCount: 120, spread: 70, origin: { y: 0.6 } }));
                  showToast(vRes.message || 'Payment confirmed! Your plan is now active.');
                  window.dispatchEvent(new Event('subscription-updated'));
                  const pSlug = (vRes.payment as any)?.examSlug;
                  if (pSlug) {
                    setSelectedExamSlug(pSlug);
                  }
                } else if ((vRes as any).pending) {
                  showToast((vRes as any).message || 'Payment is in progress. Please approve in your UPI app.');
                } else {
                  showToast((vRes as any).message || 'Payment was not completed or failed.');
                }
              })
              .catch((vErr) => {
                console.warn('Cashfree return verification notice:', vErr);
                showToast(vErr.message || 'Payment verification could not be completed.');
              });
          }

          if (hash.startsWith('#/exams/') || path.startsWith('/exams/')) {
            return;
          }

          if (res.user.role === 'STUDENT' && !res.user.targetExamId) {
            setActiveTab('select-exam');
            window.location.hash = '/select-exam';
          } else if (res.user?.boardAssignment === 'UP_BOARD_CLASS_10') {
            setActiveTab('up-board');
          } else if (res.user?.boardAssignment === 'CBSE_CLASS_10') {
            setActiveTab('cbse-board');
          } else if (res.user?.targetExamId?.toLowerCase().includes('super-tet')) {
            setActiveTab('super-tet');
          } else if (res.user?.targetExamId?.toLowerCase().includes('uptet')) {
            setActiveTab('uptet');
          } else {
            setActiveTab('dashboard');
          }
        } catch {
          api.logout();
          setCurrentUser(null);
          if (hash.startsWith('#/exams/') || path.startsWith('/exams/')) {
            const raw = hash.startsWith('#/exams/') ? hash.replace('#/exams/', '') : path.replace('/exams/', '');
            openLoginForExam(raw.split(/[?#]/)[0]);
          } else if (isControlRoute) {
            setActiveTab('control-center');
          } else if (hash === '#/live-tests' || hash === '#live-tests' || path === '/live-tests') {
            setActiveTab('live-tests');
          } else {
            setActiveTab('landing');
          }
        }
      } else {
        setCurrentUser(null);
        if (isControlRoute) {
          setActiveTab('control-center');
        } else if (hash === '#/live-tests' || hash === '#live-tests' || path === '/live-tests') {
          setActiveTab('live-tests');
        } else if (!hash.startsWith('#/exams/') && !path.startsWith('/exams/') && !hash.startsWith('#/up-board-class-10') && !path.startsWith('/up-board-class-10')) {
          setActiveTab('landing');
        }
      }
    } catch (err) {
      console.error('Auth initialization error:', err);
      setCurrentUser(null);
      const hash = window.location.hash.toLowerCase();
      const path = window.location.pathname.toLowerCase();
      if (
        hash.includes('control-center') ||
        hash.includes('admin') ||
        path.includes('control-center') ||
        path.includes('admin')
      ) {
        setActiveTab('control-center');
      } else if (hash === '#/live-tests' || hash === '#live-tests' || path === '/live-tests') {
        setActiveTab('live-tests');
      } else {
        setActiveTab('landing');
      }
    } finally {
      setInitializing(false);
    }
  };

  const handleRoleSwitch = async (role: UserRole) => {
    showToast('Role switching is restricted. Please sign in via official credentials.');
  };

  const handleLogout = () => {
    api.logout();
    localStorage.removeItem('pending_portal_slug');
    localStorage.removeItem('pending_target_exam');
    setCurrentUser(null);
    setActiveTab('landing');
    window.location.hash = '';
    showToast('Signed out successfully.');
  };

  const handleAuthSuccess = (user: User, requiresExamSelection?: boolean) => {
    setCurrentUser(user);
    setIsAuthModalOpen(false);
    trackEvent(authModalMode === 'register' ? 'registration_complete' : 'login_success', { role: user.role });

    // Persist session & user details in localStorage for client RBAC
    try {
      localStorage.setItem('examverse_user', JSON.stringify(user));
      localStorage.setItem('user', JSON.stringify(user));
    } catch (e) {
      console.error('Failed to cache user session:', e);
    }

    const pendingPortal = localStorage.getItem('pending_portal_slug')?.trim().toLowerCase();
    const clearPortalIntent = () => {
      localStorage.removeItem('pending_portal_slug');
      localStorage.removeItem('pending_target_exam');
    };

    // Dynamic Redirection based on role
    if (user.role === 'ADMIN') {
      setActiveTab('control-center');
      window.location.hash = '/admin-secure-dashboard';
      showToast(`Welcome Admin, ${user.name}!`);
      return;
    }

    // Role === 'STUDENT'
    if (requiresExamSelection || (!user.targetExamId && user.role === 'STUDENT')) {
      setActiveTab('select-exam');
      window.location.hash = '/select-exam';
      showToast(`Welcome to All in One, ${user.name}! Please choose your target examination.`);
    } else if (pendingPortal === 'up-board-class-10' || pendingPortal === 'cbse-class-10') {
      clearPortalIntent();
      const assignedPortal = user.boardAssignment === 'UP_BOARD_CLASS_10' ? 'up-board-class-10' : user.boardAssignment === 'CBSE_CLASS_10' ? 'cbse-class-10' : null;
      if (!assignedPortal) { setActiveTab('board-exams'); window.location.hash = '/board-exams'; showToast('Please confirm your board before entering Board Exams.'); }
      else { openBoardPortal(assignedPortal); showToast(assignedPortal === pendingPortal ? `Welcome back, ${user.name}!` : `Your account is registered with ${assignedPortal === 'up-board-class-10' ? 'UP Board Class 10' : 'CBSE Board Class 10'}.`); }
    } else if (pendingPortal) {
      clearPortalIntent();
      setSelectedExamSlug(pendingPortal);
      setActiveTab('exam-portal');
      window.location.hash = `/exams/${pendingPortal}`;
      showToast(`Welcome back, ${user.name}!`);
    } else {
      showToast(`Welcome back, ${user.name}!`);
      if (user.boardAssignment) { openBoardPortal(user.boardAssignment === 'UP_BOARD_CLASS_10' ? 'up-board-class-10' : 'cbse-class-10'); return; }
      const target = user.targetExamId?.toLowerCase();
      setActiveTab(target === 'up-board-class-10' ? 'up-board' : target?.includes('super-tet') ? 'super-tet' : target?.includes('uptet') ? 'uptet' : 'dashboard');
      window.location.hash = target === 'up-board-class-10' ? '/up-board-class-10' : '/dashboard';
    }
  };

  const handleExamSelected = (user: User) => {
    setCurrentUser(user);
    showToast(`Target examination set to ${user.targetExamId?.toUpperCase()}! Portal configured.`);
    if (user.targetExamId?.toLowerCase() === 'up-board-class-10') {
      setSelectedExamSlug('up-board-class-10');
      setActiveTab('up-board');
      window.location.hash = '/up-board-class-10';
    } else if (user.targetExamId?.toLowerCase().includes('super-tet')) {
      setActiveTab('super-tet');
      window.location.hash = '/student/super-tet/dashboard';
    } else if (user.targetExamId?.toLowerCase().includes('uptet')) {
      setActiveTab('uptet');
      window.location.hash = '/student/uptet/dashboard';
    } else {
      setActiveTab('dashboard');
      window.location.hash = `/student/${user.targetExamId}/dashboard`;
    }
  };

  const showToast = (msg: string) => {
    setNotification(msg);
    setTimeout(() => {
      setNotification((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  const handleStartExam = async (testId: string, forceUptet?: boolean) => {
    try {
      // The API performs the authoritative entitlement check. Do not render a
      // runner first and then discover that this premium paper is locked.
      const info = await api.getTestInfo(testId);
      if (forceUptet !== undefined) {
        setIsUptetTest(forceUptet);
      } else {
        if (String((info?.test as any)?.accessType || (info?.test as any)?.accessLevel || '').toLowerCase() === 'free') {
          trackEvent('free_mock_test_start', { exam: (info?.test?.exam as any)?.slug || selectedExamSlug });
        }
        const titleUp = info?.test?.title?.toUpperCase() || '';
        const slug = (info?.test?.exam as any)?.slug;
        const isUp = Boolean(
          titleUp.includes('UPTET') ||
          titleUp.includes('SUPER TET') ||
          slug === 'uptet' ||
          slug === 'super-tet' ||
          (info?.test as any)?.paperType
        );
        setIsUptetTest(isUp);
      }
      setActiveTestId(testId);
      setSubmittedAttemptId(null);
      setActiveTab('test');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error: any) {
      const message = error?.message || 'Purchase an eligible premium plan to unlock this mock test.';
      showToast(message);
    }
  };

  const handleStartLiveExam = async (scheduleId: string, testId: string, isUptetOrSuperTet: boolean) => {
    try {
      const session = await api.startLiveTestSession(scheduleId, selectedExamSlug);
      showToast(`Live examination session active: ${session.test.title}`);
      setActiveTestId(testId);
      setSubmittedAttemptId(null);
      setIsUptetTest(isUptetOrSuperTet);
      setActiveTab('test');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      showToast(err?.message || 'Failed to enter live examination session.');
    }
  };

  const handleFinishTest = (attemptId: string) => {
    trackEvent('mock_test_complete', { exam: selectedExamSlug });
    setSubmittedAttemptId(attemptId);
    setActiveTestId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenAttemptReview = async (id: string) => {
    setSubmittedAttemptId(id);
    setActiveTestId(null);
    try {
      const review = await api.getTestReview(id);
      const revTitleUp = review?.test?.title?.toUpperCase() || '';
      const revSlug = (review?.test?.exam as any)?.slug;
      const isUp = Boolean(
        revTitleUp.includes('UPTET') ||
        revTitleUp.includes('SUPER TET') ||
        revSlug === 'uptet' ||
        revSlug === 'super-tet'
      );
      setIsUptetTest(isUp);
    } catch {
      setIsUptetTest(false);
    }
    setActiveTab('test');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleExitTest = () => {
    setActiveTestId(null);
    setActiveTab(isUptetTest ? 'uptet' : 'dashboard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openExamPortal = (slug: string) => {
    const cleanSlug = slug.trim().toLowerCase();
    trackEvent('exam_portal_view', { exam: cleanSlug });
    if (!currentUser) {
      openLoginForExam(cleanSlug);
      return;
    }
    setSelectedExamSlug(cleanSlug);
    setActiveTestId(null);
    setSubmittedAttemptId(null);
    setActiveTab('exam-portal');
    window.location.hash = `/exams/${cleanSlug}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Strictly bind pricing plans to the user's logged-in/target exam or active exam portal
  const handleOpenPricing = (lockedTest?: { id: string; title: string } | null, examSlug?: string) => {
    trackEvent('plan_view', { exam: examSlug || currentUser?.targetExamId || selectedExamSlug });
    if (!currentUser) {
      showToast('Please sign in or register to view exam-specific subscription plans.');
      openAuthPage('login');
      return;
    }
    setPricingLockedTest(lockedTest || null);
    setPricingExamSlug(examSlug || (activeTab === 'exam-portal' ? selectedExamSlug : currentUser?.targetExamId));
    setIsPricingModalOpen(true);
  };

  const handleOpenReferral = () => {
    setIsReferralModalOpen(true);
  };

  const handleOpenLegal = (type: 'terms' | 'privacy' | 'refund' | 'support') => {
    setLegalModalType(type);
  };

  const handlePaymentSuccess = async (payment: any) => {
    trackEvent('premium_purchase_success', { exam: payment?.examSlug || currentUser?.targetExamId || selectedExamSlug });
    showToast(`Payment verified! Subscription activated for ${currentUser?.targetExamId?.toUpperCase() || 'your exam'}.`);
    try {
      const res = await api.getCurrentUser();
      setCurrentUser(res.user);
    } catch {
      // ignore
    }
    // Mounted student pages refresh their server-authoritative entitlement map
    // immediately after Cashfree confirms PAID status.
    window.dispatchEvent(new Event('subscription-updated'));
  };

  const isExamRunning = activeTab === 'test' && activeTestId;
  const isAdminCenter = activeTab === 'admin' || activeTab === 'control-center';
  const isAuthPage = isAuthModalOpen;
  const boardPortal = currentUser?.role === 'STUDENT' && !isAuthPage && !isAdminCenter && !isExamRunning && !initializing
    ? currentUser.boardAssignment === 'UP_BOARD_CLASS_10' ? 'up-board-class-10' : currentUser.boardAssignment === 'CBSE_CLASS_10' ? 'cbse-class-10' : null
    : null;
  const useStudentSidebar = Boolean(currentUser && currentUser.role === 'STUDENT' && !isExamRunning && activeTab !== 'admin' && activeTab !== 'control-center' && activeTab !== 'up-board');
  // The marketing footer belongs to public discovery pages only. Authenticated
  // LMS workspaces use their own full-height layout and persistent navigation.
  const showPublicFooter = !initializing && (activeTab === 'landing' || activeTab === 'up-board' || (!currentUser && activeTab === 'live-tests'));

  return (
    <div className="min-h-screen bg-tn-bg flex flex-col text-tn-text font-sans">
      {notification && (
        <div className="fixed bottom-5 right-5 z-50 bg-tn-navy text-white px-4 py-2.5 rounded-lg shadow-modal text-xs font-semibold flex items-center gap-2 border border-slate-700 animate-in slide-in-from-bottom-5">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
          <span>{notification}</span>
        </div>
      )}

      {!boardPortal && !isExamRunning && !isAuthPage && !isAdminCenter && (
        <Header
          activeTab={activeTab}
          setActiveTab={(tab) => {
            setActiveTab(tab);
            if (tab !== 'test') {
              setSubmittedAttemptId(null);
            }
          }}
          currentUser={currentUser}
          onRoleSwitch={handleRoleSwitch}
          language={language}
          setLanguage={setLanguage}
          activeTestTitle={activeTestId ? 'CBT Test in Progress' : undefined}
          activeExamSlug={currentUser?.targetExamId || selectedExamSlug || 'jee-main'}
          onOpenExamPortal={openExamPortal}
          onOpenAuthModal={openAuthPage}
          onOpenProfileSettings={(tab) => {
            setProfileModalTab(tab);
            setIsProfileModalOpen(true);
          }}
          onOpenPricingModal={() => handleOpenPricing()}
          onOpenReferralModal={handleOpenReferral}
          onOpenLegal={handleOpenLegal}
          onLogout={handleLogout}
          sidebarCollapsed={studentSidebarCollapsed}
          onToggleSidebar={() => setStudentSidebarCollapsed((collapsed) => !collapsed)}
        />
      )}

      <AuthModal
        isOpen={isAuthModalOpen}
        initialMode={authModalMode}
        onClose={closeAuthPage}
        onModeChange={openAuthPage}
        onSuccess={handleAuthSuccess}
      />

      <ProfileSettingsModal
        isOpen={isProfileModalOpen}
        defaultTab={profileModalTab}
        currentUser={currentUser}
        onClose={() => setIsProfileModalOpen(false)}
        onUserUpdated={(u) => {
          setCurrentUser(u);
          if (u.targetExamId) {
            setSelectedExamSlug(u.targetExamId.toLowerCase());
          }
          if (u.targetExamId?.toLowerCase().includes('super-tet')) {
            setActiveTab('super-tet');
          } else if (u.targetExamId?.toLowerCase().includes('uptet')) {
            setActiveTab('uptet');
          } else {
            setActiveTab('dashboard');
          }
        }}
        onLogout={handleLogout}
      />

      {/* Exam-Specific Subscription & Pricing Modal */}
      <PricingModal
        isOpen={isPricingModalOpen}
        onClose={() => {
          setIsPricingModalOpen(false);
          setPricingLockedTest(null);
          setPricingExamSlug(undefined);
        }}
        currentUser={currentUser}
        lockedTest={pricingLockedTest}
        examSlug={pricingExamSlug || currentUser?.targetExamId || selectedExamSlug}
        onPaymentSuccess={handlePaymentSuccess}
        onOpenReferral={handleOpenReferral}
        onOpenAuth={() => {
          setIsPricingModalOpen(false);
          openAuthPage('login');
        }}
      />

      <ReferralModal
        isOpen={isReferralModalOpen}
        onClose={() => setIsReferralModalOpen(false)}
        currentUser={currentUser}
        onRedeemSuccess={() => {
          initAuth();
          showToast('Referral credit successfully redeemed! 1 premium paper unlocked.');
        }}
      />

      <LegalModal
        isOpen={!!legalModalType}
        type={legalModalType || 'terms'}
        onClose={() => setLegalModalType(null)}
      />

      {boardPortal ? <UpBoardWrittenPortal key={boardPortal + currentUser.id} portal={boardPortal}
        workspace={{user:currentUser,language,setLanguage,logout:handleLogout,legal:handleOpenLegal,
          profile:()=>{setProfileModalTab('profile');setIsProfileModalOpen(true)},
          pricing:()=>handleOpenPricing(null,boardPortal)}} /> : <main className={`${isAuthPage ? 'hidden' : 'block'} flex-1 min-h-0 min-w-0 transition-[padding] duration-200 ${isExamRunning || isAdminCenter ? 'w-full p-0 max-w-full' : useStudentSidebar ? `w-full px-4 py-6 sm:px-6 sm:py-8 lg:pr-8 ${studentSidebarCollapsed ? 'lg:pl-[104px]' : 'lg:pl-[272px]'}` : 'w-full max-w-7xl mx-auto px-4 py-6 sm:px-6 sm:py-8 lg:px-8'}`}>
        {initializing ? (
          <div className="h-[60vh] flex flex-col items-center justify-center space-y-3">
            <div className="w-10 h-10 rounded-full border-3 border-tn-border border-t-tn-blue animate-spin" />
            <p className="text-xs font-semibold text-slate-500">Connecting to All in One CBT Engine...</p>
          </div>
        ) : (
          <>
            {(activeTab === 'select-exam' || (currentUser && currentUser.role === 'STUDENT' && !currentUser.targetExamId && activeTab !== 'control-center')) && (
              <SelectExamPage
                currentUser={currentUser}
                onExamSelected={handleExamSelected}
                onLogout={handleLogout}
              />
            )}

            {activeTab === 'test' && activeTestId && (
              isUptetTest ? (
                <UptetCbtSimulator
                  testId={activeTestId}
                  onFinishTest={handleFinishTest}
                  onExit={() => {
                    setActiveTestId(null);
                    setActiveTab(currentUser?.targetExamId?.includes('super-tet') ? 'super-tet' : 'uptet');
                  }}
                  globalLanguage={language}
                  candidateNameProp={currentUser?.name}
                  candidateRollProp={currentUser?.studentId}
                />
              ) : (
                <TestRunner
                  testId={activeTestId}
                  onFinishTest={handleFinishTest}
                  onExit={handleExitTest}
                  globalLanguage={language}
                />
              )
            )}

            {activeTab === 'test' && submittedAttemptId && (
              isUptetTest ? (
                <UptetResultDashboard
                  attemptId={submittedAttemptId}
                  onRetake={() => {
                    if (activeTestId) {
                      handleStartExam(activeTestId, true);
                    } else {
                      setSubmittedAttemptId(null);
                      setActiveTab('uptet');
                    }
                  }}
                  onReturnToLibrary={() => {
                    setSubmittedAttemptId(null);
                    setActiveTab(currentUser?.targetExamId?.includes('super-tet') ? 'super-tet' : 'uptet');
                  }}
                  globalLanguage={language}
                />
              ) : (
                <TestScorecard
                  attemptId={submittedAttemptId}
                  onOpenMistakeJournal={() => setActiveTab('practice')}
                  onRetake={() => {
                    setSubmittedAttemptId(null);
                    setActiveTab('mock-tests');
                  }}
                  globalLanguage={language}
                />
              )
            )}

            {activeTab === 'dashboard' && (
              <StudentDashboard
                currentUser={currentUser}
                onStartExam={handleStartExam}
                onOpenAttemptReview={handleOpenAttemptReview}
                onNavigateToMockTests={() => setActiveTab('mock-tests')}
                onNavigateToPractice={() => setActiveTab('practice')}
                onNavigateToPerformance={() => setActiveTab('performance')}
                onNavigateToUptet={() => setActiveTab('uptet')}
                onNavigateToSuperTet={() => setActiveTab('super-tet')}
                onOpenExamPortal={openExamPortal}
                onOpenPricingModal={() => handleOpenPricing()}
                onOpenReferralModal={handleOpenReferral}
              />
            )}

            {activeTab === 'exam-portal' && (
              <ExamPortalView
                examSlug={selectedExamSlug}
                currentUser={currentUser}
                language={language}
                onStartExam={handleStartExam}
                onOpenAttemptReview={handleOpenAttemptReview}
                onOpenPricingModal={(lockedTest, slug) => handleOpenPricing(lockedTest, slug)}
                onBackToAllExams={() => {
                  setActiveTab('landing');
                  window.location.hash = '';
                }}
              />
            )}

            {activeTab === 'mock-tests' && (
              <MockTestLibrary
                onStartExam={handleStartExam}
                language={language}
                onOpenPricingModal={(lockedTest) => handleOpenPricing(lockedTest, currentUser?.targetExamId || selectedExamSlug)}
                currentUser={currentUser}
                examSlug={currentUser?.targetExamId || selectedExamSlug || 'jee-main'}
              />
            )}

            {activeTab === 'practice' && (
              <PracticeHub
                onStartExam={handleStartExam}
                language={language}
                examSlug={currentUser?.targetExamId || selectedExamSlug}
              />
            )}

            {activeTab === 'pyq-papers' && (
              <PYQPapersArchive
                onStartExam={handleStartExam}
                examSlug={currentUser?.targetExamId || selectedExamSlug || 'jee-main'}
              />
            )}

            {activeTab === 'uptet' && (
              <UptetArchiveModule onStartExam={(id) => handleStartExam(id, true)} language={language} />
            )}

            {activeTab === 'super-tet' && (
              <SuperTetArchiveModule
                currentUser={currentUser}
                onStartExam={(id) => handleStartExam(id, true)}
                onOpenAttemptReview={handleOpenAttemptReview}
                onNavigateToPractice={() => setActiveTab('practice')}
                language={language}
              />
            )}

            {activeTab === 'performance' && (
              <ReadinessAnalytics />
            )}

            {activeTab === 'live-tests' && (
              currentUser?.boardAssignment === 'UP_BOARD_CLASS_10' ? (
                <UpBoardWrittenPortal
                  publicOnly={false}
                  onLogin={() => openAuthPage('login')}
                />
              ) : (
                <StudentLiveTests
                  currentUser={currentUser}
                  portalSlug={selectedExamSlug}
                  onOpenAuthModal={openAuthPage}
                  onStartLiveExam={handleStartLiveExam}
                />
              )
            )}

            {activeTab === 'study-notes' && currentUser?.boardAssignment === 'UP_BOARD_CLASS_10' && (
              <div className="mx-auto max-w-6xl">
                <div className="mb-6"><p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-600">UP Board Class 10</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Study Notes</h1><p className="mt-1 text-sm text-slate-600">Browse published subject-wise and chapter-wise PDF notes.</p></div>
                <UpBoardNotesLibrary />
              </div>
            )}

            {activeTab === 'up-board' && (
              <UpBoardWrittenPortal
                publicOnly={!currentUser}
                onLogin={openUpBoardPortal}
              />
            )}
            {activeTab === 'cbse-board' && <UpBoardWrittenPortal portal="cbse-class-10" publicOnly={!currentUser} onLogin={() => openLoginForExam('cbse-class-10')} />}
            {activeTab === 'board-exams' && <BoardExamsPage currentUser={currentUser} onAuthenticate={openBoardAuth} onOpenPortal={openBoardPortal} />}

            {(activeTab === 'admin' || activeTab === 'control-center') && (
              <AdminRoute
                currentUser={currentUser}
                onRedirectToLogin={() => {
                  openAuthPage('login');
                }}
                onUserRefreshed={(refreshedUser) => {
                  setCurrentUser(refreshedUser);
                  localStorage.setItem('examverse_user', JSON.stringify(refreshedUser));
                  localStorage.setItem('user', JSON.stringify(refreshedUser));
                  showToast(`Admin access verified: ${refreshedUser.name}`);
                }}
                onRedirectToStudent={() => {
                  if (currentUser?.targetExamId?.toLowerCase().includes('uptet')) {
                    setActiveTab('uptet');
                  } else if (currentUser) {
                    setActiveTab('dashboard');
                  } else {
                    setActiveTab('landing');
                  }
                  window.location.hash = '/dashboard';
                }}
              >
                <AdminPortal currentUser={currentUser} />
              </AdminRoute>
            )}

            {activeTab === 'landing' && (
              <LandingPage
                onOpenExamPortal={openExamPortal}
                onOpenUpBoard={openBoardExams}
                onStartPractising={() => setActiveTab('mock-tests')}
                onExplorePYQ={() => setActiveTab('pyq-papers')}
                onOpenPricing={() => {
                  if (!currentUser) {
                    showToast('Please sign in to explore exam-specific pricing plans.');
                    openAuthPage('login');
                  } else {
                    handleOpenPricing();
                  }
                }}
                onOpenAuth={openAuthPage}
              />
            )}
          </>
        )}
      </main>}

      {!boardPortal && showPublicFooter && !isAuthPage && (
        <div>
          <Footer
            onNavigate={(tab) => setActiveTab(tab)}
            onOpenExamPortal={openExamPortal}
            onOpenLegal={handleOpenLegal}
            onOpenPricing={() => handleOpenPricing()}
          />
        </div>
      )}
    </div>
  );
};

export default App;
