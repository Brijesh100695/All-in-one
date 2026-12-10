export const SITE_URL = 'https://all-in-one-git-main-brijesh17.vercel.app';
const BRAND_NAME = 'All in One CBT Station';
const BRAND_LOGO = `${SITE_URL}/logo.jpg`;

const setMeta = (selector: string, attribute: 'name' | 'property', value: string, content: string) => {
  let node = document.head.querySelector<HTMLMetaElement>(selector);
  if (!node) {
    node = document.createElement('meta');
    node.setAttribute(attribute, value);
    document.head.appendChild(node);
  }
  node.content = content;
};

export function updateSpaSeo(input: { title: string; description: string; path?: string; noindex?: boolean }): void {
  if (typeof document === 'undefined') return;
  const rawPath = input.path || window.location.pathname || '/';
  const path = rawPath.startsWith('/') ? rawPath.split(/[?#]/)[0] || '/' : `/${rawPath.split(/[?#]/)[0]}`;
  document.title = input.title;
  setMeta('meta[name="description"]', 'name', 'description', input.description);
  setMeta('meta[name="robots"]', 'name', 'robots', input.noindex ? 'noindex,nofollow' : 'index,follow');
  setMeta('meta[property="og:title"]', 'property', 'og:title', input.title);
  setMeta('meta[property="og:description"]', 'property', 'og:description', input.description);
  setMeta('meta[property="og:url"]', 'property', 'og:url', `${SITE_URL}${path}`);
  setMeta('meta[property="og:site_name"]', 'property', 'og:site_name', BRAND_NAME);
  setMeta('meta[property="og:image"]', 'property', 'og:image', BRAND_LOGO);
  setMeta('meta[property="og:image:alt"]', 'property', 'og:image:alt', `${BRAND_NAME} logo`);
  setMeta('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary');
  setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', input.title);
  setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', input.description);
  setMeta('meta[name="twitter:image"]', 'name', 'twitter:image', BRAND_LOGO);
  setMeta('meta[name="twitter:image:alt"]', 'name', 'twitter:image:alt', `${BRAND_NAME} logo`);

  let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = `${SITE_URL}${path}`;
}
