import { useState, useEffect, useRef, useMemo } from "react";
import { trackAttendanceEvent, buildLiaUrl } from "@/lib/attendanceChannel";
import { WhatsAppGlyph } from "@/components/lp/PremiumLandingTemplate";
import { useParams, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle, Instagram, Youtube, Facebook, Linkedin, Twitter } from "lucide-react";
import { PhoneInputWithDDI } from "@/components/PhoneInputWithDDI";
import { useCompanyData } from "@/hooks/useCompanyData";
import { Slider } from "@/components/ui/slider";
import { isFieldVisible } from "@/lib/formConditions";
import { linkLeadToPageSession } from "@/hooks/usePageTracking";
import { useCatalogCategoryTree, catKey } from "@/hooks/useCatalogCategoryTree";
import { DistributorEventRegistration } from "@/components/smartops/DistributorEventRegistration";
import { emptyDistributorForm } from "@/components/smartops/DistributorForm";
import { distributorEventAnswers } from "@/lib/distributorEventForm";
import { currentEventTracking } from "@/lib/eventTracking";
import { distributorLanguage, distributorText } from "@/lib/distributorI18n";
import { LocationField } from "@/components/forms/LocationField";
import { formatLocation, isLocationAnswer, locationColumns } from "@/lib/locationAnswer";
import { KOL_EXPANSION_PARTICIPATION_FIELD, kolExpansionInterest, kolExpansionThanks, kolExpansionWhatsappUrl } from "@/lib/kolExpansion";

interface FormField {
  id: string;
  label: string;
  field_type: string;
  db_column: string | null;
  custom_field_name: string | null;
  options: any;
  required: boolean;
  placeholder: string | null;
  order_index: number;
  workflow_cell_target: string | null;
  conditions?: any;
  help_text?: string | null;
}

interface FormData {
  id: string;
  product_catalog_id: string | null;
  name: string;
  slug: string;
  form_purpose: string;
  theme_color: string | null;
  success_message: string | null;
  success_redirect_url: string | null;
  title: string | null;
  subtitle: string | null;
  description: string | null;
  hero_image_url: string | null;
  hero_image_alt: string | null;
  media_type: string | null;
  video_thumbnail_url: string | null;
  video_embed_url: string | null;
  seo_title?: string | null;
  seo_description?: string | null;
  seo_keywords?: string | null;
  workflow_stage_target: string | null;
  brand_color_h: number | null;
  brand_color_s: number | null;
  brand_color_l: number | null;
  badge_text: string | null;
  cta_text: string | null;
  trust_text: string | null;
  display_mode?: string | null;
  show_progress?: boolean | null;
  event_product_buttons?: EventProductButton[] | null;
}

interface EventProductButton {
  label: string;
  product_catalog_id: string;
  product_name: string;
}

interface CaptureButtonOpt {
  label: string;
  workflow_stage_target: string | null;
  product_catalog_id: string | null;
  product_name: string | null;
}

interface SubmittedScreenProps {
  form: FormData;
  company: any;
  redirectUrl: string | null;
  isEmbed?: boolean;
  submitterName?: string | null;
}

