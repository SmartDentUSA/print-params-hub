import { migratedGatewayFetch } from "../_shared/migrated-gateway.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
import { z } from "npm:zod";
import { requireStaffOrService } from "../_shared/require-staff.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
const SMARTDENT_LOGO_URL = "https://pgfgripuanuwwolmtknn.supabase.co/storage/v1/object/public/product-images/h7stblp3qxn_1760720051743.png";

const BodySchema = z.object({
  event_id: z.string().uuid(),
  language: z.enum(["pt", "en", "es"]),
  prompt: z.string().trim().max(2000).optional(),
  reference_image_url: z.string().url().optional(),
  logo_url: z.string().url().optional(),
  base_image_url: z.string().url().optional(),
  base_language: z.enum(["pt", "en", "es"]).optional(),
});

const LANG_LABEL: Record<string, string> = {
  pt: "português brasileiro",
  en: "inglês",
  es: "espanhol",
};

const CONFIRMED_LABEL: Record<string, string> = {
  pt: "PRESENÇA CONFIRMADA",
  en: "ATTENDANCE CONFIRMED",
  es: "ASISTENCIA CONFIRMADA",
};

const COUNTRY_FLAGS: Record<string, { flag: string; label: string }> = {
  "brasil": { flag: "🇧🇷", label: "Brasil" },
  "brazil": { flag: "🇧🇷", label: "Brasil" },
  "estados unidos": { flag: "🇺🇸", label: "Estados Unidos" },
  "eua": { flag: "🇺🇸", label: "Estados Unidos" },
  "usa": { flag: "🇺🇸", label: "Estados Unidos" },
  "united states": { flag: "🇺🇸", label: "Estados Unidos" },
  "italia": { flag: "🇮🇹", label: "Itália" },
  "itália": { flag: "🇮🇹", label: "Itália" },
  "italy": { flag: "🇮🇹", label: "Itália" },
  "alemanha": { flag: "🇩🇪", label: "Alemanha" },
  "germany": { flag: "🇩🇪", label: "Alemanha" },
  "franca": { flag: "🇫🇷", label: "França" },
  "frança": { flag: "🇫🇷", label: "França" },
  "france": { flag: "🇫🇷", label: "França" },
  "espanha": { flag: "🇪🇸", label: "Espanha" },
  "spain": { flag: "🇪🇸", label: "Espanha" },
  "reino unido": { flag: "🇬🇧", label: "Reino Unido" },
  "uk": { flag: "🇬🇧", label: "Reino Unido" },
  "united kingdom": { flag: "🇬🇧", label: "Reino Unido" },
  "portugal": { flag: "🇵🇹", label: "Portugal" },
  "mexico": { flag: "🇲🇽", label: "México" },
  "méxico": { flag: "🇲🇽", label: "México" },
  "argentina": { flag: "🇦🇷", label: "Argentina" },
  "china": { flag: "🇨🇳", label: "China" },
  "japao": { flag: "🇯🇵", label: "Japão" },
  "japão": { flag: "🇯🇵", label: "Japão" },
  "japan": { flag: "🇯🇵", label: "Japão" },
  "emirados arabes": { flag: "🇦🇪", label: "Emirados Árabes" },
  "emirados árabes": { flag: "🇦🇪", label: "Emirados Árabes" },
  "uae": { flag: "🇦🇪", label: "Emirados Árabes" },
  "canada": { flag: "🇨🇦", label: "Canadá" },
  "canadá": { flag: "🇨🇦", label: "Canadá" },
  "suica": { flag: "🇨🇭", label: "Suíça" },
  "suíça": { flag: "🇨🇭", label: "Suíça" },
  "switzerland": { flag: "🇨🇭", label: "Suíça" },
  "holanda": { flag: "🇳🇱", label: "Holanda" },
  "netherlands": { flag: "🇳🇱", label: "Holanda" },
};

function resolveFlag(country?: string | null): { flag: string; label: string } {
  if (!country) return { flag: "", label: "" };
  const key = country.trim().toLowerCase();
  return COUNTRY_FLAGS[key] ?? { flag: "", label: country };
}

