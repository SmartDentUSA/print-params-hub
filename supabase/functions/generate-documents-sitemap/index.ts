// @ts-nocheck
import { sameSiteSitemapUrl, xmlEscape } from "../_shared/seo-public.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    console.log('Fetching technical documents for sitemap...');

    // Buscar todos os documentos ativos com suas resinas
    const { data: documents, error } = await supabase
      .from('resin_documents')
      .select(`
        file_url,
        updated_at,
        resins!inner(id)
      `)
      .eq('active', true)
      .order('updated_at', { ascending: false });

    if (error) {
      console.error('Error fetching documents:', error);
      throw error;
    }

    const seen = new Set<string>();
    const now = new Date().toISOString().split('T')[0];

    let sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
`;

    // Adicionar cada documento ao sitemap
    if (documents && documents.length > 0) {
      for (const doc of documents) {
        const lastmod = doc.updated_at
          ? new Date(doc.updated_at).toISOString().split('T')[0]
          : now;

        const documentUrl = sameSiteSitemapUrl(doc.file_url);
        if (!documentUrl || seen.has(documentUrl)) continue;
        seen.add(documentUrl);

        sitemap += `
  <url>
    <loc>${xmlEscape(documentUrl)}</loc>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
    <lastmod>${lastmod}</lastmod>
  </url>
`;
      }
    }

    sitemap += `
</urlset>`;

    console.log(`Generated documents sitemap with ${seen.size} local PDFs`);

    return new Response(sitemap, {
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/xml',
        'Cache-Control': 'public, max-age=86400', // Cache 24h
      },
    });
  } catch (error) {
    console.error('Error generating documents sitemap:', error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});

