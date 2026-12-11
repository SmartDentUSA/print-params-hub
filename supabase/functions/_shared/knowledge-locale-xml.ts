import { PUBLIC_SITE, xmlEscape } from './seo-public.ts';

const locales = {
  pt: { hreflang: 'pt-BR', path: '/base-conhecimento' },
  en: { hreflang: 'en-US', path: '/en/knowledge-base' },
  es: { hreflang: 'es-ES', path: '/es/base-conocimiento' },
} as const;

export type Language = 'en' | 'es';
export type Row = { slug: string; updated_at: string | null; knowledge_categories: { letter: string } };
function articlePath(row: Row) {
  return `/${encodeURIComponent(row.knowledge_categories.letter.toLowerCase())}/${encodeURIComponent(row.slug)}`;
}

export function renderKnowledgeLocaleSitemap(language: Language, en: Row[], es: Row[]): string {
  const paths = (rows: Row[]) => new Set(rows.map(articlePath));
  const available = { en: paths(en), es: paths(es) };
  const entry = (path: string, lastmod?: string | null) => {
    const href = (l: keyof typeof locales) => xmlEscape(PUBLIC_SITE + locales[l].path + path);
    const alternate = (code: string, target: string) =>
      `<xhtml:link rel="alternate" hreflang="${code}" href="${target}" />`;
    const alternates = [alternate('pt-BR', href('pt'))];
    for (const l of ['en', 'es'] as const) {
      if (available[l].has(path)) alternates.push(alternate(locales[l].hreflang, href(l)));
    }
    alternates.push(alternate('x-default', href('pt')));
    const stamp = lastmod ? new Date(lastmod) : null;
    return `<url><loc>${href(language)}</loc>${stamp && Number.isFinite(stamp.getTime()) ? `<lastmod>${stamp.toISOString()}</lastmod>` : ''}${alternates.join('')}</url>`;
  };
  const targets = language === 'en' ? en : es;
  const distinct = new Map<string, Row>();
  for (const row of targets) if (!distinct.has(articlePath(row))) distinct.set(articlePath(row), row);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${[...distinct].map(([path, row]) => entry(path, row.updated_at)).join('\n')}\n</urlset>`;
}

