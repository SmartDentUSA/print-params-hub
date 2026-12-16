import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Send, MessageCircle, ChevronLeft, Smile, Users } from "lucide-react";
import { trackAttendanceEvent, trackAttendanceView } from "@/lib/attendanceChannel";
import { currentClickOrigin } from "@/lib/clickOrigin";
import { currentEventTracking } from "@/lib/eventTracking";
import groupBadge from "@/assets/smartdent-group-badge.png.asset.json";
import { resolveAssetUrl } from "@/utils/assetUrl";
import { landingAttendanceMedia, type LandingAttendanceMedia } from "@/lib/landingAttendanceMedia";
import { AttendanceOpeningMedia } from "./AttendanceOpeningMedia";
import { linkLeadToPageSession } from '@/hooks/usePageTracking';

type Question = { field_id: string | null; form_id: string | null; db_column: string | null; label: string; options: string[]; field_type?: string };
type CommercialCampaign = { question: string; options: string[]; group_message: string | null; redirect_ms: number };
type Ctx = { form_id: string | null; campaign: string | null; product: string; origin: string; opening: string; greeting?: string; questions: Question[]; product_summary?: string | null; modules_summary?: string | null; whatsapp_group_url?: string | null; commercial_campaign?: CommercialCampaign | null; commercial_preset?: { label: string; product_catalog_id: string | null; product_name: string | null } | null; item_label?: string | null };
type Msg = { from: "lia" | "user"; text: string; createdAt?: number; question?: Question };
type Seller = { seller_name: string; seller_first_name: string; lead_first_name?: string | null; photo_url: string | null; deal_id: string | null; wa_url: string; hook?: string | null; kind?: "professional"; cta_label?: string; role_label?: string };
type Step = "phone" | "email" | "name" | "interest" | "creating" | "qualify" | "done";
const INTEREST_TYPE = "campaign_interest";
const DEFAULT_GROUP_MESSAGE = "Se quiser tirar dúvidas com experts, assim como trocar experiências com os usuários, acesse o grupo de WhatsApp exclusivo.";
const normOption = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

// Inside the landing dialog the chat runs in an iframe; WhatsApp cannot be framed, so open it at the top level.
function openGroup(url: string) {
  if (window.top === window.self) { window.location.assign(url); return; }
  try { window.top?.location.assign(url); } catch { window.open(url, "_blank", "noopener,noreferrer"); }
}

const IDLE_MS = 3 * 60 * 1000;
const messageDelay = (text: string) => Math.min(6500, 1800 + text.length * 24 + Math.random() * 600);

function sellerInvitation(seller: Seller, leadName?: string) {
  const first = seller.lead_first_name || leadName?.trim().split(/\s+/)[0];
  if (seller.kind === "professional") return `${first ? `${first}, seu` : "Seu"} cadastro foi registrado. Fale direto com ${seller.seller_name} pelo WhatsApp abaixo.`;
  return `${first ? `${first}, seu` : "Seu"} atendimento está com ${seller.seller_name}. Você pode continuar a conversa pelo WhatsApp abaixo.`;
}

async function call(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("lia-capture", { body });
  if (error) throw error;
  return data;
}

