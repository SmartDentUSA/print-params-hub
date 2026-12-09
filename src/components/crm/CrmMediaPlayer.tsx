import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ImageIcon, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { crmCall, type CrmMedia } from "@/lib/crm/api";

/** Botão que busca um link temporário e toca o áudio (ou mostra a imagem) guardado: WhatsApp ou nota por voz. */
export function CrmMediaPlayer({ dealId, media }: { dealId: string; media: CrmMedia }) {
  const [url, setUrl] = useState<string | null>(null);
  const audio = media.media_type === "audio";
  const open = useMutation({
    mutationFn: () => crmCall<{ url: string }>("media_url", { deal_id: dealId, media_id: media.id }),
    onSuccess: (r) => setUrl(r.url),
    onError: (e: Error) => toast.error(e.message),
  });
  if (media.status === "expired") {
    return <p className="mt-1.5 text-xs text-muted-foreground">{audio ? "Áudio apagado" : "Imagem apagada"} após 90 dias.</p>;
  }
  if (url) {
    return audio
      // Se o link temporário vencer, o botão volta para gerar outro.
      ? <audio className="mt-1.5 h-9 w-full max-w-sm" controls autoPlay src={url} onError={() => setUrl(null)} aria-label={media.direction === "note" ? "Áudio da nota" : "Áudio do WhatsApp"} />
      : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Imagem recebida pelo WhatsApp" className="mt-1.5 max-h-56 rounded-md border" onError={() => setUrl(null)} /></a>;
  }
  return (
    <Button type="button" size="sm" variant="outline" className="mt-1.5 h-7 gap-1.5 px-2.5 text-xs" disabled={open.isPending} onClick={() => open.mutate()}>
      {open.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : audio ? <Play className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}
      {audio ? "Ouvir áudio" : "Ver imagem"}
    </Button>
  );
}
