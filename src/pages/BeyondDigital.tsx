import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, CalendarDays, CheckCircle2, Droplets, ImagePlus, Layers, Loader2, MapPin, Monitor, Paintbrush, Printer, ScanLine, ShieldCheck, Sun, Trash2, UserRound, Video } from "lucide-react";
import logo from "@/assets/smartdent-logo-light.png.asset.json";
import { resolveAssetUrl } from "@/utils/assetUrl";
import { trackingFromSearch } from "@/lib/eventTracking";
import { BD_CASE_WORKFLOW_STAGES, BD_PHOTO_ACCEPT, BD_VIDEO_ACCEPT, bdCall, bdCheckMediaKind, bdCheckSelection, bdMimeType, bdUploadFile, type BdContext, type BdMediaPurpose } from "@/lib/beyondDigital";

import { AREA_ATUACAO_OPTIONS, ESPECIALIDADE_OPTIONS } from "@/lib/dentalTaxonomy";

const NAVY = "#363E56", ORANGE = "#E56838", ICE = "#EDF0F7", SLATE = "#546085";
const CASE_STAGE_ICONS = [ScanLine, Monitor, Layers, Printer, Droplets, Sun, Paintbrush];

const fmtDay = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "long" }) : "");
function eventPeriod(start: string | null, end: string | null) {
  if (!start) return "";
  if (!end || end === start) return `${fmtDay(start)} de ${start.slice(0, 4)}`;
  return `${fmtDay(start)} a ${fmtDay(end)} de ${end.slice(0, 4)}`;
}

function Wordmark({ size = "text-5xl md:text-7xl" }: { size?: string }) {
  return (
    <h1 className={`font-brand-heading tracking-tight leading-none text-white ${size}`}>
      <span className="font-light">BEYOND </span><span className="font-semibold">DIGITAL</span><span style={{ color: ORANGE }}>.</span>
    </h1>
  );
}

type Sending = { name: string; sent: number; total: number; error?: string };

