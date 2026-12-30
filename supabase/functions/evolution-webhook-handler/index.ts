/**
 * evolution-webhook-handler v25
 * Suporta DOIS formatos:
 * - Evolution API (Baileys): event=messages.upsert/MESSAGES_UPSERT, data.messages[].key.remoteJid
 * - Evolution Go (whatsmeow): event=Message/Connected, data.Info.Chat
 *
 * v23 (10/11/2026): eventos case-insensitive, instanceName/instanceId do Go, gravações sem .catch().
 * v24 (14/11/2026): remetente @lid é resolvido via wa_lid_phone_map antes de comparar com
 *    LIA_ALLOWED_INBOUND_PHONE (o WhatsApp entrega o número do teste como LID, sem telefone).
 *    Sem mapeamento o comportamento é o de antes.
 * v25 (16/12/2026): LID sem mapeamento não vira telefone forjado (phone_normalized=null);
 *    whatsapp_inbox recebe lead_id, e é o gatilho trg_log_whatsapp_message_received que grava
 *    whatsapp_message_received na timeline (tipo que a ficha, o resumo de reunião e a análise
 *    já leem). Não gravar outro evento aqui: a mensagem apareceria duas vezes.
 *    Caminho da Dra. Lia inalterado.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { evolutionProof } from "../_shared/evolution-webhook-auth.ts";
import { inboundPhone } from './phone.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-api-key, x-webhook-source, x-webhook-event',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const LIA_ALLOWED_INBOUND_PHONE = '5519992612348';
const LIA_SEND_INSTANCES = ['Dra. Lia', 'Danilo Henrique', 'Danilo-Henrique'];

// Nomes de evento, sempre comparados em MAIÚSCULAS.
const MSG_EVENTS = ['MESSAGES_UPSERT', 'MESSAGES.UPSERT', 'MESSAGE.RECEIVED', 'MESSAGE.SENT', 'MESSAGES_UPDATE'];
const EVOGO_MSG_EVENTS = ['MESSAGE'];                       // Go: "Message"
const CONN_EVENTS = ['CONNECTION_UPDATE', 'CONNECTION.UPDATE', 'CONNECTION', 'CONNECTED', 'LOGGEDOUT', 'PAIRSUCCESS'];

const ok200 = (data: unknown) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

/** Executa a query e engole o erro, mas de verdade (o builder não tem .catch). */
async function safe<T>(fn: () => PromiseLike<T>): Promise<void> {
  try { await fn(); } catch (_) { /* noop */ }
}

interface NormMsg {
  fromJid: string; fromMe: boolean; msgId: string;
  phone: string; isGroup: boolean; text: string;
  pushName: string; timestamp: number; msgType: string; raw: unknown;
}

function stripWaSuffix(raw: string): string {
  return raw.replace(/@(c\.us|s\.whatsapp\.net|lid)$/i, '');
}

// Parser Evolution API (Baileys)
function parseBaileys(data: Record<string, unknown>): NormMsg[] {
  const msgs = Array.isArray(data.messages) ? data.messages as Record<string,unknown>[] : [data];
  return msgs.map(msg => {
    const key     = (msg.key as Record<string,unknown>) || {};
    const fromJid = String(key.remoteJid || msg.from || '');
    const phone   = stripWaSuffix(fromJid).replace(/^\+/, '').split(':')[0];
    const mc      = (msg.message as Record<string,unknown>) || {};
    const text    = String(mc.conversation || (mc.extendedTextMessage as Record<string,unknown>)?.text || msg.text || '');
    return {
      fromJid, fromMe: !!(key.fromMe || msg.fromMe),
      msgId: String(key.id || ''),
      phone, isGroup: fromJid.includes('@g.us'),
      text, pushName: String(msg.pushName || ''),
      timestamp: Number(msg.messageTimestamp || Math.floor(Date.now() / 1000)),
      msgType: Object.keys(mc).find(k => k !== 'messageContextInfo') || 'conversation',
      raw: msg,
    };
  });
}

