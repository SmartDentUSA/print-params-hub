import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileText, ImageIcon, Loader2, Mic, Paperclip, Trash2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { crmCall, type CrmDealDetail, type CrmEvent, type CrmMedia } from "@/lib/crm/api";
import { formatDateTime } from "@/lib/crm/format";
import { CrmMediaPlayer } from "./CrmMediaPlayer";

const duration = (s: number | null) => (s ? ` · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "");

function Group({ icon, title, count, children }: { icon: React.ReactNode; title: string; count: number; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">{icon} {title} <span className="rounded-full bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">{count}</span></h3>
      {children}
    </section>
  );
}

function MeetingTranscript({ dealId, event }: { dealId: string; event: CrmEvent }) {
  const [open, setOpen] = useState(false);
  // Mesma consulta do relatório em Agendamentos: a transcrição inteira só é buscada quando aberta.
  const q = useQuery({
    queryKey: ["crm-meeting-report", dealId, event.id], enabled: open, staleTime: 5 * 60_000,
    queryFn: () => crmCall<{ report: { transcript: string } }>("meeting_report", { deal_id: dealId, event_id: event.id }),
  });
  const title = event.event_data?.title || "Reunião de apresentação";
  return (
    <li className="rounded-lg border bg-card px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <Video className="h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 basis-56">
          <p className="truncate text-sm">{title}</p>
          <p className="text-xs text-muted-foreground">{formatDateTime(event.event_data?.scheduled_start ?? event.event_timestamp)}</p>
        </div>
        <Button size="sm" variant="outline" aria-expanded={open} aria-label={`${open ? "Fechar" : "Ver"} transcrição de ${title}`} onClick={() => setOpen((v) => !v)}>
          {open ? "Fechar transcrição" : "Ver transcrição"}
        </Button>
      </div>
      {open && (
        <div className="mt-2">
          {q.isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          {q.isError && <p role="alert" className="text-xs text-destructive">{(q.error as Error).message}</p>}
          {q.data && (q.data.report.transcript.trim()
            ? <p className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-xs leading-relaxed">{q.data.report.transcript}</p>
            : <p className="text-xs text-muted-foreground">Esta reunião não tem transcrição.</p>)}
        </div>
      )}
    </li>
  );
}

/** Aba Arquivos: anexos do negócio, imagens e áudios (WhatsApp e notas por voz) com transcrição, e transcrições das reuniões. */
export function CrmFilesTab({ d, uploading, onAttach, onOpenFile, onRemoveFile }: {
  d: CrmDealDetail; uploading: boolean; onAttach: () => void; onOpenFile: (id: string) => void; onRemoveFile: (id: string) => void;
}) {
  const media = d.media ?? [];
  const images = media.filter((m) => m.media_type === "image");
  const voiceNotes = d.notes.filter((n) => n.audio).map((n) => ({ ...(n.audio as CrmMedia), transcript: n.body, sender_name: n.created_by_name }));
  const audios = [...media.filter((m) => m.media_type === "audio"), ...voiceNotes].sort((a, b) => new Date(b.message_at).getTime() - new Date(a.message_at).getTime());
  const meetings = d.events.filter((e) => e.event_type === "reuniao_analisada");
  const who = (m: CrmMedia) => m.direction === "note" ? `Nota por voz${m.sender_name ? ` · ${m.sender_name}` : ""}`
    : m.direction === "outbound" ? `Enviado pelo WhatsApp${m.sender_name || m.instance_name ? ` · ${m.sender_name || m.instance_name}` : ""}` : "Recebido pelo WhatsApp";
  const empty = (text: string) => <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{text}</p>;

  return (
    <div className="space-y-6">
      <Group icon={<Paperclip className="h-4 w-4 text-primary" />} title="Anexos" count={d.files.length}>
        <div className="mb-2 flex justify-end">
          <Button variant="outline" size="sm" disabled={uploading} onClick={onAttach}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />} Anexar arquivo
          </Button>
        </div>
        {d.files.length === 0 ? empty("Nenhum arquivo anexado. Anexe propostas, contratos e materiais enviados para este negócio.") : (
          <ul className="space-y-2">
            {d.files.map((f) => (
              <li key={f.id} className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{f.file_name}</p>
                  <p className="text-xs text-muted-foreground">{[f.created_by_name, formatDateTime(f.created_at), f.size_bytes ? `${(f.size_bytes / 1024 / 1024).toFixed(1)} MB` : null].filter(Boolean).join(" · ")}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => onOpenFile(f.id)}><ExternalLink className="h-3.5 w-3.5" /> Abrir</Button>
                <button type="button" aria-label={`Excluir ${f.file_name}`} className="rounded p-1 text-destructive hover:bg-destructive/10" onClick={() => onRemoveFile(f.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Group>

      <Group icon={<ImageIcon className="h-4 w-4 text-primary" />} title="Fotos e imagens" count={images.length}>
        {images.length === 0 ? empty("Nenhuma imagem recebida pelo WhatsApp neste negócio.") : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {images.map((m) => (
              <li key={m.id} className="rounded-lg border bg-card px-3 py-2.5">
                <p className="text-sm">{who(m)}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(m.message_at)}</p>
                {m.transcript && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{m.transcript}</p>}
                <CrmMediaPlayer dealId={d.deal.id} media={m} />
              </li>
            ))}
          </ul>
        )}
      </Group>

      <Group icon={<Mic className="h-4 w-4 text-primary" />} title="Áudios e transcrições" count={audios.length}>
        {audios.length === 0 ? empty("Nenhum áudio do WhatsApp ou nota por voz neste negócio.") : (
          <ul className="space-y-2">
            {audios.map((m) => (
              <li key={m.id} className="rounded-lg border bg-card px-3 py-2.5">
                <p className="text-sm">{who(m)}{duration(m.duration_seconds)}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(m.message_at)}</p>
                <p className="mt-1.5 whitespace-pre-wrap rounded-md bg-muted/50 p-2.5 text-xs leading-relaxed">{m.transcript?.trim() || "Transcrição indisponível para este áudio."}</p>
                <CrmMediaPlayer dealId={d.deal.id} media={m} />
              </li>
            ))}
          </ul>
        )}
      </Group>

      <Group icon={<Video className="h-4 w-4 text-primary" />} title="Transcrições das reuniões" count={meetings.length}>
        {meetings.length === 0 ? empty("Nenhuma reunião com transcrição neste negócio.") : (
          <ul className="space-y-2">{meetings.map((e) => <MeetingTranscript key={e.id} dealId={d.deal.id} event={e} />)}</ul>
        )}
      </Group>
      <p className="text-xs text-muted-foreground">Áudios e imagens ficam guardados por 90 dias; depois disso o arquivo é apagado e a transcrição continua aqui.</p>
    </div>
  );
}
