// wa-seller-link — endereço aberto pelo botão "Falar com <vendedor>" dos disparos do CRM no WhatsApp oficial.
// Registra na timeline do lead que ele abriu o WhatsApp do vendedor e redireciona para o wa.me já gravado no
// clique (wa_button_reply_log.link). Público por natureza (o lead não tem login): só aceita o código do próprio
// clique, só redireciona para wa.me e não devolve nenhum dado.
import { createClient } from 'npm:@supabase/supabase-js@2';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FALLBACK = 'https://www.smartdent.com.br/';

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
  const code = new URL(req.url).searchParams.get('c') ?? '';
  if (!UUID_RE.test(code)) return Response.redirect(FALLBACK, 302);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: click } = await db.from('wa_button_reply_log')
    .select('id, link, lead_id, campaign_id, button_key, button_label, rule_id').eq('id', code).eq('button_key', 'crm_seller').maybeSingle();
  const link = String(click?.link ?? '');
  if (!click || !/^https:\/\/wa\.me\/\d{12,15}\?text=/.test(link)) return Response.redirect(FALLBACK, 302);
  if (req.method === 'GET' && click.lead_id) {
    const { data: rule } = await db.from('wa_button_reply_rules').select('crm').eq('id', click.rule_id).maybeSingle();
    // Uma abertura registrada por clique: abrir o mesmo botão de novo não repete o registro.
    const { error } = await db.from('lead_activity_log').insert({
      lead_id: click.lead_id, event_type: 'whatsapp_crm_disparo_abriu_vendedor', event_timestamp: new Date().toISOString(),
      source_channel: 'whatsapp', dedupe_hash: `crmwa:open:${click.id}`,
      event_data: { vendedor: (rule?.crm as { seller_name?: string } | null)?.seller_name ?? null, campaign_id: click.campaign_id, acao: 'Abriu o WhatsApp do vendedor' },
    });
    if (error && String(error.code) !== '23505') console.error('[wa-seller-link] timeline', error.message);
  }
  return Response.redirect(link, 302);
});
