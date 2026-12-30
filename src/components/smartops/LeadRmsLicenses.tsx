import { useEffect, useState } from "react";
import { crmCall, CrmError } from "@/lib/crm/api";
import {
  CHARGE_LABEL, FAMILY_LABEL, SUBSCRIPTION_LINK_LABEL, fmtBRL, fmtDay, sourceLabel, type LedgerPayment, type UnitFacts,
} from "@/lib/stripeBi";

type Licenses = { units: UnitFacts[]; payments: LedgerPayment[] };

const ND = <span style={{ color: "var(--muted)" }}>N/D</span>;
const val = (v: string | null | undefined) => (v ? v : ND);
const yesNo = (v: boolean | null | undefined) => (v == null ? "N/D" : v ? "Sim" : "Não");

function subscriptionStatus(u: UnitFacts): string {
  const s = (u.assinatura_status || "").toLowerCase();
  if (!s) return "N/D";
  if (s === "active") return u.assinatura_cancela_no_fim ? "Ativa (cancela no fim do período)" : "Ativa";
  if (s === "trialing") return "Avaliação gratuita";
  if (s === "past_due" || s === "unpaid") return "Em atraso";
  if (s === "canceled") return "Cancelada";
  return u.assinatura_status as string;
}

/**
 * Licenças RMS (exocad DentalCAD e exoplan) do lead, uma por unidade, com a mesma leitura do BI Stripe.
 * Só aparece para quem pode ver o lead (administrador ou vendedor da carteira); sem licença, não mostra nada.
 */
