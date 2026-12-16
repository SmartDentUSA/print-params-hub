import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Copy, ExternalLink, FolderOpen, Loader2, Star, Stethoscope, UserCircle, Users } from "lucide-react";
import { ClinicalCasesDialog } from "@/components/clinical-cases/ClinicalCasesPanel";
import { toast } from "sonner";
import { QrCodeButton } from "@/components/smartops/QrCodeButton";
import { shortenUrl } from "@/utils/shortLink";
import { BD_CASE_WORKFLOW_STAGES, BD_MEDIA_PURPOSE_LABELS, bdCall, bdShareUrl, type BdMediaPurpose } from "@/lib/beyondDigital";
import { beyondPageUrl } from "@/lib/beyondPage";
import { BdAuthenticationError } from "@/lib/beyondDigitalRequest";
import { AuthPage } from "@/components/AuthPage";

type Media = { id: string; kind: "photo" | "video"; purpose: BdMediaPurpose; original_filename: string; generated_filename: string; size_bytes: number; drive_file_id: string | null; drive_web_view_link: string | null; status: string; curation: string; selected: boolean };
type Participation = {
  id: string; participant_name: string; participant_phone: string | null; participant_email: string | null; identity_match: string; story: string | null;
  case_planning: string | null; case_workflow_stage: string | null;
  term_version: number; term_status: string; consent_at: string; consent_revoked_at: string | null; consent_revoked_reason: string | null;
  status: string; curation_note: string | null; drive_folder_url: string | null; is_preview: boolean; utm_source: string | null; created_at: string; media: Media[];
};
type Term = { id: string; version: number; body: string; status: string; approved_at: string | null; approved_by_email: string | null };
type CommunityProfessional = {
  lead_id: string; name: string; email: string | null; phone: string | null; photo_url: string | null;
  cro: string | null; area_atuacao: string | null; especialidade: string | null; is_partner: boolean;
  joined_at: string | null; participation_count: number; approved_count: number; preview_count: number;
  last_participation_at: string | null; last_status: string | null; page_slug: string | null;
};
type Overview = {
  is_admin: boolean; open: boolean; has_drive: boolean;
  event: { id: string; name: string; short_name: string | null };
  settings: { published: boolean; homologated_at: string | null; homologated_by_email: string | null; max_files: number; photo_max_mb: number; video_max_mb: number };
  terms: Term[];
  stats: { participacoes: number; pessoas: number; novos_cadastros: number; aprovadas: number; revogadas: number; midias: number; selecionadas: number };
  participations: Participation[];
  professionals: CommunityProfessional[];
};

const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const STATUS: Record<string, string> = { recebida: "Recebida", em_analise: "Em análise", aprovada: "Aprovada", recusada: "Recusada" };
const MATCH: Record<string, string> = { telefone_e_email: "Cliente identificado (telefone e e-mail)", telefone: "Cadastro existente pelo telefone", email: "Cadastro existente pelo e-mail", novo: "Cadastro novo" };
const TERM_STATUS: Record<string, string> = { rascunho: "Rascunho", aprovado: "Aprovado", substituido: "Substituído" };

function CommunityLogin({ onSuccess }: { onSuccess?: () => void }) {
  const qc = useQueryClient();
  return <div>
    <p role="alert" className="rounded-md border p-4 text-sm">Sua sessão expirou ou não foi reconhecida. Entre novamente para acessar a comunidade.</p>
    <AuthPage onAuthSuccess={async () => {
      onSuccess?.();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["beyond-digital-events"] }),
        qc.invalidateQueries({ queryKey: ["beyond-digital-admin"] }),
      ]);
    }} />
  </div>;
}

