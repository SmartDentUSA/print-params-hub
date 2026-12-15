import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Archive, ArchiveRestore, Copy, Link2, Loader2, Plus, QrCode as QrIcon } from "lucide-react";
import { toast } from "sonner";
import { QrCodeButton } from "@/components/smartops/QrCodeButton";
import { TRACKING_CHANNELS, formatBRL, trackedShortUrl, trackingChannelLabel, type TrackingChannelKey } from "@/lib/eventTracking";

type FormRow = { id: string; name: string; slug: string; form_purpose: string; active: boolean; has_landing: boolean; current_version: number | null; responses: number;
  versions: { version: number; created_at: string; fields: number; responses: number }[] };
type LinkRow = { id: string; kind: "link" | "qr"; code: string; channel: string; label: string; target: string; form_id: string; form_name: string;
  campaign_label: string | null; utm_source: string; utm_medium: string; utm_campaign: string; utm_content: string; utm_term: string | null;
  click_count: number; visitors: number; responses: number; leads: number; originada_valor: number; influenciada_valor: number; archived_at: string | null; created_at: string };
type ChannelRow = { channel: string; links: number; cliques: number; interacoes: number; leads: number; originada_valor: number; originada_negocios: number; influenciada_valor: number; influenciada_negocios: number };
type Opportunity = { deal_id: string; attribution: "originada" | "influenciada"; value: number; closed_at: string; touch_at: string; channel: string | null;
  deal_title: string | null; owner_name: string | null; lead_name: string | null; form_name: string | null; link_label: string | null; other_events: number };
type Overview = {
  event: { id: string; name: string; short_name: string | null };
  forms: FormRow[]; campaigns: { id: string; nome: string; canal: string | null }[]; links: LinkRow[]; channels: ChannelRow[];
  totals: { interacoes: number; leads: number; cliques: number; originada_valor: number; originada_negocios: number; influenciada_valor: number; influenciada_negocios: number };
  consolidated: { originada_valor: number; influenciada_valor: number; negocios_unicos: number; valor_unico: number; soma_por_evento: number };
  opportunities: Opportunity[];
};

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const NO_CAMPAIGN = "__none__";

async function callTracking(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("event-tracking", { body });
  if (error) {
    let message = error.message;
    try { const ctx = await (error as any).context?.json?.(); if (ctx?.error && typeof ctx.error === "string") message = ctx.error; } catch { /* mantém a mensagem */ }
    throw new Error(message);
  }
  if ((data as any)?.ok === false) throw new Error(String((data as any).error || "Não foi possível concluir"));
  return data as any;
}

