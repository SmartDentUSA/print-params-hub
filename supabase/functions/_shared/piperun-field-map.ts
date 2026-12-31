/**
 * Centralized PipeRun field mapping
 * All IDs, stages, pipelines, custom fields, and users mapped from PipeRun API
 * Used across all smart-ops edge functions for bidirectional sync
 */

import { normalizeAreaAtuacao, normalizeEspecialidade } from "./zernio-field-normalizer.ts";
import { isValidEquipmentLabel, sanitizeEquipmentLabel } from "./equipment-field-guard.ts";
import { equipmentAnswerFields } from "./equipment-answer.ts";
import { equipmentType } from "./equipment-classification.ts";
import { normalizeBrazilianPhone } from "./phone-normalize.ts";

export const PIPERUN_API_BASE = "https://api.pipe.run/v1";

// ─── Origins ───

export const ORIGINS = {
  DRA_LIA: { id: 762002, name: "Dra. L.I.A." },
} as const;

// ─── Pipelines ───

export const PIPELINES = {
  VENDAS: 18784,
  ATOS: 73999,
  EXPORTACAO: 39047,
  DISTRIBUIDOR_LEADS: 70898,
  ESTAGNADOS: 72938,
  EBOOK: 82128,
  TULIP_TESTE: 83813,
  CS_ONBOARDING: 83896,
  INTERESSE_CURSOS: 93303,
  INSUMOS: 100412,
  ECOMMERCE: 102702,
  GANHOS_ALEATORIOS_CS: 102893,
  GANHOS_ALEATORIOS: 104500,
} as const;

export const PIPELINE_NAMES: Record<number, string> = {
  [PIPELINES.VENDAS]: "Funil de vendas",
  [PIPELINES.ATOS]: "Funil Atos",
  [PIPELINES.EXPORTACAO]: "Exportação",
  [PIPELINES.DISTRIBUIDOR_LEADS]: "Distribuidor de Leads",
  [PIPELINES.ESTAGNADOS]: "Funil Estagnados",
  [PIPELINES.EBOOK]: "Funil E-book",
  [PIPELINES.TULIP_TESTE]: "Tulip-Teste-Nv-Automação",
  [PIPELINES.CS_ONBOARDING]: "CS Onboarding",
  [PIPELINES.INTERESSE_CURSOS]: "Interesse em cursos",
  [PIPELINES.INSUMOS]: "Funil Insumos",
  [PIPELINES.ECOMMERCE]: "Funil E-commerce",
  [PIPELINES.GANHOS_ALEATORIOS_CS]: "Ganhos Aleatórios (CS)",
  [PIPELINES.GANHOS_ALEATORIOS]: "Ganhos Aleatórios",
};

// ─── Stages (Etapas) ───

// Funil de Vendas (18784) — order-sorted
export const STAGES_VENDAS = {
  SEM_CONTATO: 99293,
  C1: 99294,
  C2: 675815,
  C3: 675813,
  SDR_NUTRICAO: 379942,
  APRESENTACAO_VISITA: 99295,
  PROPOSTA_ENVIADA: 99296,
  NEGOCIACAO: 448526,
  LTV: 674146,
  FECHAMENTO: 99818,
  // Legacy aliases (mesmo stage_id, nome antigo) — mantidos para imports antigos
  /** @deprecated renomeado para C1 */
  CONTATO_FEITO: 99294,
  /** @deprecated renomeado para SDR_NUTRICAO */
  EM_CONTATO: 379942,
} as const;

// Funil Estagnados (72938) — order-sorted
export const STAGES_ESTAGNADOS = {
  ETAPA_00_NOVOS: 447250,
  ETAPA_01_REATIVACAO: 447251,
  ETAPA_02_REATIVACAO: 542160,
  ETAPA_03_REATIVACAO: 542161,
  ETAPA_04_REATIVACAO: 447252,
  APRESENTACAO_VISITA_ESTAG: 447253,
  PROPOSTA_ENVIADA_ESTAG: 447254,
  FECHAMENTO_ESTAG: 447255,
  AUXILIAR: 544565,
  GET_NEW_OWNER: 545087,
} as const;

// CS Onboarding (83896) — order-sorted
export const STAGES_CS_ONBOARDING = {
  AUXILIAR_EMAIL: 535466,
  EM_ESPERA: 535465,
  SEM_DATA_AGENDAR: 523977,
  NAO_QUER_IMERSAO: 619883,
  TREINAMENTO_AGENDADO: 583087,
  TREINAMENTO_REALIZADO: 583110,
  ENVIAR_IMP3D: 523978,
  EQUIPAMENTOS_ENTREGUES: 523980,
  RETIRAR_SCAN_IMP3D: 523979,
  ACOMPANHAMENTO_15_DIAS_CS: 612326,
  ACOMP_30_DIAS_COMERCIAL: 525468,
  ACOMPANHAMENTO_ATENCAO: 612327,
  ACOMPANHAMENTO_FINALIZADO: 583337,
  NAO_USE_DKMNGR: 538897,
  NAO_USE_OMIE_FIX: 568247,
} as const;

// Funil Insumos (100412) — order-sorted
export const STAGES_INSUMOS = {
  SEM_CONTATO: 644260,
  CONTATO_FEITO: 644261,
  AMOSTRA_ENVIADA: 644262,
  RETORNO_AMOSTRA: 644263,
  FECHAMENTO: 644264,
} as const;

// Interesse em cursos (93303)
export const STAGES_CURSOS = {
  INTERESSADOS_BOT: 593305,
  IOCONNECT: 593306,
} as const;

// E-commerce (102702) — order-sorted (IDs to be confirmed via API)
export const STAGES_ECOMMERCE = {
  VISITANTES: 660001,
  NAVEGACAO_SITE: 660002,
  CHECKOUT_INICIADO: 660003,
  ABANDONO_CARRINHO: 660004,
  STATUS_TRANSACAO: 660005,
  STATUS_PEDIDO: 660006,
  POS_VENDA: 660007,
  ATIVACAO_MENSAL: 660008,
} as const;

// Distribuidor de Leads (70898) — order-sorted
export const STAGES_DISTRIBUIDOR = {
  DISTRIBUIDOR_DE_LEADS: 433601,   // "Distribuidor de leads" (order 0)
  DISTRIBUIDOR_FRESADORA: 433602,  // "Distirbuidor - Fresadora" (order 1)
  ESTOQUE: 451633,                 // "Estoque" (order 2)
  VENDAS_SITE: 526027,             // "Vendas site" (order 3)
} as const;

// ─── Stage ID → lia_attendances.ultima_etapa_comercial mapping ───

export const STAGE_TO_ETAPA: Record<number, string> = {
  // Vendas
  [STAGES_VENDAS.SEM_CONTATO]: "sem_contato",
  [STAGES_VENDAS.C1]: "c1",
  [STAGES_VENDAS.C2]: "c2",
  [STAGES_VENDAS.C3]: "c3",
  [STAGES_VENDAS.SDR_NUTRICAO]: "sdr_nutricao",
  [STAGES_VENDAS.APRESENTACAO_VISITA]: "apresentacao",
  [STAGES_VENDAS.PROPOSTA_ENVIADA]: "proposta_enviada",
  [STAGES_VENDAS.NEGOCIACAO]: "negociacao",
  [STAGES_VENDAS.LTV]: "ltv",
  [STAGES_VENDAS.FECHAMENTO]: "fechamento",
  // Estagnados
  [STAGES_ESTAGNADOS.ETAPA_00_NOVOS]: "est_etapa1",
  [STAGES_ESTAGNADOS.ETAPA_01_REATIVACAO]: "est_etapa1",
  [STAGES_ESTAGNADOS.ETAPA_02_REATIVACAO]: "est_etapa2",
  [STAGES_ESTAGNADOS.ETAPA_03_REATIVACAO]: "est_etapa3",
  [STAGES_ESTAGNADOS.ETAPA_04_REATIVACAO]: "est_etapa4",
  [STAGES_ESTAGNADOS.APRESENTACAO_VISITA_ESTAG]: "est_apresentacao",
  [STAGES_ESTAGNADOS.PROPOSTA_ENVIADA_ESTAG]: "est_proposta",
  [STAGES_ESTAGNADOS.FECHAMENTO_ESTAG]: "estagnado_final",
  // CS Onboarding
  [STAGES_CS_ONBOARDING.AUXILIAR_EMAIL]: "cs_auxiliar_email",
  [STAGES_CS_ONBOARDING.EM_ESPERA]: "cs_em_espera",
  [STAGES_CS_ONBOARDING.SEM_DATA_AGENDAR]: "cs_sem_data_agendar",
  [STAGES_CS_ONBOARDING.NAO_QUER_IMERSAO]: "cs_nao_quer_imersao",
  [STAGES_CS_ONBOARDING.TREINAMENTO_AGENDADO]: "cs_treinamento_agendado",
  [STAGES_CS_ONBOARDING.TREINAMENTO_REALIZADO]: "cs_treinamento_realizado",
  [STAGES_CS_ONBOARDING.ENVIAR_IMP3D]: "cs_enviar_imp3d",
  [STAGES_CS_ONBOARDING.EQUIPAMENTOS_ENTREGUES]: "cs_equipamentos_entregues",
  [STAGES_CS_ONBOARDING.RETIRAR_SCAN_IMP3D]: "cs_retirar_scan",
  [STAGES_CS_ONBOARDING.ACOMPANHAMENTO_15_DIAS_CS]: "cs_acompanhamento_15d",
  [STAGES_CS_ONBOARDING.ACOMP_30_DIAS_COMERCIAL]: "cs_acomp_30d_comercial",
  [STAGES_CS_ONBOARDING.ACOMPANHAMENTO_ATENCAO]: "cs_acompanhamento_atencao",
  [STAGES_CS_ONBOARDING.ACOMPANHAMENTO_FINALIZADO]: "cs_finalizado",
  [STAGES_CS_ONBOARDING.NAO_USE_DKMNGR]: "cs_nao_use_dkmngr",
  [STAGES_CS_ONBOARDING.NAO_USE_OMIE_FIX]: "cs_nao_use_omie_fix",
  // Insumos
  [STAGES_INSUMOS.SEM_CONTATO]: "insumos_sem_contato",
  [STAGES_INSUMOS.CONTATO_FEITO]: "insumos_contato_feito",
  [STAGES_INSUMOS.AMOSTRA_ENVIADA]: "insumos_amostra_enviada",
  [STAGES_INSUMOS.RETORNO_AMOSTRA]: "insumos_retorno_amostra",
  [STAGES_INSUMOS.FECHAMENTO]: "insumos_fechamento",
  // E-commerce
  [STAGES_ECOMMERCE.VISITANTES]: "ecom_visitantes",
  [STAGES_ECOMMERCE.NAVEGACAO_SITE]: "ecom_navegacao",
  [STAGES_ECOMMERCE.CHECKOUT_INICIADO]: "ecom_checkout",
  [STAGES_ECOMMERCE.ABANDONO_CARRINHO]: "ecom_abandono",
  [STAGES_ECOMMERCE.STATUS_TRANSACAO]: "ecom_transacao",
  [STAGES_ECOMMERCE.STATUS_PEDIDO]: "ecom_pedido",
  [STAGES_ECOMMERCE.POS_VENDA]: "ecom_pos_venda",
  [STAGES_ECOMMERCE.ATIVACAO_MENSAL]: "ecom_ativacao",
};