export default function BeyondDigital() {
  const [searchParams] = useSearchParams();
  const { data: ctx, isLoading, error } = useQuery({
    queryKey: ["beyond-digital-context", searchParams.get("evento") ?? ""],
    queryFn: () => bdCall<BdContext>({ action: "context", event: searchParams.get("evento") || undefined }),
    retry: 1,
  });

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [instagram, setInstagram] = useState("");
  const [area, setArea] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [code, setCode] = useState("");
  const [identitySession, setIdentitySession] = useState("");
  const [identityToken, setIdentityToken] = useState("");
  const [checkingPhone, setCheckingPhone] = useState(false);
  const [phoneMessage, setPhoneMessage] = useState("");
  const [story, setStory] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [caseBefore, setCaseBefore] = useState<File | null>(null);
  const [casePlanning, setCasePlanning] = useState("");
  const [caseAfter, setCaseAfter] = useState<File | null>(null);
  const [caseStage, setCaseStage] = useState("");
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState<Sending[]>([]);
  const [done, setDone] = useState<{ failed: number } | null>(null);

  useEffect(() => {
    document.title = "BEYOND DIGITAL. | Smart Dent";
    const meta = document.querySelector('meta[name="description"]');
    meta?.setAttribute("content", "BEYOND DIGITAL. Real People. Real Stories. Real Impact. O movimento da Smart Dent: conte sua história e envie suas fotos e vídeos.");
  }, []);

  const canJoin = !!ctx && (ctx.open || ctx.preview) && !!ctx.term;
  const period = useMemo(() => eventPeriod(ctx?.event.start_date ?? null, ctx?.event.end_date ?? null), [ctx]);

  const addFiles = (list: FileList | null, kind: "photo" | "video") => {
    if (!list || !ctx) return;
    const selected = Array.from(list);
    for (const file of selected) {
      const problem = bdCheckMediaKind(file, kind);
      if (problem) { setMessage(problem); return; }
    }
    const next = [...files, ...selected];
    const caseFiles = [caseBefore, caseAfter].filter((file): file is File => !!file);
    const problem = bdCheckSelection([...next, ...caseFiles], ctx.limits);
    if (problem) { setMessage(problem); return; }
    setMessage(null);
    setFiles(next);
  };

  const selectCasePhoto = (file: File | undefined, side: "before" | "after") => {
    if (!file || !ctx) return;
    const kindProblem = bdCheckMediaKind(file, "photo");
    if (kindProblem) { setMessage(kindProblem); return; }
    const nextBefore = side === "before" ? file : caseBefore;
    const nextAfter = side === "after" ? file : caseAfter;
    const caseFiles = [nextBefore, nextAfter].filter((item): item is File => !!item);
    const problem = bdCheckSelection([...files, ...caseFiles], ctx.limits);
    if (problem) { setMessage(problem); return; }
    setMessage(null);
    if (side === "before") setCaseBefore(file); else setCaseAfter(file);
  };

  const confirmPhone = async () => {
    if (!ctx || checkingPhone) return;
    setCheckingPhone(true); setPhoneMessage("");
    try {
      if (!identitySession) {
        const result = await bdCall<{ session_id: string }>({ action: "request_code", event: ctx.event.id, phone });
        setIdentitySession(result.session_id);
        setPhoneMessage("Enviamos um código ao seu WhatsApp. Ele vale por 10 minutos.");
      } else {
        const result = await bdCall<{ identity_token: string; profile: { nome: string; email: string; instagram: string; area_atuacao: string; especialidade: string } | null }>({ action: "verify_code", event: ctx.event.id, phone, session_id: identitySession, code });
        setIdentityToken(result.identity_token);
        if (result.profile) {
          setName(result.profile.nome || ""); setEmail(result.profile.email || ""); setInstagram(result.profile.instagram || "");
          setArea(result.profile.area_atuacao || ""); setSpecialty(result.profile.especialidade || "");
        }
        setPhoneMessage(result.profile ? "WhatsApp confirmado. Confira seus dados e ajuste área de atuação e especialidade, se necessário." : "WhatsApp confirmado. Complete seus dados para participar.");
      }
    } catch (err) { setPhoneMessage(err instanceof Error ? err.message : "Não foi possível confirmar agora."); }
    finally { setCheckingPhone(false); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctx?.term) return;
    if (!identityToken) { setMessage("Confirme seu WhatsApp antes de participar."); return; }
    if (!instagram.trim()) { setMessage("Informe seu Instagram para participar."); return; }
    if (!/^@?[A-Za-z0-9._]{1,30}$/.test(instagram.trim())) { setMessage("Informe seu usuário do Instagram, como @seuusuario."); return; }
    const caseFiles = [caseBefore, caseAfter].filter((file): file is File => !!file);
    if (!story.trim() && !casePlanning.trim() && !caseStage && files.length + caseFiles.length === 0) { setMessage("Conte sua história, preencha o caso clínico ou envie ao menos uma foto ou vídeo."); return; }
    if (!consent) { setMessage("Marque a autorização de uso de imagem para participar."); return; }
    setBusy(true); setMessage(null);
    try {
      const uploads: { file: File; purpose: BdMediaPurpose }[] = [
        ...files.map((file) => ({ file, purpose: "community" as const })),
        ...(caseBefore ? [{ file: caseBefore, purpose: "case_before" as const }] : []),
        ...(caseAfter ? [{ file: caseAfter, purpose: "case_after" as const }] : []),
      ];
      const res = await bdCall<{ participation_id: string; token: string }>({
        action: "participate", event: ctx.event.id, name, phone, email, instagram, area_atuacao: area, especialidade: specialty, identity_token: identityToken, identity_session_id: identitySession, story,
        case_planning: casePlanning, case_workflow_stage: caseStage, case_files_planned: caseFiles.length, files_planned: uploads.length,
        consent: true, term_version: ctx.term.version, ...trackingFromSearch(window.location.search), tracked_link_code: undefined,
      });
      let failed = 0;
      const progress: Sending[] = uploads.map(({ file }) => ({ name: file.name, sent: 0, total: file.size }));
      setSending(progress);
      for (let i = 0; i < uploads.length; i += 1) {
        try {
          await bdUploadFile(uploads[i].file, res.participation_id, res.token, (sent, total) => {
            progress[i] = { ...progress[i], sent, total }; setSending([...progress]);
          }, uploads[i].purpose);
        } catch (err) {
          failed += 1;
          progress[i] = { ...progress[i], error: err instanceof Error ? err.message : "Falha no envio" }; setSending([...progress]);
        }
      }
      setDone({ failed });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Não foi possível enviar agora.");
    } finally {
      setBusy(false);
    }
  };

  const field = "w-full rounded-lg border border-[#c9d0e2] bg-white px-3 py-2.5 text-[15px] text-[#363E56] placeholder:text-[#8B9EB4] focus:outline-none focus:ring-2 focus:ring-[#546085]";

  const casePhotoField = (side: "before" | "after") => {
    const file = side === "before" ? caseBefore : caseAfter;
    const label = side === "before" ? "Foto 1 — Como o paciente chegou" : "Foto 2 — Como o paciente ficou";
    const id = `bd-case-${side}`;
    const progressIndex = files.length + (side === "after" && caseBefore ? 1 : 0);
    const uploadProgress = sending[progressIndex];
    return (
      <div role="group" aria-label={label}>
        <span className="mb-1 block text-sm font-medium">{label}</span>
        <input id={id} type="file" disabled={busy} accept={BD_PHOTO_ACCEPT} aria-label={label} className="sr-only"
          onChange={(e) => { selectCasePhoto(e.target.files?.[0], side); e.target.value = ""; }} />
        <label htmlFor={id} className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-background px-4 py-5 text-sm font-medium hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
          <ImagePlus className="h-4 w-4" aria-hidden />{file ? "Trocar foto" : "Escolher foto"}
        </label>
        <p className="mt-1.5 text-xs" style={{ color: SLATE }}>JPG, PNG ou HEIC de até {ctx?.limits.photo_max_mb} MB.</p>
        {file && <div className="mt-2 flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          {uploadProgress?.error ? <span className="text-xs" style={{ color: ORANGE }}>{uploadProgress.error}</span>
            : uploadProgress ? <span className="text-xs tabular-nums" style={{ color: SLATE }}>{Math.round((uploadProgress.sent / Math.max(uploadProgress.total, 1)) * 100)}%</span>
            : <button type="button" disabled={busy} aria-label={`Remover ${label}`} onClick={() => side === "before" ? setCaseBefore(null) : setCaseAfter(null)}><Trash2 className="h-4 w-4" style={{ color: SLATE }} /></button>}
        </div>}
      </div>
    );
  };

  return (
    <div className="min-h-screen font-brand-body" style={{ background: ICE, color: NAVY }}>
      {ctx?.preview && (
        <div role="status" className="px-4 py-2 text-center text-sm font-medium text-white" style={{ background: ORANGE }}>
          Pré-visualização da equipe — a página ainda não está publicada. Participações enviadas aqui ficam marcadas como teste.
        </div>
      )}

      <header style={{ background: NAVY }} className="text-white">
        <div className="mx-auto max-w-5xl px-5 pt-8 pb-16 md:pb-24">
          <img src={resolveAssetUrl(logo.url)} alt="Smart Dent" className="h-8 w-auto" />
          <div className="mt-14 md:mt-20">
            <Wordmark />
            <p className="mt-5 text-lg md:text-2xl font-light tracking-wide text-white/90">Real People. Real Stories. Real Impact.</p>
            <p className="mt-6 max-w-2xl text-[15px] md:text-base text-white/75">
              Um movimento global e permanente da Smart Dent, feito por profissionais e pelas histórias reais de quem vive a odontologia digital.
              {ctx?.event && <> O lançamento acontece no {ctx.event.short_name || ctx.event.name}.</>}
            </p>
            {ctx?.event && (
              <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/85">
                {period && <span className="inline-flex items-center gap-2"><CalendarDays className="h-4 w-4" aria-hidden />{period}</span>}
                {(ctx.event.location || ctx.event.company_stand) && (
                  <span className="inline-flex items-center gap-2"><MapPin className="h-4 w-4" aria-hidden />
                    {[ctx.event.location, ctx.event.company_stand ? `Estande ${ctx.event.company_stand}` : null].filter(Boolean).join(" · ")}
                  </span>
                )}
              </div>
            )}
            {canJoin && !done && (
              <a href="#participar" className="mt-10 inline-flex rounded-full px-7 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90" style={{ background: ORANGE }}>
                Quero participar
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5">
        {isLoading && <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin" style={{ color: SLATE }} aria-label="Carregando" /></div>}
        {error && <p className="py-16 text-center" role="alert">Não foi possível carregar a página agora. Tente novamente em instantes.</p>}

        {ctx && !canJoin && (
          <section className="py-16 text-center">
            <h2 className="font-brand-heading text-2xl md:text-3xl font-semibold">Em breve</h2>
            <p className="mx-auto mt-3 max-w-xl" style={{ color: SLATE }}>As participações na comunidade BEYOND DIGITAL serão abertas em breve.</p>
          </section>
        )}

        {ctx && canJoin && (
          <>
            <section className="-mt-10 grid gap-4 md:grid-cols-3" aria-label="Como participar">
              {[
                { icon: UserRound, title: "Identifique-se", text: "Nome, WhatsApp e e-mail. Se você já é cliente, ligamos sua participação ao seu cadastro." },
                { icon: ImagePlus, title: "Conte sua história", text: `Escreva sua história e envie até ${ctx.limits.max_files} fotos e vídeos.` },
                { icon: ShieldCheck, title: "Autorize o uso da imagem", text: "Nada é publicado automaticamente: cada envio passa pela seleção da equipe Smart Dent." },
              ].map((s, i) => (
                <div key={s.title} className="rounded-2xl bg-white p-5 shadow-[0_10px_30px_-18px_rgba(54,62,86,0.5)]">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full text-white" style={{ background: NAVY }}><s.icon className="h-4 w-4" aria-hidden /></span>
                    <span className="text-xs font-semibold tracking-widest" style={{ color: SLATE }}>PASSO {i + 1}</span>
                  </div>
                  <h3 className="mt-3 font-brand-heading text-lg font-semibold">{s.title}</h3>
                  <p className="mt-1 text-sm" style={{ color: SLATE }}>{s.text}</p>
                </div>
              ))}
            </section>

            <section id="participar" className="scroll-mt-6 py-14">
              <div className="mx-auto max-w-2xl rounded-3xl bg-white p-6 md:p-9 shadow-[0_20px_50px_-30px_rgba(54,62,86,0.6)]">
                {done ? (
                  <div className="py-6 text-center" role="status">
                    <CheckCircle2 className="mx-auto h-12 w-12" style={{ color: NAVY }} aria-hidden />
                    <h2 className="mt-4 font-brand-heading text-2xl font-semibold">Participação recebida</h2>
                    <p className="mt-2" style={{ color: SLATE }}>
                      Obrigado por fazer parte do BEYOND DIGITAL. Sua história será avaliada pela equipe Smart Dent antes de qualquer divulgação.
                    </p>
                    {done.failed > 0 && <p className="mt-3 text-sm" style={{ color: ORANGE }}>{done.failed} arquivo(s) não foram enviados. Sua participação foi registrada mesmo assim.</p>}
                  </div>
                ) : (
                  <form onSubmit={submit} className="space-y-5" noValidate>
                    <div>
                      <h2 className="font-brand-heading text-2xl font-semibold">Faça parte do movimento</h2>
                      <p className="mt-1 text-sm" style={{ color: SLATE }}>Preencha seus dados, conte sua história e envie suas fotos e vídeos.</p>
                    </div>
                    <div>
                      <label htmlFor="bd-phone" className="mb-1 block text-sm font-medium">WhatsApp com DDD</label>
                      <input id="bd-phone" className={field} value={phone} onChange={(e) => { setPhone(e.target.value); setIdentitySession(""); setIdentityToken(""); setCode(""); setPhoneMessage(""); setName(""); setEmail(""); setInstagram(""); setArea(""); setSpecialty(""); }} disabled={checkingPhone || busy} inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" required maxLength={30} />
                      {identitySession && !identityToken && <div className="mt-3">
                        <label htmlFor="bd-code" className="mb-1 block text-sm font-medium">Código recebido no WhatsApp</label>
                        <input id="bd-code" className={field} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
                      </div>}
                      {!identityToken && <div className="mt-3 flex gap-3">
                        <button type="button" onClick={confirmPhone} disabled={checkingPhone || busy} className="rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-60" style={{ background: NAVY }}>{checkingPhone ? "Aguarde…" : identitySession ? "Confirmar código" : "Receber código no WhatsApp"}</button>
                        {identitySession && <button type="button" disabled={checkingPhone || busy} onClick={() => { setIdentitySession(""); setCode(""); setPhoneMessage("Solicite um novo código."); }} className="text-sm underline">Solicitar novo código</button>}
                      </div>}
                      {phoneMessage && <p role="status" className="mt-2 text-sm" style={{ color: SLATE }}>{phoneMessage}</p>}
                    </div>
                    <div>
                      <label htmlFor="bd-name" className="mb-1 block text-sm font-medium">Nome completo</label>
                      <input id="bd-name" className={field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={120} />
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      <div>
                        <label htmlFor="bd-email" className="mb-1 block text-sm font-medium">E-mail</label>
                        <input id="bd-email" type="email" className={field} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required maxLength={200} />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="bd-instagram" className="mb-1 block text-sm font-medium">Instagram (obrigatório)</label>
                      <input id="bd-instagram" className={field} value={instagram} onChange={(e) => setInstagram(e.target.value)} placeholder="@seuusuario" required pattern="@?[A-Za-z0-9._]{1,30}" title="Informe seu usuário do Instagram, como @seuusuario" maxLength={31} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      {([{ id: "bd-area", label: "Área de atuação", value: area, change: setArea, options: AREA_ATUACAO_OPTIONS }, { id: "bd-specialty", label: "Especialidade", value: specialty, change: setSpecialty, options: ESPECIALIDADE_OPTIONS }]).map((item) => (
                        <div key={item.id}>
                          <label htmlFor={item.id} className="mb-1 block text-sm font-medium">{item.label}</label>
                          <select id={item.id} className={field} value={item.value} onChange={(e) => item.change(e.target.value)}>
                            <option value="">Selecione...</option>
                            {item.options.map((o) => <option key={o.value} value={o.value}>{o.value}</option>)}
                          </select>
                        </div>
                      ))}
                    </div>
                    <div>
                      <p className="mb-2 text-sm" style={{ color: SLATE }}>Que tal compartilhar um caso real que impactou a sua vida e a do seu paciente?</p>
                      <label htmlFor="bd-story" className="mb-1 block text-sm font-medium">Sua história</label>
                      <textarea id="bd-story" className={`${field} min-h-[130px]`} value={story} onChange={(e) => setStory(e.target.value)} maxLength={4000}
                        placeholder="Como a odontologia digital mudou a sua rotina, os seus resultados ou a vida dos seus pacientes?" />
                    </div>
                    <div>
                      <div className="grid gap-4 md:grid-cols-2">
                        {(["photo", "video"] as const).map((kind) => (
                          <div key={kind} role="group" aria-label={kind === "photo" ? "Foto para o mosaico" : "Vídeos"} className="min-w-0">
                            <span className="mb-1 block text-sm font-medium">{kind === "photo" ? "Foto para o mosaico" : "Vídeos"}</span>
                            <input id={`bd-${kind}`} type="file" multiple disabled={busy} accept={kind === "photo" ? BD_PHOTO_ACCEPT : BD_VIDEO_ACCEPT} aria-label={kind === "photo" ? "Escolher fotos" : "Escolher vídeos"} className="sr-only"
                              onChange={(e) => { addFiles(e.target.files, kind); e.target.value = ""; }} />
                            <label htmlFor={`bd-${kind}`} className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-background px-4 py-5 text-sm font-medium hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
                              {kind === "photo" ? <ImagePlus className="h-4 w-4" aria-hidden /> : <Video className="h-4 w-4" aria-hidden />}
                              {kind === "photo" ? "Escolher fotos" : "Escolher vídeos"}
                            </label>
                            <p className="mt-1.5 text-xs" style={{ color: SLATE }}>
                              {kind === "photo" ? `JPG, PNG ou HEIC de até ${ctx.limits.photo_max_mb} MB por foto.` : `MP4 ou MOV de até ${ctx.limits.video_max_mb} MB por vídeo.`}
                            </p>
                            <ul className="mt-3 space-y-1.5">
                          {files.map((f, i) => ({ f, i })).filter(({ f }) => bdMimeType(f).startsWith(kind === "photo" ? "image/" : "video/")).map(({ f, i }) => {
                            const s = sending[i];
                            return (
                              <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                                {s?.error ? <span className="text-xs" style={{ color: ORANGE }}>{s.error}</span>
                                  : s ? <span className="text-xs tabular-nums" style={{ color: SLATE }}>{Math.round((s.sent / Math.max(s.total, 1)) * 100)}%</span>
                                  : <button type="button" disabled={busy} aria-label={`Remover ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" style={{ color: SLATE }} /></button>}
                              </li>
                            );
                          })}
                            </ul>
                          </div>
                        ))}
                      </div>
                      <p className="mt-3 text-xs" style={{ color: SLATE }}>Até {ctx.limits.max_files} arquivos no total, somando fotos, vídeos e as fotos do caso clínico.</p>
                    </div>
                    <section className="space-y-5 rounded-xl border border-[#c9d0e2] p-4 md:p-5" aria-labelledby="bd-case-title">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 id="bd-case-title" className="font-brand-heading text-lg font-semibold">Caso clínico</h3>
                          <span className="rounded-full px-2.5 py-1 text-xs font-medium" style={{ background: ICE, color: SLATE }}>Opcional</span>
                        </div>
                        <p className="mt-1 text-sm" style={{ color: SLATE }}>Mostre a transformação do paciente e conte como foi o planejamento.</p>
                      </div>
                      {casePhotoField("before")}
                      <div>
                        <label htmlFor="bd-case-planning" className="mb-1 block text-sm font-medium">Descrição do planejamento do tratamento</label>
                        <textarea id="bd-case-planning" className={`${field} min-h-[120px]`} value={casePlanning} onChange={(e) => setCasePlanning(e.target.value)} maxLength={4000}
                          placeholder="Descreva o planejamento e as etapas do tratamento realizado." />
                      </div>
                      {casePhotoField("after")}
                      <fieldset>
                        <legend className="mb-1 text-sm font-medium">Etapas do fluxo</legend>
                        <p className="mb-3 text-xs" style={{ color: SLATE }}>Selecione uma etapa utilizada no seu caso (opcional).</p>
                        <ol className="rounded-xl border border-border bg-background p-2">
                          {BD_CASE_WORKFLOW_STAGES.map((stage, index) => {
                            const Icon = CASE_STAGE_ICONS[index];
                            const selected = caseStage === stage.value;
                            return (
                              <li key={stage.value}>
                                <label className="relative flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors hover:bg-muted" style={selected ? { background: ICE, color: NAVY } : {}}>
                                  <input type="radio" name="bd-case-stage" value={stage.value} checked={selected} disabled={busy} onChange={() => setCaseStage(stage.value)} aria-label={`${stage.number} — ${stage.label}`} className="peer sr-only" />
                                  <span className="pointer-events-none absolute inset-0 rounded-lg peer-focus-visible:ring-2 peer-focus-visible:ring-ring" aria-hidden />
                                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                                  <span className="text-xs tabular-nums" style={{ color: SLATE }}>{stage.number}</span>
                                  <span className={`min-w-0 flex-1 ${selected ? "font-semibold" : ""}`}>{stage.label}</span>
                                  {selected && <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />}
                                </label>
                                {index < BD_CASE_WORKFLOW_STAGES.length - 1 && <ArrowDown className="my-0.5 ml-3 h-3 w-3 text-muted-foreground" aria-hidden />}
                              </li>
                            );
                          })}
                        </ol>
                        {caseStage && <button type="button" disabled={busy} onClick={() => setCaseStage("")} className="mt-2 rounded text-xs underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" style={{ color: SLATE }}>Limpar seleção da etapa</button>}
                      </fieldset>
                    </section>
                    <div className="rounded-xl border border-[#c9d0e2] p-4">
                      <p className="text-sm font-semibold">Autorização de uso de imagem <span className="font-normal" style={{ color: SLATE }}>(versão {ctx.term!.version})</span></p>
                      <div className="mt-2 max-h-40 overflow-y-auto whitespace-pre-line pr-2 text-xs leading-relaxed" style={{ color: SLATE }} tabIndex={0} aria-label="Texto do termo de autorização de imagem">
                        {ctx.term!.body}
                      </div>
                      <label className="mt-3 flex items-start gap-2.5 text-sm">
                        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#363E56]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                        <span>Li e autorizo o uso da minha imagem e dos materiais enviados, nos termos acima.</span>
                      </label>
                      <p className="mt-2 text-xs" style={{ color: SLATE }}>Esta autorização é independente do recebimento de comunicações comerciais e pode ser revogada a qualquer momento.</p>
                    </div>
                    {message && <p role="alert" className="text-sm font-medium" style={{ color: ORANGE }}>{message}</p>}
                    <button type="submit" disabled={busy} className="inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-white disabled:opacity-60" style={{ background: NAVY }}>
                      {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                      {busy ? (sending.length ? "Enviando arquivos…" : "Registrando…") : "Enviar participação"}
                    </button>
                  </form>
                )}
              </div>
            </section>
          </>
        )}

        {ctx?.event && (
          <section className="border-t border-[#c9d0e2] py-14" aria-labelledby="bd-agenda">
            <h2 id="bd-agenda" className="font-brand-heading text-2xl font-semibold">Programação no {ctx.event.short_name || ctx.event.name}</h2>
            {ctx.event.sessions.length > 0 ? (
              <ul className="mt-5 grid gap-3 md:grid-cols-2">
                {ctx.event.sessions.slice(0, 8).map((s, i) => (
                  <li key={`${s.date}-${s.start_time}-${i}`} className="rounded-xl bg-white p-4">
                    <p className="text-xs font-semibold tracking-wide" style={{ color: SLATE }}>{fmtDay(s.date)} · {s.start_time}{s.end_time ? ` – ${s.end_time}` : ""}</p>
                    <p className="mt-1 font-medium">{s.title || s.speaker}</p>
                    {s.title && s.speaker && <p className="text-sm" style={{ color: SLATE }}>{s.speaker}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3" style={{ color: SLATE }}>A programação do estande será divulgada na agenda do evento.</p>
            )}
            {ctx.event.slug && (
              <Link to={`/evento/${ctx.event.slug}`} className="mt-6 inline-flex rounded-full border px-6 py-2.5 text-sm font-semibold hover:bg-white" style={{ borderColor: NAVY }}>
                Ver a agenda completa
              </Link>
            )}
          </section>
        )}
      </main>

      <footer style={{ background: NAVY }} className="mt-6 px-5 py-8 text-center text-xs text-white/70">
        <Wordmark size="text-xl" />
        <p className="mt-2">Smart Dent | Fluxo Digital</p>
      </footer>
    </div>
  );
}
