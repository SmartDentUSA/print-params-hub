import { useEffect, useRef, useState } from "react";
import { Mic, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export const VOICE_NOTE_MAX_SECONDS = 300;
export type VoiceClip = { blob: Blob; mime: string; seconds: number; url: string };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Formato de gravação que este navegador aceita (Chrome/Firefox: webm; Safari: mp4). */
function recorderMime(): string {
  const options = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não foi possível ler a gravação."));
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(blob);
  });
}

/** Grava a nota pelo microfone; o áudio pronto é entregue em onChange para ser enviado e transcrito. */
export function CrmVoiceNote({ clip, onChange, disabled }: { clip: VoiceClip | null; onChange: (clip: VoiceClip | null) => void; disabled?: boolean }) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const startedAt = useRef(0);
  const discard = useRef(false);

  const release = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };
  const stop = () => { if (recorder.current?.state === "recording") recorder.current.stop(); };

  // Ao fechar a janela, a gravação em andamento é descartada e o microfone liberado.
  useEffect(() => () => { discard.current = true; stop(); release(); }, []);
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - startedAt.current) / 1000);
      setSeconds(s);
      if (s >= VOICE_NOTE_MAX_SECONDS) stop();
    }, 250);
    return () => clearInterval(t);
  }, [recording]);

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast.error("Este navegador não permite gravar áudio."); return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const mime = recorderMime();
      const rec = new MediaRecorder(media, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32_000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        release(); setRecording(false);
        if (discard.current) return;
        const secs = Math.min(VOICE_NOTE_MAX_SECONDS, Math.max(1, Math.round((Date.now() - startedAt.current) / 1000)));
        const type = (rec.mimeType || mime || "audio/webm").split(";")[0];
        const blob = new Blob(chunks, { type });
        if (blob.size < 1000) { toast.error("A gravação ficou curta demais. Grave novamente."); return; }
        onChange({ blob, mime: type, seconds: secs, url: URL.createObjectURL(blob) });
      };
      discard.current = false;
      startedAt.current = Date.now();
      setSeconds(0);
      recorder.current = rec;
      rec.start();
      setRecording(true);
    } catch (e) {
      release();
      const name = (e as DOMException)?.name;
      toast.error(name === "NotAllowedError" || name === "SecurityError"
        ? "Permita o uso do microfone no navegador para gravar a nota."
        : name === "NotFoundError" ? "Nenhum microfone encontrado neste aparelho." : "Não foi possível iniciar a gravação.");
    }
  };

  if (clip) {
    return (
      <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
        <p className="text-sm font-medium">Áudio gravado · {clock(clip.seconds)}</p>
        <audio className="h-9 w-full" controls src={clip.url} aria-label="Áudio gravado" />
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Ao salvar, o áudio é transcrito e entra no histórico do lead.</p>
          <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 gap-1.5 px-2 text-xs" disabled={disabled}
            onClick={() => { URL.revokeObjectURL(clip.url); onChange(null); }}>
            <Trash2 className="h-3.5 w-3.5" /> Descartar
          </Button>
        </div>
      </div>
    );
  }
  if (recording) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3" role="status">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-destructive" aria-hidden />
          Gravando… <span className="tabular-nums text-muted-foreground">{clock(seconds)} / {clock(VOICE_NOTE_MAX_SECONDS)}</span>
        </p>
        <Button type="button" size="sm" variant="destructive" className="gap-1.5" onClick={stop}><Square className="h-3.5 w-3.5" /> Parar</Button>
      </div>
    );
  }
  return (
    <Button type="button" variant="outline" className="w-full gap-2" disabled={disabled} onClick={start}>
      <Mic className="h-4 w-4" /> Gravar nota por voz
    </Button>
  );
}