// Reverse: etapa label → stage ID (for writing back to PipeRun)
export const ETAPA_TO_STAGE: Record<string, { pipeline_id: number; stage_id: number }> = {};
for (const [stageId, etapa] of Object.entries(STAGE_TO_ETAPA)) {
  const id = Number(stageId);
  // Find pipeline for this stage
  const pipeline =
    Object.values(STAGES_VENDAS).includes(id as never) ? PIPELINES.VENDAS :
    Object.values(STAGES_ESTAGNADOS).includes(id as never) ? PIPELINES.ESTAGNADOS :
    Object.values(STAGES_CS_ONBOARDING).includes(id as never) ? PIPELINES.CS_ONBOARDING :
    Object.values(STAGES_INSUMOS).includes(id as never) ? PIPELINES.INSUMOS :
    Object.values(STAGES_ECOMMERCE).includes(id as never) ? PIPELINES.ECOMMERCE :
    Object.values(STAGES_CURSOS).includes(id as never) ? PIPELINES.INTERESSE_CURSOS :
    0;
  if (!ETAPA_TO_STAGE[etapa]) {
    ETAPA_TO_STAGE[etapa] = { pipeline_id: pipeline, stage_id: id };
  }
}

// ─── Custom Fields ───

// Deal-level custom fields (belongs=1)
export const DEAL_CUSTOM_FIELDS = {
  ESPECIALIDADE: 549059,
  PRODUTO_INTERESSE: 549058,
  PRODUTO_INTERESSE_AUTO: 549148,
  WHATSAPP: 549150,
  AREA_ATUACAO: 549241,
  TEM_SCANNER: 549242,
  TEM_IMPRESSORA: 549243,
  PAIS_ORIGEM: 621083,
  INFORMACAO_DESEJADA: 623602,
  BANCO_DADOS_ID: 650066,
  CODIGO_CONTRATO: 673917,
  DATA_TREINAMENTO: 673925,
} as const;

// Hash keys for PUT /deals (PipeRun requires hash as flat keys for updates)
export const DEAL_CUSTOM_FIELD_HASHES: Record<number, string> = {
  [DEAL_CUSTOM_FIELDS.ESPECIALIDADE]: "ebe365a77c419c61857ceabb23d0bb54",
  [DEAL_CUSTOM_FIELDS.PRODUTO_INTERESSE]: "619a7f62bf5de569fc5dd9ee6b3b4048",
  [DEAL_CUSTOM_FIELDS.PRODUTO_INTERESSE_AUTO]: "eb81efa44c668c5b741cdf43928db450",
  [DEAL_CUSTOM_FIELDS.WHATSAPP]: "f7dc3e9b085802a19fcd444e46e69637",
  [DEAL_CUSTOM_FIELDS.AREA_ATUACAO]: "304e7f2d011a3307c6f409728b3ed7d0",
  [DEAL_CUSTOM_FIELDS.TEM_SCANNER]: "cd2c1cc55889d78f63ed0ff639e6ecbb",
  [DEAL_CUSTOM_FIELDS.TEM_IMPRESSORA]: "0d362620234c1dd5163a0942af8326e0",
  [DEAL_CUSTOM_FIELDS.PAIS_ORIGEM]: "eac51ba89e4b48965d9342a93563c3a4",
  [DEAL_CUSTOM_FIELDS.INFORMACAO_DESEJADA]: "9a93b104e94ffc08c7155be86436cfcc",
  [DEAL_CUSTOM_FIELDS.BANCO_DADOS_ID]: "9adaf79b1e29a77c82a2ed42cf27df6c",
  [DEAL_CUSTOM_FIELDS.CODIGO_CONTRATO]: "35b82d194615f358358c1fc4742a4f7d",
  [DEAL_CUSTOM_FIELDS.DATA_TREINAMENTO]: "e7f176ea20026552e19a2933ec77c122",
};

// Person/Organization custom fields (belongs=2)
export const PERSON_CUSTOM_FIELDS = {
  ESPECIALIDADE: 445631,
  TEM_IMPRESSORA: 546566,
  TEM_SCANNER: 546567,
  INFORMACAO_DESEJADA: 546568,
  ID_BANCO_DADOS: 646806,
  AREA_ATUACAO: 673900,
} as const;

// Pessoa custom fields (belongs=3)
export const PESSOA_CUSTOM_FIELDS = {
  AREA_ATUACAO: 674001,
  ESPECIALIDADE: 674002,
} as const;

// Pessoa custom field hashes (for PUT /persons)
export const PESSOA_CUSTOM_FIELD_HASHES: Record<number, string> = {
  [PESSOA_CUSTOM_FIELDS.AREA_ATUACAO]: "397dd33134e9a63c642636bf5fff3ae1",
  [PESSOA_CUSTOM_FIELDS.ESPECIALIDADE]: "7a5764a42970b6cb0868dc203251936f",
};

// ─── Pessoa custom fields — form responses (Scanner / Impressora / Área / Especialidade)
// Validated IDs from PipeRun custom_fields registry (belongs=Pessoas):
//   772727 — Mapeamento Scanner formulário (Texto livre)
//   772728 — Mapeamento Impressora formulário (Texto livre)
//   673900 — ÁREA DE ATUAÇÃO (Única escolha)
//   445631 — Especialidade principal (Múltipla escolha)
export const PESSOA_FORM_CUSTOM_FIELDS = {
  SCANNER_FORM: 772727,
  IMPRESSORA_FORM: 772728,
  AREA_ATUACAO: 673900,
  ESPECIALIDADE: 445631,
} as const;

export const PIPERUN_AREA_ATUACAO_ENUM = [
  "RADIOLOGIA ODONTOLÓGICA",
  "CLÍNICA OU CONSULTÓRIO",
  "LABORATÓRIO DE PRÓTESE",
  "PLANNING CENTER",
  "EMPRESA DE ALINHADORES",
  "GESTOR DE REDE DE CLÍNICAS",
  "GESTOR DE FRANQUIAS",
  "CENTRAL DE IMPRESSÕES",
  "EDUCAÇÃO",
  "SEM INFOMAÇÃO",
] as const;

export const PIPERUN_ESPECIALIDADE_ENUM = [
  "CLÍNICO GERAL",
  "DENTÍSTICA",
  "IMPLANTODONTISTA",
  "PROTESISTA",
  "ODONTOPEDIATRIA",
  "ORTODONTISTA",
  "PERIODONTISTA",
  "RADIOLOGISTA",
  "ESTOMATOLOGISTA",
  "CIRURGIA BUCO MAXILO FACIAL",
  "TÉCNICO EM RADIOLOGIA",
  "TÉCNICO EM PRÓTESE ODONTOLÓGICA",
  "OUTRA",
] as const;

function stripDiacritics(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Match a free-form CDP value to the PipeRun enum (case/accent-insensitive). */
export function matchPiperunEnum(value: string | null | undefined, enumList: readonly string[]): string | null {
  if (!value) return null;
  const norm = stripDiacritics(String(value).trim().toUpperCase());
  if (!norm) return null;
  for (const opt of enumList) {
    if (stripDiacritics(opt.toUpperCase()) === norm) return opt;
  }
  // Fuzzy contains (e.g. "ORTODONTIA" → "ORTODONTISTA")
  for (const opt of enumList) {
    const optNorm = stripDiacritics(opt.toUpperCase());
    if (optNorm.includes(norm) || norm.includes(optNorm)) return opt;
  }
  // Common synonyms
  const SYN: Record<string, string> = {
    "ORTODONTIA": "ORTODONTISTA",
    "IMPLANTODONTIA": "IMPLANTODONTISTA",
    "PROTESE": "PROTESISTA",
    "PERIODONTIA": "PERIODONTISTA",
    "RADIOLOGIA": "RADIOLOGISTA",
    "ESTOMATOLOGIA": "ESTOMATOLOGISTA",
  };
  const synHit = SYN[norm];
  if (synHit) {
    const found = enumList.find((o) => stripDiacritics(o.toUpperCase()) === synHit);
    if (found) return found;
  }
  return null;
}

/**
 * Recursively scan form_data JSONB for any of the given synonym keys.
 * Returns the first non-empty primitive value (string).
 */
function scanFormData(formData: unknown, synonyms: string[]): string | null {
  if (!formData || typeof formData !== "object") return null;
  const want = new Set(synonyms.map((s) => s.toLowerCase().trim()));
  let hit: string | null = null;
  const visit = (obj: unknown): void => {
    if (hit !== null || !obj || typeof obj !== "object") return;
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (hit !== null) return;
      if (v == null) continue;
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        if (want.has(k.toLowerCase().trim())) {
          const s = String(v).trim();
          if (s) { hit = s; return; }
        }
      } else if (Array.isArray(v)) {
        for (const item of v) visit(item);
      } else if (typeof v === "object") {
        visit(v);
      }
    }
  };
  visit(formData);
  return hit;
}

/**
 * Build the 4 Person form custom fields from a CDP attendance record.
 * Returns hash payload usable directly under PUT /persons body's `custom_fields`.
 * Uses the verified `[{id, value}]` shape (same as Deal custom_fields).
 */
export function buildPersonFormCustomFields(
  lead: Record<string, unknown>,
): Array<{ id: number; value: string | string[] }> {
  const out: Array<{ id: number; value: string | string[] }> = [];
  const fd = lead.form_data;

  // ── Scanner (text) ──
  const titleCase = (v: string) => {
    const t = v.trim().replace(/_/g, " ");
    if (!t) return t;
    // Preserve already-CamelCase (e.g. "3Shape", "MiiCraft")
    if (/[a-z][A-Z]/.test(t)) return t;
    return t.toLowerCase().replace(/(^|\s|-)(\S)/g, (_m, s, c) => s + c.toUpperCase());
  };
  const normalizeYesNo = (v: string | null): string | null => {
    if (!v) return null;
    const s = String(v).trim();
    if (/^sim$/i.test(s)) return "Sim";
    if (/^n[ãa]o$/i.test(s)) return "Não";
    return s;
  };

  // Resposta EXATA do formulário + marca/modelo SEMPRE que citada.
  const nrm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const EMPTY_BRAND = /^(nao|n|nenhum|nenhuma|nao tenho|nao possuo|-|na|n\/a)$/i;
  const combineExact = (answer: string | null, brand: string | null): string | null => {
    const a = (answer || "").trim();
    const b = (brand || "").trim();
    const brandOk = !!b && !EMPTY_BRAND.test(nrm(b));
    if (!a) return brandOk ? titleCase(b) : null;
    if (!brandOk || nrm(a).includes(nrm(b))) return normalizeYesNo(a);
    return `${normalizeYesNo(a)} — ${titleCase(b)}`;
  };


  // ── Scanner (text) ──
  const scannerMarca = (lead.scanner_marca as string | null)
    || scanFormData(fd, ["scanner_marca", "equip_scanner", "como_digitaliza", "scanner_modelo", "modelo_scanner", "marca_scanner"]);
  const temScanner = (lead.tem_scanner as string | null)
    || scanFormData(fd, ["tem_scanner", "scanner", "possui_scanner"]);
  const scannerVal = combineExact(temScanner, scannerMarca);
  if (scannerVal) {
    out.push({ id: PESSOA_FORM_CUSTOM_FIELDS.SCANNER_FORM, value: scannerVal });
  }

  // ── Impressora (text) ──
  const impressoraModelo = (lead.impressora_modelo as string | null)
    || scanFormData(fd, ["impressora_modelo", "modelo_impressora", "marca_impressora", "equip_impressora", "printer_model"]);
  const temImpressora = (lead.tem_impressora as string | null)
    || scanFormData(fd, ["tem_impressora", "impressora", "possui_impressora"]);
  const impressoraVal = combineExact(temImpressora, impressoraModelo);

  if (impressoraVal) {
    out.push({ id: PESSOA_FORM_CUSTOM_FIELDS.IMPRESSORA_FORM, value: impressoraVal });
  }

  // ── Área de atuação (Única escolha) ──
  const areaRaw = (lead.area_atuacao as string | null) || scanFormData(fd, ["area_atuacao", "area_de_atuacao", "area"]);
  const areaMatch = matchPiperunEnum(areaRaw, PIPERUN_AREA_ATUACAO_ENUM);
  if (areaMatch) {
    out.push({ id: PESSOA_FORM_CUSTOM_FIELDS.AREA_ATUACAO, value: areaMatch });
  }

  // ── Especialidade (Múltipla escolha) ──
  const espRaw = (lead.especialidade as string | null) || scanFormData(fd, ["especialidade", "specialty"]);
  const espMatch = matchPiperunEnum(espRaw, PIPERUN_ESPECIALIDADE_ENUM);
  if (espMatch) {
    out.push({ id: PESSOA_FORM_CUSTOM_FIELDS.ESPECIALIDADE, value: [espMatch] });
  }

  return out;
}

