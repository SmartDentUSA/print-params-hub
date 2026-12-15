import { useRef, useState } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { CC_ASPECTS, CC_ASPECT_STATES, CC_FOLLOWUP_CONDITIONS, CC_FOLLOWUP_EVENTS, ccElapsed, ccFormatDate, ccReferenceDate } from "@/lib/clinicalCases";
import { PartialDateInput } from "./PartialDateInput";
import { ImageSection } from "./ImageSection";
import { ccCall, useCcPortalToken, type CcBundle, type CcFollowup, type CcMedia } from "./api";

interface Props {
  open: boolean; onOpenChange: (o: boolean) => void; bundle: CcBundle; followup?: CcFollowup | null;
  media: CcMedia[]; setMedia: (m: CcMedia[]) => void; onSaved: (b: CcBundle) => void;
}

/** Novo acompanhamento do mesmo caso: nada nasce avaliado e o tempo decorrido vem das datas reais. */
export function FollowupDialog({ open, onOpenChange, bundle, followup, media, setMedia, onSaved }: Props) {
  const { toast } = useToast();
  const portalToken = useCcPortalToken();
  const c = bundle.case;
  const [id, setId] = useState<string | undefined>(followup?.id);
  const idRef = useRef(id); idRef.current = id;
  const [f, setF] = useState({
    evaluated_on: followup?.evaluated_on ?? "", condition: followup?.condition ?? "", description: followup?.description ?? "",
    aspects: followup?.aspects ?? {}, events: followup?.events ?? [], events_description: followup?.events_description ?? "",
    limitations: followup?.limitations ?? "", next_followup_on: followup?.next_followup_on ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [showAspects, setShowAspects] = useState(Object.keys(f.aspects).length > 0);
  const reference = ccReferenceDate(c.dates);
  const elapsed = ccElapsed(reference, f.evaluated_on);

  const save = async (submit = false): Promise<string> => {
    if (!f.evaluated_on) throw new Error("Informe a data do acompanhamento.");
    const r = await ccCall<CcBundle & { followup_id: string }>({
      action: "followup_save", case_id: c.id, id: idRef.current, evaluated_on: f.evaluated_on, condition: f.condition || null, description: f.description,
      aspects: f.aspects, events: f.events, events_description: f.events_description, limitations: f.limitations, next_followup_on: f.next_followup_on || null, submit,
    }, portalToken);
    setId(r.followup_id); idRef.current = r.followup_id; onSaved(r);
    return r.followup_id;
  };
  const run = async (submit: boolean) => {
    setBusy(true);
    try { await save(submit); toast({ title: submit ? "Acompanhamento enviado para revisão" : "Acompanhamento salvo" }); onOpenChange(false); }
    catch (e: any) { toast({ title: "Não foi possível salvar", description: e.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{followup ? "Editar acompanhamento clínico" : "Novo acompanhamento clínico"}</DialogTitle>
          <DialogDescription>{c.title || "Caso clínico"} · {bundle.authors.find((a) => a.role === "autor_principal")?.name ?? "Autor não definido"}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 rounded-lg border bg-muted/40 p-3 text-xs sm:grid-cols-3">
            <p>Execução: <strong>{ccFormatDate(c.dates?.execucao) || "não informada"}</strong></p>
            <p>Conclusão: <strong>{ccFormatDate(c.dates?.conclusao) || "não informada"}</strong></p>
            <p>Tempo decorrido: <strong>{elapsed || (reference ? "—" : "informe as datas do caso")}</strong></p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <PartialDateInput label="Data do acompanhamento" required value={f.evaluated_on} onChange={(v) => setF({ ...f, evaluated_on: v ?? "" })} />
            <div className="space-y-1.5">
              <Label htmlFor="fu-condition" className="text-xs">Condição clínica atual</Label>
              <select id="fu-condition" className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value })}>
                <option value="">Não informada</option>
                {Object.entries(CC_FOLLOWUP_CONDITIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
          <div className="space-y-1.5"><Label htmlFor="fu-desc" className="text-xs">Descrição da evolução</Label><Textarea id="fu-desc" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>

          <ImageSection title="Documentação fotográfica" hint="Fotografias, exames e escaneamentos desta avaliação." section="acompanhamento" followupId={id}
            media={media.filter((m) => m.section === "acompanhamento" && id && m.followup_id === id)} allMedia={media} setAllMedia={setMedia}
            ensureCase={async () => { await save(false); return c.id; }} />
          {!id && <p className="text-[11px] text-muted-foreground">Informe a data antes de enviar imagens: o acompanhamento é salvo como rascunho no primeiro envio.</p>}

          <div className="space-y-2">
            <Label className="text-xs">Manutenções e intercorrências</Label>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {Object.entries(CC_FOLLOWUP_EVENTS).map(([k, v]) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={f.events.includes(k)} onCheckedChange={(on) => setF({ ...f, events: on ? [...f.events, k] : f.events.filter((e) => e !== k) })} /> {v}
                </label>
              ))}
            </div>
            <Textarea rows={2} placeholder="Descrição da manutenção ou intercorrência" value={f.events_description} onChange={(e) => setF({ ...f, events_description: e.target.value })} />
          </div>

          <div className="space-y-2">
            <button type="button" className="text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => setShowAspects(!showAspects)} aria-expanded={showAspects}>
              {showAspects ? "Ocultar aspectos clínicos avaliados" : "Registrar aspectos clínicos avaliados (opcional)"}
            </button>
            {showAspects && (
              <div className="grid gap-2 sm:grid-cols-2">
                {CC_ASPECTS.map((name) => (
                  <label key={name} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs">
                    <span>{name}</span>
                    <select aria-label={name} className="h-7 rounded border border-input bg-background px-1 text-[11px]" value={f.aspects[name]?.state ?? "nao_avaliado"}
                      onChange={(e) => {
                        const next = { ...f.aspects };
                        if (e.target.value === "nao_avaliado") delete next[name]; else next[name] = { state: e.target.value };
                        setF({ ...f, aspects: next });
                      }}>
                      {Object.entries(CC_ASPECT_STATES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="fu-lim" className="text-xs">Limitações da avaliação</Label><Textarea id="fu-lim" rows={2} value={f.limitations} onChange={(e) => setF({ ...f, limitations: e.target.value })} /></div>
            <PartialDateInput label="Próximo acompanhamento previsto" value={f.next_followup_on} onChange={(v) => setF({ ...f, next_followup_on: v ?? "" })} />
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void run(false)}>Salvar rascunho</Button>
          <Button type="button" disabled={busy} onClick={() => void run(true)}>Enviar para revisão</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