// Parser Evolution Go (whatsmeow)
function parseWhatsmeow(data: Record<string, unknown>): NormMsg[] {
  const info = (data.Info as Record<string,unknown>) || {};
  if (!info.Chat) return [];
  const fromJid  = String(info.Chat || '');
  const senderJid = String(info.Sender || '');
  const phone    = stripWaSuffix(info.IsFromMe ? senderJid : fromJid).replace(/^\+/, '').split(':')[0];
  const text     = String(data.Text || data.text || (data.Message as Record<string,unknown>)?.conversation || '');
  const ts       = info.Timestamp ? Math.floor(new Date(String(info.Timestamp)).getTime() / 1000) : Math.floor(Date.now() / 1000);
  return [{
    fromJid,
    fromMe: !!(info.IsFromMe),
    msgId: String(info.ID || ''),
    phone,
    isGroup: !!(info.IsGroup) || fromJid.includes('@g.us'),
    text,
    pushName: String(info.PushName || data.PushName || ''),
    timestamp: ts,
    msgType: String(info.Type || 'conversation'),
    raw: data,
  }];
}

function detectAndParse(evUpper: string, data: Record<string, unknown>): NormMsg[] {
  if (EVOGO_MSG_EVENTS.includes(evUpper) || (data.Info && typeof data.Info === 'object')) {
    return parseWhatsmeow(data);
  }
  return parseBaileys(data);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  try {
    let body: Record<string, unknown>;
    try {
      const text = await req.text();
      if (!text.trim()) return ok200({ ok: true, handled: 'empty_body' });
      body = JSON.parse(text);
      console.log(`[evo-wh auth-probe] proof=${await evolutionProof(req, body)} keys=${Object.keys(body).join(',')}`);
    } catch {
      return ok200({ ok: true, handled: 'parse_error' });
    }

    const event    = String(body.event || req.headers.get('x-webhook-event') || '');
    const evUpper  = event.toUpperCase();
    // O Evolution Go manda instanceName/instanceId; a Evolution API manda instance.
    const instance = String(
      body.instance || body.instance_name || body.instanceName || body.instanceId || '',
    );
    const data     = (body.data as Record<string, unknown>) || {};

    console.log(`[evo-wh v25] event=${event} instance=${instance}`);

    let supabase: ReturnType<typeof createClient> | null = null;
    try { supabase = createClient(SUPABASE_URL, SERVICE_KEY); } catch { }

    // CONEXÃO (Baileys: CONNECTION_UPDATE | Go: Connected/LoggedOut/PairSuccess)
    if (CONN_EVENTS.includes(evUpper)) {
      const state = String(data.state || data.connection || data.status || (evUpper === 'CONNECTED' ? 'open' : evUpper.toLowerCase()));
      console.log(`[evo-wh v25] connection ${instance}: ${state}`);
      if (supabase) {
        await safe(() => supabase!.from('system_health_logs').insert({
          function_name: 'evolution-webhook-handler',
          severity: (state === 'open' || state === 'connected') ? 'info' : 'warning',
          error_type: `whatsapp_${state}`,
          details: { instance, state, event, source: EVOGO_MSG_EVENTS.includes(evUpper) || !!data.Info ? 'evolution_go' : 'evolution_api' },
        }));
        if ((state === 'open' || state === 'connected') && instance) {
          const userObj = data.user as Record<string,unknown> | string | null;
          const jid     = typeof userObj === 'object' ? String(userObj?.id || userObj?.jid || '') : String(userObj || '');
          const phone   = jid.split(':')[0].split('@')[0];
          if (phone && phone.length > 5) {
            await safe(() => supabase!.from('team_members')
              .update({ evolution_phone: phone })
              .or(`evolution_instance_name.eq.${instance},evolution_instance_name.eq.${instance.replace('-',' ')}`));
          }
        }
      }
      return ok200({ ok: true, handled: 'connection_update', state, instance });
    }

    // MENSAGENS
    const isBaileysMsg = MSG_EVENTS.includes(evUpper);
    const isEvoGoMsg   = EVOGO_MSG_EVENTS.includes(evUpper);
    if (!isBaileysMsg && !isEvoGoMsg) return ok200({ ok: true, handled: 'ignored', event });

    const msgs = detectAndParse(evUpper, data);

    for (const msg of msgs) {
      if (msg.isGroup) continue;
      if (msg.fromMe) {
        if (supabase && msg.phone && LIA_SEND_INSTANCES.includes(instance)) {
          await safe(async () => {
            const { data: lead } = await supabase!.from('lia_attendances')
              .select('id').eq('telefone_normalized', `+${msg.phone}`).is('merged_into', null).maybeSingle();
            if (lead?.id) {
              await supabase!.from('lead_activity_log').insert({
                lead_id: lead.id, event_type: 'whatsapp_seller_message_sent',
                entity_type: 'message', entity_id: msg.msgId,
                event_data: { label: 'Mensagem enviada', instance, text: msg.text.slice(0, 300) },
                source_channel: 'evolution',
                event_timestamp: new Date(msg.timestamp * 1000).toISOString(),
              });
            }
          });
        }
        continue;
      }

      let phoneDigits = msg.phone.replace(/\D/g, '');
      let replyJid = msg.fromJid;
      const isLidSender = msg.fromJid.toLowerCase().endsWith('@lid');
      let lidResolved = !isLidSender;                 // v25
      // v24: remetente @lid -> telefone real via wa_lid_phone_map (sem mapa, segue como antes)
      if (supabase && isLidSender) {
        try {
          const { data: map } = await supabase.from('wa_lid_phone_map')
            .select('phone_digits').eq('lid_id', phoneDigits).maybeSingle();
          if (map?.phone_digits) {
            phoneDigits = String(map.phone_digits).replace(/\D/g, '');
            replyJid = `${phoneDigits}@s.whatsapp.net`;
            lidResolved = true;
          }
        } catch (_) { /* noop */ }
      }
      // v25: só prefixa 55 quando o telefone é real. LID sem mapeamento fica cru,
      // e phone_normalized vai null para não casar com lead por acidente.
      const inbound = inboundPhone(phoneDigits, lidResolved);
      const normalizedPhone = inbound.phone;

      if (normalizedPhone !== LIA_ALLOWED_INBOUND_PHONE) {
        console.log(`[evo-wh v25] inbound capturado: ${lidResolved ? normalizedPhone : 'lid:' + phoneDigits} inst=${instance}`);
        if (supabase && msg.text) {
          // v25: resolve o lead; com lead_id o gatilho do inbox grava a timeline
          let leadId: string | null = null;
          if (lidResolved) {
            try {
              const { data: lead } = await supabase.from('lia_attendances')
                .select('id').eq('telefone_normalized', `+${normalizedPhone}`)
                .is('merged_into', null).maybeSingle();
              leadId = (lead?.id as string) ?? null;
            } catch (_) { /* noop */ }
          }

          await safe(() => supabase!.from('whatsapp_inbox').insert({
            phone: normalizedPhone,
            phone_normalized: inbound.normalized,
            lead_id: leadId,
            message_text: msg.text.slice(0, 500),
            direction: 'inbound',
            instance_name: instance || null,
            wa_message_id: msg.msgId || null,
            is_group: msg.isGroup,
            sender_name: msg.pushName || null,
            remote_jid: msg.fromJid || null,
            raw_payload: { instance, event, ...msg.raw as object },
            processed_at: new Date().toISOString(),
          }));

          // A timeline é gravada pelo gatilho do whatsapp_inbox quando lead_id vem preenchido.
        }
        continue;
      }

      console.log(`[evo-wh v25] ALLOWED inbound from ${normalizedPhone} → LIA`);
      const liaPayload = {
        event: 'MESSAGES_UPSERT', instance, provider: 'evolution', timestamp: msg.timestamp,
        data: [{
          key: { remoteJid: replyJid, fromMe: false, id: msg.msgId },
          message: { conversation: msg.text },
          messageTimestamp: msg.timestamp,
          pushName: msg.pushName,
        }],
      };
      await safe(() => fetch(`${SUPABASE_URL}/functions/v1/lia-whatsapp-webhook`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(liaPayload),
      }));
    }

    return ok200({ ok: true, handled: 'messages', count: msgs.length, instance });
  } catch (err) {
    console.error('[evo-wh v25] Error:', err);
    return ok200({ ok: true, handled: 'error_suppressed', error: String(err) });
  }
});