// ─── Users (Vendedores) ───

export const PIPERUN_USERS: Record<number, { name: string; email: string; role: string; cellphone?: string }> = {
  // ─── Ativos ───
  100952: { name: "Adriano Oliveira", email: "adriano.oliveira@smartdent.com.br", role: "vendedor" },
  100600: { name: "Marcela Brito", email: "marcela.brito@smartdent.com.br", role: "vendedora" },
  98054: { name: "Gabriella Ferreira", email: "gabriella.ferreira@smartdent.com.br", role: "vendedora" },
  95097: { name: "Paulo Sérgio", email: "paulo.sergio@smartdent.com.br", role: "vendedor", cellphone: "5516993014067" },
  92511: { name: "Alexandre", email: "alexandre@novapremier.com.br", role: "distribuidor" },
  90409: { name: "RH SmartDent", email: "rh@smartdent.com.br", role: "rh" },
  79280: { name: "Daniele Oliveira", email: "dani.oliveira@smartdent.com.br", role: "vendedora", cellphone: "5516996333053" },
  77312: { name: "Thiago Godoy", email: "thiago.godoy@smartdent.com.br", role: "vendedor" },
  64367: { name: "Thiago Nicoletti", email: "sdpp@smartdent.com.br", role: "gestor" },
  51616: { name: "Janaina Santos", email: "janaina.santos@smartdent.com.br", role: "vendedora", cellphone: "5516994364731" },
  47802: { name: "Lucas Silva", email: "lucas.silva@smartdent.com.br", role: "vendedor", cellphone: "5516999939130" },
  47675: { name: "Patricia Gastaldi", email: "patricia.gastaldi@smartdent.com.br", role: "vendedora", cellphone: "5516981158403" },
  33626: { name: "Evandro Silva", email: "evandro.silva@smartdent.com.br", role: "vendedor", cellphone: "5516993895371" },
  33621: { name: "Equipe Smart Dent", email: "equipe@smartdent.com.br", role: "sistema" },
  // ─── Inativos (historico) ───
  99582: { name: "Bruno Souza", email: "bruno.souza@smartdent.com.br", role: "vendedor" },
  95098: { name: "Rogerio Junior", email: "rogerio.junior@smartdent.com.br", role: "vendedor", cellphone: "5516993104703" },
  87666: { name: "Danilo Silva", email: "danilo.silva@smartdent.com.br", role: "vendedor", cellphone: "5516993061659" },
  82734: { name: "Olavo Neto", email: "olavo.neto@smartdent.com.br", role: "vendedor" },
  69958: { name: "Vinicius Taipeiro", email: "vinicius.tapeiro@smartdent.com.br", role: "vendedor", cellphone: "5516996237248" },
  69316: { name: "Emerson Junior", email: "emersonjr@smartdent.com.br", role: "vendedor" },
  62293: { name: "Janaine Gusson", email: "sales@smartdent.com.br", role: "vendedora" },
  53254: { name: "José Ricardo Mello", email: "ricardo.smartdent@gmail.com", role: "vendedor", cellphone: "5521994410379" },
  51543: { name: "Cicilia", email: "cicilia@smartdent.com.br", role: "vendedora" },
  49361: { name: "Juliana Guedes", email: "atos@smartdent.com.br", role: "vendedora", cellphone: "5516981596947" },
  48555: { name: "Align - exocad", email: "sfujihara@aligntech.com", role: "parceiro" },
  48553: { name: "Rafael Almeida", email: "rafael.almeida@smartdent.com.br", role: "vendedor" },
  47793: { name: "Rafael Suporte", email: "suporte2@smartdent.com.br", role: "suporte" },
  47679: { name: "Heloísa Martins", email: "heloisa.martins@smartdent.com.br", role: "gestora", cellphone: "5516997666503" },
  47677: { name: "ADM SMART", email: "adm@smartdent.com.br", role: "admin" },
  33730: { name: "Mauro Foltran", email: "mauricio@smartdent.com.br", role: "vendedor" },
  33725: { name: "Rodrigo Moreira", email: "rodrigo.moreira@smartdent.com.br", role: "vendedor" },
  33724: { name: "Ricardo Mello", email: "jrcmello19@gmail.com", role: "vendedor" },
  33723: { name: "Daniel Marçal", email: "comercial2@smartdent.com.br", role: "vendedor" },
  33722: { name: "Nathan Toyama", email: "nathan.toyama@smartdent.com.br", role: "vendedor" },
};

// ─── Deal status mapping ───

export const DEAL_STATUS_MAP: Record<number, string> = {
  0: "aberta",
  1: "ganha",
  2: "perdida",
  3: "perdida", // PipeRun envia 3 em alguns webhooks de perda
};

/**
 * Normaliza o `deal.status` recebido do PipeRun para um literal canônico.
 * Aceita:
 *  - número:    0 → "open", 1 → "won", 2 → "lost"
 *  - string EN: "open"/"won"/"lost" (case-insensitive)
 *  - string PT: "aberta"/"aberto", "ganha"/"ganho", "perdida"/"perdido" (case-insensitive)
 *  - string numérica: "0"/"1"/"2"
 * Retorna null para valores desconhecidos (caller decide o fallback).
 */
export function normalizePipeRunDealStatus(
  raw: unknown,
): "won" | "lost" | "open" | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (raw === 1) return "won";
    if (raw === 2 || raw === 3) return "lost";
    if (raw === 0) return "open";
    return null;
  }
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s === "1" || s === "won" || s === "ganha" || s === "ganho") return "won";
  if (s === "2" || s === "3" || s === "lost" || s === "perdida" || s === "perdido") return "lost";
  if (s === "0" || s === "open" || s === "aberta" || s === "aberto") return "open";
  return null;
}

// ─── Field extraction from PipeRun deal → lia_attendances ───

export interface PipeRunDealData {
  id: number;
  title?: string;
  pipeline_id?: number;
  stage_id?: number;
  owner_id?: number;
  status?: number;
  value?: number;
  created_at?: string;
  closed_at?: string;
  lost_reason?: string | { name?: string; description?: string; comment?: string };
  reference?: string;
  rdstation_reference?: string;
  temperature?: string | number;
  lead_timing?: number;
  person_id?: number;
  company_id?: number;
  origin_id?: number;
  origin?: { id?: number; name?: string; origin?: { name?: string } | string };
  stage?: { id?: number; name?: string };
  // Deal deep metadata
  hash?: string;
  description?: string;
  observation?: string;
  deleted?: boolean;
  freezed?: boolean;
  frozen_at?: string;
  probability?: number;
  lead_time?: number;
  value_mrr?: number;
  last_contact?: string;
  stage_changed_at?: string;
  probably_closed_at?: string;
  updated_at?: string;
  involved_users?: unknown[];
  tags?: Array<{ name?: string }>;
  proposals?: unknown[];
  activities?: unknown;
  files?: unknown;
  forms?: unknown;
  action?: unknown;
  order?: number;
  city?: { name?: string };
  person?: {
    name?: string;
    // API list format
    emails?: Array<{ email: string }>;
    phones?: Array<{ phone: string }>;
    // Webhook format
    contact_emails?: Array<{ address?: string }>;
    contact_phones?: Array<{ number?: string }>;
    job_title?: string;
    city?: { name?: string; uf?: string };
    state?: { initials?: string; abbr?: string; name?: string };
    // Deep person fields
    hash?: string;
    cpf?: string;
    gender?: string;
    linkedin?: string;
    facebook?: string;
    observation?: string;
    birth_day?: string;
    website?: string;
    address?: Record<string, unknown>;
    email?: string;
    phone?: string;
    mobile?: string;
    rdstation?: string;
    manager?: Record<string, unknown>;
    data_legal_basis_processing?: unknown;
    data_legal_origin_id?: unknown;
    lgpd_declaration_accepted?: unknown;
    custom_fields?: unknown[];
    company?: Record<string, unknown>;
  };
  company?: {
    id?: number;
    name?: string;
    // API list format
    phones?: Array<{ phone: string }>;
    emails?: Array<{ email: string }>;
    // Webhook format
    contact_phones?: Array<{ number?: string }>;
    contact_emails?: Array<{ address?: string }>;
    segment?: { id?: number; name?: string } | string;
    company_situation?: string;
    situation?: string;
    city?: { name?: string; uf?: string };
    state?: { abbr?: string; name?: string };
    address_street?: string;
    address_number?: string;
    address_complement?: string;
    address_postal_code?: string;
    district?: string;
    // Deep company fields
    hash?: string;
    company_name?: string;
    cnpj?: string;
    ie?: string;
    cnae?: string;
    website?: string;
    facebook?: string;
    linkedin?: string;
    status_touch?: string;
    size?: string;
    country?: string;
    email_nf?: string;
    open_at?: string;
    cnaes?: unknown[];
    address?: Record<string, unknown>;
    custom_fields?: unknown[];
    email?: string;
    phone?: string;
  };
  custom_fields?: Array<{
    custom_field_id: number;
    value?: string | number | null;
  }>;
}

/**
 * Extract custom field value from PipeRun deal
 */
export function getCustomFieldValue(
  customFields: PipeRunDealData["custom_fields"],
  fieldId: number
): string | null {
  if (!customFields) return null;
  const field = customFields.find((f) => f.custom_field_id === fieldId);
  if (!field || field.value === null || field.value === undefined || field.value === "") return null;
  return String(field.value);
}

/**
 * Deep parse stringified fields from PipeRun API responses.
 * PipeRun sometimes sends nested objects as JSON strings (e.g. company, person, proposals).
 * This function detects and parses them back to objects.
 */
export function deepParseStringifiedFields(obj: Record<string, unknown>): Record<string, unknown> {
  const KEYS = ["company","person","stage","pipeline","origin","user",
    "involved_users","city","proposals","activities","files","fields",
    "forms","action","tags","lost_reason"];
  for (const key of KEYS) {
    const val = obj[key];
    if (typeof val === "string") {
      const t = val.trim();
      if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
        try { obj[key] = JSON.parse(t); } catch { /* keep string */ }
      }
    }
  }
  return obj;
}

/**
 * Clean deal title to extract real name
 * Deals often have format "Name - 12345 - Nova Interação" or "Name - timestamp"
 */
export function cleanDealName(title: string | undefined): string | null {
  if (!title) return null;
  // Remove common suffixes: " - 1234567890", " - Nova Interação", " - New Interaction"
  let name = title.split(" - ")[0].trim();
  // If result is empty or just numbers, return null
  if (!name || /^\d+$/.test(name)) return null;
  return name;
}

/**
 * Clean person name by removing trailing timestamps
 * PipeRun often appends " - 2025-12-08 22:56:51.531617-03:00" to person names.
 * Also rejects names that are Zapier junk, dates, or garbage strings.
 */
export function cleanPersonName(name: string | undefined): string | null {
  if (!name) return null;
  // Remove trailing timestamp pattern: " - YYYY-MM-DD HH:MM:SS..." 
  let cleaned = name.replace(/\s*-\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}.*$/, "").trim();
  if (!cleaned) return null;
  // Strip parenthetical descriptors: "Joao (Clinica X)" -> "Joao"
  cleaned = cleaned.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
  // Truncate at SEO/profession descriptors separated by | or em-dash or " - "
  // Examples: "Dr. X | Dentista em Y", "Joao — Clinica Z", "Maria - CEO"
  const SPLIT_RE = /\s*(?:\||—|\s-\s)\s*/;
  const parts = cleaned.split(SPLIT_RE);
  if (parts.length > 1) cleaned = parts[0].trim();
  // Cap length (Piperun has practical limits)
  if (cleaned.length > 80) cleaned = cleaned.slice(0, 80).trim();
  if (!cleaned) return null;
  // Reject names that start with a date pattern (e.g. "22/8/2023 6:52 Zapier...")
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(cleaned)) return null;
  // Reject names containing "Zapier" or "Plug & Play" (automated garbage)
  if (/zapier|plug\s*&\s*play/i.test(cleaned)) return null;
  // Reject names that are just numbers/dates
  if (/^\d[\d\/\-\s:.,]+$/.test(cleaned)) return null;
  // Reject names shorter than 2 chars
  if (cleaned.length < 2) return null;
  return cleaned;
}

