import { Card } from "@/components/ui/card";
import { Wallet, ClipboardCheck, AlertTriangle } from "lucide-react";
import {
  FAMILY_LABEL, REVIEW_LABEL, SHEET_REASON_LABEL, familiesOf, familyTotals, fmtBRL, subscriptionCounts, type BiCoverageRow, type BiOverview,
} from "@/lib/stripeBi";

interface Props {
  overview: BiOverview | null;
  loading: boolean;
  /** true quando quem está logado não é administrador: os indicadores financeiros não são mostrados */
  denied: boolean;
  month: string;
  onMonth: (m: string) => void;
}

const MONTHS_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const monthLabel = (m: string) => { const [y, mo] = m.split("-"); return `${MONTHS_PT[Number(mo) - 1] ?? mo}/${y}`; };

function Kpi({ label, value, hint, tone = "text-foreground" }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-md border border-border bg-background/40 p-2">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`text-lg font-semibold ${tone}`}>{value}</div>
      {hint && <div className="text-[10px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

const COVERAGE_FIELDS: Array<{ key: keyof BiCoverageRow; label: string }> = [
  { key: "pagamento_comprovado", label: "Pagamento comprovado" },
  { key: "data_venda", label: "Data da venda" },
  { key: "vendedor", label: "Vendedor" },
  { key: "numero_rms", label: "Nº RMS" },
  { key: "id_dongle", label: "ID do dongle" },
  { key: "id_smartdent", label: "ID Smart Dent" },
  { key: "pre_ativacao_data", label: "Data de pré-ativação" },
  { key: "ativacao_concluida", label: "Ativação concluída" },
  { key: "instalacao_data", label: "Data de instalação" },
  { key: "assinatura_exata", label: "Assinatura comprovada por licença" },
];

/** Indicadores do BI Stripe: valor baixado por cobrança única, separado de valor de tabela, pendências e planilha. */
export function StripeBiPanel({ overview, loading, denied, month, onMonth }: Props) {
  if (denied) {
    return <Card className="p-3 text-xs text-muted-foreground">Os valores baixados na Stripe aparecem só para administradores.</Card>;
  }
  const o = overview;
  const months = [...(o?.months ?? [])].map((m) => m.paid_month).sort().reverse();
  const families = familiesOf(o).filter((f) => f !== "desconhecido" || (o?.by_type ?? []).some((r) => r.family === "desconhecido"));
  const totals = families.map((f) => familyTotals(o?.by_type, f));
  const baixado = totals.reduce((s, t) => s + t.baixado, 0);
  const review = (rows: BiOverview["review"] | undefined) => (rows ?? []).reduce((a, r) => ({ n: a.n + r.invoices, v: a.v + (r.amount_paid ?? 0) }), { n: 0, v: 0 });
  const rev = review(o?.review);
  const revAll = review(o?.review_all);
  const lifecycle = (o?.lifecycle ?? []).reduce((a, r) => ({ n: a.n + r.events, u: a.u + r.unlinked }), { n: 0, u: 0 });
  const sheetLinked = (o?.sheet ?? []).filter((s) => s.status === "vinculado").reduce((a, s) => ({ n: a.n + s.rows, v: a.v + (s.amount ?? 0) }), { n: 0, v: 0 });
  const sheetReview = (o?.sheet ?? []).filter((s) => s.status !== "vinculado");
  const sheetReviewTotal = sheetReview.reduce((a, s) => ({ n: a.n + s.rows, v: a.v + (s.amount ?? 0) }), { n: 0, v: 0 });
  const coverage = (o?.coverage ?? []).filter((c) => c.charge_kind === "ativacao" && c.family !== "desconhecido");
  const markers = (o?.coverage ?? []).filter((c) => c.charge_kind === "mensalidade").reduce((s, c) => s + c.placeholders, 0);

  return (
    <div className="space-y-3" data-testid="stripe-bi-panel">
      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <Wallet className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-semibold uppercase tracking-wide">Valor baixado na Stripe</h2>
          <span className="text-[11px] text-muted-foreground">Cobranças pagas, uma vez por fatura, na data do pagamento. Checkout da mesma cobrança não soma de novo.</span>
          <div className="flex-1" />
          <select value={month} onChange={(e) => onMonth(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-sm" aria-label="Período">
            <option value="all">Todo o período</option>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </div>
        {loading && !o ? <div className="text-xs text-muted-foreground">Carregando…</div> : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <Kpi label="Total baixado" value={fmtBRL(baixado)} tone="text-success" hint={`${(o?.by_type ?? []).reduce((s, r) => s + r.invoices, 0)} cobranças pagas`} />
              <Kpi label="Ativações pagas" value={fmtBRL(totals.reduce((s, t) => s + t.ativacao.paid, 0))} hint={`${totals.reduce((s, t) => s + t.ativacao.invoices, 0)} cobranças`} />
              <Kpi label="Mensalidades pagas" value={fmtBRL(totals.reduce((s, t) => s + t.primeira.paid + t.renovacao.paid, 0))} hint={`${totals.reduce((s, t) => s + t.primeira.invoices + t.renovacao.invoices, 0)} cobranças`} />
              <Kpi label="Avaliações gratuitas (R$ 0)" value={String(totals.reduce((s, t) => s + t.trial, 0))} hint="Não contam como pagamento" tone="text-sky-400" />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {totals.map((t) => {
                const subs = subscriptionCounts(o, t.family);
                const tabela = (o?.units_nominal ?? []).find((u) => u.family === t.family);
                return (
                  <div key={t.family} className="rounded-md border border-border p-2">
                    <div className="text-xs font-semibold mb-2">{FAMILY_LABEL[t.family] ?? t.family}</div>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                      <Kpi label="Compra / ativação paga" value={fmtBRL(t.ativacao.paid)} hint={`${t.ativacao.invoices} cobranças`} tone="text-success" />
                      <Kpi label="1ª mensalidade" value={fmtBRL(t.primeira.paid)} hint={`${t.primeira.invoices} cobranças`} tone="text-success" />
                      <Kpi label="Renovações" value={fmtBRL(t.renovacao.paid)} hint={`${t.renovacao.invoices} cobranças`} tone="text-success" />
                      <Kpi label="Valor de tabela das ativações" value={fmtBRL(t.ativacao.nominal)} hint="Antes dos descontos; não soma ao baixado" />
                      <Kpi label="Descontos nas ativações" value={fmtBRL(t.ativacao.discount)} tone="text-warning" />
                      <Kpi label="Avaliações gratuitas" value={String(t.trial)} tone="text-sky-400" />
                      <Kpi label="Assinaturas hoje" value={`${subs.ativas} ativas`} hint={`${subs.trial} em avaliação · ${subs.atraso} em atraso · ${subs.canceladas} canceladas${subs.sem_status ? ` · ${subs.sem_status} sem situação` : ""}`} />
                      <Kpi label="Unidades registradas (tabela)" value={fmtBRL(tabela?.valor_tabela ?? 0)} hint={`${tabela?.units ?? 0} licenças de ativação no período; não é valor pago`} />
                      {t.outros.invoices > 0 && <Kpi label="Não classificadas" value={fmtBRL(t.outros.paid)} hint={`${t.outros.invoices} cobranças`} tone="text-warning" />}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {o && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <Card className="p-3">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="w-4 h-4 text-warning" />
              <h2 className="text-sm font-semibold uppercase tracking-wide">Em revisão e eventos separados</h2>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Kpi label="Pagas em revisão (período)" value={`${rev.n} · ${fmtBRL(rev.v)}`} hint="Já estão dentro do valor baixado" tone="text-warning" />
              <Kpi label="Pagas em revisão (tudo)" value={`${revAll.n} · ${fmtBRL(revAll.v)}`} hint={(o.review_all ?? []).map((r) => `${r.invoices} ${REVIEW_LABEL[r.reconciliation]?.toLowerCase() ?? r.reconciliation}`).join(" · ") || "Nenhuma"} tone="text-warning" />
              <Kpi label="Falhas de cobrança" value={`${o.failures?.events ?? 0} tentativas`} hint={`${o.failures?.invoices ?? 0} faturas · ${o.failures?.unlinked ?? 0} sem lead · não são pagamento`} tone="text-destructive" />
              <Kpi label="Eventos de assinatura" value={String(lifecycle.n)} hint={`Criação, alteração e cancelamento · ${lifecycle.u} sem lead`} />
              <Kpi label="Planilha: linhas vinculadas" value={`${sheetLinked.n} · ${fmtBRL(sheetLinked.v)}`} hint="Referência comercial; não soma ao baixado" />
              <Kpi label="Planilha: em revisão" value={`${sheetReviewTotal.n} · ${fmtBRL(sheetReviewTotal.v)}`} hint={sheetReview.map((s) => `${s.rows} ${SHEET_REASON_LABEL[s.review_reason]?.toLowerCase() ?? s.review_reason}`).join(" · ") || "Nenhuma"} tone="text-warning" />
            </div>
          </Card>

          <Card className="p-3">
            <div className="flex items-center gap-2 mb-2">
              <ClipboardCheck className="w-4 h-4 text-primary" />
              <h2 className="text-sm font-semibold uppercase tracking-wide">Preenchimento das licenças de ativação</h2>
            </div>
            <table className="w-full text-xs">
              <thead className="text-muted-foreground">
                <tr><th className="text-left p-1">Campo</th>{coverage.map((c) => <th key={c.family} className="text-right p-1">{FAMILY_LABEL[c.family] ?? c.family}</th>)}</tr>
              </thead>
              <tbody>
                {COVERAGE_FIELDS.map((f) => (
                  <tr key={f.key} className="border-t border-border/50">
                    <td className="p-1">{f.label}</td>
                    {coverage.map((c) => {
                      const n = Number(c[f.key] ?? 0);
                      return <td key={c.family} className={`p-1 text-right ${n === c.units ? "text-success" : n === 0 ? "text-muted-foreground" : ""}`}>{n} de {c.units}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-[10px] text-muted-foreground mt-2">
              Campo sem dado comprovado fica vazio (N/D), nunca preenchido por aproximação.
              {markers > 0 && ` Há ${markers} registros de mensalidade sem cobrança vinculada: são marcadores de cadastro e não entram em nenhum valor.`}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
