export type ArticleLanguage = 'pt' | 'en' | 'es';

// Match only the type attribute, not data-type. Both quoted and bare values are valid HTML.
const JSON_LD_SCRIPT = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi;
const JSON_LD_TYPE = /(?:^|\s)type\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json(?=\s|$))/i;

/** Preserve valid JSON-LD; repair only the known URL auto-link pattern or suppress the invalid block. */
export function repairArticleJsonLd(html: string): string {
  return html.replace(JSON_LD_SCRIPT, (whole, attrs: string, json: string) => {
    // Consume complete attributes so a type-like phrase inside another attribute isn't mistaken for type.
    const attributes = attrs.match(/[^\s=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s]+))?/g) || [];
    if (!attributes.some((attribute) => JSON_LD_TYPE.test(attribute))) return whole;
    try { JSON.parse(json); return whole; } catch { /* Try only the known auto-link corruption. */ }
    const repaired = json.replace(/<a\s[^>]*>(https?:\/\/[^<]+)<\/a>/gi, '$1');
    try {
      const value = JSON.parse(repaired);
      if (!value || typeof value !== 'object') return '';
      return `<script${attrs}>${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`;
    } catch { return ''; }
  });
}

export function hasArticleTranslation(article: Partial<Record<'title_en' | 'title_es' | 'content_html_en' | 'content_html_es', string | null>>, language: ArticleLanguage): boolean {
  return language === 'pt' || Boolean(article[`title_${language}`]?.trim() && article[`content_html_${language}`]?.trim());
}

export function localizeArticle(article: any, requested: ArticleLanguage) {
  const language = hasArticleTranslation(article, requested) ? requested : 'pt';
  const path = language === 'en' ? '/en/knowledge-base' : language === 'es' ? '/es/base-conocimiento' : '/base-conhecimento';
  const locale = language === 'en' ? 'en-US' : language === 'es' ? 'es-ES' : 'pt-BR';
  if (language === 'pt') return { content: { ...article, content_html: repairArticleJsonLd(article.content_html || '') }, language, path, locale };
  const html = repairArticleJsonLd(article[`content_html_${language}`]);
  const excerpt = article[`excerpt_${language}`] || html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
  return { language, path, locale, content: { ...article,
    title: article[`title_${language}`], content_html: html, excerpt,
    meta_description: excerpt, faqs: article[`faqs_${language}`] || [],
    ai_context: article[`ai_context_${language}`] || null,
  } };
}
