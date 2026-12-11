import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.0';
import { renderKnowledgeLocaleSitemap, type Language, type Row } from './knowledge-locale-xml.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

export function serveKnowledgeLocaleSitemap(language: Language) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (!['GET', 'HEAD'].includes(req.method)) return new Response(null, { status: 405, headers: { ...cors, Allow: 'GET, HEAD' } });
    try {
      const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!);
      async function readLocale(l: Language) {
        const rows: Row[] = [];
        for (let offset = 0;; offset += 500) {
          // Exclude null, empty and whitespace-only rows at the data source; no article bodies sent.
          const { data, error } = await supabase.from('knowledge_contents')
            .select('slug, updated_at, knowledge_categories!inner(letter)')
            .eq('active', true)
            .filter(`title_${l}`, 'match', '[^[:space:]]')
            .filter(`content_html_${l}`, 'match', '[^[:space:]]')
            .order('id').range(offset, offset + 499);
          if (error) throw error;
          rows.push(...data as unknown as Row[]);
          if (data.length < 500) return rows;
        }
      }
      const [en, es] = await Promise.all([readLocale('en'), readLocale('es')]);
      return new Response(req.method === 'HEAD' ? null : renderKnowledgeLocaleSitemap(language, en, es), {
        headers: { ...cors, 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
      });
    } catch (error) {
      console.error('Knowledge sitemap unavailable', error);
      return new Response('Sitemap temporarily unavailable', { status: 503, headers: { ...cors, 'Cache-Control': 'no-store', 'Retry-After': '60' } });
    }
  });
}
