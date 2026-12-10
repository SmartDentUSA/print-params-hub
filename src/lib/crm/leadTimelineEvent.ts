/** Como os eventos do CRM, das reuniões e do WhatsApp aparecem na linha do tempo do lead (apresentação apenas). */
export type LeadTimelineEntry = { title: string; desc: string; tags: string[]; detail: Record<string, string> };
type Ev = { event_type?: string | null; entity_name?: string | null; source_channel?: string | null; event_data?: Record<string, any> | null };

const KIND: Record<string, string> = { ligacao: "Ligação", reuniao: "Reunião", follow_up: "Follow-up", tarefa: "Tarefa" };
const PROPOSAL_STATUS: Record<string, string> = { emitida: "Emitida", enviada: "Enviada ao cliente", assinada: "Assinada", cancelada: "Cancelada" };
const text = (v: unknown, max = 4000) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : "");
const when = (v: unknown) => { const d = v ? new Date(String(v)) : null; return d && !isNaN(d.getTime()) ? d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : ""; };
const brl = (v: unknown) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => text(x, 300)).filter(Boolean).join(" · ") : "");

/** Eventos do CRM nativo usam o negócio como entidade: vários do mesmo tipo são acontecimentos distintos e não podem ser fundidos. */
export const isCrmTouch = (ev: Ev) => {
  const t = ev.event_type || "";
  return ev.source_channel === "crm_nativo" || ev.source_channel === "crm_agente" || t.startsWith("crm_") && ev.source_channel !== "crm" || t.startsWith("reuniao_") || t.startsWith("whatsapp_");
};

export function crmTimelineEntry(ev: Ev): LeadTimelineEntry | null {
  const d = ev.event_data ?? {};
  const t = ev.event_type || "";
  const base: Record<string, string> = {};
  if (text(d.by)) base["Responsável"] = text(d.by);
  else if (text(d.seller_name)) base["Vendedor"] = text(d.seller_name);
  if (d.deal_id) base["Negócio"] = `#${d.deal_id}`;
  const out = (title: string, desc = "", tags: string[] = ["CRM"], extra: Record<string, string> = {}): LeadTimelineEntry =>
    ({ title, desc: desc.slice(0, 220), tags, detail: { ...base, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v)) } });
  const kind = KIND[String(d.kind)] ?? "Atividade";
  const preview = text(d.preview_texto);

  switch (t) {
    case "crm_note_added": {
      const body = text(d.transcricao) || text(d.note);
      return out(d.voice ? "🎙️ Nota por voz" : "🗒️ Nota adicionada", body, ["CRM", "Nota"], { [d.voice ? "Transcrição" : "Nota"]: body });
    }
    case "crm_activity_created": return out(`🗓️ ${kind} ${d.done ? "registrada" : "agendada"}`, text(d.title), ["CRM"], { Atividade: text(d.title), Prazo: when(d.due_at) });
    case "crm_activity_done": return out(`✅ ${kind} concluída`, text(d.title), ["CRM"], { Atividade: text(d.title) });
    case "crm_stage_moved": return out("↔️ Etapa alterada", `${d.from ?? "—"} → ${d.to ?? "—"}`);
    case "crm_pipeline_moved": return out("🔀 Funil alterado", `${d.from_pipeline ?? "—"} → ${d.to_pipeline ?? "—"} · etapa ${d.to ?? "—"}`);
    case "crm_owner_changed": return out("👤 Responsável alterado", `${d.from ?? "—"} → ${d.to ?? "—"}`);
    case "crm_whatsapp_call_requested": return out(d.permission_request ? "Autorização de ligação solicitada pelo WhatsApp" : "Ligação solicitada pelo WhatsApp", text(d.seller_name), ["CRM", "WhatsApp"]);
    case "crm_deal_closed_manual": return out(d.outcome === "won" ? "🏆 Negócio marcado como ganho" : "✗ Negócio marcado como perdido", [text(d.reason), text(d.comment)].filter(Boolean).join(" · "));
    case "crm_proposal_created": return out(`📄 Proposta ${d.number ?? ""} gerada`, d.total != null ? brl(d.total) : "", ["CRM", "Proposta"], { Itens: d.items != null ? String(d.items) : "" });
    case "crm_proposal_status": return out(`📄 Proposta ${d.number ?? ""}: ${PROPOSAL_STATUS[String(d.status)] ?? d.status ?? ""}`, "", ["CRM", "Proposta"]);
    case "crm_contact_updated": return out("✏️ Dados do contato atualizados", "", ["CRM"], { Campos: list(d.fields) });
    case "crm_contract_entity_set": return out(`📑 Contrato com dados de ${d.entity === "pj" ? "pessoa jurídica" : "pessoa física"}`);
    case "crm_etapa_movida_reuniao": return out("↔️ Etapa alterada pela reunião agendada", text(ev.entity_name), ["Reunião"]);
    case "crm_meeting_scheduled":
    case "reuniao_agendada": {
      const start = when(d.scheduled_start ?? d.start_at);
      return out("📅 Reunião agendada", [text(d.title) || text(ev.entity_name), start].filter(Boolean).join(" · "), ["Reunião"], { Data: start, Link: text(d.meet_url ?? d.meeting_url, 200) });
    }
    case "reuniao_briefing": {
      const b = d.briefing ?? {};
      return out("🧭 Briefing pré-reunião", text(b.resumo_executivo) || (d.status === "generating" ? "Sendo preparado…" : text(d.title)), ["Reunião"], { Resumo: text(b.resumo_executivo), Perfil: text(b.perfil), Produto: text(d.product, 200) });
    }
    case "reuniao_analisada": {
      const a = d.analysis ?? {};
      return out("📝 Reunião realizada — relatório (transcrição em Agendamentos)", text(a.resumo) || text(d.title), ["Reunião"], {
        Resumo: text(a.resumo), Dores: list(a.dores), "Objeções": list(a.objecoes), "Próximos passos": list(a.proximos_passos), Documento: text(d.doc_url, 300),
      });
    }
    case "whatsapp_audio": {
      const sent = d.direction === "outbound";
      const tr = text(d.transcricao);
      return out(`🎧 Áudio ${sent ? "enviado" : "recebido"} pelo WhatsApp`, tr || "Transcrição indisponível", ["WhatsApp"], { "Transcrição": tr, [sent ? "Enviado por" : "De"]: text(d.sender_name, 120) });
    }
    case "whatsapp_imagem": return out(`🖼️ Imagem ${d.direction === "outbound" ? "enviada" : "recebida"} pelo WhatsApp`, text(d.transcricao), ["WhatsApp"], { "Descrição": text(d.transcricao) });
    case "whatsapp_media_transcribed": return out(d.media_type === "image" ? "🖼️ Imagem lida pelo agente" : "🎧 Áudio transcrito pelo agente", preview, ["WhatsApp", "Agente"], { "Transcrição": preview, Agente: text(d.agent, 120) });
    case "whatsapp_agent_reply": return out("🤖 Resposta do agente no WhatsApp", preview, ["WhatsApp", "Agente"], { Mensagem: preview, Agente: text(d.agent, 120) });
    case "whatsapp_message_received": return out("💬 Mensagem recebida no WhatsApp", preview, ["WhatsApp"], { Mensagem: preview });
    default: return null;
  }
}
