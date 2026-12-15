import { useState, useCallback, useEffect } from "react";
import { ClinicalCasesPanel } from "@/components/clinical-cases/ClinicalCasesPanel";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { AREA_ATUACAO_OPTIONS, ESPECIALIDADE_OPTIONS } from "@/lib/dentalTaxonomy";
import { Loader2, Search, Save, Upload, Pencil, Lock } from "lucide-react";
import PersonPicker from "./PersonPicker";
import ProfessionalMixSummary from "./ProfessionalMixSummary";
import ProfessionalQualifications from "./ProfessionalQualifications";
import ProfessionalCouponsGenerator from "./ProfessionalCouponsGenerator";
import ProfessionalKolCommercial, { type KolFormRef, type KolCommissionRule, type KolCoupon } from "./ProfessionalKolCommercial";
import type { QualificationEntry, UniversityRoleEntry } from "@/lib/mecInstitutions";
import KolAccessActions from "./courses/KolAccessActions";
import KolContractPanel from "./courses/KolContractPanel";
import ProfessionalCrmOverview from "./ProfessionalCrmOverview";
import ProfessionalSmartDentTrainings from "./ProfessionalSmartDentTrainings";
import { professionalNameFields } from "@/lib/professionalName";

type LeadRow = Record<string, any>;

type SearchType = "email" | "cpf" | "cnpj" | "deal" | "pessoa" | "org";
const SEARCH_TYPES: { value: SearchType; label: string; placeholder: string }[] = [
  { value: "email", label: "E-mail", placeholder: "E-mail do profissional" },
  { value: "cpf", label: "CPF", placeholder: "CPF" },
  { value: "cnpj", label: "CNPJ", placeholder: "CNPJ da organização" },
  { value: "deal", label: "Deal ID", placeholder: "ID do negócio no PipeRun" },
  { value: "pessoa", label: "Pessoa ID", placeholder: "ID da pessoa no PipeRun" },
  { value: "org", label: "Organização ID", placeholder: "ID da organização no PipeRun" },
];

const DDI_OPTIONS = [
  { value: "55", label: "🇧🇷 +55 (Brasil)" },
  { value: "1", label: "🇺🇸 +1 (EUA/Canadá)" },
  { value: "351", label: "🇵🇹 +351 (Portugal)" },
  { value: "34", label: "🇪🇸 +34 (Espanha)" },
  { value: "54", label: "🇦🇷 +54 (Argentina)" },
  { value: "56", label: "🇨🇱 +56 (Chile)" },
  { value: "57", label: "🇨🇴 +57 (Colômbia)" },
  { value: "52", label: "🇲🇽 +52 (México)" },
];

const emptyForm = {
  nome: "",
  prof_display_name: "",
  email: "",
  area_atuacao: "",
  especialidade: "",
  pessoa_nascimento: "",
  prof_cro: "",
  prof_photo_url: "",
  prof_mini_cv: "",
  prof_course_platform: "",
  prof_wa_ddi: "55",
  prof_wa_number: "",
  prof_course_wa_ddi: "55",
  prof_course_wa_number: "",
  prof_cep: "",
  prof_country: "Brasil",
  prof_state: "",
  prof_city: "",
  prof_neighborhood: "",
  prof_street: "",
  prof_number: "",
  prof_complement: "",
  instagram: "",
  prof_tiktok: "",
  prof_youtube: "",
  pessoa_linkedin: "",
  prof_lattes: "",
  prof_orcid: "",
  prof_fapesp_id: "",
  prof_site: "",
  prof_marketing_consent: false,
  // Mix de produtos (carregado da base de leads / CRM)
  produto_interesse: "",
  equip_scanner: "",
  equip_scanner_bancada: "",
  equip_notebook: "",
  equip_cad: "",
  equip_impressora: "",
  equip_pos_impressao: "",
  equip_fresadora: "",
  prof_rating_quality: 0 as number,
  prof_rating_price: 0 as number,
  prof_rating_value: 0 as number,
  prof_qualifications: {} as Record<string, QualificationEntry[]>,
  prof_university_roles: [] as UniversityRoleEntry[],
  // KOL — indicações e comissionamento
  prof_kol_form_ids: [] as KolFormRef[],
  prof_kol_coupons: [] as KolCoupon[],
  prof_kol_commissions: [] as KolCommissionRule[],
};

