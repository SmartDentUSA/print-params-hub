import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Trash2, Loader2, Upload } from "lucide-react";
import {
  COURSE_CATEGORIES,
  COURSE_MODALITIES,
  COURSE_STATUS,
  type ProfessionalCourseDraft,
  type ScheduleDay,
  type SyllabusModule,
} from "@/types/professionalCourses";
import { EVENT_AUDIENCE_SPECIALTIES } from "@/components/smartops/events/EventAudienceFields";
import { Badge } from "@/components/ui/badge";

interface Props {
  value: ProfessionalCourseDraft;
  onChange: (patch: Partial<ProfessionalCourseDraft>) => void;
  onUploadCover?: (file: File) => void;
  uploading?: boolean;
  /** Portal do profissional esconde campos internos */
  mode?: "admin" | "portal";
  /** Token do portal: permite enviar vídeos sem login */
  portalToken?: string;
}

const num = (v: string) => (v === "" ? null : Number(v.replace(",", ".")));

export default function ProfessionalCourseForm({ value, onChange, onUploadCover, uploading, mode = "admin", portalToken }: Props) {
  const v = value;
  const coverInput = useRef<HTMLInputElement>(null);
  const [coverUploading, setCoverUploading] = useState(false);
  const uploadingCover = uploading || coverUploading;
  const uploadCover = async (file: File) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      toast.error("Envie uma capa JPG, PNG ou WebP de até 10 MB.");
      return;
    }
    if (onUploadCover) { onUploadCover(file); return; }
    if (!portalToken) return;
    setCoverUploading(true);
    try {
      const { data, error } = await supabase.functions.invoke("professional-course-portal", {
        body: { action: "cover_upload", token: portalToken, content_type: file.type, size: file.size },
      });
      if (error || data?.error) throw new Error(data?.error || error?.message || "Não foi possível enviar a capa.");
      const { error: uploadError } = await supabase.storage.from("catalog-images")
        .uploadToSignedUrl(data.path, data.token, file, { contentType: file.type });
      if (uploadError) throw uploadError;
      const { data: image } = supabase.storage.from("catalog-images").getPublicUrl(data.path);
      onChange({ cover_image_url: image.publicUrl });
      toast.success("Capa enviada. Salve o curso para manter a alteração.");
    } catch (e: any) {
      toast.error(e.message || "Erro ao enviar a capa.");
    } finally { setCoverUploading(false); }
  };
  const isOnline = v.modality === "online_ao_vivo" || v.modality === "gravado" || v.modality === "hibrido";
  const isPresencial = v.modality === "presencial" || v.modality === "hibrido";
  const isCredenciamento = v.modality === "credenciamento";

  const [credForms, setCredForms] = useState<{ id: string; name: string; slug: string }[]>([]);
  const [videoUploading, setVideoUploading] = useState<null | "video_url" | "reels_video_url">(null);
  const uploadVideoToPanda = async (file: File, field: "video_url" | "reels_video_url") => {
    setVideoUploading(field);
    try {
      const headers: Record<string, string> = {
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/octet-stream",
        "x-filename": encodeURIComponent(file.name),
        "x-title": encodeURIComponent(`${value.title || "Curso"} | ${field === "video_url" ? "Apresentação" : "Reels"}`),
        "x-orientation": field === "reels_video_url" ? "vertical" : "horizontal",
        ...((value as any).id ? { "x-course-id": String((value as any).id) } : {}),
      };
      if (portalToken) headers["x-portal-token"] = portalToken;
      else {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error("Faça login para enviar vídeos");
        headers.Authorization = `Bearer ${session.access_token}`;
      }
      const url = `https://${import.meta.env.VITE_SUPABASE_PROJECT_ID}.supabase.co/functions/v1/course-video-panda-upload`;
      const res = await fetch(url, { method: "POST", headers, body: file });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `Erro ${res.status}`);
      if (data.video_player) {
        onChange({ [field]: data.video_player } as Partial<ProfessionalCourseDraft>);
        toast.success(data.saved ? "Vídeo trocado e já gravado no curso" : "Vídeo enviado. Clique em Salvar curso para gravar a troca.");
      } else {
        toast.info(data.pending_save ? "Vídeo enviado. O Panda ainda está processando: o link novo será gravado no curso sozinho em até 2 minutos." : `Vídeo enviado (ID ${data.pandavideo_id}). O link aparece quando o Panda terminar o processamento.`);
      }
    } catch (e: any) {
      toast.error(`Falha no envio: ${e.message}`);
    } finally {
      setVideoUploading(null);
    }
  };
  const videoField = (field: "video_url" | "reels_video_url", label: string, hint: string, placeholder: string) => (
    <div className="md:col-span-2">
      <Label>{label}</Label>
      <p className="text-xs text-muted-foreground mb-1">{hint}</p>
      <div className="flex gap-2">
        <Input value={(v as any)[field] ?? ""} onChange={(e) => onChange({ [field]: e.target.value } as Partial<ProfessionalCourseDraft>)} placeholder={placeholder} />
        <Button type="button" variant="outline" size="icon" disabled={!!videoUploading} title="Enviar vídeo ao Panda Video" onClick={() => document.getElementById(`course-upload-${field}`)?.click()}>
          {videoUploading === field ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        </Button>
        {(v as any)[field] ? (
          <Button type="button" variant="outline" disabled={!!videoUploading} className="shrink-0 text-destructive hover:text-destructive" onClick={() => { if (confirm("Excluir este vídeo do curso? Depois você pode enviar outro.")) { onChange({ [field]: null } as Partial<ProfessionalCourseDraft>); toast.info("Vídeo excluído. Envie o novo ou clique em Salvar curso."); } }}>
            <Trash2 className="h-4 w-4 mr-1" /> Excluir vídeo
          </Button>
        ) : null}
        <input id={`course-upload-${field}`} type="file" accept="video/mp4,video/quicktime,video/webm" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadVideoToPanda(f, field); }} />
      </div>
      {videoUploading === field && <p className="mt-1 text-xs text-muted-foreground">Enviando ao Panda Video… não feche a janela.</p>}
    </div>
  );
  useEffect(() => {
    if (!isCredenciamento) return;
    let alive = true;
    (async () => {
      const { data } = await supabase
        .from("smartops_forms" as any)
        .select("id, name, slug")
        .eq("form_purpose", "credenciamento")
        .order("name");
      if (alive) setCredForms(((data as any[]) ?? []) as any);
    })();
    return () => { alive = false; };
  }, [isCredenciamento]);


  const schedule: ScheduleDay[] = Array.isArray(v.schedule) ? (v.schedule as ScheduleDay[]) : [];
  const syllabus: SyllabusModule[] = Array.isArray(v.syllabus) ? (v.syllabus as SyllabusModule[]) : [];

  const setDay = (i: number, patch: Partial<ScheduleDay>) => {
    const next = schedule.map((d, idx) => (idx === i ? { ...d, ...patch } : d));
    onChange({ schedule: next });
  };
  const setModule = (i: number, patch: Partial<SyllabusModule>) => {
    const next = syllabus.map((m, idx) => (idx === i ? { ...m, ...patch } : m));
    onChange({ syllabus: next });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">1. Informações principais</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <Label>Título do curso *</Label>
              <Input value={v.title ?? ""} onChange={(e) => onChange({ title: e.target.value })} placeholder="Ex.: Imersão em Fluxo Digital Chairside" />
            </div>
            <div className="md:col-span-2">
              <Label>Subtítulo / chamada</Label>
              <Input value={v.subtitle ?? ""} onChange={(e) => onChange({ subtitle: e.target.value })} />
            </div>
            <div>
              <Label>Modalidade</Label>
              <Select value={v.modality ?? "presencial"} onValueChange={(x) => onChange({ modality: x })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {COURSE_MODALITIES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Categoria</Label>
              <Select value={v.category || undefined} onValueChange={(x) => onChange({ category: x })}>
                <SelectTrigger><SelectValue placeholder="Selecione..." /></SelectTrigger>
                <SelectContent>
                  {COURSE_CATEGORIES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {isCredenciamento && (
              <div className="md:col-span-2">
                <Label>Formulário de credenciamento *</Label>
                <Select
                  value={v.credenciamento_form_id ?? undefined}
                  onValueChange={(x) => onChange({ credenciamento_form_id: x })}
                >
                  <SelectTrigger><SelectValue placeholder="Selecione o formulário de credenciamento..." /></SelectTrigger>
                  <SelectContent>
                    {credForms.length === 0 ? (
                      <SelectItem value="__none" disabled>Nenhum formulário de credenciamento criado</SelectItem>
                    ) : (
                      credForms.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)
                    )}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-1">
                  As candidaturas serão recebidas por este formulário, que já fica vinculado à ficha do profissional.
                </p>
              </div>
            )}
            <div className="md:col-span-2">
              <Label>Descrição</Label>
              <Textarea rows={4} value={v.description ?? ""} onChange={(e) => onChange({ description: e.target.value })} placeholder="O que o aluno vai aprender, formato das aulas, diferenciais..." />
            </div>
            <div className="md:col-span-2">
              <Label>Público-alvo</Label>
              <p className="text-xs text-muted-foreground mb-2">Selecione as especialidades do sistema (clique para marcar/desmarcar).</p>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {EVENT_AUDIENCE_SPECIALTIES.map((esp) => {
                  const current = String(v.target_audience ?? "")
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const active = current.some((c) => c.toLowerCase() === esp.toLowerCase());
                  return (
                    <Badge
                      key={esp}
                      variant={active ? "default" : "outline"}
                      className="cursor-pointer text-[11px] font-normal"
                      onClick={() => {
                        const next = active
                          ? current.filter((c) => c.toLowerCase() !== esp.toLowerCase())
                          : [...current, esp];
                        onChange({ target_audience: next.join(", ") });
                      }}
                    >
                      {esp}
                    </Badge>
                  );
                })}
              </div>
              <Input
                value={v.target_audience ?? ""}
                onChange={(e) => onChange({ target_audience: e.target.value })}
                placeholder="Ex.: dentistas clínicos gerais"
              />
            </div>
            <div>
              <Label>Pré-requisitos</Label>
              <Input value={v.prerequisites ?? ""} onChange={(e) => onChange({ prerequisites: e.target.value })} />
            </div>
            <div className="md:col-span-2">
              <Label htmlFor="course-cover-url">Imagem de capa (URL)</Label>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input id="course-cover-url" value={v.cover_image_url ?? ""} onChange={(e) => onChange({ cover_image_url: e.target.value })} placeholder="https://..." />
                {(onUploadCover || portalToken) && (
                  <>
                    <input ref={coverInput} type="file" aria-label="Arquivo da capa do curso" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={uploadingCover}
                      onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void uploadCover(file); }} />
                    <Button type="button" variant="outline" className="shrink-0" disabled={uploadingCover} onClick={() => coverInput.current?.click()}>
                      {uploadingCover ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
                      {uploadingCover ? "Enviando capa…" : "Enviar capa"}
                    </Button>
                  </>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">JPG, PNG ou WebP de até 10 MB. Após enviar, salve o curso.</p>
              {v.cover_image_url ? (
                <img src={v.cover_image_url} alt={v.title || "Capa do curso"} className="mt-2 h-28 w-full object-cover rounded-md border" />
              ) : null}
            </div>
            {videoField("video_url", "1. Vídeo horizontal: apresentação do curso pelo KOL", "Formato 16:9. Aparece no topo da página do curso.", "YouTube / Panda")}
            {videoField("reels_video_url", "2. Vídeo vertical: Reels Smart Dent", "Formato 9:16. Usado pela Smart Dent para publicar nos Reels.", "Panda / link do vídeo vertical")}
            <div className="md:col-span-2">
              <Label>Tags (separadas por vírgula)</Label>
              <Input
                value={(v.tags ?? []).join(", ")}
                onChange={(e) => onChange({ tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })}
                placeholder="chairside, resina, alinhadores"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">2. Datas, carga horária e vagas</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div><Label>Início</Label><Input type="date" value={v.start_date ?? ""} onChange={(e) => onChange({ start_date: e.target.value || null })} /></div>
            <div><Label>Término</Label><Input type="date" value={v.end_date ?? ""} onChange={(e) => onChange({ end_date: e.target.value || null })} /></div>
            <div><Label>Hora início</Label><Input type="time" value={v.start_time ?? ""} onChange={(e) => onChange({ start_time: e.target.value })} /></div>
            <div><Label>Hora fim</Label><Input type="time" value={v.end_time ?? ""} onChange={(e) => onChange({ end_time: e.target.value })} /></div>
            <div><Label>Dias de duração</Label><Input type="number" min={0} value={v.duration_days ?? ""} onChange={(e) => onChange({ duration_days: num(e.target.value) })} /></div>
            <div><Label>Carga horária (h)</Label><Input type="number" min={0} value={v.workload_hours ?? ""} onChange={(e) => onChange({ workload_hours: num(e.target.value) })} /></div>
            <div><Label>Vagas</Label><Input type="number" min={0} value={v.max_students ?? ""} onChange={(e) => onChange({ max_students: num(e.target.value) })} /></div>
            <div><Label>Inscritos</Label><Input type="number" min={0} value={v.enrolled_count ?? 0} onChange={(e) => onChange({ enrolled_count: num(e.target.value) ?? 0 })} /></div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Programação por dia (opcional)</Label>
              <Button type="button" size="sm" variant="outline" onClick={() => onChange({ schedule: [...schedule, { date: "", start_time: "", end_time: "", topic: "" }] })}>
                <Plus className="w-3.5 h-3.5 mr-1" /> Dia
              </Button>
            </div>
            {schedule.map((d, i) => (
              <div key={i} className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end border rounded-md p-2">
                <Input type="date" value={d.date ?? ""} onChange={(e) => setDay(i, { date: e.target.value })} />
                <Input type="time" value={d.start_time ?? ""} onChange={(e) => setDay(i, { start_time: e.target.value })} />
                <Input type="time" value={d.end_time ?? ""} onChange={(e) => setDay(i, { end_time: e.target.value })} />
                <Input className="md:col-span-1" placeholder="Tema" value={d.topic ?? ""} onChange={(e) => setDay(i, { topic: e.target.value })} />
                <Button type="button" size="icon" variant="ghost" onClick={() => onChange({ schedule: schedule.filter((_, idx) => idx !== i) })}>
                  <Trash2 className="w-4 h-4 text-destructive" />
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">3. Local e acesso</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {isPresencial && (
            <>
              <div><Label>Cidade</Label><Input value={v.city ?? ""} onChange={(e) => onChange({ city: e.target.value })} /></div>
              <div><Label>Estado</Label><Input value={v.state ?? ""} onChange={(e) => onChange({ state: e.target.value })} /></div>
              <div><Label>País</Label><Input value={v.country ?? ""} onChange={(e) => onChange({ country: e.target.value })} /></div>
              <div><Label>Local / espaço</Label><Input value={v.venue ?? ""} onChange={(e) => onChange({ venue: e.target.value })} /></div>
              <div className="md:col-span-2"><Label>Endereço</Label><Input value={v.address ?? ""} onChange={(e) => onChange({ address: e.target.value })} /></div>
            </>
          )}
          {isOnline && (
            <>
              <div><Label>Plataforma online</Label><Input value={v.online_platform ?? ""} onChange={(e) => onChange({ online_platform: e.target.value })} placeholder="Zoom, Meet, Astron..." /></div>
              <div className="md:col-span-2"><Label>Link da sala / aulas</Label><Input value={v.meeting_link ?? ""} onChange={(e) => onChange({ meeting_link: e.target.value })} placeholder="https://..." /></div>
            </>
          )}
          <div><Label>Idioma</Label><Input value={v.language ?? ""} onChange={(e) => onChange({ language: e.target.value })} /></div>
          <div className="flex items-center gap-2 pt-6">
            <Checkbox id="cert" checked={!!v.certificate} onCheckedChange={(c) => onChange({ certificate: !!c })} />
            <Label htmlFor="cert" className="cursor-pointer">Emite certificado</Label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">4. Investimento e inscrição</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div><Label>Valor (R$)</Label><Input type="number" min={0} step="0.01" value={v.price_brl ?? ""} onChange={(e) => onChange({ price_brl: num(e.target.value) })} /></div>
          <div><Label>Valor promocional (R$)</Label><Input type="number" min={0} step="0.01" value={v.promo_price_brl ?? ""} onChange={(e) => onChange({ promo_price_brl: num(e.target.value) })} /></div>
          <div><Label>Parcelas</Label><Input type="number" min={1} value={v.installments ?? ""} onChange={(e) => onChange({ installments: num(e.target.value) })} /></div>
          <div className="md:col-span-2">
            <Label>Link de inscrição / checkout</Label>
            <Input
              value={v.registration_url ?? ""}
              onChange={(e) => onChange({ registration_url: e.target.value })}
              placeholder="https://..."
              readOnly={!!v.source_smartops_course_id}
              disabled={!!v.source_smartops_course_id}
            />
            {!!v.source_smartops_course_id && (
              <p className="text-xs text-muted-foreground mt-1">
                Link herdado do treinamento Smart Dent — a inscrição é sempre feita pelo formulário oficial do treinamento.
              </p>
            )}
          </div>
          <div><Label>Plataforma de venda</Label><Input value={v.course_platform ?? ""} onChange={(e) => onChange({ course_platform: e.target.value })} placeholder="Hotmart, Kiwify..." /></div>
          <div>
            <Label>WhatsApp do curso</Label>
            <div className="flex gap-2">
              <Input className="w-20" value={v.whatsapp_ddi ?? "55"} onChange={(e) => onChange({ whatsapp_ddi: e.target.value })} />
              <Input value={v.whatsapp_number ?? ""} onChange={(e) => onChange({ whatsapp_number: e.target.value })} placeholder="DDD + número" />
            </div>
          </div>
          <div><Label>Instagram</Label><Input value={v.instagram ?? ""} onChange={(e) => onChange({ instagram: e.target.value })} placeholder="@perfil" /></div>
          <div className="md:col-span-3"><Label>Materiais inclusos</Label><Textarea rows={2} value={v.materials_included ?? ""} onChange={(e) => onChange({ materials_included: e.target.value })} /></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">5. Conteúdo programático</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {syllabus.map((m, i) => (
            <div key={i} className="border rounded-md p-3 space-y-2">
              <div className="flex gap-2">
                <Input placeholder={`Módulo ${i + 1}`} value={m.title ?? ""} onChange={(e) => setModule(i, { title: e.target.value })} />
                <Button type="button" size="icon" variant="ghost" onClick={() => onChange({ syllabus: syllabus.filter((_, idx) => idx !== i) })}>
                  <Trash2 className="w-4 h-4 text-destructive" />
                </Button>
              </div>
              <Textarea
                rows={3}
                placeholder="Um tópico por linha"
                value={(m.items ?? []).join("\n")}
                onChange={(e) => setModule(i, { items: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })}
              />
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => onChange({ syllabus: [...syllabus, { title: "", items: [] }] })}>
            <Plus className="w-3.5 h-3.5 mr-1" /> Módulo
          </Button>
        </CardContent>
      </Card>

      {mode === "admin" && <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">6. Publicação</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div>
            <Label>Situação</Label>
            <Select value={v.status ?? "rascunho"} onValueChange={(x) => onChange({ status: x })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {COURSE_STATUS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="pub" checked={!!v.public_visible} onCheckedChange={(c) => onChange({ public_visible: !!c })} />
            <Label htmlFor="pub" className="cursor-pointer">Visível publicamente</Label>
          </div>
          {mode === "admin" && (
            <div className="flex items-center gap-2">
              <Checkbox id="feat" checked={!!v.featured} onCheckedChange={(c) => onChange({ featured: !!c })} />
              <Label htmlFor="feat" className="cursor-pointer">Destaque</Label>
            </div>
          )}
          {mode === "admin" && (
            <div className="md:col-span-3">
              <Label>Notas internas (não aparecem para o profissional)</Label>
              <Textarea rows={2} value={v.internal_notes ?? ""} onChange={(e) => onChange({ internal_notes: e.target.value })} />
            </div>
          )}
        </CardContent>
      </Card>}
    </div>
  );
}