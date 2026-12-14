import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  ExternalLink,
  Pencil,
  Trash2,
  Settings,
  CopyPlus,
  Copy,
  Layout,
  Link2,
  Loader2,
  Wand2,
  ChevronDown,
} from "lucide-react";
import { toast } from "sonner";
import AttendanceChannelMetrics from "@/components/lia/AttendanceChannelMetrics";
import { QrCodeButton } from "./QrCodeButton";
import { ShortLinkOriginMenu } from "./ShortLinkOriginMenu";
import { getPublicOrigin } from "@/utils/publicOrigin";
import { buildLiaUrl } from "@/lib/attendanceChannel";
import { isCommercialCampaignForm } from "@/lib/commercialCampaignForm";
import { ProductSimulatorsPanel } from "./ProductSimulatorsPanel";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { FormMetrics, ShortLinkInfo, ShortLinkTarget } from "./FormMetricsCard";

interface Props {
  form: any;
  metrics?: FormMetrics;
  purposeLabel: string;
  purposeColor: string;
  hasLandingPage?: boolean;
  shortLinkForm?: ShortLinkInfo | null;
  shortLinkLanding?: ShortLinkInfo | null;
  shortLinkWhatsapp?: ShortLinkInfo | null;
  shortLinkSdr?: ShortLinkInfo | null;
  generatingTarget?: ShortLinkTarget | null;
  onGenerateShortLink?: (target: ShortLinkTarget) => void;
  onToggleBio?: (target: "form" | "landing_page") => void;
  onToggleActive: () => void;
  onEditMeta: () => void;
  onEditFields: () => void;
  onEditLandingPage: () => void;
  onHeroStudio?: () => void;
  onDuplicate: () => void;
  onCopyLink: () => void;
  onCopyEmbed: () => void;
  onDelete: () => void;
}

function Sparkline({ series }: { series: Array<{ d: string; v: number }> }) {
  const data = series && series.length > 0 ? series : [];
  if (data.length < 2) {
    return <div className="h-6 flex items-end text-[10px] text-muted-foreground">—</div>;
  }
  const w = 80;
  const h = 20;
  const max = Math.max(...data.map((p) => p.v), 1);
  const step = w / (data.length - 1);
  const points = data
    .map((p, i) => `${(i * step).toFixed(1)},${(h - (p.v / max) * h).toFixed(1)}`)
    .join(" ");
  const areaPoints = `0,${h} ${points} ${w},${h}`;
  return (
    <svg width={w} height={h} className="overflow-visible">
      <polyline points={areaPoints} fill="hsl(var(--primary) / 0.12)" stroke="none" />
      <polyline points={points} fill="none" stroke="hsl(var(--primary))" strokeWidth="1.5" />
    </svg>
  );
}

function pct(n: number, d: number) {
  if (!d || d <= 0) return null;
  return Math.round((n / d) * 1000) / 10;
}

function ShortChip({
  label,
  info,
  busy,
  onGenerate,
  qrUrl,
  qrTitle,
  qrSuffix,
}: {
  label: string;
  info: ShortLinkInfo | null | undefined;
  busy: boolean;
  onGenerate?: () => void;
  qrUrl: string;
  qrTitle: string;
  qrSuffix: string;
}) {
  const qr = (info || qrUrl) ? <QrCodeButton url={info ? `https://s.smartdent.com.br/${info.short_code}` : qrUrl} title={qrTitle} fileSuffix={qrSuffix} /> : null;
  if (info) {
    const url = `https://s.smartdent.com.br/${info.short_code}`;
    const copy = () =>
      navigator.clipboard.writeText(url).then(
        () => toast.success("Link curto copiado"),
        () => toast.error("Falha ao copiar"),
      );
    return (
      <div className="inline-flex items-center gap-1">
      <div className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] bg-muted/40">
        <Badge variant="secondary" className="text-[9px] py-0 px-1 h-4">{label}</Badge>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 font-mono text-muted-foreground hover:text-foreground"
          title="Copiar link curto"
        >
          <Link2 className="w-3 h-3" />
          s.smartdent.com.br/{info.short_code}
          <Copy className="w-2.5 h-2.5 opacity-60" />
        </button>
        <span className="text-muted-foreground tabular-nums">
          · {info.click_count.toLocaleString()}
        </span>
      </div>
      <ShortLinkOriginMenu code={info.short_code} />
          {qr}
      </div>
    );
  }
  return (
    <div className="inline-flex items-center gap-1">
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-6 px-1.5 text-[10px] gap-1"
      disabled={busy || !onGenerate}
      onClick={onGenerate}
    >
      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Link2 className="w-3 h-3" />}
      {label} · gerar curto
    </Button>
    {qr}
    </div>
  );
}