/**
 * Sanitize a person name for Piperun, with guaranteed non-null return.
 * Falls back to first/last from raw, then to email local-part, then to "Lead".
 */
export function sanitizePersonNameForPiperun(
  name: string | undefined,
  email?: string | null
): string {
  const cleaned = cleanPersonName(name);
  if (cleaned) return cleaned;
  // Fallback 1: first two tokens from raw name (strip non-letter junk)
  if (name) {
    const tokens = String(name)
      .replace(/[^\p{L}\s'-]/gu, " ")
      .split(/\s+/)
      .filter(t => t.length >= 2);
    if (tokens.length > 0) {
      const candidate = tokens.slice(0, 2).join(" ").slice(0, 80);
      if (candidate.length >= 2) return candidate;
    }
  }
  // Fallback 2: email local-part humanized
  if (email) {
    const local = email.split("@")[0] || "";
    const humanized = local.replace(/[._-]+/g, " ").replace(/\d+/g, "").trim();
    if (humanized.length >= 2) {
      return humanized.split(" ").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ").slice(0, 80);
    }
  }
  return "Lead Sem Nome";
}

/**
 * Map PipeRun deal data to lia_attendances fields
 */
export function mapDealToAttendance(
  deal: PipeRunDealData,
  currentLead?: { email?: string | null; pessoa_hash?: string | null; pessoa_piperun_id?: number | null; telefone_normalized?: string | null } | null,
): Record<string, unknown> {
  const cf = deal.custom_fields;
  const person = deal.person;
  const company = deal.company;

  const fields: Record<string, unknown> = {
    piperun_id: String(deal.id),
    funil_entrada_crm: deal.pipeline_id ? PIPELINE_NAMES[deal.pipeline_id] || String(deal.pipeline_id) : null,
    ultima_etapa_comercial: deal.stage_id ? STAGE_TO_ETAPA[deal.stage_id] || String(deal.stage_id) : null,
    proprietario_lead_crm: deal.owner_id ? PIPERUN_USERS[deal.owner_id]?.name || String(deal.owner_id) : null,
    status_oportunidade: deal.status !== undefined ? DEAL_STATUS_MAP[deal.status] || "aberta" : null,
    valor_oportunidade: deal.value != null ? Number(deal.value) : null, // Preserva 0 e valores falsy legítimos
    data_primeiro_contato: deal.created_at || null,
    data_fechamento_crm: deal.closed_at || null,
    motivo_perda: (() => {
      const lr = deal.lost_reason;
      if (!lr) return null;
      if (typeof lr === "object" && lr.name) return String(lr.name);
      return String(lr);
    })(),
    comentario_perda: (() => {
      const lr = deal.lost_reason;
      if (!lr || typeof lr !== "object") return null;
      return lr.description ? String(lr.description) : (lr.comment ? String(lr.comment) : null);
    })(),
    temperatura_lead: deal.temperature != null ? String(deal.temperature) : null,
    lead_timing_dias: deal.lead_timing != null ? Number(deal.lead_timing) : null,
    piperun_link: `https://app.pipe.run/#/deals/${deal.id}`,
    origem_campanha: deal.origin?.name || (deal.origin_id ? String(deal.origin_id) : null),
    // PipeRun metadata preservation
    piperun_created_at: deal.created_at || null,
    piperun_pipeline_id: deal.pipeline_id != null ? Number(deal.pipeline_id) : null, // Preserva 0 e valores falsy legítimos
    piperun_pipeline_name: deal.pipeline_id ? PIPELINE_NAMES[deal.pipeline_id] || null : null,
    piperun_stage_id: deal.stage_id != null ? Number(deal.stage_id) : null, // Preserva 0 e valores falsy legítimos
    piperun_stage_name: deal.stage?.name || (deal.stage_id ? STAGE_TO_ETAPA[deal.stage_id] : null) || null,
    piperun_status: deal.status ?? null,
    piperun_owner_id: deal.owner_id != null ? Number(deal.owner_id) : null, // Preserva 0 e valores falsy legítimos
    pessoa_piperun_id: deal.person_id != null ? Number(deal.person_id) : null, // Preserva 0 e valores falsy legítimos
    empresa_piperun_id: deal.company_id != null ? Number(deal.company_id) : null, // Preserva 0 e valores falsy legítimos
    piperun_origin_id: deal.origin_id != null ? Number(deal.origin_id) : null, // Preserva 0 e valores falsy legítimos
    piperun_origin_name: deal.origin?.name || null,
    piperun_title: deal.title || null,
    // ─── Deal deep metadata ───
    piperun_hash: deal.hash || null,
    piperun_description: deal.description || null,
    piperun_observation: deal.observation || null,
    piperun_deleted: deal.deleted === true,
    piperun_frozen: deal.freezed === true,
    piperun_frozen_at: deal.frozen_at || null,
    piperun_probability: deal.probability != null ? Number(deal.probability) : null,
    piperun_lead_time: deal.lead_time != null ? Number(deal.lead_time) : null,
    piperun_value_mrr: deal.value_mrr != null ? Number(deal.value_mrr) : null,
    piperun_last_contact_at: deal.last_contact || null,
    piperun_stage_changed_at: deal.stage_changed_at || null,
    piperun_closed_at: deal.closed_at || null,
    piperun_probably_closed_at: deal.probably_closed_at || null,
    piperun_updated_at: deal.updated_at || null,
    // Only mirror when PipeRun actually returned custom_fields (e.g. `with[]=customFields`).
    // Otherwise preserve the last locally-written snapshot instead of clobbering with [].
    ...(Array.isArray(cf) && cf.length > 0 ? { piperun_custom_fields: cf } : {}),
    piperun_tags_raw: deal.tags || null,
    piperun_involved_users: deal.involved_users || null,
    piperun_activities: deal.activities || null,
    piperun_files: deal.files || null,
    piperun_forms: deal.forms || null,
    piperun_action: deal.action || null,
    piperun_deal_order: deal.order != null ? Number(deal.order) : null,
    piperun_deal_city: deal.city?.name || null,
    // Origin sub-name
    piperun_origin_sub_name: (() => {
      const originSub = deal.origin?.origin;
      if (!originSub) return null;
      if (typeof originSub === "object" && (originSub as Record<string, unknown>).name) return String((originSub as Record<string, unknown>).name);
      return String(originSub);
    })(),
    // ─── Raw payload for full audit trail ───
    piperun_raw_payload: deal,
  };

  // ─── Email extraction cascade ───
  const email =
    person?.contact_emails?.[0]?.address ||
    person?.emails?.[0]?.email ||
    person?.email ||
    deal.reference ||
    deal.rdstation_reference ||
    company?.contact_emails?.[0]?.address ||
    company?.emails?.[0]?.email ||
    company?.email ||
    null;
  const remoteEmailLower = email ? String(email).trim().toLowerCase() : null;

  // ─── Identity guard: detect contaminated person attachment ───
  // If we already have a local lead with email/pessoa_hash, and the PipeRun
  // person attached to this deal disagrees (different hash AND different email),
  // the deal is wired to the WRONG person. Don't propagate person-derived
  // identity fields (nome/email/telefone/pessoa_*) — only deal-level metadata.
  let personMismatch = false;
  if (currentLead && person) {
    const localEmail = currentLead.email ? String(currentLead.email).toLowerCase() : null;
    const localHash = currentLead.pessoa_hash ? String(currentLead.pessoa_hash) : null;
    const remoteHash = person.hash ? String(person.hash) : null;
    const personEmails = ((person.emails as Array<Record<string, unknown>> | undefined) || [])
      .map((e) => String(e.email || "").toLowerCase())
      .filter(Boolean);
    const emailMatches = localEmail
      ? (remoteEmailLower === localEmail || personEmails.includes(localEmail))
      : false;
    const hashMatches = localHash && remoteHash ? localHash === remoteHash : false;
    if (localEmail && !emailMatches && !hashMatches) {
      personMismatch = true;
      fields.piperun_person_mismatch = {
        local_email: localEmail,
        local_hash: localHash,
        remote_person_id: deal.person_id ?? null,
        remote_person_name: person?.name ?? null,
        remote_person_hash: remoteHash,
        remote_person_emails: personEmails,
        deal_id: deal.id,
        detected_at: new Date().toISOString(),
      };
      console.warn(`[mapDealToAttendance] PERSON MISMATCH deal=${deal.id} local_email=${localEmail} remote_person=${deal.person_id}/${person?.name}. Skipping identity overwrite.`);
    }
  }

  if (!personMismatch && remoteEmailLower) fields.email = remoteEmailLower;

  // ─── Name extraction cascade ───
  const nome = cleanPersonName(person?.name) || cleanDealName(deal.title) || null;
  if (!personMismatch && nome) fields.nome = nome;

  // ─── Phone extraction cascade ───
  const whatsappPhone = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.WHATSAPP);
  const personPhone = person?.contact_phones?.[0]?.number || person?.phones?.[0]?.phone || person?.phone || person?.mobile || null;
  const companyPhone = company?.contact_phones?.[0]?.number || company?.phones?.[0]?.phone || company?.phone || null;
  const phone = whatsappPhone || personPhone || companyPhone || null;
  if (!personMismatch && phone) {
    fields.telefone_raw = phone;
    // Lead cards, search and phone matching read telefone_normalized only.
    const normalized = normalizeBrazilianPhone(String(phone));
    if (normalized) fields.telefone_normalized = normalized;
  }

  if (personMismatch) {
    // Strip person-derived identity fields so we don't poison local data
    delete fields.pessoa_piperun_id;
    delete fields.pessoa_hash;
    delete fields.empresa_piperun_id;
  }

  // ─── Person deep fields ───
  if (person && !personMismatch) {
    if (person.city?.name) fields.cidade = person.city.name;
    const personUf = person.city?.uf || person.state?.initials || person.state?.abbr || null;
    if (personUf) fields.uf = personUf;
    // Identity
    if (person.hash) fields.pessoa_hash = person.hash;
    // Deep person data
    if (person.cpf) fields.pessoa_cpf = person.cpf;
    if (person.job_title) fields.pessoa_cargo = person.job_title;
    if (person.gender) fields.pessoa_genero = person.gender;
    if (person.linkedin) fields.pessoa_linkedin = person.linkedin;
    if (person.facebook) fields.pessoa_facebook = person.facebook;
    if (person.observation) fields.pessoa_observation = person.observation;
    if (person.website) fields.pessoa_website = person.website;
    if (person.birth_day) fields.pessoa_nascimento = person.birth_day;
    if (person.address) fields.pessoa_endereco = person.address;
    if (person.rdstation) fields.pessoa_rdstation = person.rdstation;
    if (person.manager) fields.pessoa_manager = person.manager;
    // LGPD
    const lgpdBasis = person.data_legal_basis_processing;
    const lgpdOrigin = person.data_legal_origin_id;
    const lgpdAccepted = person.lgpd_declaration_accepted;
    if (lgpdBasis || lgpdOrigin || lgpdAccepted) {
      fields.pessoa_lgpd = { basis: lgpdBasis, origin: lgpdOrigin, accepted: lgpdAccepted };
    }
  }

  // ─── Company deep fields ───
  if (company && !personMismatch) {
    // Identity
    if (company.hash) fields.empresa_hash = company.hash;
    // Segment: object.name or string
    const seg = company.segment;
    if (seg) {
      fields.empresa_segmento = typeof seg === "object" ? ((seg as Record<string, unknown>).name ? String((seg as Record<string, unknown>).name) : null) : String(seg);
    }
    // Situation: cascade
    const situacao = company.company_situation || company.situation;
    if (situacao) fields.empresa_situacao = String(situacao);
    // City/UF
    if (company.city?.name) fields.empresa_cidade = String(company.city.name);
    const companyUf = company.city?.uf || company.state?.abbr || null;
    if (companyUf) fields.empresa_uf = String(companyUf);
    // Deep company data
    if (company.name) fields.empresa_nome = company.name;
    if (company.company_name) fields.empresa_razao_social = company.company_name;
    if (company.cnpj) fields.empresa_cnpj = company.cnpj;
    if (company.ie) fields.empresa_ie = company.ie;
    if (company.cnae) fields.empresa_cnae = company.cnae;
    if (company.website) fields.empresa_website = company.website;
    if (company.facebook) fields.empresa_facebook = company.facebook;
    if (company.linkedin) fields.empresa_linkedin = company.linkedin;
    if (company.status_touch) fields.empresa_touch_model = company.status_touch;
    if (company.size) fields.empresa_porte = company.size;
    if (company.country) fields.empresa_pais = company.country;
    if (company.email_nf) fields.empresa_email_nf = company.email_nf;
    if (company.open_at) fields.empresa_data_abertura = company.open_at;
    if (company.cnaes) fields.empresa_cnaes = company.cnaes;
    if (company.custom_fields) fields.empresa_custom_fields = company.custom_fields;
    // Company address: merge flat fields + nested object
    const companyAddress = (() => {
      const nested = company.address;
      const flat: Record<string, unknown> = {};
      if (company.address_street) flat.street = company.address_street;
      if (company.address_number) flat.number = company.address_number;
      if (company.address_complement) flat.complement = company.address_complement;
      if (company.address_postal_code) flat.postal_code = company.address_postal_code;
      if (company.district) flat.district = company.district;
      const hasFlat = Object.keys(flat).length > 0;
      if (hasFlat) return { ...(nested || {}), ...flat };
      return nested || null;
    })();
    if (companyAddress) fields.empresa_endereco = companyAddress;
    // Company phone/email
    const cPhone = company.contact_phones?.[0]?.number || company.phones?.[0]?.phone || company.phone || null;
    if (cPhone) fields.empresa_telefone = cPhone;
    const cEmail = company.contact_emails?.[0]?.address || company.emails?.[0]?.email || company.email || null;
    if (cEmail) fields.empresa_email = cEmail;
  }

  // Custom fields
  const especialidade = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.ESPECIALIDADE);
  if (especialidade) fields.especialidade = normalizeEspecialidade(especialidade) ?? especialidade;

  // FIX (22/jul/2026): área de atuação nunca era lida do custom field correto
  // do PipeRun — uma linha buggy (removida acima) usava person.job_title
  // (cargo/QSA) por engano. Corrigido para ler o campo certo
  // (DEAL_CUSTOM_FIELDS.AREA_ATUACAO) e normalizar via padrão único.
  const areaAtuacaoRaw = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.AREA_ATUACAO);
  if (areaAtuacaoRaw) fields.area_atuacao = normalizeAreaAtuacao(areaAtuacaoRaw) ?? areaAtuacaoRaw;

  const produtoInteresse = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.PRODUTO_INTERESSE);
  if (produtoInteresse) fields.produto_interesse = produtoInteresse;

  const temScanner = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.TEM_SCANNER);
  Object.assign(fields, equipmentAnswerFields("tem_scanner", temScanner, currentLead as Record<string, unknown> | null | undefined));

  const temImpressora = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.TEM_IMPRESSORA);
  Object.assign(fields, equipmentAnswerFields("tem_impressora", temImpressora, currentLead as Record<string, unknown> | null | undefined));

  const paisOrigem = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.PAIS_ORIGEM);
  if (paisOrigem) fields.pais_origem = paisOrigem;

  const bdId = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.BANCO_DADOS_ID);
  if (bdId) fields.id_cliente_smart = bdId;

  const informacaoDesejada = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.INFORMACAO_DESEJADA);
  if (informacaoDesejada) fields.informacao_desejada = informacaoDesejada;

  const codigoContrato = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.CODIGO_CONTRATO);
  if (codigoContrato) fields.codigo_contrato = codigoContrato;

  const dataTreinamento = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.DATA_TREINAMENTO);
  if (dataTreinamento) fields.data_treinamento = dataTreinamento;

  const produtoInteresseAuto = getCustomFieldValue(cf, DEAL_CUSTOM_FIELDS.PRODUTO_INTERESSE_AUTO);
  if (produtoInteresseAuto) fields.produto_interesse_auto = produtoInteresseAuto;

  // Parse proposal items and auto-populate equipment fields
  const itensProposta = fields.itens_proposta_crm as string | undefined;
  if (itensProposta) {
    const parsed = parseProposalItems(itensProposta);
    fields.itens_proposta_parsed = parsed.parsed;
    const statusOpp = fields.status_oportunidade;
    if (statusOpp === "ganha") {
      const setEquip = (col: string, raw: unknown) => {
        const clean = sanitizeEquipmentLabel(raw);
        if (clean) (fields as Record<string, unknown>)[col] = clean;
      };
      setEquip("equip_scanner", parsed.equipments.scanner);
      setEquip("equip_scanner_bancada", parsed.equipments.scanner_bancada);
      setEquip("equip_impressora", parsed.equipments.impressora);
      setEquip("equip_cad", parsed.equipments.cad);
      setEquip("equip_pos_impressao", parsed.equipments.pos_impressao);
      setEquip("equip_notebook", parsed.equipments.notebook);
      if (parsed.equipments.insumos) fields.insumos_adquiridos = parsed.equipments.insumos;
    }
  }

  // ─── Proposals aggregation (from with[]=proposals) ───
  if (deal.proposals && Array.isArray(deal.proposals) && deal.proposals.length > 0) {
    let totalValue = 0;
    let totalMrr = 0;
    let lastStatus: number | null = null;
    const itemTexts: string[] = [];

    for (const p of deal.proposals) {
      const prop = p as Record<string, unknown>;
      if (prop.value != null) totalValue += Number(prop.value) || 0;
      if (prop.value_mrr != null) totalMrr += Number(prop.value_mrr) || 0;
      if (prop.status != null) lastStatus = Number(prop.status);
      const items = prop.items as Array<Record<string, unknown>> | undefined;
      if (items) {
        for (const item of items) {
          const name = item.name || item.description || "";
          const qty = item.quantity || 1;
          if (name) itemTexts.push(`[${qty}] ${name}`);
        }
      }
    }

    fields.proposals_data = deal.proposals;
    if (totalValue > 0) fields.proposals_total_value = totalValue;
    if (totalMrr > 0) fields.proposals_total_mrr = totalMrr;
    if (lastStatus != null) fields.proposals_last_status = lastStatus;

    if (itemTexts.length && !fields.itens_proposta_crm) {
      const rawText = itemTexts.join(", ");
      fields.itens_proposta_crm = rawText;
      const parsed = parseProposalItems(rawText);
      fields.itens_proposta_parsed = parsed.parsed;
      const statusOpp = fields.status_oportunidade;
      if (statusOpp === "ganha") {
        const setEquip = (col: string, raw: unknown) => {
          const clean = sanitizeEquipmentLabel(raw);
          if (clean) (fields as Record<string, unknown>)[col] = clean;
        };
        setEquip("equip_scanner", parsed.equipments.scanner);
        setEquip("equip_scanner_bancada", parsed.equipments.scanner_bancada);
        setEquip("equip_impressora", parsed.equipments.impressora);
        setEquip("equip_cad", parsed.equipments.cad);
        setEquip("equip_pos_impressao", parsed.equipments.pos_impressao);
        setEquip("equip_notebook", parsed.equipments.notebook);
        if (parsed.equipments.insumos) fields.insumos_adquiridos = parsed.equipments.insumos;
      }
    }
  }

  return fields;
}

