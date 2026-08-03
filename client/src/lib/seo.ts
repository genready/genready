import { BASE_URL } from '@shared/pageMeta';

export function setCanonical(path: string) {
  const url = `${BASE_URL}${path}`;
  let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', url);
}

export function setMetaTag(name: string, content: string, attr: string = 'name') {
  let el = document.querySelector(`meta[${attr}="${name}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function setPageSEO(opts: {
  title: string;
  description: string;
  path: string;
  ogType?: string;
}) {
  document.title = opts.title;
  setCanonical(opts.path);
  setMetaTag('description', opts.description);
  setMetaTag('og:title', opts.title, 'property');
  setMetaTag('og:description', opts.description, 'property');
  setMetaTag('og:url', `${BASE_URL}${opts.path}`, 'property');
  if (opts.ogType) setMetaTag('og:type', opts.ogType, 'property');
  setMetaTag('twitter:title', opts.title);
  setMetaTag('twitter:description', opts.description);
}
