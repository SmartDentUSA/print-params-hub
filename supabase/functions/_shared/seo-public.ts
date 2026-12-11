export const PUBLIC_SITE = 'https://www.smartdent.com.br';

// PostgREST matches the stored slug, not its URI encoding. Decode once,
// per segment; don't turn a path separator or a query delimiter into slug data.
export function decodePublicSlug(segment: string): string {
  try {
    const decoded = decodeURIComponent(segment);
    return /[\u0000-\u001f\u007f/\\?#]/u.test(decoded) ? segment : decoded;
  } catch { return segment; }
}

export function seoResinSlug(text: string): string {
  return text.toLowerCase().trim().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

/** Legacy sitemap removed diacritics rather than folding them. Keep good inbound links. */
export function legacySeoResinSlug(text: string): string {
  return text.toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]/g, '');
}

export function isPublicSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 &&
    !/[\u0000-\u001f\u007f/\\?#]/u.test(value) && !/^\.{1,2}$/.test(value) &&
    !/%(?:2f|5c|3f|23)/i.test(value);
}

export function xmlEscape(value: string): string {
  return value.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

export function sameSiteSitemapUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.origin !== PUBLIC_SITE || url.username || url.password || url.hash) return null;
    return url.href;
  } catch { return null; }
}

export function uniqueSitemapXml(xml: string): string {
  const seen = new Set<string>();
  return xml.replace(/<url>\s*<loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g, (_entry, encoded: string, rest: string) => {
    const decoded = encoded.replace(/&(amp|lt|gt|quot|apos);/g, (_: string, name: string) =>
      ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name] || _);
    const url = sameSiteSitemapUrl(decoded);
    if (!url || seen.has(url)) return '';
    seen.add(url);
    return `<url><loc>${xmlEscape(url)}</loc>${rest}</url>`;
  });
}