// ─── Proposal Items Parser ───

export interface ParsedProposalItem {
  name: string;
  qty: number;
  category: "scanner" | "scanner_bancada" | "impressora" | "cad" | "pos_impressao" | "notebook" | "insumos" | "outro";
}

function classifyItem(name: string): ParsedProposalItem["category"] {
  const t = equipmentType(name);
  if (t) return ({ scanner_intraoral: "scanner", scanner_bancada: "scanner_bancada", impressora_3d: "impressora", pos_cura: "pos_impressao", notebook: "notebook", software_cad: "cad", fresadora: "outro" } as const)[t];
  return /resina|consumiv|insumo|pelicul|fep|vat|parafuso|spray|ipa|alcool/i.test(name) ? "insumos" : "outro";
}

// CSS/HTML garbage patterns to filter out after stripping HTML
const CSS_GARBAGE_RE = /^(rgb\(|rgba\(|font-size|font-family|font-weight|font-style|line-height|text-decoration|text-align|margin|padding|border|color:|background|display|overflow|white-space|letter-spacing|word-spacing|vertical-align|list-style|\d+px|\d+%|\d+em|\d+rem|style=|class=|<|>|\)$)/i;

export function parseProposalItems(rawText: string): {
  parsed: ParsedProposalItem[];
  equipments: { scanner_bancada: string | null; scanner: string | null; impressora: string | null; cad: string | null; pos_impressao: string | null; notebook: string | null; insumos: string | null };
} {
  if (!rawText || rawText.trim() === "") {
    return { parsed: [], equipments: { scanner_bancada: null, scanner: null, impressora: null, cad: null, pos_impressao: null, notebook: null, insumos: null } };
  }

  // Strip HTML first to avoid CSS garbage in splits
  const cleanedText = stripHtmlShared(rawText);
  if (!cleanedText) {
    return { parsed: [], equipments: { scanner_bancada: null, scanner: null, impressora: null, cad: null, pos_impressao: null, notebook: null, insumos: null } };
  }

  // Split by comma or semicolon
  const segments = cleanedText.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const parsed: ParsedProposalItem[] = [];

  for (let seg of segments) {
    // Filter CSS/HTML garbage fragments
    if (CSS_GARBAGE_RE.test(seg) || seg.length < 2 || /^\d+$/.test(seg)) continue;

    // Clean prefixes like "(1796) PRO 12549 [10000]" before parsing
    seg = seg.replace(/^\(\d+\)\s*/, '').replace(/^PRO\s*\d+\s*/i, '').replace(/^\[\d+\]\s*/, '');
    // Try to extract pattern: "[qty] Name" or just "Name"
    const match = seg.match(/^\[?([\d.]+)\]?\s*(.+)$/i);
    if (match) {
      const qty = parseFloat(match[1]) || 1;
      const name = match[2].trim();
      if (CSS_GARBAGE_RE.test(name) || name.length < 2) continue;
      const category = classifyItem(name);
      parsed.push({ name, qty, category });
    } else {
      const name = seg.trim();
      if (name && !CSS_GARBAGE_RE.test(name) && name.length >= 2) {
        const category = classifyItem(name);
        parsed.push({ name, qty: 1, category });
      }
    }
  }

  // Group equipment names by category
  const equipments = { scanner_bancada: null as string | null, scanner: null as string | null, impressora: null as string | null, cad: null as string | null, pos_impressao: null as string | null, notebook: null as string | null, insumos: null as string | null };
  const byCategory: Record<string, string[]> = {};
  for (const item of parsed) {
    if (item.category !== "outro") {
      if (!byCategory[item.category]) byCategory[item.category] = [];
      byCategory[item.category].push(item.name);
    }
  }
  if (byCategory.scanner_bancada) equipments.scanner_bancada = byCategory.scanner_bancada.join(", ");
  if (byCategory.scanner) equipments.scanner = byCategory.scanner.join(", ");
  if (byCategory.impressora) equipments.impressora = byCategory.impressora.join(", ");
  if (byCategory.cad) equipments.cad = byCategory.cad.join(", ");
  if (byCategory.pos_impressao) equipments.pos_impressao = byCategory.pos_impressao.join(", ");
  if (byCategory.notebook) equipments.notebook = byCategory.notebook.join(", ");
  if (byCategory.insumos) equipments.insumos = byCategory.insumos.join(", ");

  return { parsed, equipments };
}

/**
 * Map lia_attendances fields back to PipeRun custom fields payload
 * Returns array of { custom_field_id, value } for PipeRun API
 */
export function mapAttendanceToDealCustomFields(
  attendance: Record<string, unknown>
): Array<{ custom_field_id: number; value: string }> {
  const fields: Array<{ custom_field_id: number; value: string }> = [];

  // ── Fallback resolver: top-level column → form_data scan ──
  // Race condition: lia-assign may run before form_data values are promoted to
  // top-level columns by dynamic-lead-ingestion. Always check form_data as backup.
  const SYNONYMS: Record<string, string[]> = {
    especialidade: ["especialidade", "specialty"],
    produto_interesse: ["produto_interesse", "produto", "produto_de_interesse", "equipamento", "interesse", "solucao", "product"],
    area_atuacao: ["area_atuacao", "area_de_atuacao", "area", "area de atuacao", "área de atuação"],
    tem_scanner: ["tem_scanner", "scanner", "possui_scanner", "possui scanner"],
    tem_impressora: ["tem_impressora", "impressora", "possui_impressora", "possui impressora", "impressoes 3d", "impressões 3d"],
    impressora_modelo: ["impressora_modelo", "modelo impressora", "printer_model", "modelo_impressora", "marca_impressora", "equip_impressora"],
    scanner_marca: ["scanner_marca", "equip_scanner", "como_digitaliza", "scanner_modelo", "marca_scanner", "modelo_scanner"],
    pais_origem: ["pais_origem", "pais", "country"],
  };
  const formDataKeys = (() => {
    const out: Record<string, string> = {};
    const fd = attendance.form_data as Record<string, unknown> | null | undefined;
    if (!fd || typeof fd !== "object") return out;
    const collect = (obj: unknown) => {
      if (!obj || typeof obj !== "object") return;
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (v == null) continue;
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          const key = k.toLowerCase().trim();
          if (!(key in out)) out[key] = String(v);
        } else if (Array.isArray(v)) {
          for (const item of v) collect(item);
        } else if (typeof v === "object") {
          collect(v);
        }
      }
    };
    collect(fd);
    return out;
  })();

  // ── Label-based fallback: perguntas em português dos formulários ──
  // O `raw_fields` só promove um subconjunto fixo de campos. Perguntas como
  // "Você já teve contato com impressão 3D?" ficam apenas em `responses[].label`
  // e nunca chegavam ao CRM. Aqui casamos o label da pergunta por padrão.
  const LABEL_PATTERNS: Array<{ canonical: string; re: RegExp }> = [
    { canonical: "tem_impressora", re: /(impress[aã]o\s*3d|impressora\s*3d|tem\s*impressora|possui\s*impressora|imprime)/i },
    { canonical: "impressora_modelo", re: /(qual\s*(a\s*)?impressora|marca\s*da?\s*impressora|modelo\s*da?\s*impressora)/i },
    { canonical: "tem_scanner", re: /(digitaliza|scanner\s*intra|tem\s*scanner|possui\s*scanner|moldagens)/i },
    { canonical: "scanner_marca", re: /(qual\s*(o\s*)?scanner|marca\s*do?\s*scanner|modelo\s*do?\s*scanner)/i },
    { canonical: "area_atuacao", re: /[aá]rea\s*de\s*atua/i },
    { canonical: "especialidade", re: /especialidade/i },
    { canonical: "produto_interesse", re: /(produto\s*de\s*interesse|qual\s*produto|equipamento\s*de\s*interesse)/i },
    { canonical: "pais_origem", re: /(pa[ií]s)/i },
  ];
  const labelHits = (() => {
    const out: Record<string, string> = {};
    const fd = attendance.form_data as Record<string, unknown> | null | undefined;
    if (!fd || typeof fd !== "object") return out;
    const consider = (label: unknown, value: unknown) => {
      const l = String(label ?? "").trim();
      const v = String(value ?? "").trim();
      if (!l || !v) return;
      for (const { canonical, re } of LABEL_PATTERNS) {
        if (canonical in out) continue;
        if (re.test(l)) { out[canonical] = v; return; }
      }
    };
    const walk = (obj: unknown) => {
      if (!obj || typeof obj !== "object") return;
      if (Array.isArray(obj)) { for (const it of obj) walk(it); return; }
      const rec = obj as Record<string, unknown>;
      if (typeof rec.label === "string" && rec.value != null && typeof rec.value !== "object") {
        consider(rec.label, rec.value);
      }
      for (const v of Object.values(rec)) {
        if (v && typeof v === "object") walk(v);
      }
    };
    walk(fd);
    return out;
  })();

  const resolve = (canonical: string): string | null => {
    const direct = attendance[canonical];
    if (direct != null && String(direct).trim() !== "") return String(direct);
    const syns = SYNONYMS[canonical] || [canonical];
    for (const syn of syns) {
      const v = formDataKeys[syn.toLowerCase()];
      if (v != null && String(v).trim() !== "") {
        console.log(`[mapAttendanceToDealCustomFields] fallback form_data → ${canonical}=${v}`);
        return v;
      }
    }
    const byLabel = labelHits[canonical];
    if (byLabel) {
      console.log(`[mapAttendanceToDealCustomFields] fallback label → ${canonical}=${byLabel}`);
      return byLabel;
    }
    return null;
  };

  const humanizeValue = (v: string) => {
    const t = v.trim().replace(/_/g, " ");
    if (!t) return t;
    // "CLÍNICA OU CONSULTÓRIO" → "Clínica ou Consultório"
    if (t === t.toUpperCase()) {
      return t.toLowerCase().replace(/(^|\s)(\S)/g, (_m, s, c) => s + c.toUpperCase());
    }
    return t;
  };

  const especialidade = resolve("especialidade");
  if (especialidade) {
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.ESPECIALIDADE, value: especialidade });
  }
  const phoneVal = (attendance.telefone_normalized as string | null) || (attendance.telefone_raw as string | null) || (attendance.telefone as string | null);
  if (phoneVal) {
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.WHATSAPP, value: String(phoneVal) });
  }
  const produto = resolve("produto_interesse");
  if (produto) {
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.PRODUTO_INTERESSE, value: produto.trim() });
  }
  const area = resolve("area_atuacao");
  if (area) {
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.AREA_ATUACAO, value: humanizeValue(area) });
  }
  // Scanner / Impressora: enviar EXATAMENTE a opção escolhida no formulário,
  // combinada com a marca/modelo SEMPRE que ela for citada.
  const normTxt = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const EMPTY_BRAND_D = /^(nao|n|nenhum|nenhuma|nao tenho|nao possuo|-|na|n\/a)$/i;
  const combineExact = (answer: string, brand: string | null) => {
    const a = answer.trim();
    const b = (brand || "").trim();
    if (!b || EMPTY_BRAND_D.test(normTxt(b))) return a;
    if (normTxt(a).includes(normTxt(b))) return a;
    return `${a} — ${b}`;
  };


  const scanner = resolve("tem_scanner");
  const marcaScanner = resolve("scanner_marca");
  if (scanner || marcaScanner) {
    const scannerValue = scanner ? combineExact(scanner, marcaScanner) : String(marcaScanner);
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.TEM_SCANNER, value: scannerValue });
  }
  const impressora = resolve("tem_impressora");
  const modelo = resolve("impressora_modelo");
  if (impressora || modelo) {
    const impressoraValue = impressora ? combineExact(impressora, modelo) : String(modelo);
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.TEM_IMPRESSORA, value: impressoraValue });
  }

  const pais = resolve("pais_origem");
  if (pais) {
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.PAIS_ORIGEM, value: pais });
  }
  if (attendance.id_cliente_smart) {
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.BANCO_DADOS_ID, value: String(attendance.id_cliente_smart) });
  }
  // Produto de interesse (auto) — from form's product catalog
  if (attendance.produto_interesse_auto) {
    fields.push({ custom_field_id: DEAL_CUSTOM_FIELDS.PRODUTO_INTERESSE_AUTO, value: String(attendance.produto_interesse_auto) });
  }

  return fields;
}

