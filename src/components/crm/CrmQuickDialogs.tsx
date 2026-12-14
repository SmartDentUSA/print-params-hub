import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Mic } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ACTIVITY_KINDS, ACTIVITY_LABEL, crmCall, type ActivityKind } from "@/lib/crm/api";
import { localInputToIso } from "@/lib/crm/format";
import { cn } from "@/lib/utils";
import { blobToBase64, CrmVoiceNote, type VoiceClip } from "./CrmVoiceNote";

export type DealRef = { id: string; nome: string };

/** Depois de qualquer ação, o quadro e a janela do negócio são recarregados. */
export function useCrmRefresh() {
  const qc = useQueryClient();
  return (dealId?: string) => {
    qc.invalidateQueries({ queryKey: ["crm-board"] });
    qc.invalidateQueries({ queryKey: ["crm-company-history"] });
    if (dealId) qc.invalidateQueries({ queryKey: ["crm-deal", dealId] });
  };
}

export function ActivityDialog({ deal, defaultKind = "ligacao", defaultDone = false, onClose }: {
  deal: DealRef | null; defaultKind?: ActivityKind; defaultDone?: boolean; onClose: () => void;
}) {
  const refresh = useCrmRefresh();
  const [kind, setKind] = useState<ActivityKind>(defaultKind);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [done, setDone] = useState(defaultDone);
  const [clip, setClip] = useState<VoiceClip | null>(null);
  useEffect(() => { if (deal) { setKind(defaultKind); setTitle(""); setDue(""); setDone(defaultDone); setClip(null); } }, [deal?.id, defaultKind, defaultDone]);
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url); }, [clip]);

  const transcribe = useMutation({
    mutationFn: async () => {
      if (!deal || !clip || clip.silent) throw new Error("Grave um áudio com voz antes de transcrever.");
      return crmCall<{ transcript: string }>("transcribe_activity_audio", {
        deal_id: deal.id, audio_base64: await blobToBase64(clip.blob), mime_type: clip.mime, duration_seconds: clip.seconds,
      });
    },
    onSuccess: (r) => { setTitle((current) => [current.trim(), r.transcript].filter(Boolean).join("\n")); setClip(null); toast.success("Descrição transcrita. Revise antes de salvar."); },
    onError: (e: Error) => toast.error(e.message),
  });

  const save = useMutation({
    mutationFn: () => {
      if (!deal) throw new Error("Selecione um negócio.");
      return crmCall("add_activity", {
        deal_id: deal.id, kind, title: title.trim() || `${ACTIVITY_LABEL[kind]} com ${deal.nome.split(" ")[0]}`,
        due_at: done ? null : localInputToIso(due), done,
      });
    },
    onSuccess: () => { toast.success("Atividade registrada"); refresh(deal?.id); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={!!deal} onOpenChange={(o) => !o && !save.isPending && !transcribe.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Registrar atividade</DialogTitle>
          <DialogDescription>{deal?.nome}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tipo de atividade">
            {ACTIVITY_KINDS.map((k) => (
              <Button key={k} type="button" variant="outline" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                className={cn("rounded-full border px-3 py-1 text-sm transition-colors",
                  kind === k ? "border-primary bg-primary/10 text-primary font-medium" : "border-border text-muted-foreground hover:bg-muted")}>
                {ACTIVITY_LABEL[k]}
              </Button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="crm-act-title">Descrição</Label>
            <Textarea id="crm-act-title" value={title} onChange={(e) => setTitle(e.target.value)} rows={3} disabled={transcribe.isPending || save.isPending}
              placeholder={deal ? `Ex.: ${ACTIVITY_LABEL[kind]} com ${deal.nome.split(" ")[0]}` : ""} />
            {title.trim().length > 300 && <p className="text-xs text-destructive">Reduza a descrição para até 300 caracteres ({title.trim().length}/300).</p>}
          </div>
          {deal && <CrmVoiceNote key={deal.id} clip={clip} onChange={setClip} disabled={save.isPending || transcribe.isPending} activity />}
          {clip && <Button type="button" variant="outline" className="w-full gap-2" onClick={() => transcribe.mutate()} disabled={transcribe.isPending || save.isPending || !!clip.silent}>
            {transcribe.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
            {transcribe.isPending ? "Transcrevendo…" : "Enviar áudio e transcrever"}
          </Button>}
          <div className="flex items-center gap-2">
            <Checkbox id="crm-act-done" checked={done} onCheckedChange={(v) => setDone(v === true)} />
            <Label htmlFor="crm-act-done" className="font-normal">Já realizada</Label>
          </div>
          {!done && (
            <div className="space-y-1.5">
              <Label htmlFor="crm-act-due">Data e hora</Label>
              <Input id="crm-act-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending || transcribe.isPending}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || transcribe.isPending || !!clip || title.trim().length > 300}>
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NoteDialog({ deal, onClose }: { deal: DealRef | null; onClose: () => void }) {
  const refresh = useCrmRefresh();
  const [body, setBody] = useState("");
  const [clip, setClip] = useState<VoiceClip | null>(null);
  useEffect(() => { if (deal) { setBody(""); setClip(null); } }, [deal?.id]);
  const save = useMutation({
    mutationFn: async () => clip
      ? crmCall<{ piperun_synced: boolean; audio_stored?: boolean }>("add_voice_note", {
        deal_id: deal!.id, audio_base64: await blobToBase64(clip.blob), mime_type: clip.mime, duration_seconds: clip.seconds,
      })
      : crmCall<{ piperun_synced: boolean; audio_stored?: boolean }>("add_note", { deal_id: deal!.id, body: body.trim() }),
    onSuccess: (r) => {
      const label = clip ? "Nota por voz transcrita e salva" : "Nota salva";
      if (!r.piperun_synced) toast.warning(`${label} aqui, mas o PipeRun não confirmou o registro.`);
      else if (clip && r.audio_stored === false) toast.warning("Transcrição salva, mas o áudio não pôde ser guardado.");
      else toast.success(label);
      if (clip) URL.revokeObjectURL(clip.url);
      refresh(deal!.id); onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={!!deal} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Adicionar nota</DialogTitle>
          <DialogDescription>{deal?.nome}</DialogDescription>
        </DialogHeader>
        {!clip && <Textarea aria-label="Nota" value={body} onChange={(e) => setBody(e.target.value)} rows={6} maxLength={5000} placeholder="Escreva a nota deste negócio ou grave por voz" />}
        {deal && <CrmVoiceNote key={deal.id} clip={clip} onChange={setClip} disabled={save.isPending} />}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !!clip?.silent || (!clip && !body.trim())}>
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {save.isPending && clip ? "Transcrevendo…" : clip ? "Transcrever e salvar" : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MeetingDialog({ deal, onClose }: { deal: DealRef | null; onClose: () => void }) {
  const refresh = useCrmRefresh();
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [duration, setDuration] = useState("45");
  useEffect(() => { if (deal) { setTitle(`Reunião com ${deal.nome}`); setStart(""); setDuration("45"); } }, [deal?.id]);
  const startIso = localInputToIso(start);
  const save = useMutation({
    mutationFn: () => crmCall<{ meeting_url: string | null }>("schedule_meeting", { deal_id: deal!.id, title: title.trim(), start_at: startIso, duration_min: Number(duration) }),
    onSuccess: (r) => {
      if (r.meeting_url) toast.success("Reunião agendada com link do Google Meet");
      else toast.warning("Reunião agendada, mas o link do Google Meet não foi gerado.");
      refresh(deal!.id); onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={!!deal} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Agendar reunião</DialogTitle>
          <DialogDescription>{deal?.nome}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="crm-meet-title">Assunto</Label>
            <Input id="crm-meet-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="crm-meet-start">Data e hora</Label>
              <Input id="crm-meet-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Duração</Label>
              <Select value={duration} onValueChange={setDuration}>
                <SelectTrigger aria-label="Duração"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["30", "45", "60", "90"].map((m) => <SelectItem key={m} value={m}>{m} minutos</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !title.trim() || !startIso}>
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Agendar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReopenDealDialog({ deal, onClose }: { deal: DealRef | null; onClose: () => void }) {
  const refresh = useCrmRefresh();
  const [reason, setReason] = useState("");
  useEffect(() => { if (deal) setReason(""); }, [deal?.id]);
  const save = useMutation({
    mutationFn: () => crmCall<{ piperun_synced?: boolean; omie_order_deleted?: boolean; omie_order_number?: string | null }>("reopen", { deal_id: deal!.id, reason: reason.trim() }),
    onSuccess: (r) => {
      const omie = r?.omie_order_deleted ? ` O pedido ${r.omie_order_number} foi excluído da Omie.` : "";
      if (r?.piperun_synced === false) toast.warning(`Negócio reaberto. Salvo no CRM; o PipeRun ainda não recebeu.${omie}`); else toast.success(`Negócio reaberto.${omie}`);
      refresh(deal!.id); onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={!!deal} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reabrir negócio ganho</DialogTitle>
          <DialogDescription>{deal?.nome} — o negócio volta para Em aberto na mesma etapa. Se o pedido estiver em Faturar na Omie, ele será excluído; se já foi faturado, a reabertura não acontece.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="crm-reopen-reason">Motivo da reabertura</Label>
          <Textarea id="crm-reopen-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={2000} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || reason.trim().length < 3}>
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Reabrir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CloseDealDialog({ deal, outcome, onClose, onDone }: {
  deal: DealRef | null; outcome: "won" | "lost"; onClose: () => void; onDone?: () => void;
}) {
  const refresh = useCrmRefresh();
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  useEffect(() => { if (deal) { setReason(""); setComment(""); } }, [deal?.id, outcome]);
  const reasons = useQuery({
    queryKey: ["crm-lost-reasons"], enabled: !!deal && outcome === "lost", staleTime: 10 * 60_000,
    queryFn: () => crmCall<{ reasons: Array<{ id: number; name: string }> }>("lost_reasons"),
  });
  const save = useMutation({
    mutationFn: () => crmCall("close", {
      deal_id: deal!.id, outcome, comment: comment.trim() || null,
      lost_reason_id: outcome === "lost" ? Number(reason) : null,
      lost_reason_name: outcome === "lost" ? reasons.data?.reasons.find((r) => String(r.id) === reason)?.name ?? null : null,
    }),
    onSuccess: (r: any) => { const m = outcome === "won" ? "Negócio marcado como ganho" : "Negócio marcado como perdido"; if (r?.piperun_synced === false) toast.warning(`${m}. Salvo no CRM; o PipeRun ainda não recebeu.`); else toast.success(m); refresh(deal!.id); onClose(); onDone?.(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={!!deal} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{outcome === "won" ? "Marcar como ganho" : "Marcar como perdido"}</DialogTitle>
          <DialogDescription>
            {deal?.nome} — {outcome === "won"
              ? "o Ganho só será confirmado se a proposta mais recente tiver todos os dados e condições aprovados pelo cliente."
              : "a alteração também é gravada no PipeRun."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {outcome === "lost" && (
            <div className="space-y-1.5">
              <Label>Motivo da perda</Label>
              {reasons.isError ? (
                <p className="text-sm text-destructive">Não foi possível carregar os motivos de perda.</p>
              ) : (
                <Select value={reason} onValueChange={setReason} disabled={reasons.isLoading}>
                  <SelectTrigger aria-label="Motivo da perda"><SelectValue placeholder={reasons.isLoading ? "Carregando…" : "Selecione o motivo"} /></SelectTrigger>
                  <SelectContent>
                    {(reasons.data?.reasons ?? []).map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="crm-close-comment">Observação {outcome === "won" ? "(opcional)" : ""}</Label>
            <Textarea id="crm-close-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={2000} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button variant={outcome === "lost" ? "destructive" : "default"} onClick={() => save.mutate()}
            disabled={save.isPending || (outcome === "lost" && !reason)}>
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Confirmar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