type FormState = typeof emptyForm;

interface CoursesProfessionalProfileProps {
  initialEmail?: string;
  startEditing?: boolean;
  onSaved?: (leadId: string) => void;
}

export default function CoursesProfessionalProfile({ initialEmail, startEditing = false, onSaved }: CoursesProfessionalProfileProps = {}) {
  const { toast } = useToast();
  const [searchEmail, setSearchEmail] = useState(initialEmail ?? "");
  const [searchType, setSearchType] = useState<SearchType>("email");
  const [searching, setSearching] = useState(false);
  const [leadId, setLeadId] = useState<string | null>(null);
  const [locked, setLocked] = useState(!startEditing); // when a lead is loaded, fields are locked until Edit
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);

  const setField = (k: keyof FormState, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const loadByEmail = useCallback(async (emailOverride?: string, leadIdOverride?: string) => {
    const email = (emailOverride ?? searchEmail).trim().toLowerCase();
    if (!email && !leadIdOverride) return;
    setSearching(true);
    try {
      let q: any = supabase
        .from("lia_attendances")
        .select(
          "id, nome, prof_display_name, email, area_atuacao, especialidade, pessoa_nascimento, prof_cro, prof_photo_url, prof_mini_cv, prof_course_platform, prof_wa_ddi, prof_wa_number, prof_course_wa_ddi, prof_course_wa_number, prof_cep, prof_country, prof_state, prof_city, prof_neighborhood, prof_street, prof_number, prof_complement, instagram, prof_tiktok, prof_youtube, pessoa_linkedin, prof_lattes, prof_orcid, prof_fapesp_id, prof_site, prof_marketing_consent, produto_interesse, equip_scanner, equip_scanner_bancada, equip_notebook, equip_cad, equip_impressora, equip_pos_impressao, equip_fresadora, prof_rating_quality, prof_rating_price, prof_rating_value, prof_qualifications, prof_university_roles, prof_kol_form_ids, prof_kol_coupon, prof_kol_coupons, prof_kol_commissions"
        )
        .is("merged_into", null);
      q = leadIdOverride ? q.eq("id", leadIdOverride) : q.ilike("email", email);
      const { data, error } = await q
        .order("created_at", { ascending: false } as any)
        .limit(1)
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        // Novo profissional
        setLeadId(null);
        setForm({ ...emptyForm, email });
        setLocked(false);
        toast({ title: "E-mail não encontrado", description: "Preencha os dados para criar uma nova ficha." });
        return;
      }

      setLeadId(data.id);
      const merged: FormState = { ...emptyForm };
      for (const k of Object.keys(emptyForm) as (keyof FormState)[]) {
        const v = (data as any)[k];
        if (v === null || v === undefined) continue;
        (merged as any)[k] = typeof emptyForm[k] === "boolean" ? !!v : v;
      }
      // Normaliza JSONB
      if (!merged.prof_qualifications || typeof merged.prof_qualifications !== "object" || Array.isArray(merged.prof_qualifications)) {
        merged.prof_qualifications = {};
      }
      if (!Array.isArray(merged.prof_university_roles)) {
        merged.prof_university_roles = [];
      }
      if (!Array.isArray(merged.prof_kol_form_ids)) merged.prof_kol_form_ids = [];
      if (!Array.isArray(merged.prof_kol_commissions)) merged.prof_kol_commissions = [];
      if (!Array.isArray(merged.prof_kol_coupons)) merged.prof_kol_coupons = [];
      // migra cupom único legado para a lista de cupons
      if (merged.prof_kol_coupons.length === 0 && (data as any).prof_kol_coupon) {
        merged.prof_kol_coupons = [{ code: String((data as any).prof_kol_coupon).toUpperCase(), active_from: null, active_to: null }];
      }
      delete (merged as any).prof_kol_coupon;
      merged.email = data.email ?? email;
      setForm(merged);
      setLocked(!startEditing);
      toast({ title: "Ficha carregada", description: `Lead encontrado — ${data.nome ?? email}` });
    } catch (e: any) {
      toast({ title: "Erro ao buscar", description: e.message, variant: "destructive" });
    } finally {
      setSearching(false);
    }
  }, [searchEmail, startEditing, toast]);

  // Busca por e-mail, CPF, CNPJ, Deal ID, Pessoa ID ou Organização ID (sempre lead canônico)
  const runSearch = async () => {
    const raw = searchEmail.trim();
    if (!raw) return;
    if (searchType === "email") return loadByEmail(raw);
    setSearching(true);
    try {
      const digits = raw.replace(/\D/g, "");
      let id: string | null = null;
      if (searchType === "deal") {
        const { data } = await supabase.from("deals").select("lead_id").eq("piperun_deal_id", digits as any).not("lead_id", "is", null).limit(1).maybeSingle();
        id = (data as any)?.lead_id ?? null;
      } else {
        const col = { cpf: "pessoa_cpf", cnpj: "empresa_cnpj", pessoa: "pessoa_piperun_id", org: "empresa_piperun_id" }[searchType];
        const variants = Array.from(new Set([raw, digits].filter(Boolean)));
        let q: any = supabase.from("lia_attendances").select("id").is("merged_into", null);
        q = q.or(variants.map((v) => `${col}.eq.${v}`).join(",") + (searchType === "pessoa" ? `,piperun_id.eq.${digits}` : ""));
        const { data } = await q.order("updated_at", { ascending: false }).limit(1).maybeSingle();
        id = data?.id ?? null;
      }
      if (!id) {
        toast({ title: "Nada encontrado", description: "Nenhum profissional com esse identificador." });
        return;
      }
      await loadByEmail("", id);
    } catch (e: any) {
      toast({ title: "Erro ao buscar", description: e.message, variant: "destructive" });
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (initialEmail) {
      void loadByEmail();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEmail]);

  const onCepBlur = async () => {
    const cep = form.prof_cep.replace(/\D/g, "");
    if (cep.length !== 8) return;
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const j = await r.json();
      if (j?.erro) return;
      setForm((f) => ({
        ...f,
        prof_state: j.uf ?? f.prof_state,
        prof_city: j.localidade ?? f.prof_city,
        prof_neighborhood: j.bairro ?? f.prof_neighborhood,
        prof_street: j.logradouro ?? f.prof_street,
        prof_country: f.prof_country || "Brasil",
      }));
    } catch {
      /* silencioso */
    }
  };

  const onUploadPhoto = async (file: File) => {
    if (!file) return;
    setUploading(true);
    try {
      const ext = file.name.split(".").pop() || "jpg";
      const key = `course-profiles/${(form.email || "anon").replace(/[^a-z0-9]/gi, "_")}-${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from("catalog-images").upload(key, file, {
        upsert: true,
        contentType: file.type,
      });
      if (error) throw error;
      const { data } = supabase.storage.from("catalog-images").getPublicUrl(key);
      setField("prof_photo_url", data.publicUrl);
      toast({ title: "Foto enviada" });
    } catch (e: any) {
      toast({ title: "Erro no upload", description: e.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (!form.email) {
      toast({ title: "E-mail obrigatório", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const { nome, prof_display_name, ...profileFields } = form;
      const payload: any = {
        ...profileFields,
        ...professionalNameFields(nome, prof_display_name, !!leadId),
        pessoa_nascimento: form.pessoa_nascimento || null,
        prof_marketing_consent_at: form.prof_marketing_consent ? new Date().toISOString() : null,
        prof_kol_coupons: (form.prof_kol_coupons || []).filter((c: KolCoupon) => (c.code || "").trim()),
        prof_updated_at: new Date().toISOString(),
      };

      // Guarda do contrato KOL: se as comissões não mudaram de fato, não enviar
      // o campo — senão o banco rejeita o salvamento INTEIRO (incluindo contatos)
      // quando o contrato já está assinado. Comparação canônica (ordena chaves)
      // porque o jsonb do banco reordena as chaves dos objetos.
      const canon = (v: any): any => {
        if (Array.isArray(v)) return v.map(canon);
        if (v && typeof v === "object")
          return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
        return v ?? null;
      };
      if (leadId) {
        const { data: cur } = await supabase
          .from("lia_attendances")
          .select("prof_kol_commissions")
          .is("merged_into", null)
          .eq("id", leadId)
          .maybeSingle();
        const sameCommissions =
          JSON.stringify(canon(cur?.prof_kol_commissions ?? null)) ===
          JSON.stringify(canon(payload.prof_kol_commissions ?? null));
        if (sameCommissions) delete payload.prof_kol_commissions;
      }

      let savedId = leadId;
      if (leadId) {
        const { error } = await supabase.from("lia_attendances").update(payload).is("merged_into", null).eq("id", leadId);
        if (error) throw error;
        onSaved?.(leadId);
      } else {
        const { data, error } = await supabase
          .from("lia_attendances")
          .insert({ ...payload, lead_status: "novo", origem_primeiro_contato: "smartops_ficha_profissional" })
          .select("id")
          .single();
        if (error) throw error;
        savedId = data.id;
        setLeadId(data.id);
        onSaved?.(data.id);
      }

      // Timeline do lead: registra o cadastro/atualização do KOL
      if (savedId) {
        const forms = (form.prof_kol_form_ids || []) as KolFormRef[];
        const rules = (form.prof_kol_commissions || []) as KolCommissionRule[];
        const cupons = ((form.prof_kol_coupons || []) as KolCoupon[]).filter((c) => (c.code || "").trim());
        const isKol = Boolean(cupons.length > 0 || forms.length > 0 || rules.length > 0);
        try {
          await (supabase as any).from("lead_activity_log").insert({
            lead_id: savedId,
            event_type: "kol_profile_update",
            event_timestamp: new Date().toISOString(),
            source_channel: "smartops",
            entity_type: "kol_profile",
            entity_name: form.prof_display_name || form.nome || form.email || "KOL",
            event_data: {
              is_kol: isKol,
              cupons_loja_integrada: cupons.map((c) => ({ cupom: c.code, inicio: c.active_from, fim: c.active_to })),
              formularios_indicacao: forms.map((f) => f.name).filter(Boolean),
              regras_comissionamento: rules
                .filter((r) => r.product_name || r.percent != null)
                .map((r) => ({
                  produto: r.product_name || null,
                  percentual: r.percent,
                  ativacao: r.active_from,
                })),
              cro: form.prof_cro || null,
              plataforma_cursos: form.prof_course_platform || null,
              instagram: form.instagram || null,
            },
          });
        } catch {
          /* timeline é best-effort */
        }
      }

      setLocked(true);
      // Recarrega para trazer a cópia do padrão de comissão feita ao criar o KOL
      if (savedId) void loadByEmail(form.email, savedId);
      toast({ title: "Ficha salva com sucesso" });
    } catch (e: any) {
      toast({ title: "Erro ao salvar", description: e.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const disabled = locked;

  return (
    <div className="space-y-6">
      {/* Busca por e-mail */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Search className="w-5 h-5" />
            Ficha do Profissional
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row gap-2">
            <Select value={searchType} onValueChange={(v) => setSearchType(v as SearchType)}>
              <SelectTrigger className="sm:w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SEARCH_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input
              placeholder={SEARCH_TYPES.find((t) => t.value === searchType)?.placeholder}
              value={searchEmail}
              onChange={(e) => setSearchEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && runSearch()}
            />
            <Button onClick={() => runSearch()} disabled={searching || !searchEmail.trim()}>
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4 mr-2" />}
              Buscar
            </Button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <PersonPicker
              label="Usar cadastro existente (autores, team, KOLs)"
              onSelect={async (person) => {
                const leadIdFromPicker = person.id.startsWith("prof:") ? person.id.slice(5) : undefined;
                if (person.email) setSearchEmail(person.email);
                if (person.email || leadIdFromPicker) {
                  await loadByEmail(person.email ?? "", leadIdFromPicker);
                }
                setLocked(false);
                setForm((f) => ({
                  ...f,
                  nome: f.nome || person.name || "",
                  email: f.email || person.email || "",
                  especialidade: f.especialidade || person.specialty || "",
                  prof_photo_url: f.prof_photo_url || person.photo_url || "",
                  prof_mini_cv: f.prof_mini_cv || person.mini_bio || "",
                  instagram: f.instagram || person.instagram || "",
                }));
              }}
            />
            <span className="text-[11px] text-muted-foreground">
              Puxa nome, foto, especialidade, mini bio e @Instagram já cadastrados.
            </span>
          </div>
          {leadId && (
            <div className="flex items-center gap-2 mt-3">
              <Badge variant="secondary">Lead: {leadId.slice(0, 8)}</Badge>
              {locked ? (
                <Button size="sm" variant="outline" onClick={() => setLocked(false)}>
                  <Pencil className="w-4 h-4 mr-2" /> Editar
                </Button>
              ) : (
                <Badge variant="outline" className="text-orange-600">
                  <Pencil className="w-3 h-3 mr-1" /> Modo edição
                </Badge>
              )}
              <KolAccessActions leadId={leadId} />
            </div>
          )}
        </CardContent>
      </Card>

      {leadId && <ProfessionalCrmOverview key={leadId} leadId={leadId} disabled={disabled} />}
      {leadId && <ProfessionalSmartDentTrainings key={`t-${leadId}`} leadId={leadId} leadName={form.prof_display_name || form.nome || null} disabled={disabled} />}
      {leadId && (
        <div className="rounded-lg border bg-card p-4">
          <ClinicalCasesPanel key={`cc-${leadId}`} leadId={leadId} origin="ficha_profissional" />
        </div>
      )}

      {/* Foto + Dados básicos */}
      <Card>
        <CardHeader>
          <CardTitle>1. Dados do profissional</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-4">
            <div className="flex flex-col items-center gap-2">
              <div className="w-24 h-24 rounded-full bg-muted overflow-hidden border">
                {form.prof_photo_url ? (
                  <img src={form.prof_photo_url} alt="Foto" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-muted-foreground text-xs">
                    Sem foto
                  </div>
                )}
              </div>
              <label>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={disabled || uploading}
                  onChange={(e) => e.target.files?.[0] && onUploadPhoto(e.target.files[0])}
                />
                <Button asChild size="sm" variant="outline" disabled={disabled || uploading}>
                  <span>
                    {uploading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Upload className="w-4 h-4 mr-2" />}
                    Foto
                  </span>
                </Button>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1">
              <div>
                <Label htmlFor="professional-original-name">Nome no cadastro</Label>
                <Input id="professional-original-name" value={form.nome} onChange={(e) => setField("nome", e.target.value)} disabled={disabled || !!leadId} />
              </div>
              <div>
                <Label htmlFor="professional-display-name">Nome artístico / Nome público</Label>
                <Input id="professional-display-name" value={form.prof_display_name} onChange={(e) => setField("prof_display_name", e.target.value)} placeholder="Nome para cursos e formulários" disabled={disabled} />
              </div>
              <div>
                <Label>E-mail</Label>
                <Input value={form.email} onChange={(e) => setField("email", e.target.value)} disabled={disabled || !!leadId} />
              </div>
              <div>
                <Label>Área de atuação</Label>
                <Select value={form.area_atuacao} onValueChange={(v) => setField("area_atuacao", v)} disabled={disabled}>
                  <SelectTrigger><SelectValue placeholder="Selecione..." /></SelectTrigger>
                  <SelectContent>
                    {AREA_ATUACAO_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Especialidade</Label>
                <Select value={form.especialidade} onValueChange={(v) => setField("especialidade", v)} disabled={disabled}>
                  <SelectTrigger><SelectValue placeholder="Selecione..." /></SelectTrigger>
                  <SelectContent>
                    {ESPECIALIDADE_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Data de nascimento</Label>
                <Input type="date" value={form.pessoa_nascimento?.slice(0, 10) || ""} onChange={(e) => setField("pessoa_nascimento", e.target.value)} disabled={disabled} />
              </div>
              <div>
                <Label>Registro profissional (CRO)</Label>
                <Input value={form.prof_cro} onChange={(e) => setField("prof_cro", e.target.value)} disabled={disabled} />
              </div>
              <div>
                <Label>Plataforma de cursos</Label>
                <Input value={form.prof_course_platform} onChange={(e) => setField("prof_course_platform", e.target.value)} disabled={disabled} placeholder="Hotmart, Kiwify, Astron..." />
              </div>
            </div>
          </div>

          <div>
            <Label>Mini CV</Label>
            <Textarea value={form.prof_mini_cv} onChange={(e) => setField("prof_mini_cv", e.target.value)} disabled={disabled} rows={4} placeholder="Formação, experiência, cursos ministrados..." />
          </div>
        </CardContent>
      </Card>

      {/* Endereço profissional */}
      <Card>
        <CardHeader><CardTitle>Endereço profissional</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <Label>CEP</Label>
            <Input value={form.prof_cep} onChange={(e) => setField("prof_cep", e.target.value)} onBlur={onCepBlur} disabled={disabled} placeholder="00000-000" />
          </div>
          <div>
            <Label>País</Label>
            <Input value={form.prof_country} onChange={(e) => setField("prof_country", e.target.value)} disabled={disabled} />
          </div>
          <div>
            <Label>Estado</Label>
            <Input value={form.prof_state} onChange={(e) => setField("prof_state", e.target.value)} disabled={disabled} />
          </div>
          <div>
            <Label>Cidade</Label>
            <Input value={form.prof_city} onChange={(e) => setField("prof_city", e.target.value)} disabled={disabled} />
          </div>
          <div>
            <Label>Bairro</Label>
            <Input value={form.prof_neighborhood} onChange={(e) => setField("prof_neighborhood", e.target.value)} disabled={disabled} />
          </div>
          <div className="md:col-span-2">
            <Label>Endereço</Label>
            <Input value={form.prof_street} onChange={(e) => setField("prof_street", e.target.value)} disabled={disabled} />
          </div>
          <div>
            <Label>Número</Label>
            <Input value={form.prof_number} onChange={(e) => setField("prof_number", e.target.value)} disabled={disabled} />
          </div>
          <div className="md:col-span-4">
            <Label>Complemento</Label>
            <Input value={form.prof_complement} onChange={(e) => setField("prof_complement", e.target.value)} disabled={disabled} />
          </div>
        </CardContent>
      </Card>

      <ProfessionalMixSummary
        leadId={leadId}
        disabled={disabled}
        cadValue={form.equip_cad}
        onCadChange={(v) => setField("equip_cad", v)}
      />

      {/* WhatsApp */}
      <Card>
        <CardHeader><CardTitle>Contatos WhatsApp</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label>WhatsApp de contato</Label>
            <div className="flex gap-2">
              <Select value={form.prof_wa_ddi} onValueChange={(v) => setField("prof_wa_ddi", v)} disabled={disabled}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DDI_OPTIONS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input value={form.prof_wa_number} onChange={(e) => setField("prof_wa_number", e.target.value)} disabled={disabled} placeholder="DDD + número" />
            </div>
          </div>
          <div>
            <Label>WhatsApp do curso</Label>
            <div className="flex gap-2">
              <Select value={form.prof_course_wa_ddi} onValueChange={(v) => setField("prof_course_wa_ddi", v)} disabled={disabled}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DDI_OPTIONS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input value={form.prof_course_wa_number} onChange={(e) => setField("prof_course_wa_number", e.target.value)} disabled={disabled} placeholder="DDD + número" />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Redes sociais e cadastros */}
      <Card>
        <CardHeader><CardTitle>Cadastros e redes sociais</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div><Label>Instagram</Label><Input value={form.instagram} onChange={(e) => setField("instagram", e.target.value)} disabled={disabled} /></div>
          <div><Label>TikTok</Label><Input value={form.prof_tiktok} onChange={(e) => setField("prof_tiktok", e.target.value)} disabled={disabled} /></div>
          <div><Label>Canal YouTube</Label><Input value={form.prof_youtube} onChange={(e) => setField("prof_youtube", e.target.value)} disabled={disabled} /></div>
          <div><Label>LinkedIn</Label><Input value={form.pessoa_linkedin} onChange={(e) => setField("pessoa_linkedin", e.target.value)} disabled={disabled} /></div>
          <div><Label>Lattes</Label><Input value={form.prof_lattes} onChange={(e) => setField("prof_lattes", e.target.value)} disabled={disabled} /></div>
          <div><Label>ORCID</Label><Input value={form.prof_orcid} onChange={(e) => setField("prof_orcid", e.target.value)} disabled={disabled} /></div>
          <div><Label>FAPESP ID</Label><Input value={form.prof_fapesp_id} onChange={(e) => setField("prof_fapesp_id", e.target.value)} disabled={disabled} /></div>
          <div><Label>Site</Label><Input value={form.prof_site} onChange={(e) => setField("prof_site", e.target.value)} disabled={disabled} /></div>
        </CardContent>
      </Card>

      {/* Portifólio Smart Dent — Mix derivado do histórico de compras (tabela normativa) */}
      <ProfessionalQualifications
        disabled={disabled}
        qualifications={form.prof_qualifications}
        onQualificationsChange={(v) => setField("prof_qualifications", v)}
        universityRoles={form.prof_university_roles}
        onUniversityRolesChange={(v) => setField("prof_university_roles", v)}
      />

      <ProfessionalKolCommercial
        disabled={disabled}
        formIds={form.prof_kol_form_ids}
        onFormIdsChange={(v) => setField("prof_kol_form_ids", v)}
        coupons={form.prof_kol_coupons}
        onCouponsChange={(v) => setField("prof_kol_coupons", v)}
        commissions={form.prof_kol_commissions}
        onCommissionsChange={(v) => setField("prof_kol_commissions", v)}
      />

      {leadId && (
        <ProfessionalCouponsGenerator
          leadId={leadId}
          nome={form.prof_display_name || form.nome || form.email || "Profissional"}
          kolCoupons={form.prof_kol_coupons}
          onKolCouponsChange={(v) => setField("prof_kol_coupons", v)}
          commissions={form.prof_kol_commissions}
          disabled={disabled}
        />
      )}

      {leadId && (
        <KolContractPanel leadId={leadId} leadNome={form.nome || form.email || "Profissional"} />
      )}


      {/* Avaliação da experiência (0-5) */}
      <Card>
        <CardHeader><CardTitle>Avaliação da experiência</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <Label>Qualidade (0-5)</Label>
            <Input type="number" min={0} max={5} step="0.1" value={form.prof_rating_quality || ""} onChange={(e) => setField("prof_rating_quality", parseFloat(e.target.value) || 0)} disabled={disabled} />
          </div>
          <div>
            <Label>Preço (0-5)</Label>
            <Input type="number" min={0} max={5} step="0.1" value={form.prof_rating_price || ""} onChange={(e) => setField("prof_rating_price", parseFloat(e.target.value) || 0)} disabled={disabled} />
          </div>
          <div>
            <Label>Custo-benefício (0-5)</Label>
            <Input type="number" min={0} max={5} step="0.1" value={form.prof_rating_value || ""} onChange={(e) => setField("prof_rating_value", parseFloat(e.target.value) || 0)} disabled={disabled} />
          </div>
        </CardContent>
      </Card>

      {/* Consentimento */}
      <Card>
        <CardHeader><CardTitle>Consentimento</CardTitle></CardHeader>
        <CardContent>
          <label className="flex items-start gap-3 cursor-pointer">
            <Checkbox
              checked={form.prof_marketing_consent}
              onCheckedChange={(v) => setField("prof_marketing_consent", !!v)}
              disabled={disabled}
            />
            <span className="text-sm">
              Permito que a Smart Dent utilize estes dados para divulgação dos meus cursos.
            </span>
          </label>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2 sticky bottom-4">
        {locked && leadId ? (
          <Button onClick={() => setLocked(false)} variant="outline">
            <Pencil className="w-4 h-4 mr-2" /> Editar ficha
          </Button>
        ) : (
          <>
            {leadId && (
              <Button variant="outline" onClick={() => setLocked(true)}>
                <Lock className="w-4 h-4 mr-2" /> Cancelar
              </Button>
            )}
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
              Salvar ficha
            </Button>
          </>
        )}
      </div>

      <p className="text-xs text-muted-foreground text-center">
        Fase 1 · Próximas fases: Mix de produtos, Perfil de experiência (Scanner / Impressora / Resinas / etc.) e Ratings.
      </p>
    </div>
  );
}