/**
 * Convert custom fields array to hash-keyed flat object for PUT /deals
 * DEPRECATED — PipeRun silently ignores hash-flat payloads (returns 200 OK
 * but does not persist the values). Kept only for reference; do NOT use.
 * The correct shape is `customFieldsToDealPayload` below.
 */
export function customFieldsToHashMap(
  fields: Array<{ custom_field_id: number; value: string }>
): Record<string, string> {
  const hashMap: Record<string, string> = {};
  for (const f of fields) {
    const hash = DEAL_CUSTOM_FIELD_HASHES[f.custom_field_id];
    if (hash) {
      hashMap[hash] = f.value;
    }
  }
  return hashMap;
}

/**
 * Build the correct PipeRun POST/PUT /deals payload fragment for custom
 * fields. Verified against api.pipe.run (deal 59699720, May 2026):
 *   { custom_fields: [{ id: 549242, value: "Sim" }, ...] }
 * Other shapes that LOOK valid but are silently ignored or rejected:
 *   - hash flat at root (`{ <hash>: value }`)            → 200 but no-op
 *   - `{ custom_field_id, value }` inside the array      → 422
 *   - `{ hash, value }` inside the array                 → 422
 * Only `{ id, value }` actually persists.
 */
export function customFieldsToDealPayload(
  fields: Array<{ custom_field_id: number; value: string }>,
): Array<{ id: number; value: string }> {
  return fields
    .filter((f) => f.custom_field_id && f.value !== undefined && f.value !== null && String(f.value).trim() !== "")
    .map((f) => ({ id: f.custom_field_id, value: String(f.value) }));
}

// ─── PipeRun API helpers ───

// PipeRun contact contract (verified 2026-10-06 against live API):
//  • Writes: only `contact_emails: [{ email }]` and `contact_phones: [{ phone }]`
//    are persisted on persons/companies. `email`, `emails[]`, `cellphone` and
//    `phones[]` return HTTP 200 but are silently discarded.
//  • Reads: contacts only come back as `contactEmails`/`contactPhones` when
//    requested via `with[]`. List filters are `?email=` and `?phone=`;
//    `emails[email]` / `phones[phone]` / `search` ignore the value and return
//    the latest persons.
// The helpers below translate legacy payloads and normalize responses so every
// caller keeps working with `emails[].email` / `phones[].phone`.
const CONTACT_ENTITY_RE = /^(persons|companies)(\/\d+)?(\?|$)/;
const CONTACT_WITH = ["contactEmails", "contactPhones"];

function contactStrings(list: unknown, keys: string[]): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        for (const k of keys) {
          const v = (item as Record<string, unknown>)[k];
          if (typeof v === "string" && v.trim()) return v;
        }
      }
      return "";
    })
    .map((s) => String(s).trim())
    .filter(Boolean);
}

function uniqueBy(values: string[], keyOf: (v: string) => string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const k = keyOf(v);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}
const emailKey = (v: string) => v.trim().toLowerCase();
const phoneKey = (v: string) => {
  const d = v.replace(/\D/g, "");
  return d.length >= 12 && d.startsWith("55") ? d.slice(2) : d;
};

function bodyContacts(body: Record<string, unknown>): { emails: string[]; phones: string[] } {
  const emails = [
    ...(typeof body.email === "string" ? [body.email] : []),
    ...contactStrings(body.emails, ["email", "address"]),
    ...contactStrings(body.contact_emails, ["email", "address"]),
  ];
  const phones = [
    ...(typeof body.cellphone === "string" ? [body.cellphone] : []),
    ...contactStrings(body.phones, ["phone", "number"]),
    ...contactStrings(body.contact_phones, ["phone", "number"]),
  ];
  return {
    emails: uniqueBy(emails.filter((e) => e.includes("@")), emailKey),
    phones: uniqueBy(phones.map((p) => p.replace(/\D/g, "")).filter((p) => p.length >= 10), phoneKey),
  };
}

