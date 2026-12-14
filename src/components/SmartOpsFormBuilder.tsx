import { useState, useEffect, useCallback } from "react";
import AttendanceChannelMetrics from "@/components/lia/AttendanceChannelMetrics";
import { useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Plus, Copy, ExternalLink, Pencil, Trash2, Settings, CopyPlus, FileText, Lock, Search, X } from "lucide-react";
import { SmartOpsFormEditor } from "./SmartOpsFormEditor";
import { SmartOpsSdrCaptacaoEditor } from "./SmartOpsSdrCaptacaoEditor";
import { FeiraEventoConfig } from "./smartops/FeiraEventoConfig";
import { FormMetricsCard, type FormMetrics } from "./smartops/FormMetricsCard";
import type { ShortLinkInfo, ShortLinkTarget } from "./smartops/FormMetricsCard";
import { FormMetricsRow } from "./smartops/FormMetricsRow";
import { LandingPageBuilderModal } from "./smartops/LandingPageBuilderModal";
import { FormHeroImageStudio } from "./smartops/forms/FormHeroImageStudio";
import CoverImageUpload from "./smartops/CoverImageUpload";
import CredenciamentoConfig from "./smartops/forms/CredenciamentoConfig";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const PURPOSE_CONFIG: Record<string, { label: string; color: string; disabled?: boolean; description?: string }> = {
  // Legados
  nps:      { label: "NPS",      color: "bg-green-100 text-green-800 border-green-300" },
  sdr:      { label: "SDR",      color: "bg-blue-100 text-blue-800 border-blue-300" },
  roi:      { label: "ROI",      color: "bg-purple-100 text-purple-800 border-purple-300" },
  cs:       { label: "CS",       color: "bg-orange-100 text-orange-800 border-orange-300" },
  captacao: { label: "Captação", color: "bg-gray-100 text-gray-800 border-gray-300" },
  evento:   { label: "Evento",   color: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  // Novos
  sdr_captacao:   { label: "SDR — Captação",    color: "bg-sky-100 text-sky-800 border-sky-300",       disabled: false, description: "Uso externo" },
  cm_update_deal:  { label: "CM — Update Deal",  color: "bg-slate-100 text-slate-600 border-slate-300", disabled: true,  description: "Uso interno — em breve" },
  cs_update_deals: { label: "CS — Update Deals", color: "bg-slate-100 text-slate-600 border-slate-300", disabled: true,  description: "Uso interno — em breve" },
  st_update_deals: { label: "ST — Update Deals", color: "bg-slate-100 text-slate-600 border-slate-300", disabled: true,  description: "Uso interno — em breve" },
  feira_evento:    { label: "Feiras e Eventos",  color: "bg-amber-100 text-amber-800 border-amber-300",  disabled: false, description: "Preenchido pelo consultor no estande" },
  credenciamento:  { label: "Credenciamento",    color: "bg-violet-100 text-violet-800 border-violet-300", disabled: false, description: "Candidatura vinculada à ficha de um profissional" },
  distribuicao:    { label: "Distribuição",      color: "bg-amber-100 text-amber-800 border-amber-300", disabled: true, description: "Cadastro de distribuidor (funil Exportação), um por evento" },
  kol_expansao:    { label: "Interessados em ser KOL", color: "bg-emerald-100 text-emerald-800 border-emerald-300", disabled: true, description: "Um por evento; funil KOL Expansão (109840), etapa Interesse, origem [KOLEXPANSÃO] - evento" },
  insercao_crm:    { label: "Inserção CRM",      color: "bg-sky-100 text-sky-800 border-sky-300", disabled: true, description: "Preenchido pela equipe na Agenda; origem INDICALEADKOL/PROSPLEADKOL com o vendedor do KOL" },
  kol_referral:    { label: "Indicações — Palestrantes (KOLs)", color: "bg-accent text-accent-foreground border-border", disabled: false, description: "Formulário de indicação vinculado a um palestrante (KOL)" },
};

// Presentation-only grouping: referral forms retain their saved purpose and CRM behavior.
const REFERRAL_GROUP = "kol_referral";
// Presentation-only: WhatsApp group access forms are saved as sdr_captacao (same CRM routing).
const WA_GROUP_GROUP = "grupo_whatsapp";
// Presentation-only: commercial campaign forms are saved as sdr_captacao with the "# - CAMPANHA COMERCIAL -" prefix.
const COMMERCIAL_CAMPAIGN_GROUP = "campanha_comercial";
const FORM_LIST_GROUPS = {
  [REFERRAL_GROUP]: { label: "Indicações — Palestrantes (KOLs)", color: "bg-accent text-accent-foreground border-border" },
  [WA_GROUP_GROUP]: { label: "Acesso a grupos de WhatsApp", color: "bg-emerald-100 text-emerald-800 border-emerald-300" },
  [COMMERCIAL_CAMPAIGN_GROUP]: { label: "Campanhas comerciais", color: "bg-rose-100 text-rose-800 border-rose-300" },
  ...PURPOSE_CONFIG,
};

interface SmartOpsForm {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  title: string | null;
  subtitle: string | null;
  active: boolean;
  form_purpose: string;
  theme_color: string | null;
  success_message: string | null;
  success_redirect_url: string | null;
  submissions_count: number;
  created_at: string;
  // Fase 2 — SDR-Captação
  hero_image_url: string | null;
  hero_image_alt: string | null;
  campaign_identifier: string | null;
  product_catalog_id: string | null;
  workflow_stage_target: string | null;
  media_type: string | null;
  video_id: string | null;
  video_thumbnail_url: string | null;
  video_embed_url: string | null;
  // Adaptive color engine
  brand_color_h: number | null;
  brand_color_s: number | null;
  brand_color_l: number | null;
  display_mode?: string | null;
  show_progress?: boolean | null;
}

const BASE_FORM_FIELDS = [
  // Contato
  { label: "Nome", field_type: "text", db_column: "nome", required: true, placeholder: "Seu nome completo", order_index: 1 },
  { label: "E-mail", field_type: "email", db_column: "email", required: true, placeholder: "seu@email.com", order_index: 2 },
  { label: "Telefone", field_type: "phone", db_column: "telefone_raw", required: false, placeholder: "(11) 99999-9999", order_index: 3 },
  { label: "Cidade", field_type: "text", db_column: "cidade", required: false, placeholder: "Sua cidade", order_index: 4 },
  { label: "UF", field_type: "select", db_column: "uf", required: false, placeholder: "Selecione o estado", order_index: 5, options: ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"] },
  // Profissional
  { label: "Especialidade", field_type: "select", db_column: "especialidade", required: false, placeholder: "Selecione", order_index: 6, options: ["Prótese Dentária","Implantodontia","Ortodontia","Dentística","Endodontia","Periodontia","Cirurgia","Odontopediatria","Harmonização Orofacial","Radiologia","Laboratório","Outra"] },
  { label: "Área de atuação", field_type: "select", db_column: "area_atuacao", required: false, placeholder: "Selecione", order_index: 7, options: ["Consultório","Clínica","Laboratório","Universidade","Hospital","Outro"] },
  { label: "Empresa", field_type: "text", db_column: "empresa_nome", required: false, placeholder: "Nome da empresa/clínica", order_index: 8 },
  { label: "Cargo", field_type: "text", db_column: "pessoa_cargo", required: false, placeholder: "Seu cargo", order_index: 9 },
  // Equipamentos
  { label: "Tem impressora 3D?", field_type: "radio", db_column: "tem_impressora", required: false, placeholder: "", order_index: 10, options: ["Sim","Não","Pretendo adquirir"] },
  { label: "Modelo da impressora", field_type: "text", db_column: "impressora_modelo", required: false, placeholder: "Ex: MiiCraft 125", order_index: 11 },
  { label: "Tem scanner?", field_type: "radio", db_column: "tem_scanner", required: false, placeholder: "", order_index: 12, options: ["Sim","Não","Pretendo adquirir"] },
  { label: "Software CAD", field_type: "text", db_column: "software_cad", required: false, placeholder: "Ex: Exocad, 3Shape", order_index: 13 },
  { label: "Como digitaliza?", field_type: "select", db_column: "como_digitaliza", required: false, placeholder: "Selecione", order_index: 14, options: ["Scanner intraoral","Scanner de bancada","Moldagem convencional","Não digitalizo ainda","Outro"] },
  // Interesse
  { label: "Produto de interesse", field_type: "select", db_column: "produto_interesse", required: false, placeholder: "Selecione", order_index: 15, options: ["Impressora 3D","Scanner intraoral","Scanner de bancada","Resinas","Software CAD","Pós-processamento","Insumos","Cursos","Suporte técnico","Outro"] },
  { label: "Resina de interesse", field_type: "text", db_column: "resina_interesse", required: false, placeholder: "Ex: SmartPrint Bio Gengiva", order_index: 16 },
  { label: "Principal aplicação", field_type: "select", db_column: "principal_aplicacao", required: false, placeholder: "Selecione", order_index: 17, options: ["Provisórios","Modelos","Guias cirúrgicos","Placas oclusais","Próteses definitivas","Restaurações","Alinhadores","Outro"] },
  { label: "Volume mensal de peças", field_type: "select", db_column: "volume_mensal_pecas", required: false, placeholder: "Selecione", order_index: 18, options: ["Menos de 10","10 a 30","30 a 100","Mais de 100"] },
  // SDR
  { label: "Interesse em scanner", field_type: "radio", db_column: "sdr_scanner_interesse", required: false, placeholder: "", order_index: 19, options: ["Sim","Não","Talvez"] },
  { label: "Interesse em impressora", field_type: "radio", db_column: "sdr_impressora_interesse", required: false, placeholder: "", order_index: 20, options: ["Sim","Não","Talvez"] },
  { label: "Interesse em software CAD", field_type: "radio", db_column: "sdr_software_cad_interesse", required: false, placeholder: "", order_index: 21, options: ["Sim","Não","Talvez"] },
  { label: "Interesse em cursos", field_type: "radio", db_column: "sdr_cursos_interesse", required: false, placeholder: "", order_index: 22, options: ["Sim","Não","Talvez"] },
  { label: "Interesse em insumos lab", field_type: "radio", db_column: "sdr_insumos_lab_interesse", required: false, placeholder: "", order_index: 23, options: ["Sim","Não","Talvez"] },
  { label: "Interesse em pós-impressão", field_type: "radio", db_column: "sdr_pos_impressao_interesse", required: false, placeholder: "", order_index: 24, options: ["Sim","Não","Talvez"] },
  { label: "Interesse em soluções", field_type: "radio", db_column: "sdr_solucoes_interesse", required: false, placeholder: "", order_index: 25, options: ["Sim","Não","Talvez"] },
  { label: "Interesse em dentística", field_type: "radio", db_column: "sdr_dentistica_interesse", required: false, placeholder: "", order_index: 26, options: ["Sim","Não","Talvez"] },
  { label: "Interesse em caracterização", field_type: "radio", db_column: "sdr_caracterizacao_interesse", required: false, placeholder: "", order_index: 27, options: ["Sim","Não","Talvez"] },
  // Profissional (extras)
  { label: "CNPJ", field_type: "text", db_column: "empresa_cnpj", required: false, placeholder: "00.000.000/0000-00", order_index: 28 },
  { label: "Razão Social", field_type: "text", db_column: "empresa_razao_social", required: false, placeholder: "Razão social da empresa", order_index: 29 },
  { label: "Segmento da empresa", field_type: "select", db_column: "empresa_segmento", required: false, placeholder: "Selecione", order_index: 30, options: ["Clínica odontológica","Laboratório de prótese","Universidade","Hospital","Indústria","Distribuidor","Outro"] },
  { label: "CPF", field_type: "text", db_column: "pessoa_cpf", required: false, placeholder: "000.000.000-00", order_index: 31 },
  { label: "Gênero", field_type: "select", db_column: "pessoa_genero", required: false, placeholder: "Selecione", order_index: 32, options: ["Masculino","Feminino","Outro","Prefiro não informar"] },
  // SDR Parâmetros
  { label: "Marca da impressora (parâmetros)", field_type: "text", db_column: "sdr_marca_impressora_param", required: false, placeholder: "Ex: MiiCraft, Formlabs", order_index: 33 },
  { label: "Modelo da impressora (parâmetros)", field_type: "text", db_column: "sdr_modelo_impressora_param", required: false, placeholder: "Ex: 125 Ultra Plus", order_index: 34 },
  { label: "Resina (parâmetros)", field_type: "text", db_column: "sdr_resina_param", required: false, placeholder: "Ex: SmartPrint Bio Gengiva", order_index: 35 },
  // SDR Suporte
  { label: "Equipamento (suporte)", field_type: "text", db_column: "sdr_suporte_equipamento", required: false, placeholder: "Ex: MiiCraft 125", order_index: 36 },
  { label: "Tipo de suporte", field_type: "select", db_column: "sdr_suporte_tipo", required: false, placeholder: "Selecione", order_index: 37, options: ["Instalação","Manutenção","Calibração","Software","Garantia","Dúvida técnica","Outro"] },
  { label: "Descrição do suporte", field_type: "textarea", db_column: "sdr_suporte_descricao", required: false, placeholder: "Descreva o problema ou necessidade", order_index: 38 },
  // Marketing
  { label: "Origem / Campanha", field_type: "text", db_column: "origem_campanha", required: false, placeholder: "Ex: Google Ads, Indicação", order_index: 39 },
  // Empresa extras
  { label: "Website da empresa", field_type: "text", db_column: "empresa_website", required: false, placeholder: "https://...", order_index: 40 },
  { label: "Inscrição Estadual", field_type: "text", db_column: "empresa_ie", required: false, placeholder: "IE", order_index: 41 },
  { label: "Porte da empresa", field_type: "select", db_column: "empresa_porte", required: false, placeholder: "Selecione", order_index: 42, options: ["MEI","ME","EPP","Médio","Grande"] },
  // Pessoa extras
  { label: "Data de nascimento", field_type: "text", db_column: "pessoa_nascimento", required: false, placeholder: "DD/MM/AAAA", order_index: 43 },
  { label: "LinkedIn", field_type: "text", db_column: "pessoa_linkedin", required: false, placeholder: "https://linkedin.com/in/...", order_index: 44 },
  { label: "Facebook", field_type: "text", db_column: "pessoa_facebook", required: false, placeholder: "https://facebook.com/...", order_index: 45 },
  // Comercial extras
  { label: "Informação desejada", field_type: "textarea", db_column: "informacao_desejada", required: false, placeholder: "O que gostaria de saber?", order_index: 46 },
  { label: "Temperatura do lead", field_type: "select", db_column: "temperatura_lead", required: false, placeholder: "Selecione", order_index: 47, options: ["Frio","Morno","Quente"] },
  { label: "País de origem", field_type: "select", db_column: "pais_origem", required: false, placeholder: "Selecione", order_index: 48, options: ["Brasil","Argentina","Chile","Colômbia","México","Peru","Portugal","Espanha","EUA","Outro"] },
  { label: "Código do contrato", field_type: "text", db_column: "codigo_contrato", required: false, placeholder: "Código interno", order_index: 49 },
  // CS & Suporte
  { label: "Treinamento CS", field_type: "select", db_column: "cs_treinamento", required: false, placeholder: "Selecione", order_index: 50, options: ["pendente","agendado","concluido"] },
  { label: "Data do treinamento", field_type: "text", db_column: "data_treinamento", required: false, placeholder: "DD/MM/AAAA", order_index: 51 },
  { label: "Data do contrato", field_type: "text", db_column: "data_contrato", required: false, placeholder: "DD/MM/AAAA", order_index: 52 },
  { label: "Reunião agendada?", field_type: "radio", db_column: "reuniao_agendada", required: false, placeholder: "", order_index: 53, options: ["Sim","Não"] },
  { label: "Data primeiro contato", field_type: "text", db_column: "data_primeiro_contato", required: false, placeholder: "DD/MM/AAAA", order_index: 54 },
  // Funil & Status
  { label: "Status da oportunidade", field_type: "select", db_column: "status_oportunidade", required: false, placeholder: "Selecione", order_index: 55, options: ["aberta","ganha","perdida"] },
  { label: "Valor da oportunidade", field_type: "number", db_column: "valor_oportunidade", required: false, placeholder: "R$ 0,00", order_index: 56 },
  { label: "Proprietário do lead (CRM)", field_type: "text", db_column: "proprietario_lead_crm", required: false, placeholder: "Nome do vendedor", order_index: 57 },
  { label: "Produto interesse (auto)", field_type: "text", db_column: "produto_interesse_auto", required: false, placeholder: "Detectado automaticamente", order_index: 58 },
  // Equipamentos Ativos (seriais)
  { label: "Scanner (modelo)", field_type: "text", db_column: "equip_scanner", required: false, placeholder: "Ex: Medit i700", order_index: 59 },
  { label: "Scanner (nº série)", field_type: "text", db_column: "equip_scanner_serial", required: false, placeholder: "Nº série", order_index: 60 },
  { label: "Impressora (modelo)", field_type: "text", db_column: "equip_impressora", required: false, placeholder: "Ex: MiiCraft 125", order_index: 61 },
  { label: "Impressora (nº série)", field_type: "text", db_column: "equip_impressora_serial", required: false, placeholder: "Nº série", order_index: 62 },
  { label: "CAD (modelo)", field_type: "text", db_column: "equip_cad", required: false, placeholder: "Ex: Exocad", order_index: 63 },
  { label: "CAD (nº série)", field_type: "text", db_column: "equip_cad_serial", required: false, placeholder: "Nº série", order_index: 64 },
  { label: "Pós-impressão (modelo)", field_type: "text", db_column: "equip_pos_impressao", required: false, placeholder: "Ex: Bre.Lux Power", order_index: 65 },
  { label: "Pós-impressão (nº série)", field_type: "text", db_column: "equip_pos_impressao_serial", required: false, placeholder: "Nº série", order_index: 66 },
  { label: "Notebook (modelo)", field_type: "text", db_column: "equip_notebook", required: false, placeholder: "Ex: Dell Precision", order_index: 67 },
  { label: "Notebook (nº série)", field_type: "text", db_column: "equip_notebook_serial", required: false, placeholder: "Nº série", order_index: 68 },
  { label: "Insumos adquiridos", field_type: "textarea", db_column: "insumos_adquiridos", required: false, placeholder: "Liste os insumos já adquiridos", order_index: 69 },
  // Marketing / UTM
  { label: "UTM Source", field_type: "text", db_column: "utm_source", required: false, placeholder: "google, facebook...", order_index: 70 },
  { label: "UTM Medium", field_type: "text", db_column: "utm_medium", required: false, placeholder: "cpc, email...", order_index: 71 },
  { label: "UTM Campaign", field_type: "text", db_column: "utm_campaign", required: false, placeholder: "nome_campanha", order_index: 72 },
  { label: "UTM Term", field_type: "text", db_column: "utm_term", required: false, placeholder: "palavra-chave", order_index: 73 },
  // Tags & Status
  { label: "Motivo de perda", field_type: "text", db_column: "motivo_perda", required: false, placeholder: "Motivo da perda", order_index: 74 },
  { label: "Comentário de perda", field_type: "textarea", db_column: "comentario_perda", required: false, placeholder: "Detalhes sobre a perda", order_index: 75 },
  { label: "ID Cliente Smart", field_type: "text", db_column: "id_cliente_smart", required: false, placeholder: "ID interno", order_index: 76 },
];

export function SmartOpsFormBuilder() {
  const [forms, setForms] = useState<SmartOpsForm[]>([]);
  const [kolReferralFormIds, setKolReferralFormIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [periodDays, setPeriodDays] = useState<number>(0);
  const [metricsByForm, setMetricsByForm] = useState<Record<string, FormMetrics>>({});
  const [shortLinksBySlug, setShortLinksBySlug] = useState<
    Record<string, { form?: ShortLinkInfo; landing_page?: ShortLinkInfo; whatsapp?: ShortLinkInfo; sdr?: ShortLinkInfo }>
  >({});
  const [landingBySlug, setLandingBySlug] = useState<Record<string, boolean>>({});
  const [generatingShort, setGeneratingShort] = useState<Record<string, ShortLinkTarget | null>>({});
  const [editingForm, setEditingForm] = useState<SmartOpsForm | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const handleEditorDirty = useCallback((d: boolean) => setEditorDirty(d), []);
  const [landingPageForm, setLandingPageForm] = useState<SmartOpsForm | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<"all" | "active" | "inactive">("all");
  const [newName, setNewName] = useState("");
  const [newPurpose, setNewPurpose] = useState("captacao");
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [editingMeta, setEditingMeta] = useState<SmartOpsForm | null>(null);
  const [metaName, setMetaName] = useState("");
  const [metaSlug, setMetaSlug] = useState("");
  const [metaTitle, setMetaTitle] = useState("");
  const [metaSubtitle, setMetaSubtitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");
  const [metaPurpose, setMetaPurpose] = useState("");
  const [metaColor, setMetaColor] = useState("");
  const [metaSuccess, setMetaSuccess] = useState("");
  const [metaRedirect, setMetaRedirect] = useState("");
  const [metaHeroImageUrl, setMetaHeroImageUrl] = useState("");
  const [metaHeroImageAlt, setMetaHeroImageAlt] = useState("");
  const [showHeroStudio, setShowHeroStudio] = useState(false);
  const [heroStudioForm, setHeroStudioForm] = useState<SmartOpsForm | null>(null);

  const [metaSeoTitle, setMetaSeoTitle] = useState("");
  const [metaSeoDescription, setMetaSeoDescription] = useState("");
  const [metaSeoKeywords, setMetaSeoKeywords] = useState("");
  const [metaIgTriggerEnabled, setMetaIgTriggerEnabled] = useState(false);
  const [metaIgTriggerKeyword, setMetaIgTriggerKeyword] = useState("");
  const [metaIgTriggerCta, setMetaIgTriggerCta] = useState("");
  const [metaIgTriggerDm, setMetaIgTriggerDm] = useState("");
  const [metaCampaignIdentifier, setMetaCampaignIdentifier] = useState("");
  const [metaProductCatalogId, setMetaProductCatalogId] = useState("");
  const [metaWorkflowStageTarget, setMetaWorkflowStageTarget] = useState("");
  const [metaDisplayMode, setMetaDisplayMode] = useState<"list" | "step" | "first_three">("list");
  const [metaShowProgress, setMetaShowProgress] = useState(true);
  // ------- Aparência (page builder) -------
  const [metaBgType, setMetaBgType] = useState<"solid" | "gradient" | "image">("solid");
  const [metaBgColor, setMetaBgColor] = useState("#ffffff");
  const [metaBgColorTo, setMetaBgColorTo] = useState("#f5f5f5");
  const [metaBgGradientAngle, setMetaBgGradientAngle] = useState(135);
  const [metaBgImageUrl, setMetaBgImageUrl] = useState("");
  const [metaBgOverlayOpacity, setMetaBgOverlayOpacity] = useState(0.5);
  const [metaThemeMode, setMetaThemeMode] = useState<"light" | "dark">("light");
  const [metaLayoutVariant, setMetaLayoutVariant] = useState<"split" | "centered" | "full">("split");
  const [metaFontHeading, setMetaFontHeading] = useState("Inter");
  const [metaFontBody, setMetaFontBody] = useState("Inter");
  const [metaButtonRadius, setMetaButtonRadius] = useState<"none" | "sm" | "md" | "lg" | "pill">("md");
  const [metaButtonShadow, setMetaButtonShadow] = useState<"none" | "sm" | "md" | "glow">("sm");
  // ------- Cores dos textos -------
  const [metaAutoContrast, setMetaAutoContrast] = useState(true);
  const [metaHeadingColor, setMetaHeadingColor] = useState("");
  const [metaBodyColor, setMetaBodyColor] = useState("");
  const [metaLabelColor, setMetaLabelColor] = useState("");
  const [metaMutedColor, setMetaMutedColor] = useState("");
  const [metaExtraSections, setMetaExtraSections] = useState<any[]>([]);
  const [metaCustomCss, setMetaCustomCss] = useState("");
  // Tracking
  const [metaTrackingGtm, setMetaTrackingGtm] = useState("");
  const [metaTrackingGa4, setMetaTrackingGa4] = useState("");
  const [metaTrackingMeta, setMetaTrackingMeta] = useState("");
  const [metaTrackingTiktok, setMetaTrackingTiktok] = useState("");
  const [metaTrackingExtra, setMetaTrackingExtra] = useState("");
  // Vendedor fixo (quando vazio → distribuição normal)
  const [metaForcedSeller, setMetaForcedSeller] = useState<string>("");
  const [activeSellers, setActiveSellers] = useState<{ id: string; nome_completo: string }[]>([]);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("team_members" as any)
        .select("id, nome_completo, piperun_owner_id, ativo, role")
        .eq("ativo", true)
        .order("nome_completo");
      const rows = ((data as any[]) || []).filter(
        (m) => Number(m.piperun_owner_id) > 0 && String(m.role || "").toLowerCase() === "vendedor",
      );
      setActiveSellers(rows.map((m) => ({ id: m.id, nome_completo: m.nome_completo })));
    })();
  }, []);


  const PRODUCTION_BASE = "https://www.smartdent.com.br";

  const fetchForms = async () => {
    const [{ data, error }, { data: professionals, error: referralError }] = await Promise.all([
      supabase.from("smartops_forms" as any).select("*").order("created_at", { ascending: false }),
      supabase.from("lia_attendances").select("prof_kol_form_ids").is("merged_into", null)
        .not("prof_kol_form_ids", "is", null).neq("prof_kol_form_ids", "[]"),
    ]);
    if (referralError) console.warn("[kol-referral-forms]", referralError);
    else {
      const ids = new Set<string>();
      for (const professional of professionals ?? []) {
        if (!Array.isArray(professional.prof_kol_form_ids)) continue;
        for (const ref of professional.prof_kol_form_ids) {
          if (ref && typeof ref === "object" && !Array.isArray(ref) && typeof ref.id === "string") ids.add(ref.id);
        }
      }
      setKolReferralFormIds(ids);
    }
    if (!error && data) setForms(data as any);
    setLoading(false);
  };

  const fetchMetrics = async (days: number) => {
    const [{ data, error }, rev] = await Promise.all([
      (supabase as any).rpc("fn_form_metrics", { p_period_days: days }),
      (supabase as any).rpc("fn_form_revenue", { p_period_days: days }),
    ]);
    if (error) {
      console.error("[fn_form_metrics]", error);
      return;
    }
    if (rev?.error) console.error("[fn_form_revenue]", rev.error);
    const revMap: Record<string, number> = {};
    (rev?.data || []).forEach((r: any) => { revMap[r.form_id] = Number(r.revenue) || 0; });
    const map: Record<string, FormMetrics> = {};
    (data || []).forEach((row: any) => {
      map[row.form_id] = {
        visitors: Number(row.visitors) || 0,
        unique_visitors: Number(row.unique_visitors) || 0,
        leads: Number(row.leads) || 0,
        deals_won: Number(row.deals_won) || 0,
        revenue: revMap[row.form_id] ?? 0,
        daily_series: Array.isArray(row.daily_series) ? row.daily_series : [],
      };
    });
    setMetricsByForm(map);
  };

  useEffect(() => { fetchForms(); }, []);
  useEffect(() => { fetchMetrics(periodDays); }, [periodDays, forms.length]);

  const fetchShortLinks = async (slugs: string[]) => {
    if (slugs.length === 0) return;
    const { data } = await (supabase as any)
      .from("smartops_short_links")
      .select("short_code, form_slug, default_target, click_count")
      .in("form_slug", slugs);
    const map: Record<string, { form?: ShortLinkInfo; landing_page?: ShortLinkInfo; whatsapp?: ShortLinkInfo; sdr?: ShortLinkInfo }> = {};
    (data || []).forEach((row: any) => {
      const bucket = (map[row.form_slug] = map[row.form_slug] || {});
      const info: ShortLinkInfo = {
        short_code: row.short_code,
        click_count: Number(row.click_count) || 0,
      };
      if (row.default_target === "landing_page") bucket.landing_page = info;
      else if (row.default_target === "whatsapp") bucket.whatsapp = info;
      else if (row.default_target === "sdr") bucket.sdr = info;
      else bucket.form = info;
    });
    setShortLinksBySlug(map);
  };

  const fetchLandingPages = async (ids: string[]) => {
    if (ids.length === 0) return;
    const { data } = await (supabase as any)
      .from("smartops_form_landing_pages")
      .select("form_id")
      .eq("status", "published")
      .in("form_id", ids);
    const bySlug: Record<string, boolean> = {};
    const idToSlug = new Map(forms.map((f) => [f.id, f.slug]));
    (data || []).forEach((row: any) => {
      const slug = idToSlug.get(row.form_id);
      if (slug) bySlug[slug] = true;
    });
    setLandingBySlug(bySlug);
  };

  useEffect(() => {
    const slugs = forms.map((f) => f.slug).filter(Boolean);
    const ids = forms.map((f) => f.id);
    fetchShortLinks(slugs);
    fetchLandingPages(ids);
  }, [forms.length]);

  const handleGenerateShortLink = async (slug: string, target: ShortLinkTarget) => {
    setGeneratingShort((s) => ({ ...s, [slug]: target }));
    try {
      const { data, error } = await (supabase as any).rpc("generate_short_link", {
        p_form_slug: slug,
        p_target: target,
      });
      if (error) throw error;
      const code = String(data);
      setShortLinksBySlug((prev) => {
        const bucket = { ...(prev[slug] || {}) };
        const info: ShortLinkInfo = { short_code: code, click_count: 0 };
        if (target === "landing_page") bucket.landing_page = info;
        else if (target === "whatsapp") bucket.whatsapp = info;
        else if (target === "sdr") bucket.sdr = info;
        else bucket.form = info;
        return { ...prev, [slug]: bucket };
      });
      const url = `https://s.smartdent.com.br/${code}`;
      try {
        await navigator.clipboard.writeText(url);
        toast.success(`Link curto criado e copiado: ${url}`);
      } catch {
        toast.success(`Link curto criado: ${url}`);
      }
    } catch (e: any) {
      console.error("[generate_short_link]", e);
      toast.error(e?.message || "Falha ao gerar link curto");
    } finally {
      setGeneratingShort((s) => ({ ...s, [slug]: null }));
    }
  };

  const generateSlug = (text: string) =>
    text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\w\s-]/g, "").replace(/\s+/g, "-").replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "").trim();

  const normalizeSearch = (text: string) =>
    text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

  const getFormListGroup = (form: SmartOpsForm) =>
    kolReferralFormIds.has(form.id) || form.form_purpose === "insercao_crm" || /^#\s*-\s*indicacao\s*-/i.test(normalizeSearch(form.name))
      ? REFERRAL_GROUP
      : /^#\s*-\s*grupo whatsapp\s*-/i.test(normalizeSearch(form.name))
        ? WA_GROUP_GROUP
        : (form as any).is_commercial_campaign === true || /^#\s*-\s*campanha comercial\s*-/i.test(normalizeSearch(form.name))
          ? COMMERCIAL_CAMPAIGN_GROUP
          : form.form_purpose;

  const matchesSearch = (form: SmartOpsForm) => {
    if (!searchQuery.trim()) return true;
    const term = normalizeSearch(searchQuery);
    const haystack = [
      form.name,
      form.slug,
      PURPOSE_CONFIG[form.form_purpose]?.label,
      FORM_LIST_GROUPS[getFormListGroup(form)]?.label,
    ]
      .filter(Boolean)
      .map((s) => normalizeSearch(String(s)))
      .join(" ");
    return haystack.includes(term);
  };

  const matchesFilters = (form: SmartOpsForm) => {
    const activeMatch =
      activeFilter === "all"
        ? true
        : activeFilter === "active"
          ? form.active
          : !form.active;
    return activeMatch && matchesSearch(form);
  };

  const handleCreate = async () => {
    if (!newName.trim()) return;
    if (newPurpose === "sdr_captacao" || newPurpose === WA_GROUP_GROUP || newPurpose === COMMERCIAL_CAMPAIGN_GROUP) {
      // Sequência padrão de perguntas (exocad DentalCad RMS) clonada no servidor.
      const { error } = await (supabase as any).rpc("fn_create_form_standard_flow", {
        p_name: newName.trim(),
        p_kind: newPurpose,
      });
      if (error) {
        toast.error(`Erro: ${error.message}`);
        return;
      }
      toast.success("Formulário criado com o fluxo padrão de perguntas (inativo até você publicar).");
      setNewName("");
      setShowCreate(false);
      fetchForms();
      return;
    }
    const slug = generateSlug(newName);
    const { error } = await supabase.from("smartops_forms" as any).insert({
      name: newName.trim(),
      slug,
      form_purpose: newPurpose,
    } as any);
    if (error) {
      toast.error(`Erro: ${error.message}`);
      return;
    }
    toast.success("Formulário criado!");
    setNewName("");
    setShowCreate(false);
    fetchForms();
  };

  const handleCreateBaseForm = async () => {
    const slug = `formulario-base-${Date.now()}`;
    const { data: formData, error: formError } = await supabase
      .from("smartops_forms" as any)
      .insert({
        name: "📋 Formulário Base (todos os campos)",
        slug,
        form_purpose: "captacao",
        title: "Formulário SmartDent 3D",
        subtitle: "Preencha seus dados para atendimento especializado",
        description: "Formulário completo com todos os campos disponíveis no sistema.",
        active: true,
      } as any)
      .select("id")
      .single();

    if (formError || !formData) {
      toast.error(`Erro: ${formError?.message}`);
      return;
    }

    const formId = (formData as any).id;
    const fieldsToInsert = BASE_FORM_FIELDS.map((f) => ({
      form_id: formId,
      label: f.label,
      field_type: f.field_type,
      db_column: f.db_column,
      required: f.required,
      placeholder: f.placeholder || null,
      order_index: f.order_index,
      options: f.options || null,
    }));

    const { error: fieldsError } = await supabase
      .from("smartops_form_fields" as any)
      .insert(fieldsToInsert as any);

    if (fieldsError) {
      toast.error(`Erro nos campos: ${fieldsError.message}`);
      return;
    }

    toast.success("Formulário base criado com 27 campos!");
    fetchForms();
  };

  const handleDuplicate = async (form: SmartOpsForm) => {
    // Duplicação atômica no banco (form + campos), com checagem de permissão server-side.
    const { data: newId, error } = await (supabase as any).rpc("fn_duplicate_smartops_form", {
      p_form_id: form.id,
    });

    if (error || !newId) {
      console.error("[handleDuplicate]", error);
      const msg = error?.message || "";
      toast.error(
        msg.includes("sem_permissao")
          ? "Sem permissão para duplicar formulários."
          : `Falha ao duplicar: ${msg || "erro desconhecido"}`,
      );
      return;
    }

    // A cópia nasce inativa: limpar busca/filtro para ela não ficar escondida na lista.
    setSearchQuery("");
    setActiveFilter("all");
    await fetchForms();
    toast.success("Formulário duplicado! A cópia está inativa — ative quando estiver pronta.");
  };


  // Abre sempre a versão atual do banco: o item da lista pode estar velho e,
  // salvo por cima, desfaria o que foi gravado no editor do formulário.
  const openEditMeta = async (listForm: SmartOpsForm) => {
    const { data: fresh } = await supabase.from("smartops_forms" as any).select("*").eq("id", listForm.id).maybeSingle();
    const form = ((fresh as unknown as SmartOpsForm) ?? listForm);
    setMetaName(form.name);
    setMetaSlug(form.slug || "");
    setMetaTitle(form.title || "");
    setMetaSubtitle(form.subtitle || "");
    setMetaDescription(form.description || "");
    setMetaPurpose(form.form_purpose);
    setMetaColor(form.theme_color || "");
    setMetaSuccess(form.success_message || "");
    setMetaRedirect(form.success_redirect_url || "");
    setMetaHeroImageUrl(form.hero_image_url || "");
    setMetaHeroImageAlt(form.hero_image_alt || "");
    setShowHeroStudio(false);

    setMetaSeoTitle((form as any).seo_title || "");
    setMetaSeoDescription((form as any).seo_description || "");
    setMetaSeoKeywords((form as any).seo_keywords || "");
    setMetaIgTriggerEnabled(!!(form as any).ig_trigger_enabled);
    setMetaIgTriggerKeyword((form as any).ig_trigger_keyword || "");
    setMetaIgTriggerCta((form as any).ig_trigger_cta || "");
    setMetaIgTriggerDm((form as any).ig_trigger_dm_message || "");
    setMetaCampaignIdentifier(form.campaign_identifier || "");
    setMetaProductCatalogId(form.product_catalog_id || "");
    setMetaWorkflowStageTarget(form.workflow_stage_target || "");
    setMetaDisplayMode(
      (form.display_mode as any) === "step"
        ? "step"
        : (form.display_mode as any) === "first_three"
          ? "first_three"
          : "list",
    );
    setMetaShowProgress(form.show_progress !== false);
    const f: any = form;
    setMetaBgType((f.bg_type as any) || "solid");
    setMetaBgColor(f.bg_color || "#ffffff");
    setMetaBgColorTo(f.bg_color_to || "#f5f5f5");
    setMetaBgGradientAngle(f.bg_gradient_angle ?? 135);
    setMetaBgImageUrl(f.bg_image_url || "");
    setMetaBgOverlayOpacity(f.bg_overlay_opacity ?? 0.5);
    setMetaThemeMode((f.theme_mode as any) || "light");
    setMetaLayoutVariant((f.layout_variant as any) || "split");
    setMetaFontHeading(f.font_heading || "Inter");
    setMetaFontBody(f.font_body || "Inter");
    setMetaButtonRadius((f.button_radius as any) || "md");
    setMetaButtonShadow((f.button_shadow as any) || "sm");
    setMetaAutoContrast(f.auto_contrast !== false);
    setMetaHeadingColor(f.heading_color || "");
    setMetaBodyColor(f.body_color || "");
    setMetaLabelColor(f.label_color || "");
    setMetaMutedColor(f.muted_color || "");
    setMetaExtraSections(Array.isArray(f.extra_sections) ? f.extra_sections : []);
    setMetaCustomCss(f.custom_css || "");
    setMetaTrackingGtm(f.tracking_gtm_id ?? "GTM-NZ64Q899");
    setMetaTrackingGa4(f.tracking_ga4_id ?? "G-1411Z6YVPY");
    setMetaTrackingMeta(f.tracking_meta_pixel_id ?? "167413567155597");
    setMetaTrackingTiktok(f.tracking_tiktok_pixel_id ?? "D05CI83C77UE5QUU9FR0");
    setMetaTrackingExtra(f.tracking_extra_head ?? "");
    setMetaForcedSeller(f.forced_seller_team_member_id || "");

    setEditingMeta(form);
  };

  const handleSaveMeta = async () => {
    if (!editingMeta || !metaName.trim()) return;
    const nextSlug = generateSlug(metaSlug) || editingMeta.slug;
    if (nextSlug !== editingMeta.slug) {
      const { data: conflict } = await supabase.from("smartops_forms" as any)
        .select("id")
        .eq("slug", nextSlug)
        .neq("id", editingMeta.id)
        .maybeSingle();
      if (conflict) {
        toast.error("Este slug já está em uso por outro formulário.");
        return;
      }
    }
    const slugChanged = nextSlug !== editingMeta.slug;
    const { data: saved, error } = await supabase.from("smartops_forms" as any)
      .update({
        name: metaName.trim(),
        slug: nextSlug,
        title: metaTitle || null,
        subtitle: metaSubtitle || null,
        description: metaDescription || null,
        form_purpose: metaPurpose,
        theme_color: metaColor || null,
        success_message: metaSuccess || null,
        success_redirect_url: metaRedirect || null,
        hero_image_url: metaHeroImageUrl || null,
        hero_image_alt: metaHeroImageAlt || null,
        seo_title: metaSeoTitle.trim() || null,
        seo_description: metaSeoDescription.trim() || null,
        seo_keywords: metaSeoKeywords.trim() || null,
        ig_trigger_enabled: metaIgTriggerEnabled,
        ig_trigger_keyword: metaIgTriggerKeyword.trim().toUpperCase() || null,
        ig_trigger_cta: metaIgTriggerCta.trim() || null,
        ig_trigger_dm_message: metaIgTriggerDm.trim() || null,
        campaign_identifier: metaCampaignIdentifier || null,
        product_catalog_id: metaProductCatalogId || null,
        workflow_stage_target: metaWorkflowStageTarget || null,
        display_mode: metaDisplayMode,
        show_progress: metaShowProgress,
        bg_type: metaBgType,
        bg_color: metaBgColor || null,
        bg_color_to: metaBgColorTo || null,
        bg_gradient_angle: metaBgGradientAngle,
        bg_image_url: metaBgImageUrl || null,
        bg_overlay_opacity: metaBgOverlayOpacity,
        theme_mode: metaThemeMode,
        layout_variant: metaLayoutVariant,
        font_heading: metaFontHeading || null,
        font_body: metaFontBody || null,
        button_radius: metaButtonRadius,
        button_shadow: metaButtonShadow,
        auto_contrast: metaAutoContrast,
        heading_color: metaAutoContrast ? null : (metaHeadingColor || null),
        body_color: metaAutoContrast ? null : (metaBodyColor || null),
        label_color: metaAutoContrast ? null : (metaLabelColor || null),
        muted_color: metaAutoContrast ? null : (metaMutedColor || null),
        extra_sections: metaExtraSections,
        custom_css: metaCustomCss || null,
        tracking_gtm_id: metaTrackingGtm.trim() || null,
        tracking_ga4_id: metaTrackingGa4.trim() || null,
        tracking_meta_pixel_id: metaTrackingMeta.trim() || null,
        tracking_tiktok_pixel_id: metaTrackingTiktok.trim() || null,
        tracking_extra_head: metaTrackingExtra.trim() || null,
        forced_seller_team_member_id: metaForcedSeller || null,

      } as any)
      .eq("id", editingMeta.id)
      .eq("updated_at", (editingMeta as any).updated_at)
      .select("id");
    if (error) { toast.error(error.message); return; }
    if (!saved?.length) {
      toast.error("Este formulário foi salvo em outra tela ou aba depois que você abriu esta janela. Nada foi gravado para não desfazer a outra alteração; feche e abra de novo.", { duration: 12000 });
      return;
    }
    toast.success("Formulário atualizado!");
    setEditingMeta(null);
    fetchForms();
  };

  const toggleActive = async (form: SmartOpsForm) => {
    await supabase.from("smartops_forms" as any)
      .update({ active: !form.active } as any)
      .eq("id", form.id);
    fetchForms();
  };

  const toggleBio = async (form: any, target: "form" | "landing_page") => {
    const column = target === "form" ? "bio_enabled_form" : "bio_enabled_landing";
    const next = !form[column];
    const { error } = await supabase.from("smartops_forms" as any)
      .update({ [column]: next } as any)
      .eq("id", form.id);
    if (error) {
      toast.error("Falha ao atualizar Link da Bio");
      return;
    }
    toast.success(
      `${target === "form" ? "Formulário" : "Landing page"} ${next ? "disponível" : "removido"} no Link da Bio`,
    );
    fetchForms();
  };

  const deleteForm = async (id: string) => {
    if (!confirm("Excluir formulário e todos os campos?")) return;
    await supabase.from("smartops_forms" as any).delete().eq("id", id);
    toast.success("Formulário excluído");
    fetchForms();
  };

  const getFormUrl = (slug: string) => `${PRODUCTION_BASE}/f/${slug}`;

  const copyEmbed = (slug: string, formName: string) => {
    const url = getFormUrl(slug);
    const code = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${formName} | SmartDent 3D</title>
  <meta name="description" content="${formName} - Formulário SmartDent 3D. Preencha e receba atendimento especializado." />
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="${url}" />
  <!-- Open Graph -->
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${formName} | SmartDent 3D" />
  <meta property="og:description" content="${formName} - Formulário SmartDent 3D." />
  <meta property="og:url" content="${url}" />
  <meta property="og:site_name" content="Smart Dent | Fluxo Digital" />
  <meta property="og:locale" content="pt_BR" />
  <!-- Geo -->
  <meta name="geo.region" content="BR-SP" />
  <meta name="geo.placename" content="São Carlos" />
  <meta name="geo.position" content="-22.0154;-47.8911" />
  <meta name="ICBM" content="-22.0154, -47.8911" />
  <!-- Schema.org -->
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "name": "${formName}",
    "url": "${url}",
    "publisher": {
      "@type": "Organization",
      "name": "SmartDent 3D",
      "url": "https://www.smartdent.com.br"
    }
  }
  </script>
  <style>
    body { margin: 0; padding: 0; font-family: sans-serif; }
    iframe { border: none; width: 100%; min-height: 600px; }
  </style>
