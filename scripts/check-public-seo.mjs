import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repairArticleJsonLd, hasArticleTranslation, localizeArticle } from '../supabase/functions/_shared/article-language.ts';
import { convertPlainUrlsToLinks } from '../supabase/functions/_shared/article-format.ts';
import { decodePublicSlug, isPublicSlug, legacySeoResinSlug, seoResinSlug, sameSiteSitemapUrl, uniqueSitemapXml } from '../supabase/functions/_shared/seo-public.ts';

test('CARES URI is decoded once without changing path structure', () => {
  assert.equal(decodePublicSlug('cares%C2%AE-p40'), 'cares®-p40');
  for (const slug of ['broken%', 'a%2fb', 'a%5cb', 'a%3fb', 'a%23b', 'a%00b']) assert.equal(decodePublicSlug(slug), slug);
  assert.equal(decodePublicSlug('%25C2%25AE'), '%C2%AE');
  assert.equal(seoResinSlug('Smart Dent - Resina Padrão®'), 'smart-dent-resina-padrao');
  assert.equal(legacySeoResinSlug('Smart Print Model Salmão'), 'smart-print-model-salmo');
  assert.equal(isPublicSlug('photon/w3d'), false);
  assert.equal(isPublicSlug('photon%2Fw3d'), false);
  assert.equal(isPublicSlug('cares®-p40'), true);
});

test('sitemap scope, UTF-8 encoding, uniqueness and correct entity escaping', () => {
  const a = 'https://www.smartdent.com.br/straumann/cares®-p40';
  const b = 'https://www.smartdent.com.br/straumann/cares%C2%AE-p40';
  const original = `<urlset><url><loc>${a}</loc><lastmod>2026-12-10</lastmod></url><url><loc>${b}</loc></url><url><loc>https://files.example.com/spec.pdf</loc></url><url><loc>https://www.smartdent.com.br/search?a=b&amp;c=d</loc></url></urlset>`;
  assert.equal(uniqueSitemapXml(original), `<urlset><url><loc>${b}</loc><lastmod>2026-12-10</lastmod></url><url><loc>https://www.smartdent.com.br/search?a=b&amp;c=d</loc></url></urlset>`);
  assert.equal(sameSiteSitemapUrl('https://www.smartdent.com.br#fragment'), null);
  assert.equal(sameSiteSitemapUrl('https://www.smartdent.com.br.evil.example/doc.pdf'), null);
});

test('schema repair keeps visible article, valid blocks and unrelated scripts unchanged', () => {
  const good = '<script type="application/ld+json">{"@context":"https://schema.org","name":"Coroa"}</script>';
  const broken = '<script data-test="1 > 0" TYPE=application/ld+json>{"@context":"<a href="https://schema.org">https://schema.org</a>"}</script>';
  const invalid = "<script id='test' type='application/ld+json'>{broken}</script >";
  const other = "<script data-type='application/ld+json'>window.app=true;</script>";
  const body = '<p>Texto técnico.</p>';
  const repaired = repairArticleJsonLd(body + good + broken + invalid + other);
  assert.equal(repaired, body + good + '<script data-test="1 > 0" TYPE=application/ld+json>{"@context":"https://schema.org"}</script>' + other);
  assert.equal(repairArticleJsonLd(repaired), repaired);
});

test('auto-linking never changes scripts, embedded attributes, linked text or code', () => {
  const s = '<script type="application/ld+json">{"@context": "https://schema.org"}</script>';
  const a = "<a href='https://example.org'>https://example.org</a>";
  const p = "<pre>https://example.org</pre><!-- https://example.org -->";
  assert.equal(convertPlainUrlsToLinks(s + a + p), s + a + p);
  assert.match(convertPlainUrlsToLinks('<p>Veja https://example.org/.</p>'), /href="https:\/\/example\.org\/".*<\/a>\.<\/p>$/);
});

test('missing or whitespace-only translations keep Portuguese canonical selection', () => {
  const row = { content_html: '<p>Português</p>', title_en: 'English', content_html_en: '  ', title_es: 'Español', content_html_es: '<p>Traducción</p>' };
  assert.equal(hasArticleTranslation(row, 'en'), false);
  assert.equal(localizeArticle(row, 'en').path, '/base-conhecimento');
  assert.equal(localizeArticle(row, 'es').path, '/es/base-conocimiento');
});

import { renderKnowledgeLocaleSitemap } from '../supabase/functions/_shared/knowledge-locale-xml.ts';
test('locale sitemap lists translated articles only, with reciprocal alternates and no fallback homepage', () => {
  const row = (slug) => ({ slug, updated_at: '2026-12-10', knowledge_categories: { letter: 'F' } });
  const en = [row('both'), row('only-en'), row('both')];
  const es = [row('both'), row('only-es')];
  const english = renderKnowledgeLocaleSitemap('en', en, es);
  const spanish = renderKnowledgeLocaleSitemap('es', en, es);
  assert.equal((english.match(/<loc>/g) || []).length, 2);
  assert.match(english, /hreflang="es-ES" href="[^"]+\/es\/base-conocimiento\/f\/both"/);
  assert.doesNotMatch(english, /hreflang="es-ES" href="[^"]+\/f\/only-en"/);
  assert.doesNotMatch(english, /only-es|knowledge-base<\/loc>/);
  assert.match(spanish, /hreflang="en-US" href="[^"]+\/en\/knowledge-base\/f\/both"/);
});