export function LeadRmsLicenses({ leadId }: { leadId: string }) {
  const [data, setData] = useState<Licenses | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null); setProblem(null);
    crmCall<{ licenses: Licenses }>("lead_licenses", { lead_id: leadId })
      .then((out) => { if (!cancelled) setData(out.licenses); })
      .catch((e) => {
        if (cancelled) return;
        // sem acesso a este lead ou sem login do CRM: a seção simplesmente não aparece
        if (e instanceof CrmError && [401, 403, 404].includes(e.status)) return;
        setProblem("Não foi possível carregar as licenças RMS agora.");
      });
    return () => { cancelled = true; };
  }, [leadId]);

  if (problem) return <div className="tab-content"><div className="sec">🔑 Licenças RMS</div><div style={{ fontSize: 12, color: "var(--muted)" }}>{problem}</div></div>;
  if (!data) return null;
  const units = data.units.filter((u) => !u.placeholder || u.id_dongle || u.numero_rms || u.id_smartdent);
  if (units.length === 0 && data.payments.length === 0) return null;
  const totalPago = data.payments.reduce((s, p) => s + (p.amount_paid ?? 0), 0);

  return (
    <div className="tab-content" data-testid="lead-rms-licenses">
      <div className="sec">🔑 Licenças RMS ({units.length})</div>
      {units.length === 0 && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 12 }}>Nenhuma licença registrada; há apenas pagamentos na Stripe.</div>}
      {units.map((u) => (
        <div key={u.unit_id} className="cog-card" style={{ marginBottom: 10 }}>
          <h4>
            {FAMILY_LABEL[u.family ?? "desconhecido"] ?? u.family}
            {u.placeholder ? " — registro de mensalidade" : u.units_in_checkout > 1 ? ` — licença ${u.unit_index} de ${u.units_in_checkout}` : ""}
          </h4>
          {u.identificador_em_outro_lead && (
            <div style={{ fontSize: 11, color: "var(--warn, #f59e0b)", marginBottom: 6 }}>⚠️ Este número de série também aparece em outro cliente: conferir antes de usar.</div>
          )}
          <table className="tbl">
            <tbody>
              <tr><td>Data da venda</td><td>{u.data_venda ? fmtDay(u.data_venda) : ND}{sourceLabel(u.data_venda_fonte) && <span style={{ color: "var(--muted)" }}> · {sourceLabel(u.data_venda_fonte)}</span>}</td></tr>
              <tr><td>Pagamento</td><td>{u.paid_at ? <>{fmtDay(u.paid_at)}<span style={{ color: "var(--muted)" }}> · {u.paid_at_fonte === "fatura" ? "cobrança paga na Stripe" : "checkout da Stripe"}</span></> : <>{ND}<span style={{ color: "var(--muted)" }}> · sem cobrança vinculada a esta licença</span></>}</td></tr>
              <tr><td>Valor</td><td>
                Tabela {fmtBRL(u.valor_tabela_unidade)} · Pago {fmtBRL(u.pago_unidade)}
                {u.desconto_unidade != null && u.desconto_unidade > 0 && <> · Desconto {fmtBRL(u.desconto_unidade)}</>}
              </td></tr>
              <tr><td>Nº RMS / série</td><td>{val(u.numero_rms)}</td></tr>
              <tr><td>ID do dongle</td><td>{val(u.id_dongle)}</td></tr>
              <tr><td>ID Smart Dent</td><td>{val(u.id_smartdent)}</td></tr>
              <tr><td>Pré-ativação</td><td>{val(u.pre_ativacao_status)}{u.pre_ativacao_data && <> · {fmtDay(u.pre_ativacao_data)}</>}</td></tr>
              <tr><td>Ativação</td><td>
                {val(u.ativacao_status)}
                {u.ativacao_data && <> · concluída em {fmtDay(u.ativacao_data)}</>}
                {!u.ativacao_data && u.ativacao_prevista && (
                  <span style={{ color: "var(--muted)" }}> · {u.ativacao_prevista_igual_compra ? `sem data de ativação (registro aberto na compra, ${fmtDay(u.ativacao_prevista)})` : `prevista para ${fmtDay(u.ativacao_prevista)}`}</span>
                )}
              </td></tr>
              <tr><td>Instalação</td><td>{u.instalacao_data ? <>{fmtDay(u.instalacao_data)}{sourceLabel(u.instalacao_fonte) && <span style={{ color: "var(--muted)" }}> · {sourceLabel(u.instalacao_fonte)}</span>}</> : <>{ND}<span style={{ color: "var(--muted)" }}> · sem registro de instalação</span></>}</td></tr>
              <tr><td>Assinatura</td><td>
                {u.assinatura_vinculo === "exata" || u.assinatura_vinculo === "unica_no_lead" ? subscriptionStatus(u) : ND}
                <span style={{ color: "var(--muted)" }}> · {SUBSCRIPTION_LINK_LABEL[u.assinatura_vinculo]}</span>
              </td></tr>
              <tr><td>Última mensalidade paga</td><td>{u.ultima_mensalidade_paga_em ? <>{fmtDay(u.ultima_mensalidade_paga_em)} · {fmtBRL(u.ultima_mensalidade_valor)} · {u.mensalidades_pagas} paga(s)</> : ND}</td></tr>
              <tr><td>Próximo vencimento</td><td>{u.assinatura_vencimento && (u.assinatura_status === "active" || u.assinatura_status === "trialing") ? <>{fmtDay(u.assinatura_vencimento)}<span style={{ color: "var(--muted)" }}> · previsto</span></> : ND}</td></tr>
              <tr><td>Vendedor</td><td>
                {u.vendedor_nome ? <>{u.vendedor_nome}<span style={{ color: "var(--muted)" }}> · definido na ferramenta Stripe</span></> : u.vendedor_informado ? null : ND}
                {u.vendedor_informado && <>{u.vendedor_nome ? " · " : ""}{u.vendedor_informado}<span style={{ color: "var(--muted)" }}> · informado{sourceLabel(u.vendedor_fonte) ? ` (${sourceLabel(u.vendedor_fonte)})` : ""}</span></>}
              </td></tr>
              <tr><td>Conferências</td><td>Verificado: {yesNo(u.verificado)} · Hardware suficiente: {yesNo(u.hw_suficiente)} · Versões piratas: {yesNo(u.versoes_piratas)} · Registro ativo: {yesNo(u.ativo)}</td></tr>
            </tbody>
          </table>
        </div>
      ))}

      {data.payments.length > 0 && (
        <>
          <div className="sec">💳 Pagamentos na Stripe ({data.payments.length}) · {fmtBRL(totalPago)}</div>
          <table className="tbl">
            <thead><tr><th>Pago em</th><th>Produto</th><th>Tipo</th><th>Pago</th><th>Tabela</th><th>Desconto</th></tr></thead>
            <tbody>
              {data.payments.map((p, i) => (
                <tr key={i}>
                  <td>{fmtDay(p.paid_at)}</td>
                  <td>{FAMILY_LABEL[p.family ?? "desconhecido"] ?? p.family}</td>
                  <td>{CHARGE_LABEL[p.charge_type] ?? p.charge_type}</td>
                  <td>{fmtBRL(p.amount_paid)}</td>
                  <td>{fmtBRL(p.nominal_amount)}</td>
                  <td>{p.discount_amount ? fmtBRL(p.discount_amount) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>Cada cobrança paga aparece uma vez. Não é o mesmo que venda no CRM, nota fiscal ou depósito em conta.</div>
        </>
      )}
    </div>
  );
}
