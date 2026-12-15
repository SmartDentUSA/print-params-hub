import { useState } from "react";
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
import { Copy, ExternalLink, FolderOpen, Loader2, Star, Users } from "lucide-react";
import { toast } from "sonner";
import { QrCodeButton } from "@/components/smartops/QrCodeButton";
import { shortenUrl } from "@/utils/shortLink";
import { bdCall, bdShareUrl } from "@/lib/beyondDigital";

type Media = { id: string; kind: "photo" | "video"; original_filename: string; generated_filename: string; size_bytes: number; drive_file_id: string | null; drive_web_view_link: string | null; status: string; curation: string; selected: boolean };
type Participation = {
  id: string; participant_name: string; participant_phone: string | null; participant_email: string | null; identity_match: string; story: string | null;
  term_version: number; term_status: string; consent_at: string; consent_revoked_at: string | null; consent_revoked_reason: string | null;
  status: string; curation_note: string | null; drive_folder_url: string | null; is_preview: boolean; utm_source: string | null; created_at: string; media: Media[];
};
type Term = { id: string; version: number; body: string; status: string; approved_at: string | null; approved_by_email: string | null };
type Overview = {
  is_admin: boolean; open: boolean; has_drive: boolean;
  event: { id: string; name: string; short_name: string | null };
  settings: { published: boolean; homologated_at: string | null; homologated_by_email: string | null; max_files: number; photo_max_mb: number; video_max_mb: number };
  terms: Term[];
  stats: { participacoes: number; pessoas: number; novos_cadastros: number; aprovadas: number; revogadas: number; midias: number; selecionadas: number };
  participations: Participation[];
};

const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const STATUS: Record<string, string> = { recebida: "Recebida", em_analise: "Em análise", aprovada: "Aprovada", recusada: "Recusada" };
const MATCH: Record<string, string> = { telefone_e_email: "Cliente identificado (telefone e e-mail)", telefone: "Cadastro existente pelo telefone", email: "Cadastro existente pelo e-mail", novo: "Cadastro novo" };
const TERM_STATUS: Record<string, string> = { rascunho: "Rascunho", aprovado: "Aprovado", substituido: "Substituído" };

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

function Body({ eventId }: { eventId: string }) {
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

  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  if (error || !data) return <p className="text-sm text-muted-foreground">{(error as Error)?.message || "Não foi possível carregar."}</p>;

  const run = async (body: Record<string, unknown>, ok?: string) => {
    setBusy(true);
    try {
      const res = await bdCall<{ overview: Overview }>({ ...body, event_id: eventId });
      qc.setQueryData(key, res.overview);
      if (ok) toast.success(ok);
      return true;
    } catch (e) { toast.error((e as Error).message); return false; } finally { setBusy(false); }
  };

  const latest = data.terms[0];
  const approved = data.terms.find((t) => t.status === "aprovado");
  const shareUrl = bdShareUrl(data.event.short_name || data.event.name);
  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => toast.success("Link copiado"), () => toast.error("Falha ao copiar"));
  const makeShort = async () => { const s = await shortenUrl(shareUrl); setShortUrl(s); if (s === shareUrl) toast.error("Não foi possível encurtar agora; use o link completo."); };
  const list = data.participations.filter((p) => filter === "todas" ? true : filter === "teste" ? p.is_preview : filter === "revogadas" ? !!p.consent_revoked_at : p.status === filter && !p.is_preview);
  const s = data.stats;

  return (
    <Tabs defaultValue="publicacao">
      <TabsList>
        <TabsTrigger value="publicacao">Publicação e termo</TabsTrigger>
        <TabsTrigger value="curadoria">Curadoria ({s.participacoes})</TabsTrigger>
      </TabsList>

      <TabsContent value="publicacao" className="space-y-4">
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
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => window.open("/beyond-digital", "_blank", "noopener")}><ExternalLink className="w-3.5 h-3.5" />Abrir pré-visualização</Button>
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
            {p.media.length > 0 && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {p.media.map((m) => (
                  <div key={m.id} className="rounded border p-1.5 space-y-1">
                    {m.drive_file_id && m.kind === "photo"
                      ? <img src={`https://drive.google.com/thumbnail?id=${m.drive_file_id}&sz=w400`} alt={m.original_filename} loading="lazy" className="h-28 w-full rounded object-cover bg-muted" />
                      : <div className="h-28 w-full rounded bg-muted flex items-center justify-center text-xs text-muted-foreground">{m.status !== "completed" ? "Envio incompleto" : m.kind === "video" ? "Vídeo" : "Foto"}</div>}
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
