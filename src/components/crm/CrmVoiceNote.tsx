import { useEffect, useRef, useState } from "react";
import { Mic, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export const VOICE_NOTE_MAX_SECONDS = 300;
export type VoiceClip = { blob: Blob; mime: string; seconds: number; url: string; silent?: boolean };
const MIC_KEY = "crm_voice_mic";
/** Abaixo deste pico (0–1) a gravação é tratada como sem voz: microfone errado, mudo ou longe. */
const SILENCE_PEAK = 0.04;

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
export function CrmVoiceNote({ clip, onChange, disabled, activity = false }: { clip: VoiceClip | null; onChange: (clip: VoiceClip | null) => void; disabled?: boolean; activity?: boolean }) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const startedAt = useRef(0);
  const discard = useRef(false);
  const [level, setLevel] = useState(0);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState<string>(() => { try { return localStorage.getItem(MIC_KEY) ?? ""; } catch { return ""; } });
  const peak = useRef(0);
  const audioCtx = useRef<AudioContext | null>(null);

  const loadMics = async () => {
    try { setMics((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId)); } catch { /* ignore */ }
  };
  useEffect(() => { loadMics(); }, []);

  const release = () => {
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    audioCtx.current?.close().catch(() => undefined); audioCtx.current = null; setLevel(0);
  };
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
      const audio: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      let media: MediaStream;
      try {
        media = await navigator.mediaDevices.getUserMedia({ audio: micId ? { ...audio, deviceId: { exact: micId } } : audio });
      } catch (e) {
        if (!micId || (e as DOMException)?.name !== "OverconstrainedError") throw e;
        media = await navigator.mediaDevices.getUserMedia({ audio });
      }
      stream.current = media;
      loadMics();
      // Medidor de nível: mostra se o microfone está captando e detecta gravação muda.
      peak.current = 0;
      try {
        const ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(media).connect(analyser);
        audioCtx.current = ctx;
        const buf = new Float32Array(analyser.fftSize);
        const tick = () => {
          if (audioCtx.current !== ctx) return;
          analyser.getFloatTimeDomainData(buf);
          let max = 0;
          for (const v of buf) max = Math.max(max, Math.abs(v));
          peak.current = Math.max(peak.current, max);
          setLevel(max);
          requestAnimationFrame(tick);
        };
        tick();
      } catch { peak.current = 1; /* sem medidor: não bloqueia */ }
      const mime = recorderMime();
      const rec = new MediaRecorder(media, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32_000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        const silent = peak.current < SILENCE_PEAK;
        release(); setRecording(false);
        if (discard.current) return;
        const secs = Math.min(VOICE_NOTE_MAX_SECONDS, Math.max(1, Math.round((Date.now() - startedAt.current) / 1000)));
        const type = (rec.mimeType || mime || "audio/webm").split(";")[0];
        const blob = new Blob(chunks, { type });
        if (silent) toast.error("Não captamos sua voz. Confira o microfone escolhido e grave novamente.");
        if (blob.size < 1000) { if (!silent) toast.error("A gravação ficou curta demais. Grave novamente."); return; }
        onChange({ blob, mime: type, seconds: secs, url: URL.createObjectURL(blob), silent });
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
        {clip.silent && (
          <p className="text-xs font-medium text-destructive">Nenhuma voz foi captada nesta gravação. Descarte, confira o microfone e grave de novo.</p>
        )}
        <div className="flex items-center justify-between gap-2">
          {!activity && <p className="text-xs text-muted-foreground">Ao salvar, o áudio é transcrito e entra no histórico do lead.</p>}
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
        <div className="h-2 min-w-16 flex-1 overflow-hidden rounded-full bg-muted" role="meter" aria-label="Nível do microfone" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, level * 3) * 100)}>
          <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-75" style={{ width: `${Math.min(100, level * 300)}%` }} />
        </div>
        <Button type="button" size="sm" variant="destructive" className="gap-1.5" onClick={stop}><Square className="h-3.5 w-3.5" /> Parar</Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {mics.length > 1 && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Microfone
          <select className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs text-foreground" value={micId} disabled={disabled}
            onChange={(e) => { setMicId(e.target.value); try { localStorage.setItem(MIC_KEY, e.target.value); } catch { /* ignore */ } }}>
            <option value="">Padrão do aparelho</option>
            {mics.map((m, i) => <option key={m.deviceId} value={m.deviceId}>{m.label || `Microfone ${i + 1}`}</option>)}
          </select>
        </label>
      )}
      <Button type="button" variant="outline" className="w-full gap-2" disabled={disabled} onClick={start}>
        <Mic className="h-4 w-4" /> {activity ? "Gravar áudio da descrição" : "Gravar nota por voz"}
      </Button>
    </div>
  );
}