/** Área da comunidade dentro de Profissionais: diretório, landing page e curadoria. */
export function BeyondDigitalWorkspace() {
  const [eventId, setEventId] = useState("");
  const { data, isLoading, error } = useQuery({
    queryKey: ["beyond-digital-events"],
    queryFn: async () => (await bdCall<{ events: { id: string; name: string; short_name: string | null }[] }>({ action: "admin_events" })).events,
    retry: false,
  });
  const events = data ?? [];
  useEffect(() => {
    if (!eventId && events[0]) setEventId(events[0].id);
  }, [eventId, events]);

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  if (error instanceof BdAuthenticationError) return <CommunityLogin />;
  if (error) return <p className="rounded-md border p-4 text-sm text-muted-foreground">{(error as Error).message}</p>;
  if (!events.length) return <p className="rounded-md border p-6 text-sm text-muted-foreground">Nenhum evento tem a comunidade BEYOND DIGITAL configurada.</p>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-4">
        <div>
          <h3 className="text-lg font-semibold">Comunidade BEYOND DIGITAL</h3>
          <p className="text-sm text-muted-foreground">Profissionais participantes, configuração da landing page e curadoria dos conteúdos.</p>
        </div>
        {events.length > 1 && (
          <Select value={eventId} onValueChange={setEventId}>
            <SelectTrigger className="w-full sm:w-64" aria-label="Evento da comunidade"><SelectValue /></SelectTrigger>
            <SelectContent>{events.map((event) => <SelectItem key={event.id} value={event.id}>{event.short_name || event.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </div>
      {eventId && <Body key={eventId} eventId={eventId} workspace />}
    </div>
  );
}

/** Comunidade BEYOND DIGITAL de um evento: publicação, termo de imagem, link de divulgação e curadoria. */
export function BeyondDigitalAdminButton({ eventId, eventName }: { eventId: string; eventName: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" title="Comunidade BEYOND DIGITAL" aria-label={`Comunidade BEYOND DIGITAL do evento ${eventName}`} onClick={() => setOpen(true)}>
        <Users className="w-4 h-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Comunidade BEYOND DIGITAL</DialogTitle>
            <DialogDescription>{eventName}</DialogDescription>
          </DialogHeader>
          {open && <Body eventId={eventId} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Body({ eventId, workspace = false }: { eventId: string; workspace?: boolean }) {
  const [casesFor, setCasesFor] = useState<{ id: string; name: string } | null>(null);
  const qc = useQueryClient();
  const key = ["beyond-digital-admin", eventId];
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: async () => (await bdCall<{ overview: Overview }>({ action: "admin_overview", event_id: eventId })).overview,
    retry: false,
  });
  const [termDraft, setTermDraft] = useState<string | null>(null);
  const [shortUrl, setShortUrl] = useState<string | null>(null);
  const [filter, setFilter] = useState("todas");
  const [busy, setBusy] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);

  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  if (needsLogin || error instanceof BdAuthenticationError) return <CommunityLogin onSuccess={() => setNeedsLogin(false)} />;
  if (error || !data) return <p className="text-sm text-muted-foreground">{(error as Error)?.message || "Não foi possível carregar."}</p>;

  const run = async (body: Record<string, unknown>, ok?: string) => {
    setBusy(true);
    try {
      const res = await bdCall<{ overview: Overview }>({ ...body, event_id: eventId });
      qc.setQueryData(key, res.overview);
      if (ok) toast.success(ok);
      return true;
    } catch (e) {
      if (e instanceof BdAuthenticationError) setNeedsLogin(true);
      toast.error((e as Error).message); return false;
    } finally { setBusy(false); }
  };

  const latest = data.terms[0];
  const approved = data.terms.find((t) => t.status === "aprovado");
  const shareUrl = bdShareUrl(data.event.short_name || data.event.name, "grupos", eventId);
  const previewUrl = `/beyond-digital?evento=${encodeURIComponent(eventId)}`;
  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => toast.success("Link copiado"), () => toast.error("Falha ao copiar"));
  const makeShort = async () => { const s = await shortenUrl(shareUrl); setShortUrl(s); if (s === shareUrl) toast.error("Não foi possível encurtar agora; use o link completo."); };
  const list = data.participations.filter((p) => filter === "todas" ? true : filter === "teste" ? p.is_preview : filter === "revogadas" ? !!p.consent_revoked_at : p.status === filter && !p.is_preview);
  const s = data.stats;
  const partnerCount = data.professionals?.filter((p) => p.is_partner).length ?? 0;

  return (
    <Tabs defaultValue={workspace ? "profissionais" : "publicacao"}>
      {casesFor && <ClinicalCasesDialog open onOpenChange={(o) => !o && setCasesFor(null)} leadId={casesFor.id} name={casesFor.name} origin="beyond_digital" />}
      <TabsList className="h-auto flex-wrap">
        {workspace && <TabsTrigger value="profissionais">Profissionais ({data.professionals?.length ?? 0})</TabsTrigger>}
        <TabsTrigger value="publicacao">{workspace ? "Landing page" : "Publicação e termo"}</TabsTrigger>
        <TabsTrigger value="curadoria">Curadoria ({s.participacoes})</TabsTrigger>
      </TabsList>

      {workspace && (
        <TabsContent value="profissionais" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-medium">Profissionais que fazem parte</h4>
              <p className="text-xs text-muted-foreground">Uma pessoa por cadastro central, com o nome público usado nos cursos.</p>
            </div>
            <Badge variant="secondary">{partnerCount} {partnerCount === 1 ? "profissional parceiro" : "profissionais parceiros"}</Badge>
          </div>
          {!data.professionals?.length ? (
            <div className="rounded-lg border border-dashed px-6 py-12 text-center">
              <Users className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-medium">Nenhum profissional na comunidade ainda</p>
              <p className="mt-1 text-xs text-muted-foreground">Quando alguém concluir a participação na landing page, o cadastro aparecerá aqui automaticamente.</p>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.professionals.map((professional) => (
                <article key={professional.lead_id} className="rounded-lg border bg-card p-4 shadow-sm">
                  <div className="flex items-start gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-muted">
                      {professional.photo_url
                        ? <img src={professional.photo_url} alt={professional.name} className="h-full w-full object-cover" />
                        : <UserCircle className="h-7 w-7 text-muted-foreground" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h5 className="truncate text-sm font-semibold" title={professional.name}>{professional.name}</h5>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {[professional.area_atuacao, professional.especialidade].filter(Boolean).join(" · ") || "Membro da comunidade"}
                      </p>
                    </div>
                    <Badge variant={professional.is_partner ? "default" : "secondary"} className="shrink-0 text-[10px]">
                      {professional.is_partner ? "Parceiro" : "Membro"}
                    </Badge>
                  </div>
                  <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                    {professional.cro && <p>CRO: {professional.cro}</p>}
                    {professional.email && <p className="truncate" title={professional.email}>{professional.email}</p>}
                    {professional.phone && <p>{professional.phone}</p>}
                  </div>
                  {professional.page_slug && (
                    <div className="mt-3 flex items-center gap-2 rounded-md bg-muted/60 px-2.5 py-1.5">
                      <span className="min-w-0 flex-1 truncate text-xs" title={beyondPageUrl(professional.page_slug)}>{beyondPageUrl(professional.page_slug).replace("https://", "")}</span>
                      <Button size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2 text-xs" onClick={() => copy(beyondPageUrl(professional.page_slug!))}><Copy className="h-3 w-3" />Copiar página</Button>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t pt-3">
                    <Badge variant="outline">{professional.participation_count} {professional.participation_count === 1 ? "participação" : "participações"}</Badge>
                    {professional.approved_count > 0 && <Badge variant="secondary">{professional.approved_count} aprovada{professional.approved_count === 1 ? "" : "s"}</Badge>}
                    {professional.preview_count > 0 && <Badge variant="outline">Teste da equipe</Badge>}
                  </div>
                  <Button type="button" size="sm" variant="outline" className="mt-3 w-full" onClick={() => setCasesFor({ id: professional.lead_id, name: professional.name })}>
                    <Stethoscope className="mr-1.5 h-4 w-4" /> Casos clínicos
                  </Button>
                  {professional.last_participation_at && (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      Última participação: {fmt(professional.last_participation_at)}
                      {professional.last_status ? ` · ${STATUS[professional.last_status] || professional.last_status}` : ""}
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}
        </TabsContent>
      )}

      <TabsContent value="publicacao" className="space-y-4">
        <section className="rounded-xl border bg-muted/20 p-5 space-y-3" aria-label="Página de participação BEYOND DIGITAL">
          <div>
            <h4 className="text-lg font-semibold">Landing page de participação</h4>
            <p className="mt-1 text-sm text-muted-foreground">É aqui que o profissional entra no movimento: informa seus dados, conta sua história, envia fotos e vídeos e aceita o termo de imagem.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1.5" onClick={() => window.open(previewUrl, "_blank", "noopener")}><ExternalLink className="w-3.5 h-3.5" />Abrir página de participação</Button>
            <Button size="sm" variant="outline" aria-expanded={showPreview} aria-controls="bd-landing-preview" onClick={() => setShowPreview(!showPreview)}>{showPreview ? "Ocultar página nesta aba" : "Visualizar página nesta aba"}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{data.open ? "A página está aberta para receber participações." : "A equipe logada pode conferir o formulário completo. Para visitantes, o envio só será liberado após aprovação do termo e homologação."}</p>
          {showPreview && <iframe id="bd-landing-preview" title="Prévia da landing page BEYOND DIGITAL" src={previewUrl} className="h-[760px] w-full rounded-lg border bg-background" />}
        </section>
        <div className="rounded-md border p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Página pública</p>
            <Badge variant={data.open ? "default" : "secondary"}>{data.open ? "Aberta ao público" : "Não publicada"}</Badge>
            {data.settings.homologated_at && <span className="text-xs text-muted-foreground">Homologada em {fmt(data.settings.homologated_at)} por {data.settings.homologated_by_email || "—"}</span>}
          </div>
          <p className="text-xs text-muted-foreground">
            Enquanto não for publicada, visitantes veem apenas "Em breve"; a equipe logada vê a pré-visualização completa e pode enviar participações de teste.
            Publicar exige o termo de imagem aprovado e a pasta do Drive do evento.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => window.open(previewUrl, "_blank", "noopener")}><ExternalLink className="w-3.5 h-3.5" />Abrir pré-visualização</Button>
            {data.is_admin && (data.settings.published
              ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "admin_publish", published: false }, "Página retirada do ar")}>Retirar do ar</Button>
              : <Button size="sm" disabled={busy || !approved || !data.has_drive} onClick={() => run({ action: "admin_publish", published: true }, "Página homologada e publicada")}>Homologar e publicar</Button>)}
          </div>
          {!data.has_drive && <p className="text-xs text-destructive">A pasta do Drive deste evento ainda não foi criada; sem ela os arquivos não têm onde ser guardados.</p>}
          {!data.is_admin && <p className="text-xs text-muted-foreground">Somente administradores publicam a página e aprovam o termo.</p>}
        </div>

        <div className="rounded-md border p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Termo de autorização de imagem</p>
            {latest && <Badge variant={latest.status === "aprovado" ? "default" : "secondary"}>Versão {latest.version} — {TERM_STATUS[latest.status]}</Badge>}
            {approved && approved.id !== latest?.id && <span className="text-xs text-muted-foreground">Em vigor: versão {approved.version}</span>}
          </div>
          {latest?.status === "aprovado" && <p className="text-xs text-muted-foreground">Aprovado em {latest.approved_at ? fmt(latest.approved_at) : "—"} por {latest.approved_by_email || "—"}. Editar o texto cria uma nova versão em rascunho; a versão em vigor continua valendo até a nova ser aprovada.</p>}
          {latest?.status === "rascunho" && <p className="text-xs text-muted-foreground">Texto proposto, aguardando validação jurídica. O público só pode participar depois que um administrador aprovar o termo.</p>}
          <Label htmlFor="bd-term" className="sr-only">Texto do termo</Label>
          <Textarea id="bd-term" rows={8} value={termDraft ?? latest?.body ?? ""} onChange={(e) => setTermDraft(e.target.value)} disabled={!data.is_admin} />
          {data.is_admin && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy || termDraft === null || termDraft === latest?.body}
                onClick={async () => { if (await run({ action: "admin_save_term", body: termDraft }, "Texto salvo como rascunho")) setTermDraft(null); }}>Salvar texto</Button>
              {latest?.status === "rascunho" && (
                <Button size="sm" disabled={busy || (termDraft !== null && termDraft !== latest.body)}
                  onClick={() => { if (window.confirm(`Aprovar a versão ${latest.version} do termo de imagem? Ela passa a valer para as próximas participações.`)) run({ action: "admin_approve_term", term_id: latest.id }, "Termo aprovado"); }}>
                  Aprovar versão {latest.version}
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="rounded-md border p-3 space-y-2">
          <p className="text-sm font-medium">Link para divulgação nos grupos de WhatsApp</p>
          <p className="font-mono text-[11px] break-all text-muted-foreground">{shortUrl ?? shareUrl}</p>
          <div className="flex flex-wrap gap-2">
            {!shortUrl && <Button size="sm" variant="outline" onClick={makeShort}>Gerar link curto</Button>}
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => copy(shortUrl ?? shareUrl)}><Copy className="w-3.5 h-3.5" />Copiar</Button>
            <QrCodeButton url={shortUrl ?? shareUrl} title="BEYOND DIGITAL — grupos de WhatsApp" fileSuffix="grupos" compact={false} />
          </div>
          <p className="text-xs text-muted-foreground">O link já leva a marcação de origem "grupos"; cada participação guarda de onde veio. Divulgue somente depois de publicar a página.</p>
        </div>

        {data.is_admin && <LimitsForm settings={data.settings} disabled={busy} onSave={(v) => run({ action: "admin_limits", ...v }, "Limites atualizados")} />}
      </TabsContent>

      <TabsContent value="curadoria" className="space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-center">
          {[["Participações", s.participacoes], ["Pessoas", s.pessoas], ["Cadastros novos", s.novos_cadastros], ["Aprovadas", s.aprovadas], ["Mídias recebidas", s.midias], ["Selecionadas", s.selecionadas]].map(([l, v]) => (
            <div key={String(l)} className="rounded-md border p-2"><p className="text-lg font-semibold">{v}</p><p className="text-[11px] text-muted-foreground">{l}</p></div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="bd-filter" className="text-xs">Mostrar</Label>
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger id="bd-filter" className="w-48 h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todas</SelectItem>
              {Object.entries(STATUS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
              <SelectItem value="revogadas">Autorização revogada</SelectItem>
              <SelectItem value="teste">Testes da equipe</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {list.length === 0 && <p className="text-sm text-muted-foreground py-4">Nenhuma participação nesta lista.</p>}
        {list.map((p) => (
          <div key={p.id} className="rounded-md border p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium">{p.participant_name}</p>
              <Badge variant={p.status === "aprovada" ? "default" : "secondary"}>{STATUS[p.status]}</Badge>
              {p.is_preview && <Badge variant="outline">Teste</Badge>}
              {p.consent_revoked_at && <Badge variant="destructive">Autorização revogada</Badge>}
              <span className="text-xs text-muted-foreground ml-auto">{fmt(p.created_at)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {MATCH[p.identity_match]} · {p.participant_phone || "sem telefone"} · {p.participant_email || "sem e-mail"} · Termo versão {p.term_version} ({TERM_STATUS[p.term_status]}) aceito em {fmt(p.consent_at)}
              {p.utm_source ? ` · Origem: ${p.utm_source}` : ""}
            </p>
            {p.story && <p className="text-sm whitespace-pre-line rounded bg-muted/50 p-2">{p.story}</p>}
            {(p.case_planning || p.case_workflow_stage) && (
              <div className="space-y-2 rounded border bg-muted/20 p-3">
                <p className="text-xs font-semibold">Caso clínico{p.case_workflow_stage ? ` · ${BD_CASE_WORKFLOW_STAGES.find((stage) => stage.value === p.case_workflow_stage)?.number ?? ""} ${BD_CASE_WORKFLOW_STAGES.find((stage) => stage.value === p.case_workflow_stage)?.label ?? p.case_workflow_stage}` : ""}</p>
                {p.case_planning && <div><p className="text-xs font-medium">Descrição do planejamento do tratamento</p><p className="mt-1 whitespace-pre-line text-sm">{p.case_planning}</p></div>}
              </div>
            )}
            {p.media.length > 0 && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {p.media.map((m) => (
                  <div key={m.id} className="rounded border p-1.5 space-y-1">
                    {m.drive_file_id && m.kind === "photo"
                      ? <img src={`https://drive.google.com/thumbnail?id=${m.drive_file_id}&sz=w400`} alt={m.original_filename} loading="lazy" className="h-28 w-full rounded object-cover bg-muted" />
                      : <div className="h-28 w-full rounded bg-muted flex items-center justify-center text-xs text-muted-foreground">{m.status !== "completed" ? "Envio incompleto" : m.kind === "video" ? "Vídeo" : "Foto"}</div>}
                    <p className="text-[11px] font-medium">{BD_MEDIA_PURPOSE_LABELS[m.purpose]}</p>
                    <p className="truncate text-[11px]" title={m.original_filename}>{m.generated_filename}</p>
                    <div className="flex items-center gap-1">
                      <Select value={m.curation} onValueChange={(v) => run({ action: "admin_media", media_id: m.id, curation: v })} disabled={busy || m.status !== "completed"}>
                        <SelectTrigger className="h-7 text-[11px]" aria-label="Situação da mídia"><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="pendente">Pendente</SelectItem><SelectItem value="aprovada">Aprovada</SelectItem><SelectItem value="recusada">Recusada</SelectItem></SelectContent>
                      </Select>
                      <Button size="sm" variant={m.selected ? "default" : "outline"} className="h-7 px-1.5" disabled={busy || m.status !== "completed"}
                        title={m.selected ? "Selecionada para divulgação" : "Selecionar para divulgação"} aria-label={m.selected ? "Retirar da seleção" : "Selecionar para divulgação"} aria-pressed={m.selected}
                        onClick={() => run({ action: "admin_media", media_id: m.id, selected: !m.selected })}><Star className="w-3.5 h-3.5" /></Button>
                      {m.drive_web_view_link && <a href={m.drive_web_view_link} target="_blank" rel="noopener noreferrer" className="p-1" aria-label="Abrir no Drive"><ExternalLink className="w-3.5 h-3.5" /></a>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Select value={p.status} onValueChange={(v) => run({ action: "admin_curate", participation_id: p.id, status: v, note: p.curation_note ?? undefined }, "Participação atualizada")} disabled={busy}>
                <SelectTrigger className="h-8 w-40 text-xs" aria-label="Situação da participação"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(STATUS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
              {p.drive_folder_url && <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => window.open(p.drive_folder_url!, "_blank", "noopener")}><FolderOpen className="w-3.5 h-3.5" />Pasta no Drive</Button>}
              <label className="flex items-center gap-2 text-xs ml-auto">
                <Switch checked={!!p.consent_revoked_at} disabled={busy} aria-label="Autorização revogada"
                  onCheckedChange={(v) => {
                    const reason = v ? window.prompt("Motivo da revogação (opcional):") ?? undefined : undefined;
                    run({ action: "admin_revoke", participation_id: p.id, revoked: v, reason }, v ? "Autorização revogada; mídias retiradas da seleção" : "Revogação desfeita");
                  }} />
                Autorização revogada
              </label>
            </div>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">Selecionar uma mídia exige participação e mídia aprovadas, termo aprovado e autorização válida. Nada é publicado automaticamente.</p>
      </TabsContent>
    </Tabs>
  );
}

function LimitsForm({ settings, disabled, onSave }: { settings: Overview["settings"]; disabled: boolean; onSave: (v: { max_files: number; photo_max_mb: number; video_max_mb: number }) => void }) {
  const [v, setV] = useState({ max_files: settings.max_files, photo_max_mb: settings.photo_max_mb, video_max_mb: settings.video_max_mb });
  const num = (k: keyof typeof v, label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`bd-${k}`} className="text-xs">{label}</Label>
      <Input id={`bd-${k}`} type="number" className="h-8 w-28" value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} />
    </div>
  );
  return (
    <div className="rounded-md border p-3 space-y-2">
      <p className="text-sm font-medium">Limites de envio</p>
      <div className="flex flex-wrap items-end gap-3">
        {num("max_files", "Arquivos por participação")}
        {num("photo_max_mb", "Foto (MB)")}
        {num("video_max_mb", "Vídeo (MB)")}
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => onSave(v)}>Salvar limites</Button>
      </div>
    </div>
  );
}
