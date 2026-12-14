import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Pencil, Save, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import ProfessionalQualifications from "@/components/smartops/ProfessionalQualifications";
import { crmCall, ENTITY_LABEL, type ContractEntity, type CrmDealDetail } from "@/lib/crm/api";
import { formatDate, formatDocument } from "@/lib/crm/format";
import { AREA_ATUACAO_OPTIONS, canonicalize, ESPECIALIDADE_OPTIONS, type TaxonomyOption } from "@/lib/dentalTaxonomy";
import { cn } from "@/lib/utils";
import { useCrmRefresh } from "./CrmQuickDialogs";

type Address = { street?: string | null; number?: string | null; complement?: string | null; district?: string | null; postal_code?: string | null };
const TEXT_KEYS = [
  "prof_cro", "area_atuacao", "especialidade", "prof_mini_cv", "prof_wa_ddi", "prof_wa_number", "prof_course_wa_ddi", "prof_course_wa_number",
  "instagram", "prof_tiktok", "prof_youtube", "prof_site", "prof_cep", "prof_city", "prof_state", "pessoa_cpf",
  "empresa_cnpj", "empresa_razao_social", "empresa_nome", "empresa_ie", "empresa_email_nf", "empresa_telefone", "empresa_cidade", "empresa_uf",
] as const;
type TextKey = typeof TEXT_KEYS[number];
type Form = Record<TextKey, string> & {
  pessoa_endereco: Address; empresa_endereco: Address;
  prof_qualifications: Record<string, any[]>; prof_university_roles: any[];
};

const address = (v: unknown): Address => {
  const a = v && typeof v === "object" && !Array.isArray(v) ? (v as Address) : {};
  return { street: a.street ?? "", number: a.number ?? "", complement: a.complement ?? "", district: a.district ?? "", postal_code: a.postal_code ?? "" };
};
function toForm(lead: Record<string, any> | null): Form {
  const l = lead ?? {};
  const text = Object.fromEntries(TEXT_KEYS.map((k) => [k, l[k] ?? ""])) as Record<TextKey, string>;
  // Mesmas listas dos formulários; valor antigo fora da lista é mantido como está.
  text.area_atuacao = canonicalize(AREA_ATUACAO_OPTIONS, text.area_atuacao);
  text.especialidade = canonicalize(ESPECIALIDADE_OPTIONS, text.especialidade);
  return {
    ...text, pessoa_endereco: address(l.pessoa_endereco), empresa_endereco: address(l.empresa_endereco),
    prof_qualifications: l.prof_qualifications && typeof l.prof_qualifications === "object" && !Array.isArray(l.prof_qualifications) ? l.prof_qualifications : {},
    prof_university_roles: Array.isArray(l.prof_university_roles) ? l.prof_university_roles : [],
  };
}