const MONTHS: Record<string, string[]> = {
  pt: ["JAN","FEV","MAR","ABR","MAI","JUN","JUL","AGO","SET","OUT","NOV","DEZ"],
  en: ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"],
  es: ["ENE","FEB","MAR","ABR","MAY","JUN","JUL","AGO","SEP","OCT","NOV","DIC"],
};
function fmtDateRange(start?: string | null, end?: string | null, language = "pt"): string {
  const months = MONTHS[language] ?? MONTHS.pt;
  const fmt = (iso: string) => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return `${months[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2,"0")}`;
  };
  const s = start ? fmt(start) : "";
  const e = end ? fmt(end) : "";
  if (s && e) return `${s} - ${e}`;
  return s || e || "";
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function isAiReadableImageUrl(url?: string | null): url is string {
  if (!url) return false;
  const clean = url.split("?")[0].toLowerCase();
  return /\.(png|jpe?g|webp)$/i.test(clean);
}

function svgCoverBytes(args: { eventName: string; flag: string; cityLine: string; dateRange: string; stand: string; countryLabel: string; confirmedLabel: string }): Uint8Array {
  const title = escapeXml((args.eventName || "SMART DENT EVENT").toUpperCase());
  const confirmed = escapeXml((args.confirmedLabel || "PRESENÇA CONFIRMADA").toUpperCase());
  const meta = escapeXml(`${args.cityLine.toUpperCase()}${args.dateRange ? "  ·  " + args.dateRange : ""}${args.stand ? "  ·  STAND " + args.stand : ""}`.trim());
  const country = escapeXml(args.countryLabel || "");
  const flag = escapeXml(args.flag || "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#07111f"/><stop offset="0.52" stop-color="#12324b"/><stop offset="1" stop-color="#0b1118"/></linearGradient>
    <radialGradient id="glow" cx="72%" cy="38%" r="55%"><stop offset="0" stop-color="#78d8ff" stop-opacity="0.26"/><stop offset="1" stop-color="#78d8ff" stop-opacity="0"/></radialGradient>
    <filter id="shadow"><feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000" flood-opacity="0.55"/></filter>
  </defs>
  <rect width="1200" height="675" fill="url(#bg)"/>
  <rect width="1200" height="675" fill="url(#glow)"/>
  <path d="M0 520 C220 430 340 610 540 510 C780 390 930 500 1200 390 L1200 675 L0 675 Z" fill="#ffffff" opacity="0.05"/>
  <g transform="translate(72,50)" filter="url(#shadow)">
    <path d="M0 40 C 20 10, 50 6, 80 18 L 70 26 C 50 18, 30 22, 12 44 Z" fill="#9fb8cc"/>
    <path d="M6 50 C 30 30, 70 30, 96 70 C 70 56, 36 60, 14 72 Z" fill="#ffffff"/>
    <text x="110" y="58" fill="#ffffff" font-family="Arial Black, Arial, Helvetica, sans-serif" font-size="44" font-weight="900" letter-spacing="2">SMART DENT</text>
  </g>
  <text x="72" y="290" fill="#f7fbff" font-family="Arial Narrow, Arial, Helvetica, sans-serif" font-size="30" font-weight="600" letter-spacing="5" filter="url(#shadow)">${confirmed}</text>
  <foreignObject x="70" y="305" width="900" height="220"><div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Arial Narrow,Arial,Helvetica,sans-serif;font-size:86px;line-height:0.9;font-weight:900;color:#f7fbff;text-transform:uppercase;text-shadow:0 10px 28px rgba(0,0,0,.75);word-break:normal;overflow-wrap:break-word;letter-spacing:0">${title}</div></foreignObject>
  <g transform="translate(990,55)" filter="url(#shadow)">
    <rect x="0" y="0" width="150" height="100" rx="8" fill="#0b1118" stroke="#ffffff" stroke-width="2"/>
    <text x="75" y="68" text-anchor="middle" font-size="58" font-family="Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif">${flag}</text>
    <text x="75" y="125" text-anchor="middle" fill="#ffffff" font-size="18" font-family="Arial, Helvetica, sans-serif" font-weight="600" letter-spacing="2">${country.toUpperCase()}</text>
  </g>
  <text x="72" y="620" fill="#ffffff" font-family="Arial Black, Arial, Helvetica, sans-serif" font-size="42" font-weight="800" letter-spacing="2" filter="url(#shadow)">${meta}</text>
</svg>`;
  return new TextEncoder().encode(svg);
}

async function generateImageWithLovable(prompt: string, imageUrls: string[] = []): Promise<{ bytes: Uint8Array; contentType: string } | { error: string; status: number; details?: string }> {
  if (!LOVABLE_API_KEY) return { error: "LOVABLE_API_KEY não configurada", status: 500 };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);

  const content: any[] = [{ type: "text", text: prompt }];
  for (const url of imageUrls) {
    if (url) content.push({ type: "image_url", image_url: { url } });
  }

  let resp: Response;
  try {
    resp = await migratedGatewayFetch("https://ai.gateway.lovable.dev/v1/images/generations", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: "google/gemini-3-pro-image",
        messages: [{ role: "user", content }],
        modalities: ["image", "text"],
        stream: false,
      }),
    });
  } catch (e: any) {
    clearTimeout(timeout);
    return { error: "Lovable AI Gateway indisponível", status: 502, details: e?.name === "AbortError" ? "Tempo limite da geração atingido" : e?.message || String(e) };
  }
  clearTimeout(timeout);

  const text = await resp.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* keep raw text */ }

  if (!resp.ok) {
    return {
      error: "Lovable AI Gateway falhou",
      status: resp.status,
      details: json?.error?.message || json?.message || text.slice(0, 800),
    };
  }

  const b64 = json?.data?.[0]?.b64_json;
  if (typeof b64 === "string" && b64.length > 0) {
    return { bytes: base64ToBytes(b64), contentType: "image/png" };
  }

  const url = json?.data?.[0]?.url;
  if (typeof url === "string" && url.startsWith("http")) {
    const imgResp = await fetch(url);
    if (!imgResp.ok) return { error: "Falha ao baixar imagem gerada", status: imgResp.status, details: await imgResp.text().catch(() => "") };
    return {
      bytes: new Uint8Array(await imgResp.arrayBuffer()),
      contentType: imgResp.headers.get("content-type") || "image/png",
    };
  }

  return { error: "Imagem não retornada pela IA", status: 502, details: text.slice(0, 800) };
}

Deno.serve(async (req) => {
  { const __denied = await requireStaffOrService(req); if (__denied) return __denied; }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const parsed = BodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return new Response(JSON.stringify({ error: parsed.error.flatten().fieldErrors }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const { event_id, language, prompt, reference_image_url, logo_url, base_image_url, base_language } = parsed.data;

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);
    const { data: ev, error: evErr } = await supabase
      .from("smartops_events")
      .select("id,name,country,location,start_date,end_date,company_stand")
      .eq("id", event_id)
      .maybeSingle();
    if (evErr || !ev) {
      return new Response(JSON.stringify({ error: "Evento não encontrado" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { flag, label: countryLabel } = resolveFlag(ev.country);
    const dateRange = fmtDateRange(ev.start_date, ev.end_date, language);
    const cityLine = ev.location || "";
    const stand = ev.company_stand || "";
    const eventName = ev.name || "";
    const confirmedLabel = CONFIRMED_LABEL[language] ?? CONFIRMED_LABEL.pt;
    const baseConfirmedLabel = base_language ? (CONFIRMED_LABEL[base_language] ?? CONFIRMED_LABEL.pt) : CONFIRMED_LABEL.pt;

    // Referências visuais nesta ordem: [0] Logo Smart Dent oficial, [1] Logo do evento raster (opcional), [2] Imagem de referência raster do venue (opcional)
    // A Lovable AI/Gemini rejeita SVG/HTML como image_url (ex.: logo.svg), então nunca enviamos URLs não-raster para o modelo.
    const refImages: string[] = [SMARTDENT_LOGO_URL];
    let eventLogoIndex = -1;
    let venueImageIndex = -1;
    const aiLogoUrl = isAiReadableImageUrl(logo_url) ? logo_url : undefined;
    const aiReferenceImageUrl = isAiReadableImageUrl(reference_image_url) ? reference_image_url : undefined;
    if (aiLogoUrl) { refImages.push(aiLogoUrl); eventLogoIndex = refImages.length - 1; }
    if (aiReferenceImageUrl) { refImages.push(aiReferenceImageUrl); venueImageIndex = refImages.length - 1; }

    const layoutBlock = [
      "=== REFERÊNCIAS VISUAIS ANEXADAS (USE-AS LITERALMENTE — NÃO REDESENHE, NÃO INVENTE) ===",
      `- IMAGEM 1: Logo OFICIAL Smart Dent (ícone swoosh + wordmark "SMART DENT"). É OBRIGATÓRIO copiar este logo EXATAMENTE como está, preservando proporções, formas e tipografia. NUNCA redesenhar, NUNCA inventar versão alternativa.`,
      eventLogoIndex >= 0 ? `- IMAGEM ${eventLogoIndex + 1}: Logo do CONGRESSO/EVENTO. É OBRIGATÓRIO incorporar este logo EXATAMENTE como está, sem redesenhar, sem reinterpretar.` : logo_url ? "- Logo do evento foi fornecido em formato SVG/externo não aceito pela IA; NÃO inventar logo fictício do evento." : "- Logo do evento: NÃO foi fornecido — NÃO inventar nenhum logo fictício para o evento.",
      venueImageIndex >= 0 ? `- IMAGEM ${venueImageIndex + 1}: Foto de referência do venue/cidade. Usar como FUNDO cinematográfico integral.` : "",
      "",
      "=== POSICIONAMENTO TIPOGRÁFICO (peça editorial cinematográfica, NÃO mockup de UI) ===",
      "Canvas 16:9 (1200x675px). Tudo flutua integrado à atmosfera cinematográfica — NUNCA caixas, NUNCA blocos sólidos, NUNCA fundos cinza atrás de texto, NUNCA placeholders visíveis.",
      "",
      "TOPO ESQUERDO — Logo Smart Dent (IMAGEM 1):",
      "- Inserir a IMAGEM 1 (logo oficial Smart Dent) pixel-perfect no canto superior esquerdo. Altura ~80px, margem 60px do topo e 60px da esquerda. NÃO redesenhar, NÃO substituir por versão estilizada — usar a imagem fornecida.",
      "",
      `TOPO DIREITO — Bandeira de ${countryLabel || "país"} + Logo do evento:`,
      `- Bandeira de ${countryLabel || "país"}: retângulo grande LARGURA ~160px (proporção 3:2), cantos arredondados 10px, borda branca 2px, sombra suave. Cores OFICIAIS e nítidas. Posicionada no canto superior direito, margem 60px.`,
      eventLogoIndex >= 0 ? `- Logo do evento (IMAGEM ${eventLogoIndex + 1}): inserir pixel-perfect logo abaixo da bandeira, altura ~90px, alinhado à direita. NÃO redesenhar, usar a imagem anexada.` : "",
      "",
      "EIXO CENTRAL ESQUERDO (hierarquia editorial vertical, alinhada à esquerda com respiro generoso):",
      `- Eyebrow pequeno em caps, tracking amplo, branco fino, NO IDIOMA DA ARTE: "${confirmedLabel}". É PROIBIDO usar "PRESENÇA CONFIRMADA" quando o idioma não for português.`,
      `- Título display abaixo, MUITO grande, peso black, branco puro, leading apertado, em caps: "${eventName.toUpperCase()}". Pode ocupar 2 linhas se necessário. Esta é a âncora visual da peça.`,
      "- NÃO inserir nenhum bloco cinza, retângulo placeholder, texto fake, lorem ipsum ou área reservada visível. Apenas o eyebrow + título sobre o fundo cinematográfico.",
      "",
      "RODAPÉ (linha horizontal na base, alinhada à esquerda, tipografia caps branca, GRANDE e legível):",
      `- ${cityLine.toUpperCase()}${dateRange ? "  ·  " + dateRange : ""}${stand ? "  ·  STAND " + stand : ""}`,
      "- Tamanho de fonte GRANDE (~42px), peso semibold/bold, branco puro, alta legibilidade. A data e o local devem ser claramente visíveis à distância — esta é uma informação CRÍTICA, não decorativa. Separadores verticais finos translúcidos entre blocos. Sem caixas atrás, sem barra preta.",
      "",
      "REGRAS DE OURO:",
      "- ZERO mockup de UI, ZERO retângulos cinza, ZERO caixas com fundo sólido, ZERO placeholder visível.",
      "- ZERO inserção de fotos recortadas em moldura dentro do canvas (sem 'cartão' com foto do evento à direita).",
      "- Tipografia sans-serif geométrica condensada (estilo Druk, Founders Grotesk Condensed, Neue Haas Unica).",
      "- Texto sempre branco puro sobre a atmosfera cinematográfica, integrado com leve glow para legibilidade.",
      `- Todo texto fixo precisa estar em ${LANG_LABEL[language]}: eyebrow exatamente "${confirmedLabel}"; meses/data no idioma selecionado; nunca misturar português em artes EN/ES.`,
      "- Usar EXATAMENTE os valores fornecidos acima. Nunca inventar datas, cidades, nomes ou números de stand.",
      `- Se "STAND ${stand}" estiver vazio, OMITIR completamente o bloco de stand (não escrever "STAND:" sozinho).`,
    ].join("\n");

    const cinematicLayers = aiReferenceImageUrl ? [
      "FUNDO CINEMATOGRÁFICO ÚNICO: a imagem de referência fornecida (skyline, ponte, venue, arquitetura, paisagem urbana do evento) ocupa 100% do canvas como FUNDO INTEGRAL — sem moldura, sem recorte, sem inserção duplicada como 'cartão lateral'.",
      "CAMADA 1 — BASE: expandir a imagem em fullbleed cobrindo todo o canvas 16:9.",
      "CAMADA 2 — PROFUNDIDADE: blur gaussiano médio (apenas o suficiente para o texto respirar — ainda dá pra reconhecer o local), leve ampliação 110%, dessaturação parcial, contraste cinematográfico.",
      "CAMADA 3 — TRATAMENTO: gradiente escuro vindo da esquerda (preto 75% → transparente no centro-direito) para abrigar a tipografia; vinheta suave; leve grain de filme; glow branco difuso atrás do título; tom geral azul-noite editorial.",
      "RESULTADO: uma única imagem cinematográfica integrada — sensação de pôster editorial premium de evento internacional. Sem colagem, sem cartões, sem molduras, sem inserts.",
      "PROIBIDO: fundo preto sólido puro, fundo genérico, colagem evidente, foto recortada em retângulo dentro do canvas, segundo plano de imagem 'destaque' à direita.",
    ] : [
      "Sem imagem de referência: criar cenário sintético editorial Smart Dent (azul profundo + acentos metálicos), cinematográfico, com profundidade e atmosfera de evento internacional. NUNCA fundo sólido preto puro nem fundo vazio.",
    ];

    // MODO EDIÇÃO: se recebermos uma imagem base de outro idioma, NÃO geramos uma nova arte.
    // Apenas pedimos pro Gemini reaproveitar pixel-a-pixel e trocar UNICAMENTE o eyebrow traduzido.
    const editPrompt = base_image_url ? [
      "=== MODO EDIÇÃO DE TEXTO PIXEL-PERFECT ===",
      "A IMAGEM 1 é a arte final já aprovada. Sua ÚNICA tarefa é devolver EXATAMENTE essa mesma imagem, idêntica pixel a pixel (mesmo fundo, mesmas fotos, mesmos logos, mesmo título, mesma bandeira, mesma data, mesmo rodapé, mesma tipografia, mesmas cores, mesmo enquadramento, mesma composição), trocando APENAS o trecho de texto do eyebrow.",
      `TROCAR: "${baseConfirmedLabel}"  →  "${confirmedLabel}".`,
      "REGRAS ABSOLUTAS:",
      "- NÃO redesenhar nada além desse texto.",
      "- NÃO recompor, NÃO reenquadrar, NÃO mudar iluminação, NÃO mudar fundo, NÃO mudar logo, NÃO mudar bandeira, NÃO mudar título, NÃO mudar datas, NÃO mudar stand.",
      "- Manter a MESMA fonte, MESMO tamanho, MESMO peso, MESMO tracking, MESMA cor e MESMA posição do eyebrow original.",
      "- Devolver a imagem inteira em 1200x675 (16:9), idêntica à original, apenas com o eyebrow traduzido.",
      "- Se a tradução tiver largura levemente diferente, manter o alinhamento à esquerda — NÃO reposicionar nenhum outro elemento.",
    ].join("\n") : null;

    const fullPrompt = editPrompt ?? [
      `Crie uma capa hero horizontal 16:9 (1200x675px) para o evento "${ev.name}" — material da marca Smart Dent (fluxo digital odontológico).`,
      `Idioma da arte: ${LANG_LABEL[language]}. Tipografia limpa, palavras-chave no idioma, área de respiro no canto esquerdo para overlay de título.`,
      ev.location || ev.country ? `Contexto: ${[ev.location, ev.country].filter(Boolean).join(" — ")}.` : "",
      ev.start_date || ev.end_date ? `Datas: ${[ev.start_date, ev.end_date].filter(Boolean).join(" → ")}.` : "",
      "",
      layoutBlock,
      "",
      "=== COMPOSIÇÃO CINEMATOGRÁFICA EM 4 CAMADAS ===",
      ...cinematicLayers,
      "",
      prompt ? "Brief adicional do usuário:" : "",
      prompt || "",
    ].filter(Boolean).join("\n");

    // Em modo edição, mandamos APENAS a imagem base como referência (não o logo/venue),
    // pra Gemini não confundir e tentar redesenhar a composição.
    const promptImages = editPrompt ? [base_image_url!] : refImages;
    let generation = await generateImageWithLovable(fullPrompt, promptImages);
    if ("error" in generation) {
      console.error("[event-generate-image] geração falhou:", generation.status, generation.details || generation.error);
      generation = {
        bytes: svgCoverBytes({ eventName, flag, cityLine, dateRange, stand, countryLabel, confirmedLabel }),
        contentType: "image/svg+xml",
      };
    }

    const bytes = generation.bytes;
    const contentType = generation.contentType;
    const ext = contentType.includes("svg") ? "svg" : contentType.includes("jpeg") ? "jpg" : contentType.includes("webp") ? "webp" : "png";
    const ts = Date.now();
    const path = `events-ai/${event_id}/${language}-${ts}.${ext}`;

    const { error: upErr } = await supabase.storage
      .from("wa-media")
      .upload(path, bytes, { contentType, upsert: false });
    if (upErr) {
      return new Response(JSON.stringify({ error: "Upload falhou", details: upErr.message }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const { data: pub } = supabase.storage.from("wa-media").getPublicUrl(path);

    const coverCol = `cover_image_${language}`;
    const promptCol = `ai_image_prompt_${language}`;
    const updates: Record<string, string> = {
      [coverCol]: pub.publicUrl,
      [promptCol]: fullPrompt,
    };
    // Mantém cover_image_url legado em sincronia com a versão PT (fallback do site).
    if (language === "pt") {
      (updates as any).cover_image_url = pub.publicUrl;
    }
    const { error: updErr } = await supabase
      .from("smartops_events")
      .update(updates)
      .eq("id", event_id);
    if (updErr) {
      return new Response(JSON.stringify({ error: "Falha ao salvar capa", details: updErr.message, url: pub.publicUrl }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      ok: true,
      language,
      url: pub.publicUrl,
      path,
      prompt_used: fullPrompt,
      model: "google/gemini-3-pro-image (Lovable AI Gateway)",
    }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e: any) {
    console.error("[event-generate-image] erro:", e);
    return new Response(JSON.stringify({ error: e?.message || String(e) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});