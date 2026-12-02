const SITE_URL = 'https://all-in-one-git-main-brijesh17.vercel.app';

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
  const path = input.path || window.location.pathname || '/';
  document.title = input.title;
  setMeta('meta[name="description"]', 'name', 'description', input.description);
  setMeta('meta[name="robots"]', 'name', 'robots', input.noindex ? 'noindex,nofollow' : 'index,follow');
  setMeta('meta[property="og:title"]', 'property', 'og:title', input.title);
  setMeta('meta[property="og:description"]', 'property', 'og:description', input.description);
  setMeta('meta[property="og:url"]', 'property', 'og:url', `${SITE_URL}${path}`);

  let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = `${SITE_URL}${path}`;
}