export default function LiaCaptureChat({ formId, campaign, product, productId = null, presetInterest = null, simulator = null }: {
  formId: string | null;
  campaign: string | null;
  product: string | null;
  /** Item da landing com produto já escolhido (o servidor valida e devolve `commercial_preset`). */
  productId?: string | null;
  presetInterest?: string | null;
  simulator?: string | null;
}) {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const storeKey = `lia_capture_v2_${formId ?? ""}_${campaign ?? ""}_${product ?? ""}${productId || presetInterest || simulator ? `_${productId ?? ""}_${presetInterest ?? ""}_${simulator ?? ""}` : ""}`;
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [openingMedia, setOpeningMedia] = useState<LandingAttendanceMedia | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [step, setStep] = useState<Step>("phone");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(false);
  const [handoffStage, setHandoffStage] = useState(0);
  const [brainMessage, setBrainMessage] = useState<string | null>(null);
  const [brainReady, setBrainReady] = useState(false);
  const mounted = useRef(true);
  const sending = useRef(false);
  const [data, setData] = useState<{ phone?: string; email?: string; name?: string }>({});
  const [lead, setLead] = useState<{ id: string; token: string } | null>(null);
  const [qIdx, setQIdx] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [seller, setSeller] = useState<Seller | null>(null);
  const [interest, setInterest] = useState<string | null>(null);
  const [groupOpened, setGroupOpened] = useState(false);
  const [redirectIn, setRedirectIn] = useState<number | null>(null);
  const firstNameRef = useRef<string | null>(null);
  // Busca do vendedor roda em intervalo: lê sempre o contexto e a escolha atuais.
  const ctxRef = useRef<Ctx | null>(null);
  const interestRef = useRef<string | null>(null);
  ctxRef.current = ctx;
  interestRef.current = interest;
  // Only announce the seller returned by the authorized endpoint.
  const invitation = useMemo(() => (seller ? sellerInvitation(seller, data.name) : ""), [seller, data.name]);
  const [closed, setClosed] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const lastActivity = useRef(Date.now());
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setOpeningMedia(null);
    if (!formId) return;
    // This is the same public, published landing source used by the page itself.
    void supabase.from("smartops_form_landing_pages")
      .select("status, hero_image_url")
      .eq("form_id", formId)
      .eq("status", "published")
      .maybeSingle()
      .then(({ data, error }) => {
        if (!cancelled && !error) setOpeningMedia(landingAttendanceMedia(data));
      });
    return () => { cancelled = true; };
  }, [formId]);

  const say = async (text: string, question?: Question) => {
    setTyping(true);
    await new Promise((resolve) => setTimeout(resolve, messageDelay(text)));
    if (!mounted.current) return;
    setMsgs((m) => [...m, { from: "lia", text, question, createdAt: Date.now() }]);
    setTyping(false);
  };
  const echo = (text: string) => setMsgs((m) => [...m, { from: "user", text, createdAt: Date.now() }]);

  useEffect(() => {
    let cancelled = false;
    call({ action: "context", form_id: formId, campaign, product, product_catalog_id: productId, preset_interest: presetInterest, simulator: simulator ?? undefined }).then(async (c: Ctx) => {
      if (cancelled) return;
      setCtx(c);
      trackAttendanceView(c.form_id);
      trackAttendanceEvent({ channel: "whatsapp_lia", event_type: "view", form_id: c.form_id, campaign_slug: c.campaign, product_name: c.product, simulator_id: simulator });
      const saved = sessionStorage.getItem(storeKey);
      if (saved) {
        try {
          const s = JSON.parse(saved);
          if (s.lead && s.step === "qualify" && !s.closed) {
            const r = await call({ action: "qualification", lead_id: s.lead.id, token: s.lead.token, form_id: formId, campaign, product: s.interest ?? product });
            if (cancelled) return;
            void linkLeadToPageSession(s.lead.id);
            const questions: Question[] = r.questions;
            setCtx({ ...c, questions, product: s.interest ?? c.product });
            setInterest(s.interest ?? null); setGroupOpened(!!s.groupOpened);
            const messages: Msg[] = s.msgs ?? [];
            const last = messages[messages.length - 1];
            if (last?.from === "lia" && (c.questions.some((q) => q.label === last.text) || questions.some((q) => q.label === last.text))) messages.pop();
            setData(s.data ?? {}); setLead(s.lead); setQIdx(0);
            if (questions.length) {
              setStep("qualify"); setMsgs([...messages, { from: "lia", text: questions[0].label, question: questions[0], createdAt: Date.now() }]);
            } else {
              setStep("done"); setClosed(true); setMsgs([...messages, { from: "lia", text: "Maravilha! Já tenho as informações para seguir com seu atendimento.", createdAt: Date.now() }]);
            }
            return;
          }
          setMsgs(s.msgs ?? []); setStep(s.step ?? "phone"); setData(s.data ?? {}); setLead(s.lead ?? null); setQIdx(s.qIdx ?? 0); setClosed(!!s.closed);
          setInterest(s.interest ?? null); setGroupOpened(!!s.groupOpened); firstNameRef.current = s.firstName ?? null;
          if (s.interest) setCtx({ ...c, product: s.interest });
          return;
        } catch { /* ignore */ }
      }
      setMsgs([{ from: "lia", text: c.greeting || "Olá!", createdAt: Date.now() }]);
      // A apresentação (produto/campanha) vai numa mensagem e a pergunta do telefone na seguinte.
      const phoneAsk = "Qual é o seu telefone de contato?";
      const intro = String(c.opening ?? "").replace(phoneAsk, "").trim();
      if (intro) await say(intro);
      await say(phoneAsk);
      trackAttendanceEvent({ channel: "whatsapp_lia", event_type: "open", form_id: c.form_id, campaign_slug: c.campaign, product_name: c.product, simulator_id: simulator });
    }).catch(() => { if (!cancelled) setMsgs([{ from: "lia", text: "Não consegui iniciar o atendimento agora. Tente novamente em instantes." }]); });
    return () => { cancelled = true; };
  }, [formId, campaign, product, productId, presetInterest, simulator, storeKey]);

  useEffect(() => {
    if (!ctx) return;
    sessionStorage.setItem(storeKey, JSON.stringify({ msgs, step, data, lead, qIdx, closed, interest, groupOpened, firstName: firstNameRef.current }));
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, step, data, lead, qIdx, closed, ctx, storeKey, interest, groupOpened]);

  const finish = async (leadInfo = lead) => {
    if (!leadInfo || closed) return;
    setClosed(true);
    setStep("done");
  };

  // Busca o vendedor designado (lia-assign roda em segundo plano)
  useEffect(() => {
    if (!lead || seller) return;
    let stop = false;
    const tick = async () => {
      try {
        const c = ctxRef.current;
        const s = await call({
          action: "seller", lead_id: lead.id, token: lead.token, form_id: c?.form_id ?? formId ?? undefined, campaign: c?.campaign ?? campaign ?? undefined,
          product: interestRef.current ?? c?.product ?? product ?? undefined, interest: interestRef.current ?? undefined,
          product_catalog_id: productId ?? undefined, preset_interest: presetInterest ?? undefined, simulator: simulator ?? undefined,
        });
        if (!stop && s?.ready) setSeller(s);
      } catch { /* retry */ }
    };
    tick();
    const t = setInterval(tick, 8000);
    return () => { stop = true; clearInterval(t); };
  }, [lead, seller]);

  // Knowledge runs while the existing assignment continues independently.
  useEffect(() => {
    if (!closed || !lead || !ctx) return;
    let cancelled = false;
    const timeout = setTimeout(() => { cancelled = true; setBrainReady(true); }, 20000);
    supabase.functions.invoke("lia-capture", { body: {
      action: "conversation", lead_id: lead.id, token: lead.token,
      form_id: ctx.form_id, campaign: ctx.campaign, product: ctx.product,
    } }).then(({ data: result }) => {
      if (!cancelled && typeof result?.message === "string") setBrainMessage(result.message);
    }).catch(() => { /* Knowledge failure must not block handoff. */ }).finally(() => {
      clearTimeout(timeout);
      if (!cancelled) setBrainReady(true);
    });
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [closed, lead?.id]);

  // Inatividade na qualificação com vendedor já designado → encerra
  useEffect(() => {
    if (!lead || closed) return;
    const t = setInterval(() => {
      if (seller && Date.now() - lastActivity.current > IDLE_MS) finish();
    }, 15000);
    return () => clearInterval(t);
  });

  useEffect(() => {
    if (!closed) return;
    let cancelled = false;
    const sequence = async () => {
      await new Promise((resolve) => setTimeout(resolve, messageDelay(ctx?.product_summary || "")));
      if (cancelled) return;
      setHandoffStage(1);
      await new Promise((resolve) => setTimeout(resolve, messageDelay(ctx?.modules_summary || "")));
      if (!cancelled) setHandoffStage(2);
    };
    void sequence();
    return () => { cancelled = true; };
  }, [closed, ctx?.product_summary, ctx?.modules_summary]);

  useEffect(() => {
    if (!closed || !brainReady || handoffStage !== 2) return;
    const timer = setTimeout(() => setHandoffStage(3), brainMessage ? messageDelay(brainMessage) : 0);
    return () => clearTimeout(timer);
  }, [closed, brainReady, brainMessage, handoffStage]);

  useEffect(() => {
    if (!closed || !seller || handoffStage !== 3) return;
    const timer = setTimeout(() => setHandoffStage(4), messageDelay(invitation));
    return () => clearTimeout(timer);
  }, [closed, seller, handoffStage]);

  useEffect(() => {
    if (!closed || !seller || handoffStage !== 4 || !ctx?.whatsapp_group_url) return;
    const timer = setTimeout(() => setHandoffStage(5), 1000);
    return () => clearTimeout(timer);
  }, [closed, seller, handoffStage, ctx?.whatsapp_group_url]);

  // Campanha comercial: depois de mostrar vendedor e grupo, abre o grupo da campanha sozinho.
  const groupUrl = ctx?.whatsapp_group_url ?? null;
  const autoRedirectMs = ctx?.commercial_campaign?.redirect_ms ?? 0;
  useEffect(() => {
    if (!closed || !seller || handoffStage < 5 || !groupUrl || !autoRedirectMs || groupOpened) return;
    const startedAt = Date.now();
    setRedirectIn(Math.ceil(autoRedirectMs / 1000));
    const tick = setInterval(() => setRedirectIn(Math.max(0, Math.ceil((autoRedirectMs - (Date.now() - startedAt)) / 1000))), 250);
    const timer = setTimeout(() => {
      clearInterval(tick);
      setRedirectIn(null);
      setGroupOpened(true);
      openGroup(groupUrl);
    }, autoRedirectMs);
    return () => { clearInterval(tick); clearTimeout(timer); };
  }, [closed, seller, handoffStage, groupUrl, autoRedirectMs, groupOpened]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [handoffStage, redirectIn]);

  useEffect(() => {
    if (!busy && !closed) inputRef.current?.focus();
  }, [busy, closed, step, ctx]);

  const interestQuestion = (c: Ctx): Question | null => c.commercial_campaign?.options.length
    ? { field_id: null, form_id: null, db_column: null, label: c.commercial_campaign.question, options: c.commercial_campaign.options, field_type: INTEREST_TYPE }
    : null;

  // Campanha comercial pergunta o interesse antes de registrar, para o CRM já receber o produto.
  const proceed = async (identity: typeof data, firstName?: string | null) => {
    if (!ctx) return;
    const iq = interestQuestion(ctx);
    // Produto já escolhido no item da landing: registra direto, sem perguntar de novo.
    if (iq && !interest && ctx.commercial_preset?.label) {
      setInterest(ctx.commercial_preset.label);
      await register(identity, firstName, ctx.commercial_preset.label);
      return;
    }
    if (iq && !interest) {
      firstNameRef.current = firstName ?? null;
      if (firstName) await say(`Maravilha, ${firstName}!`);
      setStep("interest");
      await say(iq.label, iq);
      return;
    }
    await register(identity, firstName);
  };

  const register = async (identity: typeof data, firstName?: string | null, chosen?: string, greet = true) => {
    if (!ctx) return;
    const r = await call({
      action: "create", form_id: ctx.form_id, campaign: ctx.campaign, product: chosen ?? ctx.product, interest: chosen,
      product_catalog_id: chosen && chosen === ctx.commercial_preset?.label ? ctx.commercial_preset.product_catalog_id : undefined,
      simulator: simulator ?? undefined,
      name: identity.name, email: identity.email, phone: identity.phone,
      session_id: sessionStorage.getItem("dra_lia_session"),
      utm_source: params.get("utm_source"), utm_medium: params.get("utm_medium"), utm_campaign: params.get("utm_campaign"),
      utm_term: currentClickOrigin() ?? params.get("utm_term"),
      utm_content: currentEventTracking().utm_content, tracked_link_code: currentEventTracking().tracked_link_code,
    });
    setLead({ id: r.lead_id, token: r.token });
    await linkLeadToPageSession(r.lead_id);
    if (firstName) setData({ ...identity, name: firstName });
    // Campanha comercial: confirma o item escolhido (card da landing, produto ou categoria).
    const item = typeof r.item_label === "string" && r.item_label.trim() ? r.item_label.trim() : null;
    const registered = item ? ` Já registrei seu interesse em ${item}.` : "";
    if (greet) await say(`${firstName ? `Maravilha, ${firstName}!` : "Maravilha!"}${registered}`);
    else await say(item ? `Perfeito!${registered}` : "Perfeito! Já registrei seu interesse.");
    const questions: Question[] = r.questions;
    setCtx({ ...ctx, questions, ...(chosen ? { product: chosen } : {}) });
    setQIdx(0);
    if (questions.length) {
      setStep("qualify"); await say(questions[0].label, questions[0]);
    } else {
      await say("Já tenho as informações para seguir com seu atendimento.");
      await finish({ id: r.lead_id, token: r.token });
    }
  };

  const submit = async (raw: string | string[]) => {
    const text = Array.isArray(raw) ? raw.join(", ") : raw.trim();
    if (!text || busy || typing || sending.current || !ctx || closed) return;
    sending.current = true;
    lastActivity.current = Date.now();
    setInput("");
    echo(text);
    setBusy(true);
    try {
      if (step === "phone") {
        const digits = text.replace(/\D/g, "");
        if (digits.length < 10) { await say("Esse número parece incompleto. Pode enviar com DDD? Ex.: 16 99999-9999"); return; }
        // Mantém o "+" digitado: o código do país explícito vale; sem ele, o servidor usa o país do evento.
        const phone = text.trim().startsWith("+") ? `+${digits}` : digits;
        const r = await call({ action: "lookup", phone, form_id: ctx.form_id });
        const identity = { ...data, phone };
        setData(identity);
        if (r?.found && r.has_email && r.has_name) await proceed(identity, r.first_name);
        else {
          setStep("email");
          if (r?.ambiguous) {
            const hints = Array.isArray(r.email_hints) ? r.email_hints.filter((hint: unknown): hint is string => typeof hint === "string") : [];
            await say(`${r.first_name ? `${r.first_name}, identifiquei` : "Identifiquei"} ${r.match_count ?? "vários"} cadastros com esse telefone.${hints.length ? `\n\n${hints.join("\n")}\n\nQual destes e-mails é o correto? Me escreva o e-mail completo para confirmar.` : " Qual é o seu e-mail para eu confirmar o cadastro correto?"}`);
          } else {
            if (r?.first_name) await say(`Maravilha, ${r.first_name}!`);
            await say("Me passa seu melhor e-mail para eu continuar por aqui?");
          }
        }
      } else if (step === "email") {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) { await say("Esse e-mail não parece válido. Pode conferir?"); return; }
        const identity = { ...data, email: text.toLowerCase() };
        const r = await call({ action: "lookup", phone: identity.phone, email: identity.email, form_id: ctx.form_id });
        setData(identity);
        if (r?.found && r.has_name) await proceed(identity, r.first_name);
        else { setStep("name"); await say("E como você se chama?"); }
      } else if (step === "name") {
        if (text.length < 2) { await say("Pode me dizer seu nome?"); return; }
        const full = { ...data, name: text };
        setData(full);
        await proceed(full, text.split(" ")[0]);
      } else if (step === "interest") {
        const iq = interestQuestion(ctx);
        const option = iq?.options.find((o) => normOption(o) === normOption(text));
        if (!iq || !option) { if (iq) await say(`Escolha uma das opções abaixo, por favor.\n\n${iq.label}`, iq); return; }
        setInterest(option);
        setStep("creating");
        const first = firstNameRef.current;
        await register(data, first, option, false);
      } else if (step === "qualify" && lead) {
        const q = ctx.questions[qIdx];
        if (!q) return;
        const r = await call({ action: "answer", lead_id: lead.id, token: lead.token, db_column: q.db_column, field_id: q.field_id, form_id: q.form_id, form_id_context: ctx.form_id, campaign: ctx.campaign, product: ctx.product, value: Array.isArray(raw) ? raw : text });
        setSelected([]);
        const questions: Question[] = r.questions;
        setCtx({ ...ctx, questions });
        setQIdx(0);
        if (questions.length) await say(questions[0].label, questions[0]); else await finish();
      }
    } catch {
      await say("Tive um problema para registrar. Pode tentar de novo?");
      if (step === "creating") setStep("name");
      if (step === "interest" && ctx) {
        setInterest(null); setStep("interest");
        const iq = interestQuestion(ctx);
        if (iq) await say(iq.label, iq);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const q = step === "qualify" ? ctx?.questions[qIdx] : undefined;
  const showSeller = seller && closed && handoffStage >= 4;
  const waiting = busy || typing;

  return (
    <div className="lia-whatsapp lia-capture-light flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground">
      <header className="lia-header flex shrink-0 items-center gap-2 px-2 py-2">
        <Button variant="ghost" size="icon" className="lia-icon-button h-8 w-7 shrink-0 text-accent" aria-label="Voltar" title="Voltar" onClick={() => window.history.back()}>
          <ChevronLeft className="h-6 w-6" />
        </Button>
        <img src="/favicon-192x192.png" alt="Smart Dent" className="h-10 w-10 shrink-0 rounded-full bg-card object-cover" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">Atendimento</p>
          <p className="lia-header-subtitle truncate text-xs">{waiting ? "digitando…" : "Smart Dent | Fluxo Digital"}</p>
        </div>
      </header>
      <div className="lia-conversation min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6" role="log" aria-label="Conversa de atendimento" aria-live="polite">
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
        <div className="mb-3 self-center rounded-md bg-card px-3 py-1 text-[11px] text-muted-foreground">Hoje</div>
        {(() => { const mediaIdx = msgs.findIndex((x) => x.from === "lia" && x.text.includes("?")); return msgs.map((m, i) => (
          <div key={i} className={`flex ${m.from === "user" ? "justify-end" : "justify-start"}`}>
            {(() => { const opts = m.from === "lia" ? (m.question || (i === msgs.length - 1 && q?.label === m.text ? q : null))?.options : undefined; const hasOptions = !!opts?.length; return (
            <div className={`lia-bubble rounded-lg px-3 pb-1 pt-2 text-[15px] leading-5 ${hasOptions || (i === mediaIdx && ctx && openingMedia) ? "w-[85%] sm:w-[70%] sm:max-w-md" : "max-w-[88%] sm:max-w-[78%]"} ${m.from === "user" ? "lia-bubble-out rounded-tr-none bg-primary text-primary-foreground" : "lia-bubble-in rounded-tl-none bg-muted text-foreground"}`}>
              {i === mediaIdx && m.from === "lia" && ctx && openingMedia && <AttendanceOpeningMedia key={openingMedia.url} media={openingMedia} formId={ctx.form_id} />}
              <p className="whitespace-pre-wrap break-words">{m.text}</p>
              {hasOptions && (m.question?.field_type === INTEREST_TYPE ? (
              <div className="mt-3 grid grid-cols-3 gap-1.5" role="group" aria-label="Opções da promoção">
                {m.question.options.map((option) => (
                  <Button key={option} variant="outline" className="lia-interest-option h-auto min-h-12 whitespace-normal break-words px-1.5 py-2 text-center text-xs font-semibold leading-4" disabled={waiting || closed || i !== msgs.length - 1} onClick={() => submit(option)}>{option.trim()}</Button>
                ))}
              </div>
              ) : <div className="lia-replies mt-3 flex flex-col" role="group" aria-label="Opções de resposta">
              {(m.question || q)?.options.map((option) => (
                <Button key={option} variant="ghost" className="lia-reply h-auto min-h-11 w-full whitespace-normal rounded-none px-3 py-3 text-center text-sm font-medium leading-5" disabled={waiting || closed || i !== msgs.length - 1} aria-pressed={m.question?.field_type === "checkbox" ? selected.includes(option) : undefined} onClick={() => {
                  if (m.question?.field_type === "checkbox") setSelected((items) => items.includes(option) ? items.filter((item) => item !== option) : [...items, option]);
                  else submit(option);
                }}>{m.question?.field_type === "checkbox" && selected.includes(option) ? "✓ " : ""}{option.trim()}</Button>
              ))}
              {m.question?.field_type === "checkbox" && i === msgs.length - 1 && !closed && <Button variant="ghost" className="lia-reply min-h-11 w-full rounded-none" disabled={waiting || !selected.length} onClick={() => submit(selected)}>Confirmar</Button>}
              </div>)}
              {m.createdAt && <time dateTime={new Date(m.createdAt).toISOString()} className="ml-4 mt-1 flex items-center justify-end gap-1 text-[10px] leading-3 text-muted-foreground">
                {new Date(m.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
              </time>}
            </div>
            );})()}
          </div>
        )); })()}
        {closed && handoffStage >= 1 && ctx?.product_summary && (
          <div className="flex justify-start">
            <div className="lia-bubble lia-bubble-in max-w-[88%] whitespace-pre-wrap break-words rounded-lg rounded-tl-none bg-muted px-3 py-2 text-[15px] leading-5 text-foreground sm:max-w-[78%]">{ctx.product_summary}</div>
          </div>
        )}
        {closed && handoffStage >= 2 && ctx?.modules_summary && (
          <div className="flex justify-start">
            <div className="lia-bubble lia-bubble-in max-w-[88%] whitespace-pre-wrap break-words rounded-lg rounded-tl-none bg-muted px-3 py-2 text-[15px] leading-5 text-foreground sm:max-w-[78%]">{ctx.modules_summary}</div>
          </div>
        )}
        {closed && handoffStage >= 3 && brainMessage && (
          <div className="flex justify-start">
            <div className="lia-bubble lia-bubble-in max-w-[88%] whitespace-pre-wrap break-words rounded-lg rounded-tl-none bg-muted px-3 py-2 text-[15px] leading-5 text-foreground sm:max-w-[78%]">{brainMessage}</div>
          </div>
        )}
        {showSeller && (
          <div className="flex justify-start">
            <div className="lia-bubble lia-bubble-in max-w-[88%] rounded-lg rounded-tl-none bg-muted px-3 py-2 text-[15px] leading-5 text-foreground sm:max-w-[78%]">
              {invitation}
            </div>
          </div>
        )}
        {(waiting || (closed && !showSeller)) && (
          <div className="flex justify-start" role="status" aria-label={closed && handoffStage >= 2 && !seller ? "Localizando seu especialista" : "Digitando"}>
            <div className="lia-bubble lia-bubble-in lia-typing rounded-lg rounded-tl-none bg-muted px-3">
              <span className="lia-typing-dot" /><span className="lia-typing-dot" /><span className="lia-typing-dot" />
            </div>
          </div>
        )}
        {showSeller && (
          <div className="mt-3 flex max-w-sm flex-col items-center gap-3 rounded-lg border border-border bg-card p-4 text-center">
            {seller.photo_url ? (
              <img src={seller.photo_url} alt={seller.seller_name} className="h-20 w-20 rounded-full object-cover" />
            ) : (
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary text-2xl font-bold text-primary-foreground">
                {seller.seller_name.split(" ").map((p) => p[0]).slice(0, 2).join("")}
              </div>
            )}
            <div>
              <p className="font-semibold text-foreground">{seller.seller_name}</p>
              <p className="text-xs text-muted-foreground">{seller.role_label || "Especialista de produto"}{seller.deal_id ? ` · Atendimento nº ${seller.deal_id}` : ""}</p>
            </div>
            <Button asChild variant="secondary" className="lia-send w-full">
              <a href={seller.wa_url} target="_blank" rel="noopener noreferrer"><MessageCircle className="mr-2 h-4 w-4" /> {seller.cta_label || "Me chame agora no WhatsApp"}</a>
            </Button>
          </div>
        )}
        {showSeller && handoffStage >= 5 && ctx?.whatsapp_group_url && (
          <div className="mt-3 flex max-w-sm flex-col items-center gap-3 rounded-lg border border-border bg-card p-4 text-center">
            <img src={resolveAssetUrl(groupBadge.url)} alt="Selo Smart Dent" width={80} height={80} className="h-20 w-20 rounded-full object-contain bg-background" />
            <div>
              <p className="font-semibold text-foreground">Grupo exclusivo Smart Dent</p>
              <p className="text-xs text-muted-foreground">Convite para conversa de grupo</p>
            </div>
            <p className="whitespace-pre-wrap text-sm leading-5 text-muted-foreground">{ctx.commercial_campaign?.group_message || DEFAULT_GROUP_MESSAGE}</p>
            <Button asChild variant="secondary" className="lia-send w-full">
              <a href={ctx.whatsapp_group_url} target="_blank" rel="noopener noreferrer" aria-label="Entrar no grupo exclusivo no WhatsApp">
                <Users className="mr-2 h-4 w-4" aria-hidden="true" /> Entrar no grupo
              </a>
            </Button>
            {redirectIn !== null && <p className="text-xs text-muted-foreground" role="status">Abrindo o grupo da campanha em {redirectIn}s…</p>}
          </div>
        )}
        <div ref={endRef} />
        </div>
      </div>
      {!closed && (
        <div className="lia-composer shrink-0">
          <div className="mx-auto max-w-3xl">
             {emojiOpen && <div className="mb-2 flex flex-wrap gap-1 rounded-lg bg-secondary p-2" aria-label="Emojis">
               {["😊", "👍", "👋", "🙏", "✅", "🦷"].map((emoji) => <Button key={emoji} variant="ghost" size="icon" aria-label={`Inserir ${emoji}`} onClick={() => { setInput((v) => v + emoji); setEmojiOpen(false); inputRef.current?.focus(); }}>{emoji}</Button>)}
             </div>}
             <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); setEmojiOpen(false); submit(input); }}>
               <div className="lia-input-shell flex min-w-0 flex-1 items-center pl-1">
               <Button type="button" variant="ghost" size="icon" className="lia-icon-button shrink-0 rounded-full text-muted-foreground" aria-label="Emojis" title="Emojis" onClick={() => setEmojiOpen((v) => !v)}><Smile className="h-5 w-5" /></Button>
               <Input ref={inputRef} aria-label="Mensagem" className="lia-message-input min-w-0 rounded-full border-0 shadow-none focus-visible:ring-0" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Mensagem" disabled={waiting || step === "creating" || !ctx}
                enterKeyHint="send" autoComplete={step === "phone" ? "tel" : step === "email" ? "email" : "name"} inputMode={step === "phone" ? "tel" : step === "email" ? "email" : "text"} />
               </div>
               <Button type="submit" variant="secondary" className="lia-send lia-send-circle shrink-0 rounded-full" size="icon" aria-label="Enviar mensagem" title="Enviar mensagem" disabled={waiting || !ctx || !input.trim()}><Send className="h-5 w-5" /></Button>
            </form>
           </div>
        </div>
      )}
    </div>
  );
}
