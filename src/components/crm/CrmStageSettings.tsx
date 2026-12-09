import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import type { CrmPipeline, CrmStage } from "@/lib/crm/api";

/** Administrador renomeia o funil e as etapas; muda só o nome exibido, o vínculo com os negócios fica igual. */
export function CrmStageSettings({ open, pipeline, stages, onClose }: { open: boolean; pipeline: CrmPipeline; stages: CrmStage[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [pipelineName, setPipelineName] = useState(pipeline.display_name);
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) { setPipelineName(pipeline.display_name); setNames(Object.fromEntries(stages.map((s) => [s.id, s.display_name]))); }
  }, [open, pipeline.display_name, stages]);

  const save = useMutation({
    mutationFn: async () => {
      const pName = pipelineName.trim();
      if (!pName || stages.some((s) => !(names[s.id] ?? "").trim())) throw new Error("Nenhum nome pode ficar em branco.");
      if (pName !== pipeline.display_name) {
        const { error } = await supabase.from("crm_pipelines" as any).update({ display_name: pName }).eq("id", pipeline.id);
        if (error) throw new Error("Não foi possível renomear o funil.");
      }
      for (const s of stages) {
        const n = names[s.id].trim();
        if (n === s.display_name) continue;
        const { error } = await supabase.from("crm_pipeline_stages" as any).update({ display_name: n }).eq("id", s.id);
        if (error) throw new Error(`Não foi possível renomear a etapa "${s.display_name}".`);
      }
    },
    onSuccess: () => { toast.success("Nomes atualizados"); qc.invalidateQueries({ queryKey: ["crm-board"] }); qc.invalidateQueries({ queryKey: ["crm-deal"] }); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Configurar funil</DialogTitle>
          <DialogDescription>Os nomes mudam só aqui no sistema. Negócios e histórico continuam nas mesmas etapas.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="crm-pipeline-name">Nome do funil</Label>
            <Input id="crm-pipeline-name" value={pipelineName} onChange={(e) => setPipelineName(e.target.value)} maxLength={80} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Etapas</p>
            {stages.map((s, i) => (
              <div key={s.id} className="flex items-center gap-2">
                <span className="w-5 text-right text-xs text-muted-foreground">{i + 1}</span>
                <Input aria-label={`Nome da etapa ${s.piperun_name}`} value={names[s.id] ?? ""} maxLength={60}
                  onChange={(e) => setNames((p) => ({ ...p, [s.id]: e.target.value }))} />
                <span className="w-40 truncate text-xs text-muted-foreground" title={`No PipeRun: ${s.piperun_name}`}>PipeRun: {s.piperun_name}</span>
              </div>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
