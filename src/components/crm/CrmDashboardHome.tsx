import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { CrmDashboard } from "./CrmDashboard";

const CrmAgentDashboard = lazy(() => import("./CrmAgentDashboard"));
const VIEWS = [{ id: "vendas", label: "Vendas" }, { id: "agentes", label: "Dashboard Agentes" }] as const;

/** Subabas do Dashboard do CRM; a escolhida fica na URL (`crm_dash`). */
export function CrmDashboardHome() {
  const [params, setParams] = useSearchParams();
  const view = params.get("crm_dash") === "agentes" ? "agentes" : "vendas";
  const select = (id: string) => setParams((prev) => {
    const n = new URLSearchParams(prev);
    if (id === "vendas") n.delete("crm_dash"); else n.set("crm_dash", id);
    return n;
  }, { replace: true });
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Visões do Dashboard" className="inline-flex rounded-lg border bg-muted/40 p-0.5">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="tab" aria-selected={view === v.id} onClick={() => select(v.id)}
            className={cn("rounded-md px-3 py-1.5 text-sm font-medium transition-colors", view === v.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {v.label}
          </button>
        ))}
      </div>
      {view === "vendas" ? <CrmDashboard /> : (
        <Suspense fallback={<div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}>
          <CrmAgentDashboard />
        </Suspense>
      )}
    </div>
  );
}

export default CrmDashboardHome;
