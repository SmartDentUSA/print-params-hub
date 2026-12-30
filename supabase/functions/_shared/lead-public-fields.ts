// Campos do cadastro que um visitante (formulário público) nunca pode gravar por conta própria:
// dados internos, financeiros, do CRM, de integrações e do programa de parceiros.
// Chamadas do próprio servidor (chave de serviço) não passam por este filtro.
const PROTECTED = new RegExp(
  "^(" + [
    "id", "created_at", "updated_at", "score", "lead_status", "real_status", "merged_.*", "merge_history",
    "piperun_.*", "pessoa_piperun_id", "empresa_piperun_id", ".*_hash", "omie_.*", "erp_.*", "frete_.*",
    "astron_.*", "sellflux_.*", "lojaintegrada_.*", "loja_integrada_.*", "stripe_.*", "cognitive_.*",
    "intelligence_.*", "crm_.*", "proposals_.*", "itens_proposta_.*", "ltv_.*", "total_.*", "avg_ticket",
    "last_deal_.*", "anchor_product", "workflow_.*", "opportunity_.*", "portfolio_.*", "hits_.*", "timeline_.*",
    "next_.*", "recompra_.*", "churn_.*", "predictions_.*", "status_.*", "ativo_.*", "data_ultima_compra_.*",
    "id_cliente_smart", "valor_oportunidade", "data_fechamento_crm", "funil_entrada_crm", "prof_.*", "is_.*",
    "kol_.*", "platform_user_id", "platform_roles", "platform_plan.*", "platform_access.*", "platform_smartpoints",
    "platform_login.*", "platform_last_login.*", "referral_.*", "referred_by_id", "cad_.*", "dealer_id",
    "person_id", "company_id", "original_.*", "last_sync_.*", "lia_.*", "automation_.*", "last_automated_.*",
    "proactive_.*", "reactivation_.*", "do_not_contact", "whatsapp_opt_out", "sms_opt_out.*", "email_bounced.*",
    "email_last_.*", "email_secundarios", "email_invalido_raw", "wa_exists", "wa_verified_at", "wa_chat_summary",
    "wa_last_summary_at", "wa_total_messages", "whatsapp_lid", "pre_ativacao_.*", "ativacao_.*", "mensalidade_.*",
    "archived_at", "lead_card_.*", "lead_routing.*", "last_seller_note_.*", "last_failed_.*", "contact_sync_.*",
    "integrador_.*", "equip_.*_serial", "equip_.*_ativacao.*", "equip_.*_idade_meses", "equip_upgrade_.*",
    "suporte_.*", "academy_.*", "imersao_.*", "resumo_historico_ia", "historico_resumos", "psychological_profile",
    "confidence_score_analysis", "prediction_accuracy", "manychat_.*", "instagram_user_id", "facebook_psid",
    "tiktok_user_id", "codigo_contrato", "data_contrato", "cs_treinamento", "nps_.*", "buyer_type",
    "tags_crm", "motivo_perda", "comentario_perda", "temperatura_lead", "proprietario_lead_crm",
  ].join("|") + ")$",
);

export function isProtectedLeadColumn(key: string): boolean {
  return PROTECTED.test(key);
}

/** Um visitante só grava um campo protegido quando o próprio formulário (configurado pela equipe) o pede. */
export function publicMayWrite(key: string, formColumns: ReadonlySet<string>): boolean {
  return !isProtectedLeadColumn(key) || formColumns.has(key);
}
