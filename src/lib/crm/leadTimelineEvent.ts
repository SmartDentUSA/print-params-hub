/** Como os eventos do CRM, das reuniões e do WhatsApp aparecem na linha do tempo do lead (apresentação apenas). */
export type LeadTimelineEntry = { title: string; desc: string; tags: string[]; detail: Record<string, string> };
type Ev = { event_type?: string | null; entity_name?: string | null; source_channel?: string | null; event_data?: Record<string, any> | null };

const KIND: Record<string, string> = { ligacao: "Ligação", reuniao: "Reunião", follow_up: "Follow-up", tarefa: "Tarefa" };
const EQUIPMENT_LABEL: Record<string, string> = {
  scanner_intraoral: "Scanner intraoral", scanner_bancada: "Scanner de bancada", impressora_3d: "Impressora 3D",
  pos_cura: "Pós-impressão", notebook: "Notebook", fresadora: "Fresadora", software_cad: "Software CAD",
};
const PROPOSAL_STATUS: Record<string, string> = { emitida: "Emitida", enviada: "Enviada ao cliente", visualizada: "Aberta pelo cliente", assinada: "Aceita pelo cliente", alteracao_solicitada: "Alteração solicitada", recusada: "Recusada pelo cliente", cancelada: "Cancelada" };
const text = (v: unknown, max = 4000) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : "");
const when = (v: unknown) => { const d = v ? new Date(String(v)) : null; return d && !isNaN(d.getTime()) ? d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : ""; };
const brl = (v: unknown) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => text(x, 300)).filter(Boolean).join(" · ") : "");