function Section({ title, badge, highlight, children }: { title: string; badge?: string; highlight?: boolean; children: React.ReactNode }) {
  return (
    <section className={cn("crm-contact-section rounded-xl border p-4", highlight && "border-primary/50 bg-primary/5")}>
      <div className="mb-3 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {badge && <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-foreground">{badge}</span>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

/** Informações do Contato: os campos do cadastro de profissionais + pessoa jurídica, e a escolha PF/PJ para o contrato. */
export function CrmContactTab({ d }: { d: CrmDealDetail }) {
  const refresh = useCrmRefresh();
  const dealId = d.deal.id;
  const initial = useMemo(() => toForm(d.lead), [d.lead]);
  const [form, setForm] = useState<Form>(initial);
  const [editing, setEditing] = useState(false);
  const disabled = !editing;
  const entity = d.deal.contract_entity;
  const party = d.contract[entity];

  const setEntity = useMutation({
    mutationFn: (v: ContractEntity) => crmCall("set_contract_entity", { deal_id: dealId, entity: v }),
    onSuccess: () => { toast.success("Dados para contrato atualizados"); refresh(dealId); },
    onError: (e: Error) => toast.error(e.message),
  });
  const save = useMutation({
    mutationFn: () => crmCall<{ changed: number }>("save_contact", { deal_id: dealId, fields: form }),
    onSuccess: (r) => { toast.success(r.changed ? "Dados do contato salvos" : "Nada foi alterado"); setEditing(false); refresh(dealId); },
    onError: (e: Error) => toast.error(e.message),
  });

  const [searching, setSearching] = useState<"" | "cep-pf" | "cep-pj" | "cnpj">("");
  // CEP (ViaCEP): preenche rua, bairro, cidade e estado; número e complemento ficam com quem edita.
  const fillCep = async (which: "pf" | "pj") => {
    const cep = String(which === "pf" ? form.prof_cep : form.empresa_endereco.postal_code ?? "").replace(/\D/g, "");
    if (disabled || cep.length !== 8) return;
    setSearching(which === "pf" ? "cep-pf" : "cep-pj");
    try {
      const j = await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json();
      if (j?.erro) { toast.error("CEP não encontrado."); return; }
      setForm((f) => which === "pf"
        ? { ...f, prof_city: j.localidade || f.prof_city, prof_state: j.uf || f.prof_state,
            pessoa_endereco: { ...f.pessoa_endereco, street: j.logradouro || f.pessoa_endereco.street, district: j.bairro || f.pessoa_endereco.district, postal_code: cep } }
        : { ...f, empresa_cidade: j.localidade || f.empresa_cidade, empresa_uf: j.uf || f.empresa_uf,
            empresa_endereco: { ...f.empresa_endereco, street: j.logradouro || f.empresa_endereco.street, district: j.bairro || f.empresa_endereco.district } });
      toast.success("Endereço preenchido pelo CEP");
    } catch { toast.error("Não foi possível consultar o CEP."); } finally { setSearching(""); }
  };
  // CNPJ (Receita Federal): preenche razão social, nome fantasia e endereço da empresa.
  const fillCnpj = async () => {
    const cnpj = form.empresa_cnpj.replace(/\D/g, "");
    if (disabled || cnpj.length !== 14) return;
    setSearching("cnpj");
    try {
      const { company: c } = await crmCall<{ company: Record<string, string | null> }>("cnpj_lookup", { cnpj });
      setForm((f) => ({
        ...f, empresa_razao_social: c.razao_social || f.empresa_razao_social, empresa_nome: c.nome_fantasia || f.empresa_nome,
        empresa_cidade: c.cidade || f.empresa_cidade, empresa_uf: c.uf || f.empresa_uf,
        empresa_endereco: {
          street: c.logradouro || f.empresa_endereco.street, number: c.numero || f.empresa_endereco.number, complement: c.complemento || f.empresa_endereco.complement,
          district: c.bairro || f.empresa_endereco.district, postal_code: c.cep || f.empresa_endereco.postal_code,
        },
      }));
      toast.success("Dados da empresa preenchidos pela Receita Federal");
    } catch (e) { toast.error((e as Error).message); } finally { setSearching(""); }
  };

  const field = (key: TextKey, label: string, opts: { placeholder?: string; className?: string; onBlur?: () => void; busy?: boolean } = {}) => (
    <div className={opts.className}>
      <Label htmlFor={`crm-${key}`}>{label}{opts.busy && <Loader2 className="ml-1.5 inline h-3 w-3 animate-spin" />}</Label>
      <Input id={`crm-${key}`} disabled={disabled} placeholder={opts.placeholder} value={form[key]} onBlur={opts.onBlur} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
    </div>
  );
  const addr = (which: "pessoa_endereco" | "empresa_endereco", key: keyof Address, label: string, onBlur?: () => void, busy?: boolean) => (
    <div>
      <Label htmlFor={`crm-${which}-${key}`}>{label}{busy && <Loader2 className="ml-1.5 inline h-3 w-3 animate-spin" />}</Label>
      <Input id={`crm-${which}-${key}`} disabled={disabled} value={form[which][key] ?? ""} onBlur={onBlur}
        onChange={(e) => setForm((f) => ({ ...f, [which]: { ...f[which], [key]: e.target.value } }))} />
    </div>
  );
  const choice = (key: "area_atuacao" | "especialidade", label: string, options: TaxonomyOption[]) => {
    const current = form[key];
    const legacy = !!current && !options.some((o) => o.value === current);
    return (
      <div>
        <Label htmlFor={`crm-${key}`}>{label}</Label>
        <Select value={current || undefined} disabled={disabled} onValueChange={(v) => setForm((f) => ({ ...f, [key]: v }))}>
          <SelectTrigger id={`crm-${key}`}><SelectValue placeholder="Selecione" /></SelectTrigger>
          <SelectContent>
            {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
            {legacy && <SelectItem value={current}>{current}</SelectItem>}
          </SelectContent>
        </Select>
      </div>
    );
  };
  const readOnly = (label: string, value: React.ReactNode) => (
    <div><Label>{label}</Label><p className="flex h-10 items-center rounded-md border bg-muted/40 px-3 text-sm">{value || "—"}</p></div>
  );

  if (!d.lead) return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Este negócio não está ligado a um lead; não há cadastro para mostrar.</p>;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-primary/30 bg-primary/5 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Dados para o contrato</h3>
            <p className="text-xs text-muted-foreground">Escolha quais dados entram na proposta e no contrato deste negócio.</p>
          </div>
          <RadioGroup value={entity} disabled={setEntity.isPending} onValueChange={(v) => setEntity.mutate(v as ContractEntity)} className="flex gap-2" aria-label="Dados para o contrato">
            {(["pf", "pj"] as const).map((v) => (
              <Label key={v} htmlFor={`crm-entity-${v}`} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm", entity === v && "border-primary")}>
                <RadioGroupItem id={`crm-entity-${v}`} value={v} /> {ENTITY_LABEL[v]}
              </Label>
            ))}
          </RadioGroup>
        </div>
        <p className="mt-3 text-sm">
          <span className="font-medium">{party.name ?? "Sem nome cadastrado"}</span>
          {party.document && <span className="text-muted-foreground"> · {entity === "pj" ? "CNPJ" : "CPF"} {formatDocument(party.document)}</span>}
        </p>
        {party.missing.length > 0 && (
          <p className="mt-2 flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4 shrink-0" /> Falta preencher: {party.missing.join(", ")}.</p>
        )}
      </section>

      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">Cadastro do profissional — os mesmos campos do Portal Profissional. Ao editar, CEP e CNPJ preenchem o endereço e a empresa sozinhos.</p>
        {editing ? (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => { setForm(initial); setEditing(false); }}><X className="h-4 w-4" /> Cancelar</Button>
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar</Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => { setForm(initial); setEditing(true); }}><Pencil className="h-4 w-4" /> Editar</Button>
        )}
      </div>

      <Section title="Perfil profissional">
        {readOnly("Nome", d.lead.nome)}
        {readOnly("E-mail", d.lead.email)}
        {readOnly("Telefone", d.lead.telefone_normalized)}
        {field("prof_cro", "CRO")}
        {choice("area_atuacao", "Área de atuação", AREA_ATUACAO_OPTIONS)}
        {choice("especialidade", "Especialidade", ESPECIALIDADE_OPTIONS)}
        <div className="sm:col-span-2 lg:col-span-3">
          <Label htmlFor="crm-prof_mini_cv">Mini CV</Label>
          <Textarea id="crm-prof_mini_cv" rows={3} disabled={disabled} value={form.prof_mini_cv} onChange={(e) => setForm((f) => ({ ...f, prof_mini_cv: e.target.value }))} />
        </div>
      </Section>

      <Section title="Pessoa física" badge={entity === "pf" ? "Usado no contrato" : undefined} highlight={entity === "pf"}>
        {field("pessoa_cpf", "CPF", { placeholder: "000.000.000-00" })}
        {field("prof_cep", "CEP", { placeholder: "00000-000", onBlur: () => fillCep("pf"), busy: searching === "cep-pf" })}
        {addr("pessoa_endereco", "street", "Rua / Avenida")}
        {addr("pessoa_endereco", "number", "Número")}
        {addr("pessoa_endereco", "complement", "Complemento")}
        {addr("pessoa_endereco", "district", "Bairro")}
        {field("prof_city", "Cidade")}
        {field("prof_state", "Estado", { placeholder: "UF" })}
      </Section>

      <Section title="Pessoa jurídica" badge={entity === "pj" ? "Usado no contrato" : undefined} highlight={entity === "pj"}>
        {field("empresa_cnpj", "CNPJ", { placeholder: "00.000.000/0000-00", onBlur: fillCnpj, busy: searching === "cnpj" })}
        {field("empresa_razao_social", "Razão social")}
        {field("empresa_nome", "Nome fantasia")}
        {field("empresa_ie", "Inscrição estadual")}
        {field("empresa_email_nf", "E-mail para nota fiscal")}
        {field("empresa_telefone", "Telefone da empresa")}
        {addr("empresa_endereco", "postal_code", "CEP", () => fillCep("pj"), searching === "cep-pj")}
        {addr("empresa_endereco", "street", "Rua / Avenida")}
        {addr("empresa_endereco", "number", "Número")}
        {addr("empresa_endereco", "complement", "Complemento")}
        {addr("empresa_endereco", "district", "Bairro")}
        {field("empresa_cidade", "Cidade")}
        {field("empresa_uf", "Estado", { placeholder: "UF" })}
      </Section>

      <Section title="Contatos WhatsApp">
        <div>
          <Label htmlFor="crm-prof_wa_number">WhatsApp pessoal</Label>
          <div className="flex gap-2">
            <Input aria-label="DDI do WhatsApp pessoal" className="w-20" disabled={disabled} placeholder="55" value={form.prof_wa_ddi} onChange={(e) => setForm((f) => ({ ...f, prof_wa_ddi: e.target.value }))} />
            <Input id="crm-prof_wa_number" disabled={disabled} placeholder="16 99999-9999" value={form.prof_wa_number} onChange={(e) => setForm((f) => ({ ...f, prof_wa_number: e.target.value }))} />
          </div>
        </div>
        <div>
          <Label htmlFor="crm-prof_course_wa_number">WhatsApp para cursos</Label>
          <div className="flex gap-2">
            <Input aria-label="DDI do WhatsApp para cursos" className="w-20" disabled={disabled} placeholder="55" value={form.prof_course_wa_ddi} onChange={(e) => setForm((f) => ({ ...f, prof_course_wa_ddi: e.target.value }))} />
            <Input id="crm-prof_course_wa_number" disabled={disabled} placeholder="16 99999-9999" value={form.prof_course_wa_number} onChange={(e) => setForm((f) => ({ ...f, prof_course_wa_number: e.target.value }))} />
          </div>
        </div>
      </Section>

      <Section title="Cadastros e redes sociais">
        {field("instagram", "Instagram", { placeholder: "@perfil" })}
        {field("prof_tiktok", "TikTok")}
        {field("prof_youtube", "YouTube")}
        {field("prof_site", "Site", { placeholder: "https://" })}
      </Section>

      <ProfessionalQualifications
        disabled={disabled}
        qualifications={form.prof_qualifications}
        onQualificationsChange={(v) => setForm((f) => ({ ...f, prof_qualifications: v }))}
        universityRoles={form.prof_university_roles}
        onUniversityRolesChange={(v) => setForm((f) => ({ ...f, prof_university_roles: v }))}
      />

      <Section title="Origem e interesse">
        {readOnly("Origem (primeiro contato)", d.lead.origem_primeiro_contato)}
        {readOnly("Origem da conversão", d.lead.origem_campanha ?? d.lead.form_name)}
        {readOnly("Produto de interesse", d.lead.produto_interesse ?? d.lead.produto_interesse_auto)}
        {readOnly("País de origem", d.lead.pais_origem)}
        {readOnly("Tem scanner", d.lead.tem_scanner)}
        {readOnly("Tem impressora", d.lead.tem_impressora)}
        {readOnly("Cargo", d.lead.pessoa_cargo ?? d.person?.cargo)}
        {readOnly("Código do contrato", d.lead.codigo_contrato)}
        {readOnly("Criado em", formatDate(d.lead.created_at))}
      </Section>
    </div>
  );
}
