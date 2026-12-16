import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { Bot, BrainCircuit, Kanban, LayoutDashboard, LayoutTemplate, Loader2, Send, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { CrmBoard } from "./CrmBoard";
import { CrmTabErrorBoundary } from "./CrmTabErrorBoundary";
import "@/styles/crm.css";

const CrmDashboard = lazy(() => import("./CrmDashboardHome"));
const CrmProposalTemplates = lazy(() => import("./CrmProposalTemplates"));
const CrmAgents = lazy(() => import("./CrmAgents"));
const CrmSellers = lazy(() => import("./CrmSellers"));
const CrmRevenueIntel = lazy(() => import("./CrmRevenueIntel"));
const CrmWaDispatch = lazy(() => import("./CrmWaDispatch"));

const TABS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "funil", label: "Funil de venda", icon: Kanban },
  { id: "templates", label: "Templates de propostas", icon: LayoutTemplate },
  { id: "agentes", label: "Agentes", icon: Bot },
  { id: "vendedores", label: "Vendedores", icon: Users },
  { id: "revenue", label: "Revenue Intelligence", icon: BrainCircuit },
  { id: "disparo", label: "Disparo WhatsApp", icon: Send },
] as const;

/** Abas do CRM (Dashboard, Funil de venda, Templates de propostas, Agentes). A aba fica na URL (`crm_tab`); sem ela abre o funil, para os links de negócio continuarem valendo. */
export function CrmHome() {
  const [params, setParams] = useSearchParams();
  const wanted = params.get("crm_tab");
  const tab = wanted === "dashboard" || wanted === "templates" || wanted === "agentes" || wanted === "vendedores" || wanted === "revenue" || wanted === "disparo" ? wanted : "funil";
  const select = (id: string) => setParams((prev) => {
    const n = new URLSearchParams(prev);
    if (id === "funil") n.delete("crm_tab"); else n.set("crm_tab", id);
    n.delete("crm_deal"); n.delete("crm_dash"); n.delete("crm_agent"); n.delete("crm_agent_tab"); n.delete("crm_ri"); n.delete("crm_ri_meeting"); n.delete("crm_ri_admin"); n.delete("crm_wa_seller"); ["ri_from", "ri_to", "ri_seller", "ri_cat", "ri_prod", "ri_res"].forEach((k) => n.delete(k));
    return n;
  }, { replace: true });

  return (
    <div className="crm-premium crm-workspace space-y-5">
      <div role="tablist" aria-label="Áreas do CRM" className="crm-navigation flex gap-1 overflow-x-auto">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => select(t.id)}
            className={cn("-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>
      <CrmTabErrorBoundary key={tab} label={TABS.find((t) => t.id === tab)?.label ?? "esta área"}>
        {tab === "funil" ? <CrmBoard /> : (
          <Suspense fallback={<div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}>
            {tab === "dashboard" ? <CrmDashboard /> : tab === "templates" ? <CrmProposalTemplates /> : tab === "vendedores" ? <CrmSellers /> : tab === "revenue" ? <CrmRevenueIntel /> : tab === "disparo" ? <CrmWaDispatch /> : <CrmAgents />}
          </Suspense>
        )}
      </CrmTabErrorBoundary>
    </div>
  );
}

export default CrmHome;