function SubmittedScreen({ form, company, redirectUrl, isEmbed = false, submitterName = null }: SubmittedScreenProps) {
  const isKolExpansion = form.form_purpose === "kol_expansao";
  const [autoRedirectFailed, setAutoRedirectFailed] = useState(false);
  const isWhatsApp = redirectUrl?.includes("whatsapp.com") || redirectUrl?.startsWith("whatsapp://");
  const inIframe = typeof window !== "undefined" && window.self !== window.top;

  useEffect(() => {
    if (!redirectUrl) return;
    const t1 = setTimeout(() => {
      try {
        if (inIframe && window.top) {
          window.top.location.href = redirectUrl;
          return;
        }
      } catch {
        // cross-origin top — fallback below
      }
      window.location.href = redirectUrl;
    }, 800);
    const t2 = setTimeout(() => {
      setAutoRedirectFailed(true);
    }, 2500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [redirectUrl, inIframe]);

  return (
    <div className={`${isEmbed ? "min-h-0" : "min-h-screen bg-gradient-surface"} flex items-center justify-center text-foreground`}>
      <div className={`${isEmbed ? "p-0 shadow-none border-0 bg-transparent" : "p-8 bg-card rounded-2xl shadow-medium border border-border"} text-center space-y-6 max-w-md w-full`}>
        <CheckCircle className="w-16 h-16 mx-auto" style={{ color: `hsl(var(--brand-h, 215), var(--brand-s, 78%), var(--brand-l, 54%))` }} />
        <div className="space-y-2">
          <p className="text-lg font-medium">{isKolExpansion ? kolExpansionThanks(submitterName) : (form.success_message || "Obrigado!")}</p>
          {isWhatsApp && <p className="text-sm text-muted-foreground">Você será direcionado para o grupo do WhatsApp em instantes.</p>}
        </div>

        {isKolExpansion && (
          <Button
            asChild
            className="w-full h-12 text-base text-primary-foreground"
            style={{ backgroundColor: `hsl(var(--brand-h, 215), var(--brand-s, 78%), var(--brand-l, 54%))` }}
          >
            <a href={kolExpansionWhatsappUrl(submitterName)} target="_blank" rel="noopener noreferrer">
              Falar com o Danilo no WhatsApp
            </a>
          </Button>
        )}

        {redirectUrl && (
          <Button
            asChild
            className="w-full h-12 text-base text-primary-foreground"
            style={{ backgroundColor: `hsl(var(--brand-h, 215), var(--brand-s, 78%), var(--brand-l, 54%))` }}
          >
            <a
              href={redirectUrl}
              target={inIframe ? "_top" : isWhatsApp ? undefined : "_blank"}
              rel="noopener noreferrer"
            >
              {isWhatsApp ? "Entrar no grupo de WhatsApp" : "Continuar"}
            </a>
          </Button>
        )}

        {autoRedirectFailed && isWhatsApp && (
          <p className="text-sm text-muted-foreground">
            Se não abrir automaticamente, clique no botão acima.
          </p>
        )}

        {!isEmbed && company?.logo_url && (
          <img src={company.logo_url} alt={company.name || "Smart Dent"} className="h-8 mx-auto opacity-80" />
        )}
      </div>
    </div>
  );
}

export default function PublicFormPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const { data: company } = useCompanyData();
  const [form, setForm] = useState<FormData | null>(null);
  const [fields, setFields] = useState<FormField[]>([]);
  const [values, setValues] = useState<Record<string, any>>({});
  const [distributorValue, setDistributorValue] = useState(emptyDistributorForm);
  const [submitted, setSubmitted] = useState(false);
  const [submitterName, setSubmitterName] = useState<string | null>(null);
  const [redirectUrl, setRedirectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Simple inline toast
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [currentStep, setCurrentStep] = useState(0);
  // Feiras e eventos — consultor no estande + categorias habilitadas
  const [eventConsultants, setEventConsultants] = useState<{ id: string; nome_completo: string }[]>([]);
  const [consultantId, setConsultantId] = useState<string>("");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedEventProduct, setSelectedEventProduct] = useState<EventProductButton | null>(null);
  const [selectedCaptureButton, setSelectedCaptureButton] = useState<CaptureButtonOpt | null>(null);
  const [eventCombos, setEventCombos] = useState<
    { title: string; description: string | null; imageUrl: string | null; mainProduct: string | null }[]
  >([]);
  // Formulários de indicação KOL: cupons ativos do profissional
  const [kolCoupons, setKolCoupons] = useState<{ professional_name: string; coupons: any[] } | null>(null);
  // Embed mode (usado pela landing page): renderiza somente o formulário,
  // sem coluna de mídia/texto e sem fundo de página.
  const isEmbed = searchParams.get("embed") === "1";
  const displayOverride = searchParams.get("display");
  const effectiveDisplayMode = displayOverride || form?.display_mode || "list";
  const isStepMode = effectiveDisplayMode === "step";
  const isFirstThreeMode = effectiveDisplayMode === "first_three";
  const embedRootRef = useRef<HTMLDivElement | null>(null);
  // No modo "3 primeiras perguntas" o formulário MOSTRA 3 campos primeiro,
  // mas continua coletando todas as perguntas de qualificação em etapas.
  // Depois da primeira tela, troca o bloco atual por +2 perguntas por vez
  // (sem manter as perguntas já preenchidas visíveis abaixo).
  const FIRST_BATCH = 3;
  const NEXT_BATCH = 2;
  const [qualificationBatchStart, setQualificationBatchStart] = useState(0);

  // Filter fields by conditional logic against current answers
  const allRenderableFields = fields.filter((f) => isFieldVisible(f, values));
  const currentBatchSize = qualificationBatchStart === 0 ? FIRST_BATCH : NEXT_BATCH;
  const qualificationBatchEnd = qualificationBatchStart + currentBatchSize;
  const currentQualificationFields = allRenderableFields.slice(
    qualificationBatchStart,
    qualificationBatchEnd,
  );
  const renderableFields = allRenderableFields;
  const hasHiddenQualificationFields = isFirstThreeMode && qualificationBatchEnd < allRenderableFields.length;
  const totalSteps = renderableFields.length;
  const safeStep = Math.min(currentStep, Math.max(0, totalSteps - 1));
  const visibleFields = isStepMode
    ? (renderableFields[safeStep] ? [renderableFields[safeStep]] : [])
    : isFirstThreeMode
      ? currentQualificationFields
      : renderableFields;
  const isLastStep = !isStepMode || safeStep >= totalSteps - 1;

  // Em modo embed, informa a altura real ao container (landing page) para evitar corte.
  // A medição precisa rodar depois do loading e a cada troca de batch (+2 perguntas),
  // porque o ref não existe no primeiro render e o iframe não cresce sozinho.
  useEffect(() => {
    if (!isEmbed) return;
    const el = embedRootRef.current;
    if (!el) return;

    let frame = 0;
    const postHeight = () => {
      // Mede apenas o conteúdo do formulário. Usar body/documentElement causa
      // loop de crescimento no mobile (o body acompanha a altura do iframe).
      const height = Math.ceil(Math.max(
        el.scrollHeight,
        el.getBoundingClientRect().height,
      ));
      window.parent?.postMessage(
        { type: "smartops-form-height", height, slug },
        "*",
      );
    };
    const schedulePost = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        postHeight();
        requestAnimationFrame(postHeight);
      });
    };

    schedulePost();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedulePost) : null;
    observer?.observe(el);
    const timers = [80, 180, 360, 720].map((delay) => window.setTimeout(postHeight, delay));
    window.addEventListener("load", schedulePost);

    return () => {
      cancelAnimationFrame(frame);
      timers.forEach((timer) => window.clearTimeout(timer));
      observer?.disconnect();
      window.removeEventListener("load", schedulePost);
    };
  }, [isEmbed, slug, loading, submitted, qualificationBatchStart, visibleFields.length, inlineError, submitting]);

  const validateField = (field: FormField): string | null => {
    const val = values[field.id];
    const empty = val === undefined || val === null || val === "" ||
      (Array.isArray(val) && val.length === 0) ||
      (field.field_type === "location" && !formatLocation(isLocationAnswer(val) ? val : null));
    if (field.required && empty) return `Campo "${field.label}" é obrigatório.`;
    if (!empty && field.field_type === "email" && !/^\S+@\S+\.\S+$/.test(String(val))) {
      return "Informe um e-mail válido.";
    }
    if (!empty && field.field_type === "phone" && String(val).replace(/\D/g, "").length < 10) {
      return "Informe um telefone válido.";
    }
    return null;
  };

  const goNext = () => {
    const f = renderableFields[safeStep];
    if (f) {
      const err = validateField(f);
      if (err) { setInlineError(err); return; }
    }
    setInlineError(null);
    setCurrentStep((s) => Math.min(s + 1, totalSteps - 1));
  };
  const goBack = () => {
    setInlineError(null);
    setCurrentStep((s) => Math.max(0, s - 1));
  };

  useEffect(() => {
    const load = async () => {
      if (!slug) return;
      const { data: directForm } = await supabase
        .from("smartops_forms" as any)
        .select("*")
        .eq("slug", slug)
        .single();

      let formData: any = directForm;
      if (!formData) {
        const { data: alias } = await supabase.from("smartops_form_slug_aliases")
          .select("form_id").eq("slug", slug).maybeSingle();
        if (alias) {
          const { data: aliasedForm } = await supabase.from("smartops_forms")
            .select("*").eq("id", alias.form_id).eq("active", true).maybeSingle();
          formData = aliasedForm;
          if (aliasedForm) window.history.replaceState(null, "", `/f/${aliasedForm.slug}${window.location.search}${window.location.hash}`);
        }
      }

      if (!formData) {
        setError("Formulário não encontrado.");
        setLoading(false);
        return;
      }
      if (!(formData as any).active) {
        setError("Formulário temporariamente indisponível.");
        setLoading(false);
        return;
      }
      setForm(formData as any);

      // Formulário de indicação de profissional: busca cupons ativos do KOL
      if (/indica/i.test((formData as any).name ?? "")) {
        (supabase as any)
          .rpc("fn_kol_form_coupons", { _form_id: (formData as any).id })
          .then(({ data }: any) => {
            if (data && Array.isArray(data.coupons) && data.coupons.length > 0) setKolCoupons(data);
          });
      }

      const { data: fieldsData } = await supabase
        .from("smartops_form_fields" as any)
        .select("*")
        .eq("form_id", (formData as any).id)
        .order("order_index");

      if (fieldsData) setFields(fieldsData as any);
      setLoading(false);
    };
    load();
  }, [slug]);

  const isEventForm = form?.form_purpose === "feira_evento";
  const eventCategories: string[] = Array.isArray((form as any)?.event_categories)
    ? ((form as any).event_categories as string[])
    : [];

  const { data: catalogTree = [] } = useCatalogCategoryTree();

  /** Categorias habilitadas expandidas em subcategorias do catálogo. */
  const eventCategoryGroups = useMemo(() => {
    // Quando o evento tem tabela promocional, os combos substituem as categorias
    if (!isEventForm || eventCategories.length === 0 || eventCombos.length > 0) return [];
    const enabled = new Set(eventCategories);
    const groups: { category: string; options: { key: string; label: string }[] }[] = [];
    for (const node of catalogTree) {
      const parentOn = enabled.has(node.category);
      const subs = node.subcategories.filter(
        (s) => parentOn || enabled.has(catKey(node.category, s.label)),
      );
      if (subs.length > 0) {
        groups.push({
          category: node.category,
          options: subs.map((s) => ({ key: catKey(node.category, s.label), label: s.label })),
        });
      } else if (parentOn) {
        groups.push({
          category: node.category,
          options: [{ key: node.category, label: node.category }],
        });
      }
    }
    // Categorias habilitadas que não existem mais no catálogo
    const covered = new Set(groups.flatMap((g) => g.options.map((o) => o.key)).concat(groups.map((g) => g.category)));
    const orphans = eventCategories.filter((c) => !covered.has(c));
    if (orphans.length > 0) {
      groups.push({
        category: "Outros",
        options: orphans.map((c) => ({ key: c, label: c.includes(" > ") ? c.split(" > ")[1] : c })),
      });
    }
    return groups;
  }, [isEventForm, eventCategories.join("|"), catalogTree, eventCombos.length]);

  // Consultores habilitados para o evento
  useEffect(() => {
    const formId = (form as any)?.id as string | undefined;
    if (!isEventForm || !formId) {
      setEventConsultants([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error } = await (supabase as any).rpc("fn_public_event_consultants", {
        p_form_id: formId,
      });
      if (cancelled) return;
      if (error) {
        console.warn("[form] consultores do evento", error.message);
        setEventConsultants([]);
        return;
      }
      setEventConsultants((data ?? []) as { id: string; nome_completo: string }[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [isEventForm, form?.id]);

  // Combos da tabela promocional associada ao evento
  useEffect(() => {
    const eventId = (form as any)?.event_id as string | undefined;
    if (!isEventForm || !eventId) {
      setEventCombos([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error } = await (supabase as any).rpc("fn_public_event_combos", {
        p_event_id: eventId,
      });
      if (cancelled) return;
      if (error) {
        setEventCombos([]);
        return;
      }
      setEventCombos(
        (data ?? []).map((r: any) => ({
          title: r.section_title,
          description: r.section_description,
          imageUrl: r.section_image_url ?? null,
          mainProduct: r.main_product_name ?? null,
        })),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [isEventForm, form?.id, (form as any)?.event_id]);

  // SEO meta tags (title, description, canonical, og/twitter)
  useEffect(() => {
    if (!form) return;
    const url = `${window.location.origin}${window.location.pathname}`;
    const seoTitle = form.seo_title || `${form.title || form.name} | Smart Dent`;
    const seoDesc =
      form.seo_description ||
      form.subtitle ||
      (form.description || "").replace(/\s+/g, " ").slice(0, 155);
    const created: HTMLElement[] = [];

    const upsertMeta = (attr: "name" | "property", key: string, content?: string | null) => {
      if (!content) return;
      let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute(attr, key);
        document.head.appendChild(el);
        created.push(el);
      }
      el.setAttribute("content", content);
    };

    document.title = seoTitle;
    upsertMeta("name", "description", seoDesc);
    upsertMeta("name", "keywords", form.seo_keywords);
    upsertMeta("property", "og:title", seoTitle);
    upsertMeta("property", "og:description", seoDesc);
    upsertMeta("property", "og:type", "website");
    upsertMeta("property", "og:url", url);
    upsertMeta("property", "og:image", form.hero_image_url);
    upsertMeta("name", "twitter:card", "summary_large_image");

    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.rel = "canonical";
      document.head.appendChild(canonical);
      created.push(canonical);
    }
    canonical.href = url;

    return () => {
      created.forEach((el) => el.remove());
    };
  }, [form]);

  // Adaptive color palette — apply brand_color_h/s/l as CSS vars (DB fallback)
  useEffect(() => {
    if (!form) return;
    const h = form.brand_color_h ?? 215;
    const s = form.brand_color_s ?? 78;
    const l = form.brand_color_l ?? 54;
    const root = document.documentElement;
    root.style.setProperty('--brand-h', String(h));
    root.style.setProperty('--brand-s', `${s}%`);
    root.style.setProperty('--brand-l', `${l}%`);
    return () => {
      root.style.removeProperty('--brand-h');
      root.style.removeProperty('--brand-s');
      root.style.removeProperty('--brand-l');
    };
  }, [form?.brand_color_h, form?.brand_color_s, form?.brand_color_l]);

  // Dynamically load Google Fonts for chosen heading/body fonts
  useEffect(() => {
    if (!form) return;
    const fonts = Array.from(new Set([
      (form as any).font_heading,
      (form as any).font_body,
    ].filter(Boolean))) as string[];
    if (fonts.length === 0) return;
    const family = fonts.map((f) => `family=${encodeURIComponent(f)}:wght@400;500;600;700;800`).join("&");
    const href = `https://fonts.googleapis.com/css2?${family}&display=swap`;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
    return () => { document.head.removeChild(link); };
  }, [form]);

  // Form-specific tracking pixels (GTM/GA4/Meta/TikTok) — injected only if differ from globals
  useEffect(() => {
    if (!form) return;
    const f: any = form;
    const created: HTMLElement[] = [];
    const html = document.documentElement.outerHTML;

    const append = (el: HTMLElement) => { document.head.appendChild(el); created.push(el); };
    const inlineScript = (code: string) => {
      const s = document.createElement('script');
      s.text = code;
      append(s);
    };
    const srcScript = (src: string) => {
      const s = document.createElement('script');
      s.async = true;
      s.src = src;
      append(s);
    };

    // GTM
    if (f.tracking_gtm_id && !html.includes(f.tracking_gtm_id)) {
      inlineScript(`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${f.tracking_gtm_id}');`);
    }
    // GA4
    if (f.tracking_ga4_id && !html.includes(f.tracking_ga4_id)) {
      srcScript(`https://www.googletagmanager.com/gtag/js?id=${f.tracking_ga4_id}`);
      inlineScript(`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}window.gtag=window.gtag||gtag;gtag('js',new Date());gtag('config','${f.tracking_ga4_id}',{send_page_view:true});`);
    }
    // Meta Pixel
    if (f.tracking_meta_pixel_id && !html.includes(f.tracking_meta_pixel_id)) {
      inlineScript(`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${f.tracking_meta_pixel_id}');fbq('track','PageView');`);
    }
    // TikTok Pixel
    if (f.tracking_tiktok_pixel_id && !html.includes(f.tracking_tiktok_pixel_id)) {
      inlineScript(`!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};n=document.createElement("script");n.type="text/javascript",n.async=!0,n.src=r+"?sdkid="+e+"&lib="+t;e=document.getElementsByTagName("script")[0];e.parentNode.insertBefore(n,e)};ttq.load('${f.tracking_tiktok_pixel_id}');ttq.page();}(window,document,'ttq');`);
    }
    // Snippet livre
    if (f.tracking_extra_head) {
      const wrap = document.createElement('div');
      wrap.setAttribute('data-tracking-extra', '1');
      wrap.innerHTML = f.tracking_extra_head;
      // Mover scripts inline para executar
      wrap.querySelectorAll('script').forEach((old) => {
        const ns = document.createElement('script');
        for (const a of Array.from(old.attributes)) ns.setAttribute(a.name, a.value);
        ns.text = old.textContent || '';
        append(ns);
      });
    }

    return () => { created.forEach((el) => el.remove()); };
  }, [form]);

  // Visualização do formulário direto (no embed a landing já registra)
  useEffect(() => {
    if (form && !isEmbed) trackAttendanceEvent({ channel: "form", event_type: "view", form_id: form.id, campaign_slug: searchParams.get("c") });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form?.id]);

  // Immediate GA4/Meta/TikTok page_view for the form (bypass hook debounce of 2s)
  useEffect(() => {
    if (!form) return;
    const f: any = form;
    const sp = new URLSearchParams(window.location.search);
    // Set document.title BEFORE firing page_view so GA4 records the form name
    const formTitle = f.seo_title || `${f.name} | Smart Dent`;
    document.title = formTitle;
    try {
      const gtag = (window as any).gtag;
      if (typeof gtag === 'function') {
        gtag('event', 'page_view', {
          page_path: window.location.pathname,
          page_title: formTitle,
          page_location: window.location.href,
          page_referrer: document.referrer || undefined,
          form_slug: f.slug,
          form_name: f.name,
          campaign_source: sp.get('utm_source') || undefined,
          campaign_medium: sp.get('utm_medium') || undefined,
          campaign_name: sp.get('utm_campaign') || undefined,
          campaign_content: sp.get('utm_content') || undefined,
          campaign_term: sp.get('utm_term') || undefined,
        });
      }
    } catch {}
    try { (window as any).fbq?.('track', 'ViewContent', { content_name: f.name, content_category: 'form' }); } catch {}
    try { (window as any).ttq?.page?.(); } catch {}
  }, [form]);

  // Extract vibrant color from hero image/thumbnail and override CSS vars
  const handleHeroImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    try {
      const img = e.currentTarget;
      const canvas = document.createElement('canvas');
      canvas.width = 60;
      canvas.height = 60;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 60, 60);
      const { data } = ctx.getImageData(0, 0, 60, 60);

      let bestH = -1, bestS = 0, bestL = 0, bestScore = -1;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const lv = (max + min) / 2;
        if (lv < 0.18 || lv > 0.82) continue; // skip too dark/light
        const d = max - min;
        if (d < 0.12) continue; // skip near-grey
        const sv = d / (1 - Math.abs(2 * lv - 1));
        const score = sv * (1 - Math.abs(lv - 0.45) * 1.5);
        if (score > bestScore) {
          bestScore = score;
          let hv = 0;
          if (max === r) hv = ((g - b) / d + (g < b ? 6 : 0)) / 6;
          else if (max === g) hv = ((b - r) / d + 2) / 6;
          else hv = ((r - g) / d + 4) / 6;
          bestH = Math.round(hv * 360);
          bestS = Math.round(sv * 100);
          bestL = Math.round(lv * 100);
        }
      }
      if (bestH >= 0) {
        const root = document.documentElement;
        root.style.setProperty('--brand-h', String(bestH));
        root.style.setProperty('--brand-s', `${bestS}%`);
        root.style.setProperty('--brand-l', `${bestL}%`);
      }
    } catch {
      // CORS or canvas error — keep DB/default values
    }
  };

  const handleChange = (fieldId: string, value: any) => {
    setValues((prev) => ({ ...prev, [fieldId]: value }));
  };

  const handleSubmit = async (e: React.FormEvent, answersOverride?: Record<string, any>) => {
    e.preventDefault();
    if (!form) return;
    // Localização (país/estado/cidade) vira texto na resposta e cidade/UF/país no lead.
    const rawValues = answersOverride || values;
    const submissionValues: Record<string, any> = { ...rawValues };
    const locationExtras: Record<string, string> = {};
    for (const f of fields) {
      if (f.field_type !== "location") continue;
      const loc = rawValues[f.id];
      if (!isLocationAnswer(loc)) continue;
      submissionValues[f.id] = formatLocation(loc);
      if (isFieldVisible(f, rawValues)) Object.assign(locationExtras, locationColumns(loc));
    }
    setSubmitting(true);

    // Build payload mapping db_column -> value, custom fields -> raw_payload
    // Only include answers from currently visible fields (drop hidden/conditional)
    const activeFieldIds = new Set((answersOverride ? fields.filter(f => isFieldVisible(f, submissionValues)) : renderableFields).map((f) => f.id));
    const activeFields = fields.filter((f) => activeFieldIds.has(f.id));
    const payload: Record<string, any> = {
      source: "form",
      form_name: form.name,
      form_id: form.id,
      product_catalog_id: form.product_catalog_id,
      form_purpose: form.form_purpose,
      ...(form.form_purpose === "distribuicao" && (form as any).event_id
        ? { distribuicao_event_id: (form as any).event_id, event_id: (form as any).event_id }
        : {}),
      // Enviar respostas inline para evitar race condition com lia-assign
      form_responses: activeFields
        .filter(f => submissionValues[f.id] !== undefined && submissionValues[f.id] !== null && submissionValues[f.id] !== "")
        .map(f => ({
          label: f.label,
          value: Array.isArray(submissionValues[f.id]) ? (submissionValues[f.id] as string[]).join(", ") : String(submissionValues[f.id]),
        })),
    };

    // Feiras e eventos — consultor do estande define o responsável no CRM
    if (isEventForm) {
      if (eventConsultants.length > 0 && !consultantId) {
        toast_inline("Selecione o consultor que fez o atendimento.");
        setSubmitting(false);
        return;
      }
      const consultant = eventConsultants.find((c) => c.id === consultantId);
      if (consultant) {
        payload.event_consultant_team_member_id = consultant.id;
        payload.proprietario_lead_crm = consultant.nome_completo;
        payload.form_responses.push({ label: "Consultor", value: consultant.nome_completo });
      }
      if ((form as any).event_id) payload.event_id = (form as any).event_id;
      if (selectedCategories.length > 0) {
        payload.event_interest_categories = selectedCategories;
        payload.form_responses.push({
          label: eventCombos.length > 0 ? "Combos de interesse" : "Categorias de interesse",
          value: selectedCategories.join(", "),
        });
        // Produto de interesse (PipeRun): produto principal do 1º combo marcado
        const chosen = eventCombos.filter((c) => selectedCategories.includes(c.title));
        const produtos = chosen.map((c) => (c.mainProduct || c.title).trim()).filter(Boolean);
        if (produtos.length > 0 && !selectedEventProduct) {
          payload.produto_interesse = produtos[0];
          payload.form_responses.push({
            label: "Produto de interesse",
            value: produtos.join(", "),
          });
        }
      }
      if (selectedEventProduct) {
        // Display labels do not replace the linked catalog product in CRM.
        const interestLabel = selectedEventProduct.product_name;
        payload.produto_interesse = interestLabel;
        payload.product_catalog_id = selectedEventProduct.product_catalog_id;
        payload.form_responses.push({
          label: "Produto de interesse",
          value: interestLabel,
        });
      }
    }

    const captureButtons: CaptureButtonOpt[] =
      (form as any).capture_buttons_enabled && Array.isArray((form as any).capture_buttons)
        ? (form as any).capture_buttons
        : [];
    if (captureButtons.length > 0 && !selectedCaptureButton) {
      toast_inline("Selecione uma das opções de interesse.");
      setSubmitting(false);
      return;
    }
    if (selectedCaptureButton) {
      const interest = selectedCaptureButton.product_name || selectedCaptureButton.label;
      payload.produto_interesse = interest;
      if (selectedCaptureButton.product_catalog_id) payload.product_catalog_id = selectedCaptureButton.product_catalog_id;
      payload.form_responses.push({ label: "Produto de interesse", value: interest });
    }

    const customFields: Record<string, any> = {};
    Object.assign(payload, locationExtras);

    for (const field of activeFields) {
      const val = submissionValues[field.id];
      const empty = val === undefined || val === null || val === "" || (Array.isArray(val) && val.length === 0);
      if (empty && field.required) {
        toast_inline(`Campo "${field.label}" é obrigatório.`);
        setSubmitting(false);
        return;
      }
      if (empty) continue;

      if (field.db_column) {
        payload[field.db_column] = val;
      } else if (field.custom_field_name) {
        customFields[field.custom_field_name] = val;
      }
    }

    // Interessados em ser KOL: WhatsApp ou e-mail, conforme a preferência da pessoa.
    if (form.form_purpose === "kol_expansao" && !payload.telefone_raw && !payload.email) {
      toast_inline("Informe seu WhatsApp ou seu e-mail.");
      setSubmitting(false);
      return;
    }

    // UTMs from URL
    const utmKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_term"];
    for (const key of utmKeys) {
      const v = searchParams.get(key);
      if (v) payload[key] = v;
    }
    // Rastreabilidade: UTM Content e o link/QR Code de origem seguem com o cadastro.
    for (const [key, v] of Object.entries(currentEventTracking())) {
      if (v && !payload[key]) payload[key] = v;
    }

    // Interessados em ser KOL: produto de interesse sai da forma de participação.
    if (form.form_purpose === "kol_expansao") {
      const interest = kolExpansionInterest(customFields[KOL_EXPANSION_PARTICIPATION_FIELD]);
      if (interest) payload.produto_interesse = interest;
    }

    if (Object.keys(customFields).length > 0) {
      payload.raw_payload = { custom_fields: customFields };
    }
    payload.field_answers = activeFields.filter((f) => submissionValues[f.id] !== undefined && submissionValues[f.id] !== null && submissionValues[f.id] !== "")
      .map((f) => ({ field_id: f.id, value: Array.isArray(submissionValues[f.id]) ? submissionValues[f.id].join(", ") : String(submissionValues[f.id]) }));

    // Ensure required email field
    if (!payload.email) {
      payload.email = `form-${Date.now()}@no-email.com`;
    }
    if (!payload.nome) {
      payload.nome = "Anônimo";
    }

    // Cada envio do formulário é uma conversão nova (Regra de Ouro: reconversão).
    if (!payload.submission_id) payload.submission_id = crypto.randomUUID();

    try {
      const { data: ingestData, error } = await supabase.functions.invoke("smart-ops-ingest-lead", {
        body: payload,
      });
      if (error) throw error;
      if (ingestData?.error || ingestData?.ok === false) throw new Error(ingestData?.error || "Erro ao enviar cadastro");

      // Increment submissions count
      await supabase.from("smartops_forms" as any)
        .update({ submissions_count: (form as any).submissions_count + 1 } as any)
        .eq("id", form.id);

      // Gravar respostas dos campos de mapeamento
      const leadId = ingestData?.lead_id;
      if (leadId) {
        const ch = searchParams.get("channel") === "specialist" ? "specialist" : "form";
        trackAttendanceEvent({ channel: ch, event_type: "lead", form_id: form.id, lead_id: leadId, campaign_slug: searchParams.get("c") });
      }
      // Vincula a navegação anônima desta sessão ao lead identificado
      if (leadId) void linkLeadToPageSession(leadId);
      // Grava TODAS as respostas dos campos (qualquer tipo de formulário),
      // não só os campos com célula de workflow em formulários de captação.
      if (leadId && !ingestData?.answers_stored) {
        const responses = activeFields
          .map((f) => {
            const raw = submissionValues[f.id];
            if (raw === undefined || raw === null || raw === "") return null;
            const value = Array.isArray(raw) ? raw.join(", ") : String(raw);
            return {
              form_id: form.id,
              field_id: f.id,
              lead_id: leadId,
              value,
              workflow_cell_target: f.workflow_cell_target ?? null,
              field_label: f.label,
            };
          })
          .filter(Boolean);

        if (selectedCaptureButton?.workflow_stage_target) {
          // Grava a etapa do botão no mapeamento 7x3 (trigger de portfólio)
          responses.push({
            form_id: form.id,
            field_id: form.id,
            lead_id: leadId,
            value: selectedCaptureButton.product_name || selectedCaptureButton.label,
            workflow_cell_target: selectedCaptureButton.workflow_stage_target,
            field_label: `Botão: ${selectedCaptureButton.label}`,
          });
        }
        if (responses.length > 0) {
          supabase
            .from("smartops_form_field_responses" as any)
            .insert(responses as any)
            .then(({ error: respError }: { error: any }) => {
              if (respError) console.error("[PublicFormPage] Erro ao gravar field responses:", respError);
            });
        }
      }


      // Enviar respostas como nota no deal do PipeRun (fire-and-forget)
      if (leadId && form.form_purpose !== "distribuicao" && form.form_purpose !== "kol_expansao") {
        // Reuse the canonical payload so event, consultant, combo/category and
        // resolved catalog product reach the CRM note together with form fields.
        const allResponses = (payload.form_responses as Array<{ label: string; value: string }>).map((response) => ({
          label: response.label,
          value: String(response.value),
        }));

        if (allResponses.length > 0) {
          supabase.functions
            .invoke("smart-ops-deal-form-note", {
              body: { lead_id: leadId, lead_ticket: ingestData?.lead_ticket ?? null, form_name: form.name, responses: allResponses },
            })
            .catch((err) => console.warn("[PublicFormPage] Deal note error:", err));
        }
      }

      // GTM — Lead gerado via formulário SDR-CAPTAÇÃO
      try {
        if (typeof window !== 'undefined' && (window as any).dataLayer) {
          (window as any).dataLayer.push({
            event: 'generate_lead',
            form_name: form.name ?? '',
            form_purpose: form.form_purpose ?? '',
            product_name: form.workflow_stage_target ?? '',
          });
        }
      } catch (e) {
        console.error('GTM dataLayer error:', e);
      }

      // Meta Pixel — Lead
      try {
        const fbq = (window as any).fbq;
        if (typeof fbq === 'function') {
          fbq('track', 'Lead', { content_name: form.name ?? '' });
        }
      } catch {}

      // GA4 — generate_lead
      try {
        const gtag = (window as any).gtag;
        if (typeof gtag === 'function') {
          gtag('event', 'generate_lead', {
            form_name: form.name ?? '',
            form_purpose: form.form_purpose ?? '',
          });
        }
      } catch {}

      // TikTok Pixel — SubmitForm
      try {
        const ttq = (window as any).ttq;
        if (ttq && typeof ttq.track === 'function') {
          ttq.track('SubmitForm', { content_name: form.name ?? '' });
        }
      } catch {}

      // Redirect if URL configured
      const redirectUrl = (form as any).success_redirect_url;
      if (redirectUrl) {
        setRedirectUrl(redirectUrl);
      }
      setSubmitterName(typeof payload.nome === "string" && payload.nome !== "Anônimo" ? payload.nome : null);
      setSubmitted(true);
    } catch (err: any) {
      toast_inline(`Erro ao enviar: ${err.message || "tente novamente"}`);
    } finally {
      setSubmitting(false);
    }
  };

  const toast_inline = (msg: string) => {
    setInlineError(msg);
    setTimeout(() => setInlineError(null), 4000);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <p className="text-muted-foreground">Carregando...</p>
      </div>
    );
  }

  if (error || !form) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <p className="text-destructive">{error || "Formulário não encontrado"}</p>
      </div>
    );
  }

  if (submitted) {
    return (
      <SubmittedScreen
        form={form}
        company={company}
        redirectUrl={redirectUrl}
        isEmbed={isEmbed}
        submitterName={submitterName}
      />
    );
  }

  if (form.form_purpose === "distribuicao") {
    return <div ref={embedRootRef}>
      <DistributorEventRegistration
        value={distributorValue}
        onChange={setDistributorValue}
        submitting={submitting}
        error={inlineError}
        isEmbed={isEmbed}
        onSubmit={(event) => {
          const language = distributorLanguage(distributorValue.language_preference);
          const { answers } = distributorEventAnswers(distributorValue, fields);
          for (const field of fields.filter(f => isFieldVisible(f, answers))) {
            if (!field.required && !answers[field.id]) continue;
            const val = answers[field.id] || "";
            if (field.required && !val.trim()) {
              event.preventDefault();
              toast_inline(`${distributorText(language, field.label)}: ${distributorText(language, "Campos com")} * ${distributorText(language, "são obrigatórios.")}`);
              return;
            }
            if (field.field_type === "email" && val && !/^\S+@\S+\.\S+$/.test(val)) {
              event.preventDefault(); toast_inline("Informe um e-mail válido."); return;
            }
            if (field.field_type === "phone" && val.replace(/\D/g, "").length < 10) {
              event.preventDefault(); toast_inline("Informe um telefone válido."); return;
            }
          }
          void handleSubmit(event, answers);
        }}
      />
    </div>;
  }

  return (
    <div
      ref={embedRootRef}
      className={`public-form-page flex flex-col items-center ${isEmbed ? "p-0" : "min-h-screen p-4 pt-8 md:pt-16"} ${(form as any).theme_mode === "dark" ? "dark" : ""}`}
      data-layout={(form as any).layout_variant || "split"}
      data-embed={isEmbed ? "true" : "false"}
      data-pp-default={(() => {
        const f: any = form;
        const t = f.bg_type || "solid";
        if (t === "gradient" && f.bg_color && f.bg_color_to) return "false";
        if (t === "image" && f.bg_image_url) return "false";
        if (t === "solid" && f.bg_color) return "false";
        return "true";
      })()}
      style={(() => {
        const f: any = form;
        const bgType = f.bg_type || "solid";
        // ---- Background ----
        let bgStyle: React.CSSProperties = {};
        if (bgType === "gradient" && f.bg_color && f.bg_color_to) {
          bgStyle = { background: `linear-gradient(${f.bg_gradient_angle ?? 135}deg, ${f.bg_color}, ${f.bg_color_to})` };
        } else if (bgType === "image" && f.bg_image_url) {
          const ov = f.bg_overlay_opacity ?? 0.5;
          bgStyle = {
            backgroundImage: `linear-gradient(rgba(0,0,0,${ov}), rgba(0,0,0,${ov})), url("${f.bg_image_url}")`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            backgroundAttachment: "fixed",
          };
        } else if (bgType === "solid" && f.bg_color) {
          bgStyle = { backgroundColor: f.bg_color };
        } else {
          // Default — Smart Dent "Conhecimento" look
          bgStyle = { backgroundColor: "#EEF1F6" };
        }
        // ---- Text colors ----
        const hexToRgb = (hex: string) => {
          const h = hex.replace("#", "");
          const v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
          const n = parseInt(v, 16);
          return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
        };
        const isLight = (hex?: string | null) => {
          if (!hex || !/^#?[0-9a-fA-F]{3,6}$/.test(hex)) return f.theme_mode !== "dark";
          try {
            const { r, g, b } = hexToRgb(hex);
            // YIQ luminance
            return ((r * 299 + g * 587 + b * 114) / 1000) > 150;
          } catch { return true; }
        };
        const refBg = bgType === "image" ? null : (f.bg_color || null);
        const lightBg = bgType === "image" ? false : isLight(refBg);
        const auto = f.auto_contrast !== false;
        const fallbackHeading = lightBg ? "#0f172a" : "#f8fafc";
        const fallbackBody = lightBg ? "#1f2937" : "#e5e7eb";
        const fallbackLabel = lightBg ? "#0f172a" : "#f1f5f9";
        const fallbackMuted = lightBg ? "rgba(15,23,42,0.65)" : "rgba(248,250,252,0.7)";
        const textVars: Record<string, string> = {
          "--form-heading": (!auto && f.heading_color) ? f.heading_color : fallbackHeading,
          "--form-body":    (!auto && f.body_color)    ? f.body_color    : fallbackBody,
          "--form-label":   (!auto && f.label_color)   ? f.label_color   : fallbackLabel,
          "--form-muted":   (!auto && f.muted_color)   ? f.muted_color   : fallbackMuted,
        };
        return { ...bgStyle, ...(textVars as any) };
      })()}
    >
      <style>{`
        :root {
          --brand-h: 215;
          --brand-s: 78%;
          --brand-l: 54%;
        }
        .public-form-page[data-embed="true"] {
          background: transparent !important;
          min-height: 0;
          --form-heading: #0f172a !important;
          --form-body: #1f2937 !important;
          --form-label: #0f172a !important;
          --form-muted: rgba(15,23,42,0.62) !important;
        }
        .public-form-page[data-embed="true"] .brand-strip { display: none !important; }
        .public-form-page[data-embed="true"] label,
        .public-form-page[data-embed="true"] .text-foreground {
          color: #0f172a !important;
          font-size: 0.8125rem;
          font-weight: 600;
          letter-spacing: 0.01em;
        }
        .public-form-page[data-embed="true"] input,
        .public-form-page[data-embed="true"] select,
        .public-form-page[data-embed="true"] textarea {
          background: #fff;
          border-color: rgba(15,23,42,0.14);
        }
        .public-form-page {
          --brand:       hsl(var(--brand-h), var(--brand-s), var(--brand-l));
          --brand-dark:  hsl(var(--brand-h), var(--brand-s), calc(var(--brand-l) - 12%));
          --brand-glow:  hsl(var(--brand-h), 90%,            calc(var(--brand-l) + 14%));
          --brand-faint: hsla(var(--brand-h), var(--brand-s), var(--brand-l), 0.12);
          --brand-border:hsla(var(--brand-h), var(--brand-s), var(--brand-l), 0.28);
          font-family: ${(form as any).font_body ? `"${(form as any).font_body}", ` : ""}'Inter', system-ui, -apple-system, sans-serif;
          color: var(--form-body);
        }
        .public-form-page h1, .public-form-page h2, .public-form-page h3 {
          font-family: ${(form as any).font_heading ? `"${(form as any).font_heading}", ` : ""}'Inter', system-ui, -apple-system, sans-serif;
          color: var(--form-heading);
          letter-spacing: -0.01em;
        }
        .public-form-page label { color: var(--form-label); }
        .public-form-page .text-muted-foreground { color: var(--form-muted) !important; }
        .public-form-page .text-foreground { color: var(--form-heading) !important; }
        .public-form-page.dark input, .public-form-page.dark select, .public-form-page.dark textarea {
          background-color: rgba(255,255,255,0.06); color: #f5f5f5 !important; border-color: rgba(255,255,255,0.18);
          caret-color: #f5f5f5 !important;
        }
        .public-form-page.dark input::placeholder,
        .public-form-page.dark select::placeholder,
        .public-form-page.dark textarea::placeholder {
          color: rgba(255,255,255,0.6) !important;
          opacity: 1;
        }
        /* Always keep typed text legible on the light input background used by the form panel */
        .public-form-page:not(.dark) input,
        .public-form-page:not(.dark) select,
        .public-form-page:not(.dark) textarea {
          color: #0F172A !important;
          caret-color: #0F172A !important;
        }
        .public-form-page:not(.dark) input::placeholder,
        .public-form-page:not(.dark) select::placeholder,
        .public-form-page:not(.dark) textarea::placeholder {
          color: #64748B !important;
          opacity: 1;
        }
        /* KB-style fallback form panel (only when no custom background) */
        .public-form-page[data-pp-default="true"] form {
          background: #FFFFFF;
          border: 1px solid rgba(0,0,0,0.07);
          border-radius: 14px;
          box-shadow: 0 1px 3px rgba(0,0,0,.06), 0 1px 2px rgba(0,0,0,.04);
          padding: 24px;
        }
        .public-form-page[data-pp-default="true"] input,
        .public-form-page[data-pp-default="true"] select,
        .public-form-page[data-pp-default="true"] textarea {
          background: #E8ECF4;
          border: 1px solid #C8CACF;
          border-radius: 10px;
          color: #0F172A;
          caret-color: #0F172A;
        }
        .public-form-page[data-pp-default="true"] input::placeholder,
        .public-form-page[data-pp-default="true"] select::placeholder,
        .public-form-page[data-pp-default="true"] textarea::placeholder {
          color: #64748B;
          opacity: 1;
        }
        .public-form-page[data-pp-default="true"] input:hover,
        .public-form-page[data-pp-default="true"] select:hover,
        .public-form-page[data-pp-default="true"] textarea:hover { background: #E2E6EE; }
        .public-form-page button[type="submit"] {
          border-radius: ${({ none: "0", sm: "6px", md: "10px", lg: "16px", pill: "9999px" } as any)[(form as any).button_radius || "md"]};
          box-shadow: ${({ none: "none", sm: "0 2px 8px rgba(0,0,0,0.08)", md: "0 8px 24px rgba(0,0,0,0.12)", glow: "0 0 32px var(--brand-faint), 0 4px 16px var(--brand-faint)" } as any)[(form as any).button_shadow || "sm"]};
          transition: transform .15s ease, box-shadow .15s ease;
        }
        .public-form-page button[type="submit"]:hover { transform: translateY(-1px); }
        .public-form-page .brand-strip {
          background: var(--brand);
        }
        .public-form-page input:focus,
        .public-form-page select:focus,
        .public-form-page textarea:focus {
          outline: none;
          box-shadow: 0 0 0 2px var(--brand-faint), 0 0 0 1px var(--brand-border);
          border-color: var(--brand);
        }
        .public-form-page .video-glow {
          box-shadow: 0 0 32px var(--brand-faint);
        }
        .public-form-page[data-layout="centered"] .form-grid { grid-template-columns: 1fr !important; max-width: 640px; margin-inline: auto; }
        .public-form-page[data-layout="centered"] .form-grid > div:first-child { text-align: center; }
        .public-form-page[data-layout="full"] .form-grid { grid-template-columns: 1fr !important; }
        ${(form as any).custom_css || ""}
      `}</style>
      {/* Brand color strip */}
      {!isEmbed && <div className="brand-strip fixed top-0 left-0 right-0 h-1 z-50" />}
      {!isEmbed && form.form_purpose !== "feira_evento" && (
        <a
          href={buildLiaUrl({ formId: form.id, product: selectedCaptureButton?.product_name }) + "&utm_source=form_page&utm_medium=whatsapp_lia"}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackAttendanceEvent({ channel: "whatsapp_lia", event_type: "click", form_id: form.id })}
          aria-label="Falar pelo WhatsApp com a Dra. LIA"
          className="fixed bottom-5 right-5 z-50 inline-flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition hover:scale-105"
          style={{ background: "var(--lp-whatsapp, #25D366)" }}
        >
          <WhatsAppGlyph className="h-7 w-7" />
        </a>
      )}
      <div
        className={
          isEmbed
            ? "form-grid w-full max-w-xl grid grid-cols-1 items-start"
            : "form-grid w-full max-w-5xl mt-1 grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 items-start"
        }
      >
        {/* Left column — media + text (rola junto com a página) */}
        <div className={`space-y-6 ${isEmbed ? "hidden" : ""}`}>
          {/* Mídia HERO (somente imagem — vídeos removidos dos formulários) */}
          {form.hero_image_url && (
            <img
              src={form.hero_image_url}
              alt={form.hero_image_alt ?? ""}
              className="w-full rounded-lg object-cover"
              crossOrigin="anonymous"
              onLoad={handleHeroImageLoad}
            />
          )}

          <div className="space-y-2">
            {form.badge_text && (
              <span
                className="inline-block text-xs font-bold uppercase tracking-widest px-3 py-1 rounded-full"
                style={{ backgroundColor: 'var(--brand-faint)', color: 'var(--brand)', border: '1px solid var(--brand-border)' }}
              >
                {form.badge_text}
              </span>
            )}
            <h1 className="text-2xl font-bold">{form.title || form.name}</h1>
            {form.subtitle && (
              <p className="text-lg text-muted-foreground">{form.subtitle}</p>
            )}
            {form.description && (
              <p className="text-sm text-muted-foreground">{form.description}</p>
            )}
          </div>
        </div>

        {/* Right column — form fields */}
        <div>
          <form
            onSubmit={(e) => {
              if (isStepMode && !isLastStep) { e.preventDefault(); goNext(); return; }
              if (hasHiddenQualificationFields) {
                e.preventDefault();
                for (const f of visibleFields) {
                  const err = validateField(f);
                  if (err) { setInlineError(err); return; }
                }
                setInlineError(null);
                setQualificationBatchStart(qualificationBatchEnd);
                return;
              }
              handleSubmit(e);
            }}
            className="space-y-5"
          >
            {isStepMode && form.show_progress !== false && totalSteps > 0 && (
              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full transition-all duration-300"
                  style={{ width: `${((safeStep + 1) / totalSteps) * 100}%`, backgroundColor: 'var(--brand)' }}
                />
              </div>
            )}
            {/* Modo "3 primeiras perguntas": mesmo feedback visual do fluxo de
                agendamento de treinamentos — barra de progresso + contador,
                deixando claro que as demais perguntas continuam vindo. */}
            {isFirstThreeMode && totalSteps > 0 && form.show_progress !== false && (
              <div className="space-y-1.5">
                <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${(Math.min(qualificationBatchEnd, totalSteps) / totalSteps) * 100}%`,
                      backgroundColor: 'var(--brand)',
                    }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {visibleFields.length > 1
                    ? `Perguntas ${qualificationBatchStart + 1}–${Math.min(qualificationBatchEnd, totalSteps)} de ${totalSteps}`
                    : `Pergunta ${qualificationBatchStart + 1} de ${totalSteps}`}
                </p>
              </div>
            )}

            {/* Feiras e eventos — consultor do estande + categorias habilitadas */}
            {isEventForm && eventConsultants.length > 0 && (
              <div className="space-y-1.5">
                <Label style={isEmbed ? { color: "#0f172a", opacity: 1 } : undefined}>
                  Consultores no estande <span className="text-destructive ml-1">*</span>
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  {eventConsultants.map((c) => {
                    const checked = consultantId === c.id;
                    return (
                      <label
                        key={c.id}
                        className={`flex min-h-12 items-center gap-2 rounded-md border px-3 py-2.5 text-sm cursor-pointer transition-colors ${
                          checked ? "border-primary bg-primary/10 ring-1 ring-primary/20" : "border-input bg-card"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(ev) =>
                            setConsultantId(ev.target.checked ? c.id : "")
                          }
                        />
                        <span className="truncate">{c.nome_completo}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {isEventForm && eventCombos.length > 0 && (
              <div className="space-y-1.5">
                <Label style={isEmbed ? { color: "#0f172a", opacity: 1 } : undefined}>
                  Combos promocionais do evento
                </Label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {eventCombos.map((combo) => {
                    const checked = selectedCategories.includes(combo.title);
                    return (
                      <label
                        key={combo.title}
                        className={`relative flex flex-row md:flex-col overflow-hidden rounded-lg border text-sm cursor-pointer transition-colors h-auto min-h-[5.5rem] md:h-auto ${
                          checked ? "border-primary bg-primary/5" : "border-input"
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="absolute left-2 top-2 z-10"
                          checked={checked}
                          onChange={(ev) =>
                            setSelectedCategories((s) =>
                              ev.target.checked
                                ? [...s, combo.title]
                                : s.filter((v) => v !== combo.title),
                            )
                          }
                        />
                        <div className="relative w-24 shrink-0 aspect-square md:w-full md:aspect-[4/3] bg-muted/40">
                          {combo.imageUrl ? (
                            <img
                              src={combo.imageUrl}
                              alt={combo.title}
                              loading="lazy"
                              className="h-full w-full object-contain p-2"
                            />
                          ) : (
                            <span className="flex h-full w-full items-center justify-center px-2 text-center text-xs text-muted-foreground">
                              {combo.title}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-1 items-center md:items-start p-3 md:p-2">
                          <span className="block font-medium leading-tight line-clamp-2">{combo.title}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {isEventForm && eventCategoryGroups.length > 0 && (
              <div className="space-y-3">
                <Label style={isEmbed ? { color: "#0f172a", opacity: 1 } : undefined}>
                  Interesses
                </Label>
                {eventCategoryGroups.map((group) => (
                  <div key={group.category} className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {group.category}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {group.options.map((opt) => {
                        const checked = selectedCategories.includes(opt.key);
                        return (
                          <label
                            key={opt.key}
                            className={`flex min-h-12 items-center gap-2 rounded-md border px-3 py-2.5 text-sm cursor-pointer transition-colors ${
                              checked ? "border-primary bg-primary/10 ring-1 ring-primary/20" : "border-input bg-card"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(ev) =>
                                setSelectedCategories((s) =>
                                  ev.target.checked
                                    ? [...s, opt.key]
                                    : s.filter((v) => v !== opt.key),
                                )
                              }
                            />
                            <span className="leading-tight">{opt.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {isEventForm && Array.isArray(form.event_product_buttons) && form.event_product_buttons.length > 0 && (
              <div className="space-y-1.5">
                <Label style={isEmbed ? { color: "#0f172a", opacity: 1 } : undefined}>
                  Produto de interesse
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {form.event_product_buttons.slice(0, 10).map((button) => {
                    const selected = selectedEventProduct?.product_catalog_id === button.product_catalog_id;
                    return (
                      <Button
                        key={`${button.product_catalog_id}-${button.label}`}
                        type="button"
                        variant={selected ? "default" : "outline"}
                        className="min-h-12 h-auto whitespace-normal py-2.5 text-sm"
                        aria-pressed={selected}
                        onClick={() => setSelectedEventProduct(selected ? null : button)}
                        style={selected ? { backgroundColor: "var(--brand)", borderColor: "var(--brand-dark)" } : undefined}
                      >
                        {button.label}
                      </Button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Cupons KOL ocultos: não estão ativos para o cliente. Remover o `false &&` para reativar. */}
            {false && kolCoupons && kolCoupons.coupons.length > 0 && (
              <div className="rounded-lg border bg-card p-4 space-y-3">
                <p className="text-sm text-muted-foreground">
                  Para descontos exclusivos na loja online referentes à parceria com{" "}
                  <span className="font-semibold text-foreground">{kolCoupons.professional_name}</span>, utilize os
                  cupons válidos abaixo.
                </p>
                {[
                  { title: "Cupons válidos", list: kolCoupons.coupons.filter((c) => !c.free_shipping) },
                  { title: "Cupons com desconto + frete grátis", list: kolCoupons.coupons.filter((c) => c.free_shipping) },
                ]
                  .filter((g) => g.list.length > 0)
                  .map((g) => (
                    <div key={g.title} className="space-y-1.5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.title}</p>
                      <div className="overflow-x-auto rounded-md border">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                              <th className="px-3 py-2 font-medium">Cupom</th>
                              <th className="px-3 py-2 font-medium">Desconto</th>
                              <th className="px-3 py-2 font-medium">Categorias da loja onde o cupom vale</th>
                              <th className="px-3 py-2 font-medium whitespace-nowrap">Válido até</th>
                            </tr>
                          </thead>
                          <tbody>
                            {g.list.map((c: any) => (
                              <tr key={c.code} className="border-b last:border-0">
                                <td className="px-3 py-2 font-mono font-semibold">{c.code}</td>
                                <td className="px-3 py-2 whitespace-nowrap">
                                  {c.discount_value != null
                                    ? c.discount_type === "percent"
                                      ? `${c.discount_value}%`
                                      : Number(c.discount_value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
                                    : Array.isArray(c.category_discounts) && c.category_discounts.length > 0
                                      ? [...new Set(c.category_discounts.map((d: any) => d.discount_percent))].join("% / ") + "%"
                                      : "—"}
                                  {c.free_shipping ? " + frete grátis" : ""}
                                </td>
                                <td className="px-3 py-2 text-muted-foreground">
                                  {Array.isArray(c.categories) && c.categories.length > 0
                                    ? c.categories.join(", ")
                                    : Array.isArray(c.category_discounts) && c.category_discounts.length > 0
                                      ? c.category_discounts
                                          .map((d: any) => [d.category, d.subcategory].filter(Boolean).join(" › "))
                                          .join(", ")
                                      : [c.category, c.subcategory].filter(Boolean).join(" › ") || "Toda a loja"}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">
                                  {c.valid_until ? new Date(c.valid_until).toLocaleDateString("pt-BR") : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-xs text-muted-foreground">Para utilizar os cupons, acesse o site:</span>
                  <Button type="button" size="sm" asChild>
                    <a href="https://loja.smartdent.com.br/" target="_blank" rel="noopener noreferrer">
                      Ir para a loja
                    </a>
                  </Button>
                </div>
              </div>
            )}

            {(form as any).capture_buttons_enabled && Array.isArray((form as any).capture_buttons) && (form as any).capture_buttons.length > 0 && (
              <div className="space-y-1.5">
                <Label style={isEmbed ? { color: "#0f172a", opacity: 1 } : undefined}>
                  {/indica/i.test((form as any)?.name ?? "")
                    ? "Sobre qual produto você quer receber mais informações?"
                    : "Qual é o seu interesse?"}{" "}
                  <span className="text-destructive ml-1">*</span>
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {((form as any).capture_buttons as CaptureButtonOpt[]).map((button, i) => {
                    const selected = selectedCaptureButton?.label === button.label;
                    return (
                      <Button
                        key={`${i}-${button.label}`}
                        type="button"
                        variant={selected ? "default" : "outline"}
                        className="min-h-12 h-auto whitespace-normal py-2.5 text-sm"
                        aria-pressed={selected}
                        onClick={() => setSelectedCaptureButton(selected ? null : button)}
                        style={selected ? { backgroundColor: "var(--brand)", borderColor: "var(--brand-dark)" } : undefined}
                      >
                        {button.label}
                      </Button>
                    );
                  })}
                </div>
              </div>
            )}

            {visibleFields.map((field) => (
              <div key={field.id} className="space-y-1.5">
                {field.help_text && (
                  <p className="text-xs text-muted-foreground bg-muted/50 rounded-md px-3 py-2 border-l-2 border-primary" style={isEmbed ? { color: "#475569" } : undefined}>{field.help_text}</p>
                )}
                <Label style={isEmbed ? { color: "#0f172a", opacity: 1 } : undefined}>
                  {field.label}
                  {field.required && <span className="text-destructive ml-1">*</span>}
                </Label>

                {field.field_type === "text" && (
                  <Input
                    placeholder={field.placeholder || ""}
                    value={values[field.id] || ""}
                    onChange={(e) => handleChange(field.id, e.target.value)}
                    required={field.required}
                    className="h-12 text-base md:h-10 md:text-sm"
                  />
                )}

                {field.field_type === "email" && (
                  <Input
                    type="email"
                    placeholder={field.placeholder || "email@exemplo.com"}
                    value={values[field.id] || ""}
                    onChange={(e) => handleChange(field.id, e.target.value)}
                    required={field.required}
                    className="h-12 text-base md:h-10 md:text-sm"
                  />
                )}

                {field.field_type === "phone" && (
                  <PhoneInputWithDDI
                    placeholder={field.placeholder || "(11) 99999-9999"}
                    value={values[field.id] || ""}
                    onChange={(val) => handleChange(field.id, val)}
                    required={field.required}
                  />
                )}

                {field.field_type === "number" && (
                  <Input
                    type="number"
                    placeholder={field.placeholder || ""}
                    value={values[field.id] || ""}
                    onChange={(e) => handleChange(field.id, e.target.value)}
                    required={field.required}
                    className="h-12 text-base md:h-10 md:text-sm"
                  />
                )}

                {field.field_type === "textarea" && (
                  <textarea
                    className="w-full border rounded-md p-3 text-base min-h-[140px] bg-background border-input md:p-2 md:text-sm md:min-h-[100px]"
                    placeholder={field.placeholder || ""}
                    value={values[field.id] || ""}
                    onChange={(e) => handleChange(field.id, e.target.value)}
                    required={field.required}
                  />
                )}

                {field.field_type === "select" && (
                  <select
                    className="w-full border rounded-md h-12 px-3 text-base bg-background border-input md:h-10 md:px-2 md:text-sm"
                    value={values[field.id] || ""}
                    onChange={(e) => handleChange(field.id, e.target.value)}
                    required={field.required}
                  >
                    <option value="">{field.placeholder || "Selecione..."}</option>
                    {(Array.isArray(field.options) ? field.options : []).map((opt: string) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                )}

                {field.field_type === "radio" && (
                  <div className="grid grid-cols-2 gap-2">
                    {(Array.isArray(field.options) ? field.options : []).map((opt: string) => {
                      const checked = values[field.id] === opt;
                      return (
                        <label
                          key={opt}
                          className={`flex min-h-12 items-center gap-2 rounded-md border px-3 py-2.5 text-sm cursor-pointer transition-colors ${
                            checked ? "border-primary bg-primary/10 ring-1 ring-primary/20" : "border-input bg-card"
                          }`}
                        >
                          <input
                            type="radio"
                            name={`field-${field.id}`}
                            value={opt}
                            checked={checked}
                            onChange={() => handleChange(field.id, opt)}
                            required={field.required && !values[field.id]}
                            className="w-5 h-5 md:w-4 md:h-4"
                          />
                          <span className="leading-tight">{opt}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {field.field_type === "checkbox" && (
                  <div className="grid grid-cols-2 gap-2">
                    {(Array.isArray(field.options) ? field.options : []).map((opt: string) => {
                      const checked = (values[field.id] || []).includes(opt);
                      return (
                        <label
                          key={opt}
                          className={`flex min-h-12 items-center gap-2 rounded-md border px-3 py-2.5 text-sm cursor-pointer transition-colors ${
                            checked ? "border-primary bg-primary/10 ring-1 ring-primary/20" : "border-input bg-card"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const current = values[field.id] || [];
                              handleChange(
                                field.id,
                                e.target.checked ? [...current, opt] : current.filter((v: string) => v !== opt)
                              );
                            }}
                            className="w-5 h-5 md:w-4 md:h-4"
                          />
                          <span className="leading-tight">{opt}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {field.field_type === "location" && (
                  <LocationField value={values[field.id]} onChange={(v) => handleChange(field.id, v)} />
                )}

                {field.field_type === "slider" && (() => {
                  const opts = (field.options && !Array.isArray(field.options)) ? field.options as Record<string, any> : {};
                  const min = opts.min ?? 0;
                  const mid = opts.mid ?? 50;
                  const max = opts.max ?? 100;
                  const current = values[field.id] ?? mid;
                  return (
                    <div className="space-y-3 pt-2">
                      <Slider
                        min={min}
                        max={max}
                        step={1}
                        value={[current]}
                        onValueChange={([v]) => handleChange(field.id, v)}
                      />
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>{min}</span>
                        <span>{mid}</span>
                        <span>{max}</span>
                      </div>
                      <p className="text-sm font-medium text-center">Valor: {current}</p>
                    </div>
                  );
                })()}
              </div>
            ))}

            {inlineError && (
              <p className="text-sm text-destructive">{inlineError}</p>
            )}

            {isStepMode ? (
              <div className="flex gap-2">
                {safeStep > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    onClick={goBack}
                    disabled={submitting}
                  >
                    Voltar
                  </Button>
                )}
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={submitting}
                  style={{ backgroundColor: 'var(--brand)', borderColor: 'var(--brand-dark)' }}
                >
                  {submitting ? "Enviando..." : (isLastStep ? (form.cta_text || "Enviar") : "Próximo")}
                </Button>
              </div>
            ) : (
              <div className="flex gap-2">
                {isFirstThreeMode && qualificationBatchStart > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    disabled={submitting}
                    onClick={() => {
                      setInlineError(null);
                      setQualificationBatchStart((s) =>
                        s <= FIRST_BATCH ? 0 : s - NEXT_BATCH,
                      );
                    }}
                  >
                    Voltar
                  </Button>
                )}
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={submitting}
                  style={{ backgroundColor: 'var(--brand)', borderColor: 'var(--brand-dark)' }}
                >
                  {submitting
                    ? "Enviando..."
                    : hasHiddenQualificationFields
                      ? "Continuar"
                      : (form.cta_text || "Enviar")}
                </Button>
              </div>
            )}
            {form.trust_text && (
              <p className="text-xs text-center text-muted-foreground pt-1">{form.trust_text}</p>
            )}
          </form>
        </div>
      </div>

      {/* Seções extras (landing page) */}
      {!isEmbed && Array.isArray((form as any).extra_sections) && (form as any).extra_sections.length > 0 && (
        <div className="w-full max-w-5xl mt-12 space-y-12">
          {(form as any).extra_sections.map((sec: any, idx: number) => {
            if (!sec || !sec.type) return null;
            return (
              <section key={idx} className="space-y-4">
                {sec.title && <h2 className="text-2xl font-bold text-center">{sec.title}</h2>}
                {sec.type === "testimonials" && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {(sec.items || []).map((it: any, i: number) => (
                      <div key={i} className="rounded-lg border p-4 space-y-2 bg-card">
                        <p className="text-sm italic">"{it.quote}"</p>
                        <div className="text-xs">
                          <p className="font-semibold">{it.name}</p>
                          {it.role && <p className="text-muted-foreground">{it.role}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {sec.type === "features" && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {(sec.items || []).map((it: any, i: number) => (
                      <div key={i} className="rounded-lg border p-4 space-y-2 bg-card">
                        <div className="text-2xl">{it.icon || "✨"}</div>
                        <h3 className="font-semibold">{it.title}</h3>
                        <p className="text-sm text-muted-foreground">{it.text}</p>
                      </div>
                    ))}
                  </div>
                )}
                {sec.type === "faq" && (
                  <div className="space-y-2 max-w-3xl mx-auto">
                    {(sec.items || []).map((it: any, i: number) => (
                      <details key={i} className="rounded-lg border p-3 bg-card">
                        <summary className="font-medium cursor-pointer">{it.q}</summary>
                        <p className="text-sm text-muted-foreground mt-2">{it.a}</p>
                      </details>
                    ))}
                  </div>
                )}
                {sec.type === "logos" && (
                  <div className="flex flex-wrap items-center justify-center gap-6 opacity-80">
                    {(sec.items || []).map((it: any, i: number) => (
                      it.src ? <img key={i} src={it.src} alt={it.alt || ""} className="h-10 object-contain" loading="lazy" /> : null
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Footer — dados da empresa */}
    </div>
  );
}