/** Recursively mirror `contactEmails`/`contactPhones` into `emails`/`phones`. */
export function normalizePiperunContacts(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    for (const item of value) normalizePiperunContacts(item, depth + 1);
    return value;
  }
  const obj = value as Record<string, unknown>;
  const ce = contactStrings(obj.contactEmails ?? obj.contact_emails, ["email", "address"]);
  const cp = contactStrings(obj.contactPhones ?? obj.contact_phones, ["phone", "number"]);
  const legacyEmails = contactStrings(obj.emails, ["email", "address"]);
  const legacyPhones = contactStrings(obj.phones, ["phone", "number"]);
  if (ce.length || "contactEmails" in obj) {
    const merged = uniqueBy([...legacyEmails, ...ce], emailKey);
    obj.emails = merged.map((email) => ({ email }));
    if (!Array.isArray(obj.contact_emails) || !(obj.contact_emails as unknown[]).length) {
      obj.contact_emails = merged.map((email) => ({ email, address: email }));
    }
  }
  if (cp.length || "contactPhones" in obj) {
    const merged = uniqueBy([...legacyPhones, ...cp], phoneKey);
    obj.phones = merged.map((phone) => ({ phone }));
    if (!Array.isArray(obj.contact_phones) || !(obj.contact_phones as unknown[]).length) {
      obj.contact_phones = merged.map((phone) => ({ phone, number: phone }));
    }
  }
  for (const k of ["data", "person", "company", "persons", "companies"]) {
    if (obj[k] && typeof obj[k] === "object") normalizePiperunContacts(obj[k], depth + 1);
  }
  return value;
}

/**
 * Build the body PipeRun actually persists. Existing contacts are merged in so
 * a PUT never drops an e-mail/phone already on the card.
 */
export function toPiperunContactBody(
  body: Record<string, unknown>,
  existing?: { emails: string[]; phones: string[] } | null,
): Record<string, unknown> {
  const wanted = bodyContacts(body);
  if (!wanted.emails.length && !wanted.phones.length) return body;
  const out: Record<string, unknown> = { ...body };
  if (wanted.emails.length) {
    const merged = uniqueBy([...(existing?.emails ?? []), ...wanted.emails], emailKey);
    out.contact_emails = merged.map((email) => ({ email }));
  }
  if (wanted.phones.length) {
    const merged = uniqueBy([...(existing?.phones ?? []), ...wanted.phones], phoneKey);
    out.contact_phones = merged.map((phone) => ({ phone }));
  }
  return out;
}

async function fetchJson(url: string, init?: RequestInit): Promise<{ success: boolean; data: unknown; status: number }> {
  // PipeRun answers 429 "Too Many Attempts" in bursts; wait and retry so a
  // throttled read is never mistaken for an empty contact card.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status === 429 && attempt < 2) {
        await res.body?.cancel();
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      const json = await res.json();
      return { success: res.ok, data: json, status: res.status };
    } catch (err) {
      if (attempt < 2) continue;
      return { success: false, data: String(err), status: 0 };
    }
  }
  return { success: false, data: "retry_exhausted", status: 429 };
}

export async function piperunGet(
  apiToken: string,
  path: string,
  params?: Record<string, string | number>,
  arrayParams?: Record<string, string[]>
): Promise<{ success: boolean; data: unknown; status: number }> {
  const cleanPath = path.replace(/^\/+/, "");
  let url = `${PIPERUN_API_BASE}/${cleanPath}`;
  const searchParams = new URLSearchParams({ token: apiToken });
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      searchParams.set(k, String(v));
    }
  }
  // Persons/companies only expose contacts through with[]=contactEmails/contactPhones.
  const isContactEntity = CONTACT_ENTITY_RE.test(cleanPath);
  const arrays: Record<string, string[]> = { ...(arrayParams || {}) };
  if (isContactEntity) {
    arrays["with[]"] = Array.from(new Set([...(arrays["with[]"] || []), ...CONTACT_WITH]));
  }
  // Support array params like with[]=person&with[]=origin
  let extraParams = "";
  for (const [k, values] of Object.entries(arrays)) {
    for (const v of values) {
      extraParams += `&${encodeURIComponent(k)}=${encodeURIComponent(v)}`;
    }
  }
  url += (url.includes("?") ? "&" : "?") + searchParams.toString() + extraParams;

  const res = await fetchJson(url);
  if (res.success) normalizePiperunContacts(res.data);
  return res;
}

export async function piperunPost(
  apiToken: string,
  path: string,
  body: Record<string, unknown>
): Promise<{ success: boolean; data: unknown; status: number }> {
  const cleanPath = path.replace(/^\/+/, "");
  const url = `${PIPERUN_API_BASE}/${cleanPath}?token=${apiToken}`;
  const finalBody = CONTACT_ENTITY_RE.test(cleanPath) ? toPiperunContactBody(body) : body;
  const res = await fetchJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(finalBody),
  });
  if (res.success) normalizePiperunContacts(res.data);
  return res;
}


export async function piperunPut(
  apiToken: string,
  path: string,
  body: Record<string, unknown>
): Promise<{ success: boolean; data: unknown; status: number }> {
  const cleanPath = path.replace(/^\/+/, "");
  const url = `${PIPERUN_API_BASE}/${cleanPath}?token=${apiToken}`;

  let finalBody = body;
  if (/^(persons|companies)\/\d+$/.test(cleanPath)) {
    const wanted = bodyContacts(body);
    if (wanted.emails.length || wanted.phones.length) {
      // Merge with what is already on the card so the PUT never drops contacts.
      const current = await piperunGet(apiToken, cleanPath);
      const data = (current.data as Record<string, unknown> | undefined)?.data as Record<string, unknown> | undefined;
      const existing = current.success && data
        ? {
            emails: contactStrings(data.emails, ["email", "address"]),
            phones: contactStrings(data.phones, ["phone", "number"]),
          }
        : null;
      finalBody = toPiperunContactBody(body, existing);
    }
  }

  const res = await fetchJson(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(finalBody),
  });
  if (res.success) normalizePiperunContacts(res.data);
  return res;
}

/**
 * Add a note to a PipeRun deal (for L.I.A. cognitive analysis injection)
 */
/**
 * PipeRun keeps the PREVIOUS owner attached to the deal as an "involved user"
 * (pivot.flags = 0) when the owner is changed via PUT /deals/{id}. That makes
 * the deal look like it belongs to two sellers at once after a reassignment /
 * lead reactivation.
 *
 * The only supported way to detach an involved user is:
 *   DELETE /deals/{dealId}/users/{userId}   → 204 No Content
 *
 * This helper reads the current involved users and detaches everyone except
 * the current owner (flags = 1) and any user explicitly listed in `keepUserIds`.
 */
export async function pruneDealInvolvedUsers(
  apiToken: string,
  dealId: number,
  ownerId: number,
  keepUserIds: number[] = []
): Promise<{ removed: number[]; failed: number[]; total: number }> {
  const removed: number[] = [];
  const failed: number[] = [];
  const keep = new Set<number>([Number(ownerId), ...keepUserIds.map(Number)].filter((n) => Number.isFinite(n) && n > 0));

  const list = await piperunGet(apiToken, `deals/${dealId}/users`);
  const rows = (((list.data as Record<string, unknown>)?.data ?? []) as Array<Record<string, unknown>>) || [];
  if (!list.success || !Array.isArray(rows)) {
    return { removed, failed, total: 0 };
  }

  for (const row of rows) {
    const uid = Number(row.id);
    const pivot = (row.pivot ?? {}) as Record<string, unknown>;
    const isOwner = Number(pivot.flags) === 1;
    if (!Number.isFinite(uid) || uid <= 0 || isOwner || keep.has(uid)) continue;

    const url = `${PIPERUN_API_BASE}/deals/${dealId}/users/${uid}?token=${apiToken}`;
    try {
      const res = await fetch(url, { method: "DELETE" });
      if (res.ok) removed.push(uid);
      else failed.push(uid);
    } catch {
      failed.push(uid);
    }
  }

  return { removed, failed, total: rows.length };
}

/**
 * CANONICAL owner-change path. NEVER call `piperunPut(deals/{id})` with
 * `owner_id`/`user_id` directly — PipeRun leaves the previous owner attached as
 * an involved user (pivot.flags = 0) and the deal ends up with two sellers.
 *
 * This helper performs the PUT and then always prunes the leftover involvements.
 */
export async function updateDealOwner(
  apiToken: string,
  dealId: number,
  ownerId: number,
  extraPayload: Record<string, unknown> = {},
  keepUserIds: number[] = []
): Promise<{ success: boolean; status: number; data: unknown; pruned?: { removed: number[]; failed: number[]; total: number } }> {
  const { owner_id: _o, user_id: _u, ...rest } = extraPayload as Record<string, unknown>;
  const res = await piperunPut(apiToken, `deals/${dealId}`, { ...rest, owner_id: Number(ownerId) });
  if (!res.success) return { success: false, status: res.status, data: res.data };

  let pruned: { removed: number[]; failed: number[]; total: number } | undefined;
  try {
    pruned = await pruneDealInvolvedUsers(apiToken, dealId, Number(ownerId), keepUserIds);
    if (pruned.removed.length > 0) {
      console.log(`[piperun] deal ${dealId} owner=${ownerId} pruned involved:`, pruned.removed.join(","));
    }
  } catch (e) {
    console.warn(`[piperun] prune failed for deal ${dealId}:`, e);
  }
  return { success: true, status: res.status, data: res.data, pruned };
}

export async function addDealNote(
  apiToken: string,
  dealId: number,
  note: string
): Promise<{ success: boolean; data: unknown }> {
  return piperunPost(apiToken, "notes", {
    deal_id: dealId,
    text: note,
  });
}

/**
 * Fetch notes from a PipeRun deal (for longitudinal memory enrichment)
 */
export async function fetchDealNotes(
  apiToken: string,
  dealId: number,
  limit = 5
): Promise<Array<{ text: string; created_at: string }>> {
  try {
    const result = await piperunGet(apiToken, "notes", {
      deal_id: String(dealId),
      show: String(limit),
    });
    if (!result.success || !result.data) return [];
    const items = (result.data as { data?: Array<{ text?: string; created_at?: string }> })?.data;
    if (!Array.isArray(items)) return [];
    return items
      .filter((n) => n.text && n.text.trim())
      .slice(0, limit)
      .map((n) => ({
        text: (n.text || "").slice(0, 200),
        created_at: n.created_at || "",
      }));
  } catch {
    return [];
  }
}

/**
 * Move a deal to a different stage (for L.I.A. stagnation management)
 */
export async function moveDealToStage(
  apiToken: string,
  dealId: number,
  stageId: number
): Promise<{ success: boolean; data: unknown }> {
  return piperunPut(apiToken, `deals/${dealId}`, {
    stage_id: stageId,
  });
}

// ─── Rich Deal Snapshot (shared across webhook, sync, full-sync) ───