</head>
<body>
  <iframe src="${url}" width="100%" height="700" frameborder="0" title="${formName}" loading="lazy"></iframe>
</body>
</html>`;
    navigator.clipboard.writeText(code);
    toast.success("HTML embed com SEO/GEO copiado!");
  };

  const copyLink = (slug: string) => {
    navigator.clipboard.writeText(getFormUrl(slug));
    toast.success("Link copiado!");
  };

  if (editingForm) {
    const purposeCfg = PURPOSE_CONFIG[editingForm.form_purpose];
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => {
            if (editorDirty && !window.confirm("Há botões ou configurações não salvos neste formulário. Sair sem salvar?")) return;
            setEditorDirty(false);
            setEditingForm(null);
            fetchForms();
          }}>
            ← Voltar
          </Button>
          <h3 className="font-semibold text-lg">{editingForm.name}</h3>
          {purposeCfg && (
            <Badge className={purposeCfg.color}>{purposeCfg.label}</Badge>
          )}
        </div>
        {editingForm.form_purpose === "sdr_captacao" ? (
          <div className="space-y-4">
            <AttendanceChannelMetrics formId={editingForm.id} />
            <SmartOpsSdrCaptacaoEditor form={editingForm as any} onDirtyChange={handleEditorDirty} />
          </div>
        ) : editingForm.form_purpose === "feira_evento" ? (
          <>
            <FeiraEventoConfig formId={editingForm.id} onDirtyChange={handleEditorDirty} />
            <SmartOpsFormEditor formId={editingForm.id} />
          </>
        ) : editingForm.form_purpose === "credenciamento" ? (
          <>
            <CredenciamentoConfig formId={editingForm.id} />
            <SmartOpsFormEditor formId={editingForm.id} />
          </>
        ) : (
          <SmartOpsFormEditor formId={editingForm.id} />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h3 className="font-semibold text-lg">Formulários</h3>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={handleCreateBaseForm}>
            <FileText className="w-4 h-4 mr-1" /> Criar Formulário Base
          </Button>
          <Dialog open={showCreate} onOpenChange={setShowCreate}>
            <DialogTrigger asChild>
              <Button size="sm"><Plus className="w-4 h-4 mr-1" /> Novo Formulário</Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Novo Formulário — Selecione o tipo</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                {/* Tipo: SDR — Captação (habilitado) */}
                <button
                  className="w-full text-left rounded-lg border-2 border-sky-300 bg-sky-50 p-3 hover:bg-sky-100 transition-colors"
                  onClick={() => {
                    setNewPurpose("sdr_captacao");
                    setTimeout(() => nameInputRef.current?.focus(), 50);
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-sky-800 text-sm">SDR — Captação</p>
                      <p className="text-xs text-sky-600 mt-0.5">Formulário público de captação de leads</p>
                    </div>
                    {newPurpose === "sdr_captacao" && (
                      <span className="text-xs bg-sky-600 text-white px-2 py-0.5 rounded">Selecionado</span>
                    )}
                  </div>
                </button>

                {/* Tipo: Acesso a grupos de WhatsApp */}
                <button
                  className="w-full text-left rounded-lg border-2 border-emerald-300 bg-emerald-50 p-3 hover:bg-emerald-100 transition-colors"
                  onClick={() => {
                    setNewPurpose(WA_GROUP_GROUP);
                    setTimeout(() => nameInputRef.current?.focus(), 50);
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-emerald-800 text-sm">Acesso a grupos de WhatsApp</p>
                      <p className="text-xs text-emerald-700 mt-0.5">Mesmo fluxo de perguntas do exocad RMS; nome "# - GRUPO WHATSAPP - ..."</p>
                    </div>
                    {newPurpose === WA_GROUP_GROUP && (
                      <span className="text-xs bg-emerald-600 text-white px-2 py-0.5 rounded">Selecionado</span>
                    )}
                  </div>
                </button>

                {/* Tipo: Campanhas comerciais */}
                <button
                  className="w-full text-left rounded-lg border-2 border-rose-300 bg-rose-50 p-3 hover:bg-rose-100 transition-colors"
                  onClick={() => {
                    setNewPurpose(COMMERCIAL_CAMPAIGN_GROUP);
                    setTimeout(() => nameInputRef.current?.focus(), 50);
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-rose-800 text-sm">Campanhas comerciais</p>
                      <p className="text-xs text-rose-700 mt-0.5">Conversa no WhatsApp com botões "O que você busca nesta promoção?" e ida automática ao grupo; nome "# - CAMPANHA COMERCIAL - ..."</p>
                    </div>
                    {newPurpose === COMMERCIAL_CAMPAIGN_GROUP && (
                      <span className="text-xs bg-rose-600 text-white px-2 py-0.5 rounded">Selecionado</span>
                    )}
                  </div>
                </button>

                {/* Tipo: Feiras e eventos (habilitado) */}
                <button
                  className="w-full text-left rounded-lg border-2 border-amber-300 bg-amber-50 p-3 hover:bg-amber-100 transition-colors"
                  onClick={() => {
                    setNewPurpose("feira_evento");
                    setTimeout(() => nameInputRef.current?.focus(), 50);
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-amber-800 text-sm">Feiras e eventos</p>
                      <p className="text-xs text-amber-700 mt-0.5">
                        Evento associado, lista de consultores e categorias habilitadas
                      </p>
                    </div>
                    {newPurpose === "feira_evento" && (
                      <span className="text-xs bg-amber-600 text-white px-2 py-0.5 rounded">Selecionado</span>
                    )}
                  </div>
                </button>

                {/* Tipo: Credenciamento (habilitado) */}
                <button
                  className="w-full text-left rounded-lg border-2 border-violet-300 bg-violet-50 p-3 hover:bg-violet-100 transition-colors"
                  onClick={() => {
                    setNewPurpose("credenciamento");
                    setTimeout(() => nameInputRef.current?.focus(), 50);
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-violet-800 text-sm">Credenciamento</p>
                      <p className="text-xs text-violet-700 mt-0.5">
                        Candidatura vinculada à ficha de um profissional
                      </p>
                    </div>
                    {newPurpose === "credenciamento" && (
                      <span className="text-xs bg-violet-600 text-white px-2 py-0.5 rounded">Selecionado</span>
                    )}
                  </div>
                </button>

                {/* Tipos desabilitados */}
                {(["cm_update_deal", "cs_update_deals", "st_update_deals"] as const).map((key) => {
                  const cfg = PURPOSE_CONFIG[key];
                  return (
                    <div
                      key={key}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 opacity-60 cursor-not-allowed"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium text-slate-500 text-sm flex items-center gap-1.5">
                            <Lock className="w-3 h-3" />
                            {cfg.label}
                          </p>
                          <p className="text-xs text-slate-400 mt-0.5">{cfg.description}</p>
                        </div>
                        <span className="text-xs bg-slate-200 text-slate-500 px-2 py-0.5 rounded">Em breve</span>
                      </div>
                    </div>
                  );
                })}

                <hr className="my-1" />
                <div className="space-y-2">
                  <p className="text-xs text-slate-600">
                    {newPurpose === "sdr_captacao" || newPurpose === WA_GROUP_GROUP || newPurpose === COMMERCIAL_CAMPAIGN_GROUP || newPurpose === "feira_evento" || newPurpose === "credenciamento"
                      ? "Digite um nome interno e clique em Criar."
                      : "Selecione um tipo acima para continuar."}
                  </p>
                  <Input
                    ref={nameInputRef}
                    placeholder="Nome do formulário (interno)"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                  />
                  <Button
                    onClick={handleCreate}
                    className="w-full"
                    disabled={
                      (newPurpose !== "sdr_captacao" && newPurpose !== WA_GROUP_GROUP && newPurpose !== COMMERCIAL_CAMPAIGN_GROUP && newPurpose !== "feira_evento" && newPurpose !== "credenciamento") ||
                      !newName.trim()
                    }
                  >
                    {newPurpose === "feira_evento"
                      ? "Criar formulário Feiras e eventos"
                      : newPurpose === "credenciamento"
                        ? "Criar formulário de Credenciamento"
                        : newPurpose === WA_GROUP_GROUP
                        ? "Criar formulário de Acesso a grupos de WhatsApp"
                        : newPurpose === COMMERCIAL_CAMPAIGN_GROUP
                        ? "Criar formulário de Campanha comercial"
                        : "Criar formulário SDR — Captação"}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>

        <Dialog open={!!heroStudioForm} onOpenChange={(o) => !o && setHeroStudioForm(null)}>
          <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Hero por IA — {heroStudioForm?.name}</DialogTitle>
            </DialogHeader>
            {heroStudioForm && (
              <FormHeroImageStudio
                formId={heroStudioForm.id}
                onApplied={() => fetchForms()}
              />
            )}
          </DialogContent>
        </Dialog>

        <Dialog open={!!editingMeta} onOpenChange={(o) => !o && setEditingMeta(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Editar Formulário</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Nome interno (admin)</label>
                <Input value={metaName} onChange={(e) => setMetaName(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium">Slug (URL pública)</label>
                <div className="flex items-center gap-1">
                  <span className="text-xs text-muted-foreground whitespace-nowrap">/f/</span>
                  <Input value={metaSlug} onChange={(e) => setMetaSlug(e.target.value)} placeholder="meu-formulario" />
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Usado na URL pública do formulário e da landing page. Ao alterar, links antigos (inclusive encurtados) deixam de funcionar.
                </p>
              </div>
              <div>
                <label className="text-xs font-medium">Título público (web)</label>
                <Input value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} placeholder="Ex: Cadastre-se para receber atendimento" />
                <p className="text-xs text-muted-foreground mt-1">Aparece como título principal na página do formulário.</p>
              </div>
              <div>
                <label className="text-xs font-medium">Subtítulo (web)</label>
                <Input value={metaSubtitle} onChange={(e) => setMetaSubtitle(e.target.value)} placeholder="Ex: Preencha os dados abaixo" />
              </div>
              <div>
                <label className="text-xs font-medium">Descrição (web)</label>
                <Textarea value={metaDescription} onChange={(e) => setMetaDescription(e.target.value)} placeholder="Texto descritivo exibido na página pública" rows={3} />
              </div>
              <div>
                <label className="text-xs font-medium">Finalidade</label>
                <Select value={metaPurpose} onValueChange={setMetaPurpose}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(PURPOSE_CONFIG).map(([key, cfg]) => (
                      <SelectItem key={key} value={key} disabled={cfg.disabled}>
                        {cfg.label}{cfg.disabled ? " (em breve)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium">Cor tema (hex)</label>
                <Input value={metaColor} onChange={(e) => setMetaColor(e.target.value)} placeholder="#3b82f6" />
              </div>
              <div>
                <label className="text-xs font-medium">Mensagem de sucesso</label>
                <Input value={metaSuccess} onChange={(e) => setMetaSuccess(e.target.value)} placeholder="Obrigado pelo envio!" />
              </div>
              <div>
                <label className="text-xs font-medium">URL de redirecionamento após envio</label>
                <Input value={metaRedirect} onChange={(e) => setMetaRedirect(e.target.value)} placeholder="https://www.smartdent.com.br/obrigado" />
                <p className="text-xs text-muted-foreground mt-1">Se preenchido, redireciona o lead para esta URL após o envio.</p>
              </div>

              {/* Campos Fase 2 — visíveis para todos os tipos (safe para valores nulos em tipos legados) */}
              <div className="border-t pt-3 space-y-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">SDR-Captação / Workflow</p>
                <div>
                  <label className="text-xs font-medium">Imagem HERO</label>
                  <div className="mt-1 mb-2">
                    <CoverImageUpload value={metaHeroImageUrl} onChange={setMetaHeroImageUrl} />
                  </div>
                  <Input value={metaHeroImageUrl} onChange={(e) => setMetaHeroImageUrl(e.target.value)} placeholder="ou cole a URL: https://..." />
                </div>
                <div>
                  <label className="text-xs font-medium">ALT da imagem HERO</label>
                  <Input value={metaHeroImageAlt} onChange={(e) => setMetaHeroImageAlt(e.target.value)} placeholder="Descrição da imagem" />
                </div>
                {editingMeta && (
                  <div className="rounded-md border p-3 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Hero por IA — deste formulário
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant={showHeroStudio ? "secondary" : "outline"}
                        onClick={() => setShowHeroStudio((v) => !v)}
                      >
                        {showHeroStudio ? "Fechar gerador" : "Gerar imagem HERO por IA"}
                      </Button>
                    </div>
                    {showHeroStudio && (
                      <FormHeroImageStudio
                        formId={editingMeta.id}
                        onApplied={async (url) => {
                          setMetaHeroImageUrl(url);
                          // A imagem já foi gravada: acompanha a nova versão para o "Salvar" desta janela não ser recusado.
                          const { data: fresh } = await supabase.from("smartops_forms" as any).select("updated_at").eq("id", editingMeta.id).maybeSingle();
                          if (fresh) setEditingMeta((cur) => (cur ? ({ ...cur, updated_at: (fresh as any).updated_at } as any) : cur));
                        }}
                      />
                    )}
                  </div>
                )}

                <div>
                  <label className="text-xs font-medium">Vendedor responsável (opcional)</label>
                  <Select
                    value={metaForcedSeller || "__none__"}
                    onValueChange={(v) => setMetaForcedSeller(v === "__none__" ? "" : v)}
                  >
                    <SelectTrigger><SelectValue placeholder="Distribuição normal" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Distribuição normal (round robin)</SelectItem>
                      {activeSellers.map((s) => (
                        <SelectItem key={s.id} value={s.id}>{s.nome_completo}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Quando selecionado, todo lead deste formulário entra no deal com este vendedor. Vazio = rota de distribuição normal.
                  </p>
                </div>

                <div>

                  <label className="text-xs font-medium">Identificador de campanha</label>
                  <Input value={metaCampaignIdentifier} onChange={(e) => setMetaCampaignIdentifier(e.target.value)} placeholder="ex: feira-cbo-2026" />
                </div>
                <div>
                  <label className="text-xs font-medium">Etapa Workflow (workflow_stage_target)</label>
                  <Input value={metaWorkflowStageTarget} onChange={(e) => setMetaWorkflowStageTarget(e.target.value)} placeholder="ex: 1_captura_digital__scanner_intraoral" />
                </div>
              </div>

              {/* SEO */}
              <div className="border-t pt-3 space-y-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">SEO</p>
                <div>
                  <label className="text-xs font-medium">Título SEO ({metaSeoTitle.length}/60)</label>
                  <Input
                    value={metaSeoTitle}
                    maxLength={70}
                    onChange={(e) => setMetaSeoTitle(e.target.value)}
                    placeholder="ex: Scanner Intraoral Medit i700 | Smart Dent"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium">Meta descrição ({metaSeoDescription.length}/155)</label>
                  <Textarea
                    value={metaSeoDescription}
                    maxLength={200}
                    rows={3}
                    onChange={(e) => setMetaSeoDescription(e.target.value)}
                    placeholder="Resumo em até 155 caracteres que aparece no Google."
                  />
                </div>
                <div>
                  <label className="text-xs font-medium">Palavras-chave</label>
                  <Input
                    value={metaSeoKeywords}
                    onChange={(e) => setMetaSeoKeywords(e.target.value)}
                    placeholder="scanner intraoral, smart dent, odontologia digital"
                  />
                </div>
              </div>

              {/* Trigger Instagram */}
              <div className="border-t pt-3 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    Trigger Instagram (comentário → DM)
                  </p>
                  <Switch checked={metaIgTriggerEnabled} onCheckedChange={setMetaIgTriggerEnabled} />
                </div>
                <div>
                  <label className="text-xs font-medium">Palavra do comentário (trigger)</label>
                  <Input
                    value={metaIgTriggerKeyword}
                    onChange={(e) => setMetaIgTriggerKeyword(e.target.value.toUpperCase())}
                    placeholder="ex: EDGE"
                  />
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Única por formulário ativo. Usada para identificar o comentário e disparar a DM.
                  </p>
                </div>
                <div>
                  <label className="text-xs font-medium">Chamada para ação (post/legenda)</label>
                  <Input
                    value={metaIgTriggerCta}
                    onChange={(e) => setMetaIgTriggerCta(e.target.value)}
                    placeholder={`Comente ${metaIgTriggerKeyword || "EDGE"} para receber as informações`}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium">Mensagem da DM</label>
                  <Textarea
                    value={metaIgTriggerDm}
                    rows={3}
                    onChange={(e) => setMetaIgTriggerDm(e.target.value)}
                    placeholder="Oi! Aqui está o link com todas as informações: {{link}}"
                  />
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Use <code>{"{{link}}"}</code> para inserir o link do formulário/landing page.
                  </p>
                </div>
              </div>


              <div className="border-t pt-3 space-y-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Modo de exibição</p>
                <div>
                  <label className="text-xs font-medium">Como as perguntas aparecem</label>
                  <Select value={metaDisplayMode} onValueChange={(v) => setMetaDisplayMode(v as "list" | "step" | "first_three")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="list">Lista única (todas as perguntas)</SelectItem>
                      <SelectItem value="step">Passo a passo (1 pergunta por vez)</SelectItem>
                      <SelectItem value="first_three">3 primeiras + demais em etapas</SelectItem>
                    </SelectContent>
                  </Select>
                  {metaDisplayMode === "first_three" && (
                    <p className="text-[11px] text-muted-foreground mt-1.5">
                      Mostra 3 perguntas na primeira tela e depois segue em blocos de 2 até
                      responder todas — igual ao fluxo de agendamento de treinamentos.
                    </p>
                  )}
                </div>

                {(metaDisplayMode === "step" || metaDisplayMode === "first_three") && (
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium">Mostrar barra de progresso</label>
                    <Switch checked={metaShowProgress} onCheckedChange={setMetaShowProgress} />
                  </div>
                )}
              </div>

              {/* APARÊNCIA — Page builder */}
              <div className="border-t pt-3 space-y-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Aparência (landing page)</p>

                {/* Fundo */}
                <div>
                  <label className="text-xs font-medium">Tipo de fundo</label>
                  <Select value={metaBgType} onValueChange={(v) => setMetaBgType(v as any)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="solid">Cor sólida</SelectItem>
                      <SelectItem value="gradient">Gradiente</SelectItem>
                      <SelectItem value="image">Imagem de fundo</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {(metaBgType === "solid" || metaBgType === "gradient") && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs font-medium">Cor primária</label>
                      <div className="flex gap-2">
                        <input type="color" value={metaBgColor} onChange={(e) => setMetaBgColor(e.target.value)} className="h-10 w-12 rounded border" />
                        <Input value={metaBgColor} onChange={(e) => setMetaBgColor(e.target.value)} placeholder="#ffffff" />
                      </div>
                    </div>
                    {metaBgType === "gradient" && (
                      <div>
                        <label className="text-xs font-medium">Cor secundária</label>
                        <div className="flex gap-2">
                          <input type="color" value={metaBgColorTo} onChange={(e) => setMetaBgColorTo(e.target.value)} className="h-10 w-12 rounded border" />
                          <Input value={metaBgColorTo} onChange={(e) => setMetaBgColorTo(e.target.value)} placeholder="#f5f5f5" />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {metaBgType === "gradient" && (
                  <div>
                    <label className="text-xs font-medium">Ângulo do gradiente: {metaBgGradientAngle}°</label>
                    <input type="range" min={0} max={360} value={metaBgGradientAngle} onChange={(e) => setMetaBgGradientAngle(Number(e.target.value))} className="w-full" />
                  </div>
                )}

                {metaBgType === "image" && (
                  <>
                    <div>
                      <label className="text-xs font-medium">URL da imagem de fundo</label>
                      <Input value={metaBgImageUrl} onChange={(e) => setMetaBgImageUrl(e.target.value)} placeholder="https://..." />
                    </div>
                    <div>
                      <label className="text-xs font-medium">Intensidade do overlay escuro: {Math.round(metaBgOverlayOpacity * 100)}%</label>
                      <input type="range" min={0} max={1} step={0.05} value={metaBgOverlayOpacity} onChange={(e) => setMetaBgOverlayOpacity(Number(e.target.value))} className="w-full" />
                    </div>
                  </>
                )}

                {/* Tema + Layout */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium">Tema</label>
                    <Select value={metaThemeMode} onValueChange={(v) => setMetaThemeMode(v as any)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="light">Claro</SelectItem>
                        <SelectItem value="dark">Escuro</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs font-medium">Layout</label>
                    <Select value={metaLayoutVariant} onValueChange={(v) => setMetaLayoutVariant(v as any)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="split">Split (mídia ao lado)</SelectItem>
                        <SelectItem value="centered">Centralizado</SelectItem>
                        <SelectItem value="full">Full-width hero</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Tipografia */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium">Fonte do título</label>
                    <Select value={metaFontHeading} onValueChange={setMetaFontHeading}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["Inter","Space Grotesk","Playfair Display","DM Serif Display","Sora","Manrope","Outfit","Bebas Neue","Archivo Black"].map(f => (
                          <SelectItem key={f} value={f}>{f}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs font-medium">Fonte do corpo</label>
                    <Select value={metaFontBody} onValueChange={setMetaFontBody}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["Inter","DM Sans","Plus Jakarta Sans","Work Sans","Manrope","Figtree","IBM Plex Sans","Nunito Sans"].map(f => (
                          <SelectItem key={f} value={f}>{f}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Cores dos textos */}
                <div className="border-t pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold uppercase tracking-wide">Cores dos textos</label>
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={metaAutoContrast}
                        onChange={(e) => setMetaAutoContrast(e.target.checked)}
                      />
                      Ajuste automático pelo fundo
                    </label>
                  </div>
                  {!metaAutoContrast && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { lbl: "Título", val: metaHeadingColor, set: setMetaHeadingColor, ph: "#111111" },
                          { lbl: "Corpo / subtítulo", val: metaBodyColor, set: setMetaBodyColor, ph: "#1f2937" },
                          { lbl: "Labels dos campos", val: metaLabelColor, set: setMetaLabelColor, ph: "#111111" },
                          { lbl: "Texto auxiliar", val: metaMutedColor, set: setMetaMutedColor, ph: "#6b7280" },
                        ].map((c) => (
                          <div key={c.lbl}>
                            <label className="text-xs font-medium">{c.lbl}</label>
                            <div className="flex gap-2">
                              <input
                                type="color"
                                value={c.val || "#000000"}
                                onChange={(e) => c.set(e.target.value)}
                                className="h-10 w-12 rounded border"
                              />
                              <Input value={c.val} onChange={(e) => c.set(e.target.value)} placeholder={c.ph} />
                            </div>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="text-xs text-muted-foreground underline"
                        onClick={() => {
                          setMetaHeadingColor("");
                          setMetaBodyColor("");
                          setMetaLabelColor("");
                          setMetaMutedColor("");
                        }}
                      >
                        Resetar para o tema
                      </button>
                    </>
                  )}
                  {metaAutoContrast && (
                    <p className="text-xs text-muted-foreground">
                      As cores dos textos serão calculadas automaticamente para garantir contraste com o fundo escolhido.
                    </p>
                  )}
                </div>

                {/* Botão */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium">Estilo do botão (raio)</label>
                    <Select value={metaButtonRadius} onValueChange={(v) => setMetaButtonRadius(v as any)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Quadrado</SelectItem>
                        <SelectItem value="sm">Levemente arredondado</SelectItem>
                        <SelectItem value="md">Arredondado</SelectItem>
                        <SelectItem value="lg">Bem arredondado</SelectItem>
                        <SelectItem value="pill">Pill</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs font-medium">Sombra do botão</label>
                    <Select value={metaButtonShadow} onValueChange={(v) => setMetaButtonShadow(v as any)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Nenhuma</SelectItem>
                        <SelectItem value="sm">Sutil</SelectItem>
                        <SelectItem value="md">Média</SelectItem>
                        <SelectItem value="glow">Glow (cor da marca)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {/* SEÇÕES EXTRAS */}
              <div className="border-t pt-3 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Seções extras da landing</p>
                  <Select value="" onValueChange={(v) => {
                    if (!v) return;
                    const base: any = { type: v, title: "" };
                    if (v === "testimonials") base.items = [{ name: "", role: "", quote: "" }];
                    if (v === "features") base.items = [{ icon: "✨", title: "", text: "" }];
                    if (v === "faq") base.items = [{ q: "", a: "" }];
                    if (v === "logos") base.items = [{ src: "", alt: "" }];
                    setMetaExtraSections([...metaExtraSections, base]);
                  }}>
                    <SelectTrigger className="w-[180px] h-8"><SelectValue placeholder="+ Adicionar seção" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="testimonials">Depoimentos</SelectItem>
                      <SelectItem value="features">Features / Benefícios</SelectItem>
                      <SelectItem value="faq">FAQ</SelectItem>
                      <SelectItem value="logos">Logos / Selos</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {metaExtraSections.length === 0 && (
                  <p className="text-xs text-muted-foreground">Nenhuma seção extra. Adicione blocos como depoimentos, features, FAQ ou logos.</p>
                )}

                {metaExtraSections.map((sec: any, sIdx: number) => (
                  <div key={sIdx} className="border rounded-md p-3 space-y-2 bg-muted/30">
                    <div className="flex items-center justify-between">
                      <Badge variant="outline">{sec.type}</Badge>
                      <div className="flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => {
                          const arr = [...metaExtraSections];
                          if (sIdx > 0) { [arr[sIdx-1], arr[sIdx]] = [arr[sIdx], arr[sIdx-1]]; setMetaExtraSections(arr); }
                        }}>↑</Button>
                        <Button size="sm" variant="ghost" onClick={() => {
                          const arr = [...metaExtraSections];
                          if (sIdx < arr.length-1) { [arr[sIdx+1], arr[sIdx]] = [arr[sIdx], arr[sIdx+1]]; setMetaExtraSections(arr); }
                        }}>↓</Button>
                        <Button size="sm" variant="ghost" onClick={() => setMetaExtraSections(metaExtraSections.filter((_:any,i:number)=>i!==sIdx))}>
                          <Trash2 className="w-3 h-3 text-destructive" />
                        </Button>
                      </div>
                    </div>
                    <Input placeholder="Título da seção (opcional)" value={sec.title || ""} onChange={(e) => {
                      const arr = [...metaExtraSections]; arr[sIdx] = { ...sec, title: e.target.value }; setMetaExtraSections(arr);
                    }} />
                    {(sec.items || []).map((it: any, iIdx: number) => (
                      <div key={iIdx} className="grid grid-cols-1 gap-1.5 border-l-2 pl-2 py-1">
                        {sec.type === "testimonials" && <>
                          <Input placeholder="Nome" value={it.name||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,name:e.target.value};setMetaExtraSections(a);}} />
                          <Input placeholder="Cargo / função" value={it.role||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,role:e.target.value};setMetaExtraSections(a);}} />
                          <Textarea placeholder="Depoimento" rows={2} value={it.quote||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,quote:e.target.value};setMetaExtraSections(a);}} />
                        </>}
                        {sec.type === "features" && <>
                          <div className="grid grid-cols-[60px_1fr] gap-1.5">
                            <Input placeholder="✨" value={it.icon||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,icon:e.target.value};setMetaExtraSections(a);}} />
                            <Input placeholder="Título" value={it.title||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,title:e.target.value};setMetaExtraSections(a);}} />
                          </div>
                          <Textarea placeholder="Descrição" rows={2} value={it.text||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,text:e.target.value};setMetaExtraSections(a);}} />
                        </>}
                        {sec.type === "faq" && <>
                          <Input placeholder="Pergunta" value={it.q||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,q:e.target.value};setMetaExtraSections(a);}} />
                          <Textarea placeholder="Resposta" rows={2} value={it.a||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,a:e.target.value};setMetaExtraSections(a);}} />
                        </>}
                        {sec.type === "logos" && <>
                          <Input placeholder="URL do logo" value={it.src||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,src:e.target.value};setMetaExtraSections(a);}} />
                          <Input placeholder="Alt" value={it.alt||""} onChange={(e)=>{const a=[...metaExtraSections];a[sIdx].items[iIdx]={...it,alt:e.target.value};setMetaExtraSections(a);}} />
                        </>}
                        <Button size="sm" variant="ghost" className="justify-self-end h-7" onClick={()=>{const a=[...metaExtraSections];a[sIdx].items=a[sIdx].items.filter((_:any,k:number)=>k!==iIdx);setMetaExtraSections(a);}}>Remover item</Button>
                      </div>
                    ))}
                    <Button size="sm" variant="outline" onClick={() => {
                      const a = [...metaExtraSections];
                      const empty = sec.type === "testimonials" ? { name:"", role:"", quote:"" }
                        : sec.type === "features" ? { icon:"✨", title:"", text:"" }
                        : sec.type === "faq" ? { q:"", a:"" }
                        : { src:"", alt:"" };
                      a[sIdx].items = [...(a[sIdx].items||[]), empty];
                      setMetaExtraSections(a);
                    }}><Plus className="w-3 h-3 mr-1" />Item</Button>
                  </div>
                ))}
              </div>

              {/* CSS customizado */}
              <div className="border-t pt-3 space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">CSS customizado (avançado)</p>
                <Textarea
                  rows={4}
                  placeholder=".public-form-page h1 { letter-spacing: -0.02em; }"
                  value={metaCustomCss}
                  onChange={(e) => setMetaCustomCss(e.target.value)}
                  className="font-mono text-xs"
                />
                <p className="text-xs text-muted-foreground">Aplicado no escopo .public-form-page. Use com cuidado.</p>
              </div>

              {/* Rastreadores & Pixels */}
              <div className="border-t pt-3 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Rastreadores & Pixels</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => {
                      setMetaTrackingGtm("GTM-NZ64Q899");
                      setMetaTrackingGa4("G-1411Z6YVPY");
                      setMetaTrackingMeta("167413567155597");
                      setMetaTrackingTiktok("D05CI83C77UE5QUU9FR0");
                    }}
                  >Restaurar padrão Smart Dent</Button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs">Google Tag Manager ID</Label>
                    <Input
                      value={metaTrackingGtm}
                      onChange={(e) => setMetaTrackingGtm(e.target.value)}
                      placeholder="GTM-NZ64Q899"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Google Analytics 4 ID</Label>
                    <Input
                      value={metaTrackingGa4}
                      onChange={(e) => setMetaTrackingGa4(e.target.value)}
                      placeholder="G-1411Z6YVPY"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Meta Pixel ID</Label>
                    <Input
                      value={metaTrackingMeta}
                      onChange={(e) => setMetaTrackingMeta(e.target.value)}
                      placeholder="167413567155597"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">TikTok Pixel ID</Label>
                    <Input
                      value={metaTrackingTiktok}
                      onChange={(e) => setMetaTrackingTiktok(e.target.value)}
                      placeholder="D05CI83C77UE5QUU9FR0"
                    />
                  </div>
                </div>
                <div>
                  <Label className="text-xs">Snippet livre (HTML/JS injetado no &lt;head&gt; deste formulário)</Label>
                  <Textarea
                    rows={3}
                    value={metaTrackingExtra}
                    onChange={(e) => setMetaTrackingExtra(e.target.value)}
                    placeholder="<!-- Ex.: outro pixel ou tag de conversão -->"
                    className="font-mono text-xs"
                  />
                </div>
                <p className="text-xs text-muted-foreground">Pixels duplicados (já carregados no site) são ignorados automaticamente.</p>
              </div>

              <Button onClick={handleSaveMeta} className="w-full">Salvar</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {loading ? (
        <p className="text-muted-foreground text-sm">Carregando...</p>
      ) : forms.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nenhum formulário criado ainda.</p>
      ) : (
        <div className="space-y-6">
          {/* Busca e período */}
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Buscar por nome, slug ou finalidade..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 pr-9"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label="Limpar busca"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground mr-1">Período:</span>
              {[
                { l: "24h", v: 1 },
                { l: "7d", v: 7 },
                { l: "30d", v: 30 },
                { l: "90d", v: 90 },
                { l: "Tudo", v: 0 },
              ].map((p) => (
                <Button
                  key={p.v}
                  size="sm"
                  variant={periodDays === p.v ? "default" : "outline"}
                  className="h-7 px-2.5"
                  onClick={() => setPeriodDays(p.v)}
                >
                  {p.l}
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground mr-1">Status:</span>
              <ToggleGroup
                type="single"
                value={activeFilter}
                onValueChange={(v) => v && setActiveFilter(v as "all" | "active" | "inactive")}
                className="border rounded-md p-0.5 bg-background"
              >
                <ToggleGroupItem value="all" aria-label="Todos" className="h-6 px-2.5 text-[11px] data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
                  Todos
                </ToggleGroupItem>
                <ToggleGroupItem value="active" aria-label="Ativos" className="h-6 px-2.5 text-[11px] data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
                  Ativos
                </ToggleGroupItem>
                <ToggleGroupItem value="inactive" aria-label="Inativos" className="h-6 px-2.5 text-[11px] data-[state=on]:bg-primary data-[state=on]:text-primary-foreground">
                  Inativos
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>

          {/* Grupos por finalidade */}
          {Object.entries(FORM_LIST_GROUPS).map(([purposeKey, cfg]) => {
            const groupForms = forms.filter((f) => getFormListGroup(f) === purposeKey && matchesFilters(f));
            if (groupForms.length === 0) {
              // Campanhas comerciais aparece mesmo vazia, para o tipo ser encontrado na lista.
              if (purposeKey !== COMMERCIAL_CAMPAIGN_GROUP || searchQuery || activeFilter !== "all") return null;
              return (
                <section key={purposeKey} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{cfg.label}</h3>
                    <Badge variant="outline" className="text-[10px]">0</Badge>
                  </div>
                  <div className="rounded-md border border-dashed p-4 flex items-center justify-between gap-3 flex-wrap">
                    <p className="text-sm text-muted-foreground">
                      Nenhuma campanha comercial criada ainda. O nome começa com "# - CAMPANHA COMERCIAL - ...".
                    </p>
                    <Button
                      size="sm"
                      onClick={() => {
                        setNewPurpose(COMMERCIAL_CAMPAIGN_GROUP);
                        setShowCreate(true);
                        setTimeout(() => nameInputRef.current?.focus(), 80);
                      }}
                    >
                      <Plus className="w-4 h-4 mr-1" /> Criar campanha comercial
                    </Button>
                  </div>
                </section>
              );
            }
            return (
              <section key={purposeKey} className="space-y-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                    {cfg.label}
                  </h3>
                  <Badge variant="outline" className="text-[10px]">{groupForms.length}</Badge>
                </div>
                <div className="rounded-md border overflow-hidden">
                  <div className="hidden md:grid grid-cols-12 gap-2 items-center px-3 py-2 bg-muted/40 border-b text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <div className="col-span-1">Ativo</div>
                    <div className="col-span-4">Formulário</div>
                    <div className="col-span-2">Visitantes</div>
                    <div className="col-span-2">Leads</div>
                    <div className="col-span-1">Conversão</div>
                    <div className="col-span-2 text-right">Ações</div>
                  </div>
                  {groupForms.map((form) => (
                    <FormMetricsRow
                      key={form.id}
                      form={form}
                      metrics={metricsByForm[form.id]}
                      purposeLabel={cfg.label}
                      purposeColor={cfg.color}
                      hasLandingPage={!!landingBySlug[form.slug]}
                      shortLinkForm={shortLinksBySlug[form.slug]?.form || null}
                      shortLinkLanding={shortLinksBySlug[form.slug]?.landing_page || null}
                      shortLinkWhatsapp={shortLinksBySlug[form.slug]?.whatsapp || null}
                      shortLinkSdr={shortLinksBySlug[form.slug]?.sdr || null}
                      generatingTarget={generatingShort[form.slug] || null}
                      onGenerateShortLink={(target) => handleGenerateShortLink(form.slug, target)}
                      onToggleBio={(target) => toggleBio(form, target)}
                      onToggleActive={() => toggleActive(form)}
                      onEditMeta={() => openEditMeta(form)}
                      onEditFields={() => setEditingForm(form)}
                      onEditLandingPage={() => setLandingPageForm(form)}
                      onHeroStudio={() => setHeroStudioForm(form)}
                      onDuplicate={() => handleDuplicate(form)}
                      onCopyLink={() => copyLink(form.slug)}
                      onCopyEmbed={() => copyEmbed(form.slug, form.name)}
                      onDelete={() => deleteForm(form.id)}
                    />
                  ))}
                </div>
              </section>
            );
          })}

          {(searchQuery || activeFilter !== "all") &&
            Object.entries(FORM_LIST_GROUPS).every(
              ([purposeKey]) => !forms.some((f) => getFormListGroup(f) === purposeKey && matchesFilters(f))
            ) && (
              <div className="text-sm text-muted-foreground">
                Nenhum formulário encontrado
                {searchQuery && ` para “${searchQuery}”`}
                {activeFilter !== "all" && ` com status “${activeFilter === "active" ? "Ativos" : "Inativos"}”`}.
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto px-1 py-0"
                  onClick={() => {
                    setSearchQuery("");
                    setActiveFilter("all");
                  }}
                >
                  Limpar filtros
                </Button>
              </div>
            )}
        </div>
      )}

      <LandingPageBuilderModal
        open={!!landingPageForm}
        onOpenChange={(v) => {
          if (!v) {
            setLandingPageForm(null);
            // Publicar a landing page cria o link curto no banco; recarrega para exibir no card.
            fetchLandingPages(forms.map((f) => f.id));
            fetchShortLinks(forms.map((f) => f.slug).filter(Boolean));
          }
        }}
        form={landingPageForm}
      />
    </div>
  );
}