/** Eventos do CRM nativo usam o negócio como entidade: vários do mesmo tipo são acontecimentos distintos e não podem ser fundidos. */
export const isCrmTouch = (ev: Ev) => {
  const t = ev.event_type || "";
  return ev.source_channel === "crm_nativo" || ev.source_channel === "crm_agente" || t === "serial_registrado" || t.startsWith("crm_") && ev.source_channel !== "crm" || t.startsWith("reuniao_") || t.startsWith("whatsapp_") || t.startsWith("sentinela_");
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
    case "crm_ri_analysis": {
      // Motor atual grava a classificação (com "incompleta" quando faltou informação); eventos antigos só têm o score.
      const cls = ({ quente: "cliente quente", morno: "cliente morno", frio: "cliente frio", incompleta: "qualificação incompleta" } as Record<string, string>)[text(d.classificacao)] ?? `score do cliente ${d.lead_score ?? "—"}`;
      return out(`🧠 Revenue Intelligence — ${cls}`, text(d.resumo) || text(d.title), ["CRM", "Reunião"], { Reunião: text(d.title), Qualificação: d.lead_score != null ? String(d.lead_score) : "", "Informação conhecida": d.cobertura != null ? `${d.cobertura}%` : "", "Nota do vendedor": d.seller_score != null ? String(d.seller_score) : "", "Próximo passo": text(d.proximo_passo), Versão: d.versao != null ? String(d.versao) : "" });
    }
    case "serial_registrado": {
      const serial = text(d.serial ?? d.serial_number, 120);
      const model = text(d.modelo ?? d.model, 300);
      const rawCategory = text(d.categoria ?? d.equipment_type, 120);
      const category = EQUIPMENT_LABEL[rawCategory] ?? (rawCategory || "Equipamento");
      return out(`🔢 Nº de série registrado — ${category}`, [model, serial ? `S/N ${serial}` : ""].filter(Boolean).join(" · "), ["Equipamento"], {
        "Nº de série": serial, Equipamento: category, Modelo: model, "Nota fiscal": text(d.nfe_number, 80),
      });
    }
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
    case "crm_proposal_updated": return out(`📄 Proposta ${d.number ?? ""} atualizada`, d.total != null ? brl(d.total) : "", ["CRM", "Proposta"], { Itens: list(d.item_lines), Link: text(d.link, 300) });
    case "crm_proposal_created": return out(`📄 Proposta ${d.number ?? ""} criada`, d.total != null ? brl(d.total) : "", ["CRM", "Proposta"], { Itens: list(d.item_lines) || (d.items != null ? String(d.items) : ""), Link: text(d.link, 300) });
    case "crm_proposal": {
      // Proposta criada no CRM, com os itens, no mesmo evento das propostas do PipeRun (as do PipeRun seguem na apresentação de sempre).
      if (d.fonte !== "crm_nativo") return null;
      const items = (Array.isArray(d.items) ? d.items : []).map((i: any) => `${i.qtd ?? i.quantity ?? 1} × ${text(i.nome ?? i.name, 200)} — ${brl(i.total ?? 0)}`);
      return out(`📄 ${text(ev.entity_name, 60) || "Proposta"} — itens`, [d.valor != null ? brl(d.valor) : "", `${items.length} ${items.length === 1 ? "item" : "itens"}`].filter(Boolean).join(" · "), ["CRM", "Proposta"], {
        Valor: d.valor != null ? brl(d.valor) : "", Itens: items.join(" · ").slice(0, 4000), Frete: d.valor_frete ? brl(d.valor_frete) : "", Pagamento: text(d.pagamento, 200),
        Parcelas: d.parcelas ? String(d.parcelas) : "", Funil: text(d.funil, 120), Etapa: text(d.etapa, 120), Link: text(d.link, 300),
      });
    }
    case "crm_proposal_opened": return out(`👀 Cliente abriu a proposta ${d.number ?? ""}`, d.total != null ? brl(d.total) : "", ["CRM", "Proposta"]);
    case "crm_proposal_accepted": return out(`✅ Cliente aceitou a proposta ${d.number ?? ""}`, [d.total != null ? brl(d.total) : "", text(d.accepted_name, 160)].filter(Boolean).join(" · "), ["CRM", "Proposta"], { "Aceita por": text(d.accepted_name, 160), IP: text(d.ip, 80), "Código do aceite": text(d.text_hash, 80) });
    case "crm_proposal_change_requested": return out(`✏️ Cliente pediu alteração na proposta ${d.number ?? ""}`, text(d.note), ["CRM", "Proposta"], { Pedido: text(d.note) });
    case "crm_proposal_refused": return out(`✗ Cliente recusou a proposta ${d.number ?? ""}`, text(d.note), ["CRM", "Proposta"], { Motivo: text(d.note) });
    case "crm_proposal_status": return out(`📄 Proposta ${d.number ?? ""}: ${PROPOSAL_STATUS[String(d.status)] ?? d.status ?? ""}`, "", ["CRM", "Proposta"]);
    case "crm_contact_updated": return out("✏️ Dados do contato atualizados", "", ["CRM"], { Campos: list(d.fields) });
    case "crm_contract_entity_set": return out(`📑 Contrato com dados de ${d.entity === "pj" ? "pessoa jurídica" : "pessoa física"}`);
    case "crm_etapa_movida_reuniao": return out("↔️ Etapa alterada pela reunião agendada", text(ev.entity_name), ["Reunião"]);
    case "reuniao_cancelada": return out("🚫 Reunião cancelada na agenda", [text(d.title) || text(ev.entity_name), when(d.scheduled_start)].filter(Boolean).join(" · "), ["Reunião"], { "Data prevista": when(d.scheduled_start), Origem: text(d.origem, 80), Vendedor: text(d.seller_name, 120) });
    case "reuniao_reagendada": return out("🔁 Reunião remarcada na agenda", [text(d.title) || text(ev.entity_name), when(d.para)].filter(Boolean).join(" · "), ["Reunião"], { De: when(d.de), Para: when(d.para), Origem: text(d.origem, 80), Vendedor: text(d.seller_name, 120) });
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
    case "sentinela_interacao_monitorada": {
      const kind = ({ audio: "Áudio", image: "Imagem", video: "Vídeo", document: "Arquivo", sticker: "Figurinha" } as Record<string, string>)[String(d.media_type)] ?? "";
      const tr = text(d.transcricao);
      const body = text(d.mensagem) || tr || (kind ? `${kind} enviado no grupo` : "");
      return out("🛰️ Sentinela – interação monitorada", body, ["WhatsApp", "Sentinela"], {
        Fonte: text(d.fonte, 120), Grupo: text(d.grupo, 200), Mensagem: text(d.mensagem), "Transcrição": tr, "Mídia": kind,
        Produtos: list(d.produtos), "Objeções": list(d.objecoes), "Intenção": text(d.intencao, 120), Concorrentes: list(d.concorrentes),
        "Arquivo no Drive": text(d.drive_link, 300), "Documento do dia": text(d.drive_doc_link, 300),
      });
    }
    case "whatsapp_imagem": return out(`🖼️ Imagem ${d.direction === "outbound" ? "enviada" : "recebida"} pelo WhatsApp`, text(d.transcricao), ["WhatsApp"], { "Descrição": text(d.transcricao) });
    case "whatsapp_media_transcribed": return out(d.media_type === "image" ? "🖼️ Imagem lida pelo agente" : "🎧 Áudio transcrito pelo agente", preview, ["WhatsApp", "Agente"], { "Transcrição": preview, Agente: text(d.agent, 120) });
    case "whatsapp_agent_reply": return out("🤖 Resposta do agente no WhatsApp", preview, ["WhatsApp", "Agente"], { Mensagem: preview, Agente: text(d.agent, 120) });
    case "whatsapp_crm_disparo_botao_sdr": return out(`👆 Tocou em "${text(d.botao, 80)}" no disparo do WhatsApp oficial`, "Atendimento iniciado com o SDR - Para reuniões", ["WhatsApp", "Disparo CRM"], { "Botão": text(d.botao, 80), Vendedor: text(d.vendedor, 120) });
    case "whatsapp_crm_disparo_botao_vendedor": return out(`👆 Tocou em "${text(d.botao, 80)}" no disparo do WhatsApp oficial`, text(d.acao, 300), ["WhatsApp", "Disparo CRM"], { "Botão": text(d.botao, 80), Vendedor: text(d.vendedor, 120), "Resposta enviada": text(d.resposta, 500) });
    case "whatsapp_crm_disparo_abriu_vendedor": return out("💬 Abriu o WhatsApp do vendedor pelo disparo", text(d.vendedor, 120), ["WhatsApp", "Disparo CRM"], { Vendedor: text(d.vendedor, 120) });
    case "sdr_chat_answers": return out("📝 Informado na conversa com o agente", list(d.answers), ["Agente"], { Respostas: list(d.answers), Formulário: text(d.form, 200), Agente: text(d.agent, 120) });
    case "sdr_meeting_offered": return out("🗓️ Agente ofereceu horários de demonstração", list(d.options), ["Agente", "Reunião"], { Horários: list(d.options), Produto: text(d.product, 200), Origem: text(d.origin, 200) });
    case "sdr_meeting_booked": return out("✅ Demonstração agendada pelo agente", text(d.chosen, 200), ["Agente", "Reunião"], { "Horário escolhido": text(d.chosen, 200), "Horários oferecidos": list(d.options), Produto: text(d.product, 200), "Google Meet": text(d.meeting_url, 300), Origem: text(d.origin, 200), Pendências: list(d.problems) });
    case "sdr_meeting_not_scheduled": return out("↪️ Agente encaminhou ao vendedor sem reunião", text(d.reason, 200), ["Agente"], { Motivo: text(d.reason, 300), "Horários oferecidos": list(d.options), Produto: text(d.product, 200), Origem: text(d.origin, 200), "Grupo enviado": text(d.group_link, 300) });
    case "whatsapp_message_received": return out("💬 Mensagem recebida no WhatsApp", preview, ["WhatsApp"], { Mensagem: preview });
    default: return null;
  }
}