/** Links e QR Codes rastreáveis de um evento, com canais, versões dos formulários e receita. */
export function EventTrackedLinksButton({ eventId, eventName }: { eventId: string; eventName: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" title="Links e QR Codes rastreáveis" aria-label={`Links e QR Codes do evento ${eventName}`} onClick={() => setOpen(true)}>
        <Link2 className="w-4 h-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Links e QR Codes rastreáveis</DialogTitle>
            <DialogDescription>{eventName}</DialogDescription>
          </DialogHeader>
          {open && <PanelBody eventId={eventId} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function PanelBody({ eventId }: { eventId: string }) {
  const qc = useQueryClient();
  const key = ["event-tracking", eventId];
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: async () => (await callTracking({ action: "overview", event_id: eventId })).overview as Overview,
  });

  const [formId, setFormId] = useState("");
  const [channel, setChannel] = useState<TrackingChannelKey>("grupos_whatsapp");
  const [label, setLabel] = useState("");
  const [campaignId, setCampaignId] = useState(NO_CAMPAIGN);
  const [campaignLabel, setCampaignLabel] = useState("");
  const [wantLink, setWantLink] = useState(true);
  const [wantQr, setWantQr] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  if (error || !data) return <p className="text-sm text-destructive">{(error as Error)?.message || "Não foi possível carregar os links."}</p>;

  const channelDef = TRACKING_CHANNELS.find((c) => c.key === channel)!;
  const selectedForm = formId || data.forms[0]?.id || "";

  const create = async () => {
    const kinds = [wantLink && "link", wantQr && "qr"].filter(Boolean);
    if (!selectedForm) return toast.error("Este evento ainda não tem formulário.");
    if (kinds.length === 0) return toast.error("Escolha link, QR Code ou os dois.");
    if (channel === "outro" && !label.trim()) return toast.error("Informe o nome do canal.");
    setSaving(true);
    try {
      const res = await callTracking({
        action: "create", event_id: eventId, form_id: selectedForm, channel, label: label.trim(),
        campaign_id: campaignId === NO_CAMPAIGN ? null : campaignId, campaign_label: campaignLabel.trim() || undefined, kinds,
      });
      qc.setQueryData(key, res.overview);
      const created = (res.results as { result: string }[]).filter((r) => r.result === "created").length;
      const existing = res.results.length - created;
      toast.success(`${created} criado(s)${existing ? `, ${existing} já existia(m)` : ""}`);
      setLabel("");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const archive = async (l: LinkRow) => {
    try {
      const res = await callTracking({ action: "archive", event_id: eventId, link_id: l.id, archived: !l.archived_at });
      qc.setQueryData(key, res.overview);
      toast.success(l.archived_at ? "Link reativado na lista" : "Link arquivado (o endereço continua funcionando)");
    } catch (e) { toast.error((e as Error).message); }
  };

  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => toast.success(`Copiado: ${url}`), () => toast.error("Falha ao copiar"));
  const links = data.links.filter((l) => showArchived || !l.archived_at);
  const t = data.totals;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        <Stat label="Acessos por link/QR" value={String(t.cliques)} />
        <Stat label="Respostas" value={String(t.interacoes)} hint={`${t.leads} lead(s)`} />
        <Stat label="Receita originada" value={formatBRL(t.originada_valor)} hint={`${t.originada_negocios} negócio(s)`} />
        <Stat label="Receita influenciada" value={formatBRL(t.influenciada_valor)} hint={`${t.influenciada_negocios} negócio(s)`} />
        <Stat label="Todos os eventos, sem repetir" value={formatBRL(data.consolidated.valor_unico)} hint={`${data.consolidated.negocios_unicos} negócio(s) únicos`} />
      </div>
      <p className="text-xs text-muted-foreground">
        Originada: o contato no evento origina o próximo negócio criado para o lead. Influenciada: negócio ganho depois do contato que já existia
        ou veio depois de outro negócio. Cada negócio entra uma única vez neste evento e uma única vez no total de todos os eventos.
      </p>

      <div className="rounded-md border p-3 space-y-3">
        <p className="text-sm font-medium">Novo link ou QR Code</p>
        <div className="grid md:grid-cols-4 gap-3">
          <div className="space-y-1">
            <Label htmlFor="tl-form">Formulário</Label>
            <Select value={selectedForm} onValueChange={setFormId}>
              <SelectTrigger id="tl-form"><SelectValue placeholder="Escolha" /></SelectTrigger>
              <SelectContent>{data.forms.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="tl-channel">Canal</Label>
            <Select value={channel} onValueChange={(v) => setChannel(v as TrackingChannelKey)}>
              <SelectTrigger id="tl-channel"><SelectValue /></SelectTrigger>
              <SelectContent>{TRACKING_CHANNELS.map((c) => <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="tl-label">Identificação</Label>
            <Input id="tl-label" value={label} maxLength={80} placeholder={channelDef.hint} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="tl-campaign">Campanha (opcional)</Label>
            {data.campaigns.length > 0 ? (
              <Select value={campaignId} onValueChange={setCampaignId}>
                <SelectTrigger id="tl-campaign"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_CAMPAIGN}>Sem campanha</SelectItem>
                  {data.campaigns.map((c) => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <Input id="tl-campaign" value={campaignLabel} maxLength={80} placeholder="Nome da campanha" onChange={(e) => setCampaignLabel(e.target.value)} />
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm"><Switch checked={wantLink} onCheckedChange={setWantLink} aria-label="Criar link" /> Link</label>
          <label className="flex items-center gap-2 text-sm"><Switch checked={wantQr} onCheckedChange={setWantQr} aria-label="Criar QR Code" /> QR Code</label>
          <Button size="sm" onClick={create} disabled={saving} className="gap-1.5 ml-auto">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Criar
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">O link e o QR Code têm códigos diferentes, para medir cada um separadamente. Repetir a mesma combinação não cria duplicado.</p>
      </div>

      <Tabs defaultValue="links">
        <TabsList>
          <TabsTrigger value="links">Links e QR Codes ({data.links.filter((l) => !l.archived_at).length})</TabsTrigger>
          <TabsTrigger value="channels">Canais</TabsTrigger>
          <TabsTrigger value="forms">Formulários e versões</TabsTrigger>
          <TabsTrigger value="deals">Negócios ({data.opportunities.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="links" className="space-y-2">
          <label className="flex items-center gap-2 text-xs text-muted-foreground"><Switch checked={showArchived} onCheckedChange={setShowArchived} aria-label="Mostrar arquivados" /> Mostrar arquivados</label>
          {links.length === 0 ? <p className="text-sm text-muted-foreground py-4">Nenhum link rastreável criado para este evento.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-muted-foreground text-left">
                  <tr><th className="py-1 pr-2">Tipo</th><th className="pr-2">Canal</th><th className="pr-2">Identificação</th><th className="pr-2">Formulário</th><th className="pr-2">Endereço</th>
                    <th className="pr-2 text-right">Acessos</th><th className="pr-2 text-right">Respostas</th><th className="pr-2 text-right">Originada</th><th className="pr-2 text-right">Influenciada</th><th /></tr>
                </thead>
                <tbody>
                  {links.map((l) => {
                    const url = trackedShortUrl(l.code);
                    return (
                      <tr key={l.id} className={`border-t align-top ${l.archived_at ? "opacity-60" : ""}`}>
                        <td className="py-1.5 pr-2"><Badge variant="outline" className="gap-1">{l.kind === "qr" ? <QrIcon className="w-3 h-3" /> : <Link2 className="w-3 h-3" />}{l.kind === "qr" ? "QR Code" : "Link"}</Badge></td>
                        <td className="pr-2">{trackingChannelLabel(l.channel)}</td>
                        <td className="pr-2">{l.label || "—"}{l.campaign_label && <span className="block text-muted-foreground">Campanha: {l.campaign_label}</span>}</td>
                        <td className="pr-2 max-w-[180px]">{l.form_name}</td>
                        <td className="pr-2">
                          <span className="font-mono">{url.replace("https://", "")}</span>
                          <span className="block font-mono text-[10px] text-muted-foreground break-all" title="Parâmetros gravados neste link">
                            {l.utm_source} · {l.utm_medium} · {l.utm_campaign} · {l.utm_content}{l.utm_term ? ` · ${l.utm_term}` : ""}
                          </span>
                        </td>
                        <td className="pr-2 text-right">{l.click_count}<span className="block text-muted-foreground">{l.visitors} visit.</span></td>
                        <td className="pr-2 text-right">{l.responses}<span className="block text-muted-foreground">{l.leads} lead(s)</span></td>
                        <td className="pr-2 text-right">{formatBRL(l.originada_valor)}</td>
                        <td className="pr-2 text-right">{formatBRL(l.influenciada_valor)}</td>
                        <td className="whitespace-nowrap text-right">
                          {l.kind === "qr"
                            ? <QrCodeButton url={url} title={`${data.event.short_name || data.event.name} — ${trackingChannelLabel(l.channel)}${l.label ? ` — ${l.label}` : ""}`} fileSuffix={l.code} />
                            : <Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px] gap-1" onClick={() => copy(url)}><Copy className="w-3 h-3" />Copiar</Button>}
                          <Button size="sm" variant="ghost" className="h-6 px-1.5 ml-1" title={l.archived_at ? "Reativar na lista" : "Arquivar"} aria-label={l.archived_at ? "Reativar na lista" : "Arquivar"} onClick={() => archive(l)}>
                            {l.archived_at ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="channels">
          {data.channels.length === 0 ? <p className="text-sm text-muted-foreground py-4">Ainda não há respostas nem links neste evento.</p> : (
            <table className="w-full text-xs">
              <thead className="text-muted-foreground text-left"><tr><th className="py-1">Canal</th><th className="text-right">Links</th><th className="text-right">Acessos</th><th className="text-right">Respostas</th><th className="text-right">Leads</th><th className="text-right">Originada</th><th className="text-right">Influenciada</th></tr></thead>
              <tbody>{data.channels.map((c) => (
                <tr key={c.channel} className="border-t">
                  <td className="py-1.5">{trackingChannelLabel(c.channel)}</td><td className="text-right">{c.links}</td><td className="text-right">{c.cliques}</td>
                  <td className="text-right">{c.interacoes}</td><td className="text-right">{c.leads}</td>
                  <td className="text-right">{formatBRL(c.originada_valor)} <span className="text-muted-foreground">({c.originada_negocios})</span></td>
                  <td className="text-right">{formatBRL(c.influenciada_valor)} <span className="text-muted-foreground">({c.influenciada_negocios})</span></td>
                </tr>))}</tbody>
            </table>
          )}
          <p className="text-xs text-muted-foreground mt-2">"Sem link rastreável" reúne as respostas que chegaram direto pelo formulário, inclusive as anteriores a este recurso.</p>
        </TabsContent>

        <TabsContent value="forms" className="space-y-3">
          {data.forms.map((f) => (
            <div key={f.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium">{f.name}</p>
                <Badge variant="secondary">Versão atual: {f.current_version ?? "—"}</Badge>
                <span className="text-xs text-muted-foreground">{f.responses} resposta(s)</span>
              </div>
              <p className="font-mono text-[10px] text-muted-foreground">Identificador permanente: {f.id}</p>
              <ul className="mt-2 text-xs space-y-0.5">
                {f.versions.map((v) => (
                  <li key={v.version}>Versão {v.version} — registrada em {fmtDate(v.created_at)} — {v.fields} pergunta(s) — {v.responses} resposta(s)</li>
                ))}
              </ul>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Uma nova versão é registrada quando as perguntas, opções ou condições do formulário mudam. Cada resposta guarda a versão respondida; respostas anteriores a este recurso não têm versão.</p>
        </TabsContent>

        <TabsContent value="deals">
          {data.opportunities.length === 0 ? <p className="text-sm text-muted-foreground py-4">Nenhum negócio ganho ligado a este evento.</p> : (
            <table className="w-full text-xs">
              <thead className="text-muted-foreground text-left"><tr><th className="py-1">Negócio</th><th>Vendedor</th><th>Origem no evento</th><th>Tipo</th><th className="text-right">Valor</th><th className="text-right">Ganho em</th></tr></thead>
              <tbody>{data.opportunities.map((o) => (
                <tr key={o.deal_id} className="border-t align-top">
                  <td className="py-1.5">{o.deal_title || o.lead_name || "—"}{o.other_events > 0 && <span className="block text-muted-foreground">Também em {o.other_events} outro(s) evento(s)</span>}</td>
                  <td>{o.owner_name || "—"}</td>
                  <td>{trackingChannelLabel(o.channel)}{o.link_label ? ` — ${o.link_label}` : ""}<span className="block text-muted-foreground">{o.form_name || "Formulário não identificado"} · {fmtDate(o.touch_at)}</span></td>
                  <td><Badge variant={o.attribution === "originada" ? "default" : "outline"}>{o.attribution === "originada" ? "Originada" : "Influenciada"}</Badge></td>
                  <td className="text-right">{formatBRL(o.value)}</td>
                  <td className="text-right">{fmtDate(o.closed_at)}</td>
                </tr>))}</tbody>
            </table>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