function stripHtmlShared(str: string | null | undefined): string {
  if (!str || typeof str !== "string") return "";
  return str.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

export interface RichProposalItem {
  item_id: string;
  sku: string;
  nome: string;
  tipo: string;
  qtd: number;
  unit: number;
  total: number;
  categoria: string;
}

export interface RichProposalSnapshot {
  id: string | number;
  sigla: string;
  status: string;
  vendedor: string;
  tipo_frete: string;
  valor_frete: number;
  valor_ps: number;
  valor_mrr: number;
  parcelas: number;
  items: RichProposalItem[];
}

export interface RichDealSnapshot {
  deal_id: string;
  deal_hash: string | null;
  deal_title: string | null;
  pipeline_id: number | undefined;
  pipeline_name: string | null;
  stage_name: string | null;
  status: string;
  value: number | null;
  value_products: number | null;
  value_freight: number | null;
  value_mrr: number | null;
  created_at: string | null;
  closed_at: string | null;
  product: string | null;
  owner_name: string | null;
  owner_email: string | null;
  origem: string | null;
  person_id: number | null;
  company_id: number | null;
  synced_at: string;
  proposals: RichProposalSnapshot[];
  // ─── Payload completo do PipeRun (usado pelo espelho public.deals) ───
  /** Alias canônico de `origem` — o espelho lê `origin_name`. */
  origin_name: string | null;
  origin_id: number | null;
  origin_group: string | null;
  stage_id: number | null;
  /** Lead-Timing da etapa: quando entrou na etapa atual. */
  last_stage_updated_at: string | null;
  started_in_stage_id: number | null;
  updated_at: string | null;
  temperature: string | null;
  probability: number | null;
  loss_reason: string | null;
  loss_comment: string | null;
  forecast_close_at: string | null;
  last_contact_at: string | null;
  tags: string[];
  notes_text: string | null;
  description: string | null;
  /** Itens da proposta em texto (SKU · nome · qtd) para relatórios/timeline. */
  items_text: string | null;
  freight_type: string | null;
  payment_method: string | null;
  payment_installments: number | null;
  currency: string | null;
  billing_entity: string | null;
  /** Custom fields do PipeRun achatados em `{ nome: valor }`. */
  custom_fields: Record<string, string>;
}

/**
 * Build a rich deal snapshot from any PipeRun deal payload.
 * Used by webhook, incremental sync, and full sync to ensure
 * consistent `piperun_deals_history` entries.
 */
export function buildRichDealSnapshot(
  deal: PipeRunDealData,
  overrides?: {
    dealId?: string;
    product?: string | null;
    ownerName?: string | null;
    ownerEmail?: string | null;
  },
): RichDealSnapshot {
  const dealId = overrides?.dealId || String(deal.id);
  const dealStatus = deal.status !== undefined
    ? (DEAL_STATUS_MAP[deal.status] || "aberta")
    : "aberta";

  // Resolve owner — IGNORE numeric-only overrides (they are raw IDs, not names)
  const overrideOwner = overrides?.ownerName && !/^\d+$/.test(overrides.ownerName) ? overrides.ownerName : null;
  let ownerName = overrideOwner;
  let ownerEmail = overrides?.ownerEmail ?? null;
  // 1st fallback: PIPERUN_USERS map
  if (!ownerName && deal.owner_id && PIPERUN_USERS[deal.owner_id]) {
    ownerName = PIPERUN_USERS[deal.owner_id].name;
    ownerEmail = PIPERUN_USERS[deal.owner_id].email;
  }
  // 2nd fallback: deal.user or deal.owner object (webhook format)
  if (!ownerName) {
    const dealAny = deal as unknown as Record<string, unknown>;
    const ownerObj = (dealAny.owner || dealAny.user) as Record<string, unknown> | undefined;
    if (ownerObj?.name) ownerName = String(ownerObj.name);
    if (ownerObj?.email && !ownerEmail) ownerEmail = String(ownerObj.email);
  }
  // 3rd fallback: try resolving the raw numeric override via PIPERUN_USERS
  if (!ownerName && overrides?.ownerName && /^\d+$/.test(overrides.ownerName)) {
    const numId = Number(overrides.ownerName);
    if (PIPERUN_USERS[numId]) {
      ownerName = PIPERUN_USERS[numId].name;
      ownerEmail = PIPERUN_USERS[numId].email;
    }
  }

  // Build proposals
  const proposalSnapshots: RichProposalSnapshot[] = [];
  if (Array.isArray(deal.proposals)) {
    for (const p of deal.proposals as any[]) {
      const items: RichProposalItem[] = [];
      if (Array.isArray(p.items)) {
        for (const it of p.items) {
          const itemId = String(it.id || it.item_id || "");
          const qtd = Number(it.qtd || it.quantity || it.quantidade) || 1;
          // PipeRun `value` é o preço de tabela; o "Valor unit." da proposta
          // já desconta `discount_value` (discount_type 1 = R$, 0 = %).
          const listPrice = Number(it.value || it.unit_value || it.unit_price || 0);
          const disc = Number(it.discount_value || 0);
          const unit = disc > 0
            ? Math.max(0, Number(it.discount_type) === 1 ? listPrice - disc : listPrice * (1 - disc / 100))
            : listPrice;
          items.push({
            item_id: itemId,
            sku: String(it.sku || it.code || it.reference || it.external_code || itemId || ""),
            nome: stripHtmlShared(it.product_name || it.item?.name || it.name || ""),
            tipo: it.type || "Produto",
            qtd,
            unit: Math.round(unit * 100) / 100,
            total: Math.round(unit * qtd * 100) / 100,
            categoria: it.category || "",
          });
        }
      }
      proposalSnapshots.push({
        id: p.id || "",
        sigla: p.initials || p.sigla || "",
        status: p.status != null ? String(p.status) : "",
        vendedor: p.seller_name || p.vendedor || ownerName || "",
        tipo_frete: p.freight_type || "",
        valor_frete: Number(p.freight_value || 0),
        valor_ps: Number(p.value || p.total_value || 0),
        valor_mrr: Number(p.value_mrr || 0),
        parcelas: Number(p.installments || 0),
        items,
      });
    }
  }

  const totalFreight = proposalSnapshots.reduce((s, ps) => s + ps.valor_frete, 0);
  const totalMrr = deal.value_mrr != null ? Number(deal.value_mrr) : 0;

  // Origin name
  const origem = deal.origin?.name || null;

  // ─── Payload completo ───
  const d = deal as unknown as Record<string, any>;
  const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const str = (v: unknown): string | null => {
    const s = v == null ? "" : String(v).trim();
    return s ? s : null;
  };
  const nested = (v: unknown, ...keys: string[]): string | null => {
    if (!v) return null;
    if (typeof v === "string") return str(v);
    if (typeof v === "object") {
      for (const k of keys) {
        const val = (v as Record<string, unknown>)[k];
        if (val != null && String(val).trim()) return String(val).trim();
      }
    }
    return null;
  };

  const lossObj = d.lost_reason ?? d.loss_reason ?? d.lostReason;
  const tags: string[] = Array.isArray(d.tags)
    ? d.tags.map((t: unknown) => nested(t, "name", "title") || "").filter(Boolean)
    : [];
  const notesText = Array.isArray(d.notes)
    ? d.notes.map((n: any) => stripHtmlShared(n?.text || n?.note || "")).filter(Boolean).join(" | ").slice(0, 4000) || null
    : stripHtmlShared(d.notes) || null;

  const itemsText = proposalSnapshots
    .flatMap((p) => p.items)
    .map((it) => [it.sku, it.nome, it.qtd > 1 ? `x${it.qtd}` : ""].filter(Boolean).join(" · "))
    .filter(Boolean)
    .join(" | ")
    .slice(0, 4000) || null;

  const firstProposal = proposalSnapshots[0];
  const customFields: Record<string, string> = {};
  const rawCf = d.custom_fields;
  if (Array.isArray(rawCf)) {
    for (const cf of rawCf) {
      const name = nested(cf, "name", "label", "title");
      const value = cf?.value ?? cf?.values ?? cf?.text;
      if (name && value != null && String(value).trim()) {
        customFields[name] = Array.isArray(value) ? value.join(", ") : String(value).trim();
      }
    }
  } else if (rawCf && typeof rawCf === "object") {
    for (const [k, v] of Object.entries(rawCf as Record<string, unknown>)) {
      if (v != null && String(v).trim()) customFields[k] = String(v).trim();
    }
  }

  return {
    deal_id: dealId,
    deal_hash: deal.hash || null,
    deal_title: stripHtmlShared((deal as any).title) || null,
    pipeline_id: deal.pipeline_id,
    pipeline_name: deal.pipeline_id ? (PIPELINE_NAMES[deal.pipeline_id] || null) : null,
    stage_name: deal.stage?.name || (deal.stage_id ? STAGE_TO_ETAPA[deal.stage_id] : null) || null,
    status: dealStatus,
    value: deal.value != null ? Number(deal.value) : null,
    value_products: deal.value != null ? Number(deal.value) - totalFreight : null,
    value_freight: totalFreight || null,
    value_mrr: totalMrr || null,
    created_at: deal.created_at || null,
    closed_at: deal.closed_at || null,
    product: overrides?.product ?? null,
    owner_name: ownerName,
    owner_email: ownerEmail,
    origem,
    person_id: deal.person_id ? Number(deal.person_id) : null,
    company_id: deal.company_id ? Number(deal.company_id) : null,
    synced_at: new Date().toISOString(),
    proposals: proposalSnapshots,
    // ─── Payload completo ───
    origin_name: origem ?? nested(d.origin, "name") ?? str(d.origin_name),
    origin_id: num(d.origin_id ?? (d.origin as any)?.id),
    origin_group: nested(d.origin_group ?? (d.origin as any)?.group, "name") ?? str(d.origin_group_name),
    stage_id: num(d.stage_id ?? (d.stage as any)?.id),
    last_stage_updated_at: str(d.last_stage_updated_at ?? d.stage_updated_at ?? d.last_stage_at ?? (d.stage as any)?.updated_at),
    started_in_stage_id: num(d.started_in_stage_id ?? d.first_stage_id),
    updated_at: str(d.updated_at),
    temperature: nested(d.temperature, "name", "label") ?? str(d.temperature_name ?? d.temperature_id),
    probability: num(d.probability ?? d.close_probability ?? d.probability_close),
    loss_reason: nested(lossObj, "name", "reason", "title") ?? str(d.loss_reason_name),
    loss_comment: str(d.lost_comment ?? d.loss_comment ?? (lossObj as any)?.comment),
    forecast_close_at: str(d.forecast_close_at ?? d.expected_close_at ?? d.close_forecast_at),
    last_contact_at: str(d.last_contact_at ?? d.last_interaction_at),
    tags,
    notes_text: notesText,
    description: stripHtmlShared(d.description) || null,
    items_text: itemsText,
    freight_type: firstProposal?.tipo_frete || str(d.freight_type),
    payment_method: str(d.payment_method ?? (d.proposals as any)?.[0]?.payment_method),
    payment_installments: firstProposal?.parcelas || num(d.installments),
    currency: str(d.currency ?? (d.proposals as any)?.[0]?.currency) ?? "BRL",
    billing_entity: nested(d.billing_company ?? d.billing_entity, "name", "trade_name", "corporate_name"),
    custom_fields: customFields,
  };
}

/**
 * Upsert a deal snapshot into the deals history array.
 * Shared across webhook, sync, and full-sync.
 */
export function upsertDealHistory(
  currentHistory: unknown[] | null,
  snapshot: RichDealSnapshot,
): RichDealSnapshot[] {
  const history = (Array.isArray(currentHistory) ? [...currentHistory] : []) as RichDealSnapshot[];
  const idx = history.findIndex((d) => String(d.deal_id) === String(snapshot.deal_id));
  if (idx >= 0) {
    // The scheduled sync/webhook do not read notes, files or raw proposals: keep the
    // archive saved by the historical load instead of erasing it with a shorter snapshot.
    const before = history[idx] as unknown as Record<string, unknown>;
    const kept: Record<string, unknown> = {};
    if (before?.backfill_archive_v1) {
      for (const k of ["backfill_archive_v1", "notes", "activities", "files", "proposals_raw"]) {
        if (!(k in snapshot) && k in before) kept[k] = before[k];
      }
    }
    history[idx] = { ...snapshot, ...kept };
  } else {
    history.push(snapshot);
  }
  return history;
}

// ─── Normalize helper: syncs lia_attendances data to people/companies/deals ───

// deno-lint-ignore no-explicit-any
export async function callNormalizeFromLead(
  supabase: any,
  leadId: string,
): Promise<void> {
  try {
    await supabase.rpc("fn_sync_normalized_from_lead", { p_lead_id: leadId });
  } catch (e) {
    console.warn(`[normalize] Error for lead ${leadId}:`, e);
  }
}