export function FormMetricsRow({
  form,
  metrics,
  purposeLabel,
  purposeColor,
  hasLandingPage,
  shortLinkForm,
  shortLinkLanding,
  shortLinkWhatsapp,
  shortLinkSdr,
  generatingTarget,
  onGenerateShortLink,
  onToggleBio,
  onToggleActive,
  onEditMeta,
  onEditFields,
  onEditLandingPage,
  onHeroStudio,
  onDuplicate,
  onCopyLink,
  onCopyEmbed,
  onDelete,
}: Props) {
  const m = metrics ?? { visitors: 0, unique_visitors: 0, leads: 0, deals_won: 0, daily_series: [] };
  const completion = pct(m.leads, m.unique_visitors);
  const conversion = pct(m.deals_won, m.leads);
  const [showChannels, setShowChannels] = useState(false);
  const [showProductSims, setShowProductSims] = useState(false);
  const isCommercial = isCommercialCampaignForm(form);

  return (
    <div className="grid grid-cols-12 gap-2 items-center px-3 py-2 border-b hover:bg-muted/30 transition-colors text-sm">
      {/* Ativo */}
      <div className="col-span-1 md:col-span-1 flex items-center">
        <Switch checked={form.active} onCheckedChange={onToggleActive} />
      </div>

      {/* Nome + links curtos */}
      <div className="col-span-11 md:col-span-4 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium truncate">{form.name}</span>
          <Badge variant="outline" className={`${purposeColor} text-[10px] py-0 px-1.5`}>
            {purposeLabel}
          </Badge>
          <span className="text-[11px] text-muted-foreground font-mono">/f/{form.slug}</span>
        </div>
        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
          <ShortChip
            label="Form"
            info={shortLinkForm}
            busy={generatingTarget === "form"}
            onGenerate={() => onGenerateShortLink?.("form")}
            qrUrl={`${getPublicOrigin()}/f/${form.slug}`}
            qrTitle={`${form.name} — Formulário`}
            qrSuffix="form"
          />
          {hasLandingPage && (
            <ShortChip
              label="LP"
              info={shortLinkLanding}
              busy={generatingTarget === "landing_page"}
              onGenerate={() => onGenerateShortLink?.("landing_page")}
              qrUrl={`${getPublicOrigin()}/lp/${form.slug}`}
              qrTitle={`${form.name} — Landing page`}
              qrSuffix="landing-page"
            />
          )}
          {form.form_purpose !== "feira_evento" && (() => {
            const waUrl = buildLiaUrl({ formId: form.id, base: getPublicOrigin() }) + "&utm_source=qrcode&utm_medium=whatsapp_lia";
            return (
              <div className="inline-flex items-center gap-1">
                <ShortChip
                  label="WhatsApp"
                  info={shortLinkWhatsapp}
                  busy={generatingTarget === "whatsapp"}
                  onGenerate={() => onGenerateShortLink?.("whatsapp")}
                  qrUrl={waUrl}
                  qrTitle={`${form.name} — Simulador WhatsApp`}
                  qrSuffix="simulador-whatsapp"
                />
                {!shortLinkWhatsapp && (
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(waUrl).then(() => toast.success("Link do simulador copiado"), () => toast.error("Falha ao copiar"))}
                    className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] bg-muted/40 text-muted-foreground hover:text-foreground"
                    title={waUrl}
                  >
                    <Copy className="w-2.5 h-2.5 opacity-60" />
                    Copiar link completo
                  </button>
                )}
              </div>
            );
          })()}
          {["sdr_captacao", "captacao"].includes(form.form_purpose) && (
            <ShortChip
              label="SDR oficial"
              info={shortLinkSdr}
              busy={generatingTarget === "sdr"}
              onGenerate={() => onGenerateShortLink?.("sdr")}
              qrUrl={shortLinkSdr ? `https://s.smartdent.com.br/${shortLinkSdr.short_code}` : ""}
              qrTitle={`${form.name} — SDR WhatsApp oficial`}
              qrSuffix="sdr-oficial"
            />
          )}
          {isCommercial && (
            <button
              type="button"
              onClick={() => setShowProductSims(true)}
              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] bg-muted/40 hover:text-foreground"
              title="Um simulador de WhatsApp para cada produto do catálogo"
            >
              <Link2 className="w-2.5 h-2.5 opacity-60" />
              Simuladores por produto
            </button>
          )}
        </div>
        {isCommercial && (
          <Dialog open={showProductSims} onOpenChange={setShowProductSims}>
            <DialogContent className="max-w-xl">
              <DialogHeader>
                <DialogTitle>Simuladores de WhatsApp por produto</DialogTitle>
                <DialogDescription>
                  Cada produto do catálogo abre o simulador deste formulário com o produto já escolhido. Todos contam como a mesma origem de conversão ({form.name}).
                </DialogDescription>
              </DialogHeader>
              <ProductSimulatorsPanel officialSdr forms={[{ id: form.id, name: form.name }]} />
            </DialogContent>
          </Dialog>
        )}
        <div className="flex items-center gap-3 mt-1.5 flex-wrap text-[10px]">
          <span className="text-muted-foreground uppercase tracking-wide">Link da Bio</span>
          <label className="inline-flex items-center gap-1.5">
            <Switch
              className="scale-75"
              checked={!!form.bio_enabled_form}
              onCheckedChange={() => onToggleBio?.("form")}
            />
            <span>Formulário</span>
          </label>
          <label className="inline-flex items-center gap-1.5">
            <Switch
              className="scale-75"
              checked={!!form.bio_enabled_landing}
              disabled={!hasLandingPage}
              onCheckedChange={() => onToggleBio?.("landing_page")}
            />
            <span className={hasLandingPage ? "" : "text-muted-foreground"}>Landing page</span>
          </label>
        </div>
      </div>

      {/* Visitantes */}
      <div className="hidden md:flex md:col-span-2 items-center gap-2">
        <div className="min-w-0">
          <div className="text-base font-semibold tabular-nums leading-tight">
            {m.visitors.toLocaleString()}
          </div>
          <div className="text-[10px] text-muted-foreground">
            {m.unique_visitors.toLocaleString()} únicos
          </div>
        </div>
        <Sparkline series={m.daily_series} />
      </div>

      {/* Leads */}
      <div className="hidden md:block md:col-span-2">
        <div className="text-base font-semibold tabular-nums leading-tight">
          {m.leads.toLocaleString()}
        </div>
        <div className="text-[10px] text-muted-foreground">
          {completion !== null ? `${completion}% preench.` : "—"}
        </div>
      </div>

      {/* Conversão */}
      <div className="hidden md:block md:col-span-1">
        <div className="text-base font-semibold tabular-nums leading-tight">
          {conversion !== null ? `${conversion}%` : "—"}
        </div>
        <div className="text-[10px] text-muted-foreground">
          {m.deals_won.toLocaleString()} ganhas
        </div>
        <div className="text-[10px] font-medium tabular-nums">
          {(m.revenue ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 })}
        </div>
      </div>

      {/* Sub-row mobile (Vis/Leads/Conv juntos) */}
      <div className="md:hidden col-span-12 flex items-center gap-3 pt-1 text-[11px] text-muted-foreground">
        <span><b className="text-foreground">{m.visitors.toLocaleString()}</b> vis</span>
        <span><b className="text-foreground">{m.leads.toLocaleString()}</b> leads</span>
        <span><b className="text-foreground">{conversion !== null ? `${conversion}%` : "—"}</b> conv</span>
        <span className="ml-auto">{m.deals_won.toLocaleString()} ganhas</span>
      </div>

      {/* Ações */}
      <div className="col-span-12 md:col-span-2 flex items-center justify-end gap-0.5">
        <Button variant="ghost" size="icon" onClick={onEditMeta} title="Editar nome/config" className="h-7 w-7">
          <Settings className="w-3.5 h-3.5" />
        </Button>
        <Button variant="ghost" size="icon" onClick={onEditLandingPage} title="Landing page" className="h-7 w-7">
          <Layout className="w-3.5 h-3.5" />
        </Button>
        {onHeroStudio && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onHeroStudio}
            title="Gerar imagem HERO por IA (deste formulário)"
            className="h-7 w-7"
          >
            <Wand2 className="w-3.5 h-3.5 text-primary" />
          </Button>
        )}
        <Button variant="ghost" size="icon" onClick={onEditFields} title="Editar campos" className="h-7 w-7">
          <Pencil className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onDuplicate}
          title="Duplicar formulário (cria uma cópia inativa)"
          className="h-7 px-2 gap-1 text-[11px]"
        >
          <CopyPlus className="w-3.5 h-3.5" />
          Duplicar
        </Button>
        <Button variant="ghost" size="icon" onClick={onCopyLink} title="Copiar link público" className="h-7 w-7">
          <ExternalLink className="w-3.5 h-3.5" />
        </Button>
        <Button variant="ghost" size="icon" onClick={onCopyEmbed} title="Copiar código embed" className="h-7 w-7">
          <Copy className="w-3.5 h-3.5" />
        </Button>

        <Button variant="ghost" size="icon" onClick={onDelete} title="Excluir" className="h-7 w-7">
          <Trash2 className="w-3.5 h-3.5 text-destructive" />
        </Button>
      </div>

      {/* Comparativo por canal — abaixo dos gráficos do card */}
      <div className="col-span-12 md:col-span-12">
        <button
          type="button"
          onClick={() => setShowChannels((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showChannels ? "rotate-180" : ""}`} />
          Comparativo por canal de atendimento (90 dias)
        </button>
        {showChannels && (
          <div className="mt-2">
            <AttendanceChannelMetrics formId={form.id} formOverride={metrics ? { views: metrics.visitors, leads: metrics.leads, conversions: metrics.deals_won, revenue: metrics.revenue ?? 0 } : undefined} />
          </div>
        )}
      </div>
    </div>
  );
}