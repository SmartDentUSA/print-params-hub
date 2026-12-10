import { useState } from "react";
import { ArrowRightLeft, Check, Filter, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { CrmDealDetail, CrmStage } from "@/lib/crm/api";
import { cn } from "@/lib/utils";

/** Funil e etapas do negócio: primeiro escolhe-se o funil, depois a etapa. Trocar de funil pede confirmação. */
export function CrmStagePath({ d, isOpen, pending, onMoveStage, onMovePipeline }: {
  d: CrmDealDetail; isOpen: boolean; pending: boolean;
  onMoveStage: (stageId: string) => void; onMovePipeline: (pipelineId: string, stageId: string) => void;
}) {
  const currentId = d.pipeline?.id ?? "";
  const [pipelineId, setPipelineId] = useState(currentId);
  const [picked, setPicked] = useState<string | null>(null);
  const pipelines = d.pipelines?.length ? d.pipelines : d.pipeline ? [{ ...d.pipeline, stages: d.stages }] : [];
  const selected = pipelines.find((p) => p.id === pipelineId) ?? pipelines.find((p) => p.id === currentId);
  const other = !!selected && selected.id !== currentId;
  const stages: CrmStage[] = other ? selected!.stages : d.stages;
  const current = d.stages.find((s) => s.id === d.deal.crm_stage_id);
  const pickedStage = stages.find((s) => s.id === picked);
  const choose = (id: string) => { setPipelineId(id); setPicked(null); };

  return (
    <section aria-label="Funil e etapas" className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold"><Filter className="h-4 w-4 text-primary" /> Funil e etapa</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {!isOpen ? "Negócio fechado." : other ? `Escolha a etapa de destino em ${selected!.display_name} e confirme.` : "Escolha o funil e clique numa etapa para mover o negócio."}
          </p>
        </div>
        <div className="w-full sm:w-64">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Funil</p>
          <Select value={selected?.id ?? ""} onValueChange={choose} disabled={!isOpen || pending || pipelines.length < 2}>
            <SelectTrigger aria-label="Funil do negócio" className="h-9"><SelectValue placeholder="Funil" /></SelectTrigger>
            <SelectContent>
              {pipelines.map((p) => <SelectItem key={p.id} value={p.id}>{p.display_name}{p.id === currentId ? " (atual)" : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <ol className="mt-5 flex overflow-x-auto pb-1">
        {stages.map((s, i) => {
          const active = !other && s.id === d.deal.crm_stage_id;
          const passed = !other && current != null && s.position < current.position;
          const chosen = other && s.id === picked;
          return (
            <li key={s.id} className="relative flex min-w-[84px] flex-1 flex-col items-center gap-2 px-1.5 text-center">
              {i < stages.length - 1 && (
                <span aria-hidden className={cn("absolute left-1/2 top-[18px] h-0.5 w-full", passed ? "bg-primary/50" : "bg-border")} />
              )}
              <button type="button" disabled={!isOpen || active || pending} aria-pressed={chosen || active}
                aria-label={other ? `Escolher etapa ${s.display_name}` : `Mover para ${s.display_name}`}
                onClick={() => (other ? setPicked(s.id) : onMoveStage(s.id))}
                className={cn("relative z-10 flex h-9 w-9 items-center justify-center rounded-full border-2 text-xs font-semibold transition-all",
                  active || chosen ? "border-primary bg-primary text-primary-foreground shadow-md ring-4 ring-primary/15"
                    : passed ? "border-primary/50 bg-primary/10 text-primary hover:bg-primary/20"
                    : "border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-primary",
                  "disabled:cursor-default")}>
                {active || passed || chosen ? <Check className="h-4 w-4" /> : i + 1}
              </button>
              <span className={cn("w-full text-[11px] leading-tight [overflow-wrap:anywhere]", active || chosen ? "font-semibold text-foreground" : "text-muted-foreground")}>{s.display_name}</span>
            </li>
          );
        })}
      </ol>
      {stages.length === 0 && <p className="mt-4 text-center text-xs text-muted-foreground">Este funil não tem etapas cadastradas.</p>}

      {other && isOpen && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => choose(currentId)}>Voltar ao funil atual</Button>
          <Button size="sm" disabled={!pickedStage || pending} onClick={() => pickedStage && onMovePipeline(selected!.id, pickedStage.id)}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRightLeft className="h-4 w-4" />}
            {pickedStage ? `Mover para ${selected!.display_name} · ${pickedStage.display_name}` : "Escolha a etapa de destino"}
          </Button>
        </div>
      )}
    </section>
  );
}
