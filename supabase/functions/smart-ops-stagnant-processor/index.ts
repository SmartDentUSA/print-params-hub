import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { mergeTagsCrm, computeStagnationTag } from "../_shared/sellflux-field-map.ts";
import { moveDealToStage, ETAPA_TO_STAGE } from "../_shared/piperun-field-map.ts";
import { logAIUsage, extractUsage } from "../_shared/log-ai-usage.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const PROGRESSION: Record<string, string> = {
  est_etapa1: "est_etapa2",
  est_etapa2: "est_etapa3",
  est_etapa3: "est_etapa4",
  est_etapa4: "est_apresentacao",
  est_apresentacao: "est_proposta",
  est_proposta: "estagnado_final",
};

const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY");

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    const DEEPSEEK_API_KEY = Deno.env.get("DEEPSEEK_API_KEY");

    const { data: leads, error: fetchError } = await supabase
      .from("lia_attendances")
      .select("id, nome, email, telefone_normalized, lead_status, updated_at, produto_interesse, tags_crm, piperun_id, piperun_pipeline_id, piperun_status, proprietario_lead_crm, area_atuacao, especialidade, cidade, uf, impressora_modelo, tem_scanner, resina_interesse, score, temperatura_lead, ultima_etapa_comercial, software_cad, volume_mensal_pecas, principal_aplicacao, valor_oportunidade, resumo_historico_ia, cognitive_analysis, historico_resumos")
      .like("lead_status", "est%")
      .neq("lead_status", "estagnado_final")
      .order("updated_at", { ascending: true })
      .limit(500);

    if (fetchError) {
      console.error("[stagnant-processor] Fetch error:", fetchError);
      return new Response(JSON.stringify({ error: fetchError.message }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const now = Date.now();
    let advanced = 0;
    const messagesSent = 0;
    const messagesError = 0;
    let aiDecisions = 0;


    for (const lead of leads || []) {
      const updatedAt = new Date(lead.updated_at).getTime();
      const elapsed = now - updatedAt;
      if (elapsed < FIVE_DAYS_MS) continue;

      // ── VENDAS IMMUTABILITY GUARD ──
      // Se o lead tem deal aberto no Funil de Vendas (18784), NUNCA mover.
      // Toda redistribuição/estagnação em Vendas é manual.
      const pipelineId = Number((lead as Record<string, unknown>).piperun_pipeline_id ?? 0);
      const rawStatus = (lead as Record<string, unknown>).piperun_status;
      const statusNum = typeof rawStatus === "number" ? rawStatus : Number(rawStatus ?? 0);
      const statusText = String(rawStatus ?? "").toLowerCase();
      const isClosed =
        (Number.isFinite(statusNum) && statusNum !== 0) ||
        ["ganha", "perdida", "won", "lost"].includes(statusText);
      if (pipelineId === 18784 && !isClosed) {
        console.log(`[stagnant-processor] VENDAS_IMMUTABILITY skip lead ${lead.id} (deal aberto em 18784)`);
        continue;
      }

      const currentStatus = lead.lead_status;
      const nextStatus = PROGRESSION[currentStatus];
      if (!nextStatus) continue;

      // ── DeepSeek strategic decision (max 20 leads with AI per run) ──
      let aiStrategy: { vale_reativar: boolean; angulo?: string; tom?: string; cta?: string; motivo_provavel?: string } | null = null;
      if (DEEPSEEK_API_KEY && aiDecisions < 20 && lead.cognitive_analysis) {
        try {
          const diasInativo = Math.floor(elapsed / (24 * 60 * 60 * 1000));
          const estrategiaRes = await fetch("https://api.deepseek.com/chat/completions", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "deepseek-chat",
              max_tokens: 400,
              temperature: 0.4,
              messages: [
                {
                  role: "system",
                  content: `Analise o lead estagnado e retorne APENAS JSON:\n{"motivo_provavel":"string","angulo":"string — argumento principal","tom":"urgente|empatico|informativo|desafiador","cta":"string — ação específica","vale_reativar":true|false}`,
                },
                {
                  role: "user",
                  content: `Lead: ${lead.nome}\nEstágio: ${currentStatus}\nDias inativo: ${diasInativo}\nProduto: ${lead.produto_interesse || "N/I"}\nPerfil cognitivo: ${JSON.stringify(lead.cognitive_analysis || {})}\nResumo: ${lead.resumo_historico_ia || "N/I"}`,
                },
              ],
            }),
            signal: AbortSignal.timeout(12000),
          });

          if (estrategiaRes.ok) {
            const estrategiaData = await estrategiaRes.json();
            const dsUsage = extractUsage(estrategiaData);
            await logAIUsage({
              functionName: "smart-ops-stagnant-processor",
              actionLabel: "deepseek-stagnation-decision",
              model: "deepseek-chat",
              promptTokens: dsUsage.prompt_tokens,
              completionTokens: dsUsage.completion_tokens,
            });
            const rawContent = estrategiaData.choices?.[0]?.message?.content || "";
            const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
              aiStrategy = JSON.parse(jsonMatch[0]);
              aiDecisions++;
            }
          }
        } catch (e) {
          console.warn(`[stagnant-processor] DeepSeek failed for ${lead.id}:`, e);
        }

        // If DeepSeek says don't reactivate, skip this lead
        if (aiStrategy && !aiStrategy.vale_reativar) {
          console.log(`[stagnant-processor] DeepSeek: skip ${lead.nome} — ${aiStrategy.motivo_provavel}`);
          continue;
        }
      }

      // Compute stagnation tag for new stage
      const stagnationTag = computeStagnationTag(nextStatus);
      const tagsToAdd = stagnationTag ? [stagnationTag] : [];
      const newTags = mergeTagsCrm(lead.tags_crm, tagsToAdd);

      const { error: updateError } = await supabase
        .from("lia_attendances")
        .update({
          lead_status: nextStatus,
          updated_at: new Date().toISOString(),
          tags_crm: newTags,
        })
        .eq("id", lead.id);

      if (updateError) {
        console.error("[stagnant-processor] Update error for", lead.id, updateError);
        continue;
      }

      advanced++;

      // ── Push stage change to PipeRun ──
      if (PIPERUN_API_KEY && lead.piperun_id) {
        const stageMapping = ETAPA_TO_STAGE[nextStatus];
        if (stageMapping) {
          const moveResult = await moveDealToStage(
            PIPERUN_API_KEY,
            Number(lead.piperun_id),
            stageMapping.stage_id
          );
          if (moveResult.success) {
            console.log(`[stagnant-processor] ✅ PipeRun deal ${lead.piperun_id} → stage ${stageMapping.stage_id}`);
          } else {
            console.warn(`[stagnant-processor] ⚠️ PipeRun move falhou deal ${lead.piperun_id}:`, moveResult.data);
          }
        }
      }

      console.log(`[stagnant-processor] ${lead.nome}: ${currentStatus} → ${nextStatus}${stagnationTag ? ` +TAG:${stagnationTag}` : ""}`);

      // Envio de mensagem (SellFlux/ManyChat) removido em dez/2026: aqui só avança etapa e tags.
    }

    // ─── Clean-up: auto-discard leads with sem_interesse from whatsapp_inbox ───
    let discarded = 0;
    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: noInterestMsgs } = await supabase
      .from("whatsapp_inbox")
      .select("lead_id")
      .eq("intent_detected", "sem_interesse")
      .gte("created_at", sevenDaysAgo)
      .not("lead_id", "is", null);

    if (noInterestMsgs && noInterestMsgs.length > 0) {
      const leadIds = [...new Set(noInterestMsgs.map(m => m.lead_id).filter(Boolean))];
      for (const lid of leadIds) {
        // Check no positive interactions exist
        const { count } = await supabase
          .from("whatsapp_inbox")
          .select("id", { count: "exact", head: true })
          .eq("lead_id", lid)
          .in("intent_detected", ["interesse_imediato", "interesse_futuro", "pedido_info"]);

        if ((count || 0) > 0) continue;

        const { data: lead } = await supabase
          .from("lia_attendances")
          .select("id, lead_status, tags_crm")
          .eq("id", lid)
          .single();

        if (!lead || lead.lead_status === "descartado" || lead.lead_status === "fechamento") continue;

        const newTags = mergeTagsCrm(lead.tags_crm, ["A_SEM_RESPOSTA"]);
        await supabase
          .from("lia_attendances")
          .update({ lead_status: "descartado", tags_crm: newTags, updated_at: new Date().toISOString() })
          .eq("id", lid);
        discarded++;
        console.log(`[stagnant-processor] Discarded lead ${lid} (sem_interesse)`);
      }
    }

    const result = {
      success: true,
      total_in_funnel: leads?.length || 0,
      advanced,
      messages_sent: messagesSent,
      messages_error: messagesError,
      discarded_sem_interesse: discarded,
    };

    console.log("[stagnant-processor] Result:", JSON.stringify(result));
    return new Response(JSON.stringify(result), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[stagnant-processor] Error:", err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
