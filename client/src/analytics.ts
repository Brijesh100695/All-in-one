type AnalyticsEvent =
  | 'login_success'
  | 'registration_complete'
  | 'exam_portal_view'
  | 'free_mock_test_start'
  | 'mock_test_complete'
  | 'plan_view'
  | 'premium_purchase_success';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const measurementId = (import.meta as any).env?.VITE_GA_MEASUREMENT_ID?.trim();
let initialized = false;
let lastPagePath = '';

export const analyticsEnabled = Boolean(measurementId);

export function initializeAnalytics(): void {
  if (!measurementId || initialized || typeof document === 'undefined') return;
  initialized = true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = (...args: unknown[]) => { window.dataLayer?.push(args); };
  window.gtag('js', new Date());
  window.gtag('config', measurementId, { send_page_view: false });

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
}

export function trackPageView(path: string): void {
  if (!measurementId || path === lastPagePath) return;
  lastPagePath = path;
  initializeAnalytics();
  window.gtag?.('event', 'page_view', { page_path: path, page_location: window.location.origin + path });
}

export function trackEvent(event: AnalyticsEvent, params: Record<string, string | number | boolean> = {}): void {
  if (!measurementId) return;
  initializeAnalytics();
  window.gtag?.('event', event, params);
}
