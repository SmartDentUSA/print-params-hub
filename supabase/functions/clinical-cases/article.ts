// Monta o artigo da Base de Conhecimento a partir dos dados estruturados do caso.
// Só usa o que foi preenchido: campo vazio não gera seção, e nada é inventado.
import {
  CC_ASPECT_STATES, CC_AUTHOR_ROLES, CC_CLINICAL_STATUS, CC_FOLLOWUP_CONDITIONS, CC_FOLLOWUP_EVENTS, CC_VIEW_TYPES,
  ccConsolidateProducts, ccDocumentedFollowup, ccElapsed, ccFormatDate, ccReferenceDate, ccVideoEmbed,
} from "../_shared/clinical-cases.ts";

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const para = (v: unknown) => String(v ?? "").trim().split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
const field = (label: string, v: unknown) => (String(v ?? "").trim() ? `<h3>${esc(label)}</h3>${para(v)}` : "");

export interface ArticleInput {
  c: any; authors: any[]; steps: any[]; followups: any[];
  /** Somente mídias concluídas, autorizadas e já com endereço público. */
  media: any[];
}

export function buildArticleHtml({ c, authors, steps, followups, media }: ArticleInput): string {
  let fig = 0;
  const figure = (m: any, eager = false) => {
    fig += 1;
    const caption = [m.caption, m.taken_on ? ccFormatDate(m.taken_on) : ""].filter(Boolean).join(" · ");
    const size = m.width && m.height ? ` width="${m.width}" height="${m.height}"` : "";
    return `<figure><img src="${esc(m.public_url)}" alt="${esc(m.alt_text || "")}"${size} loading="${eager ? "eager" : "lazy"}" decoding="async">`
      + `<figcaption><strong>Figura ${fig}.</strong> ${esc(caption || CC_VIEW_TYPES[m.view_type as keyof typeof CC_VIEW_TYPES] || "")}${m.description ? `<br>${esc(m.description)}` : ""}</figcaption></figure>`;
  };
  const gallery = (list: any[]) => (list.length ? `<div class="cc-gallery">${list.map((m) => figure(m)).join("")}</div>` : "");
  const of = (section: string, pred: (m: any) => boolean = () => true) => media.filter((m) => m.section === section && pred(m)).sort((a, b) => a.position - b.position);

  // Vídeos por link: player quando a plataforma permite incorporar; senão, só o link.
  const stepOnly = c.mode === "step";
  const allVideos: any[] = Array.isArray(c.videos) ? c.videos : [];
  const video = (v: any) => {
    const e = ccVideoEmbed(v.url);
    if (!e) return "";
    const label = String(v.title ?? "").trim() || `Vídeo no ${e.provider}`;
    const text = `<strong>${esc(label)}</strong>${String(v.description ?? "").trim() ? `<br>${esc(v.description)}` : ""}`;
    if (!e.embed_url) return `<p class="cc-video"><a href="${esc(v.url)}" target="_blank" rel="noopener">▶ ${esc(label)}</a>${String(v.description ?? "").trim() ? `<br>${esc(v.description)}` : ""}</p>`;
    return `<figure class="cc-video"><div style="position:relative;padding-bottom:56.25%;height:0"><iframe src="${esc(e.embed_url)}" title="${esc(label)}" loading="lazy" allowfullscreen `
      + `allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" style="position:absolute;inset:0;width:100%;height:100%;border:0;border-radius:8px"></iframe></div><figcaption>${text}</figcaption></figure>`;
  };
  const videosOf = (section: string, stepId?: string) => allVideos.filter((v) => v.section === section && (section !== "etapa" || v.step_id === stepId)).map(video).join("");

  const out: string[] = [];
  const ref = ccReferenceDate(c.dates);
  const published = followups.filter((f) => f.editorial_status === "publicado").sort((a, b) => String(a.evaluated_on).localeCompare(String(b.evaluated_on)));
  const documented = ccDocumentedFollowup(c.dates, published);

  // Autoria e datas
  const authorLine = (a: any) => `<li>${a.photo_url ? `<img src="${esc(a.photo_url)}" alt="${esc(a.name)}" width="56" height="56" loading="lazy"> ` : ""}<strong>${esc(a.name)}</strong>`
    + ` — ${esc(CC_AUTHOR_ROLES[a.role as keyof typeof CC_AUTHOR_ROLES] || "Coautor")}${[a.specialty, a.cro ? `CRO ${a.cro}` : "", [a.city, a.country].filter(Boolean).join(", ")].filter(Boolean).map((x) => ` · ${esc(x)}`).join("")}</li>`;
  if (authors.length) out.push(`<section class="cc-authors"><ul>${authors.map(authorLine).join("")}</ul></section>`);
  const meta = [
    c.specialty, c.procedure_name, c.mode === "step" ? "" : CC_CLINICAL_STATUS[c.clinical_status as keyof typeof CC_CLINICAL_STATUS],
    ccFormatDate(c.dates?.execucao) ? `Executado em ${ccFormatDate(c.dates.execucao)}` : "",
    documented.label ? `Acompanhamento documentado: ${documented.label}` : "",
  ].filter(Boolean);
  if (meta.length) out.push(`<p class="cc-meta">${meta.map(esc).join(" · ")}</p>`);

  // Antes e depois
  const before = of("inicial", (m) => m.is_primary)[0], after = of("resultado", (m) => m.is_primary)[0];
  if (before && after) out.push(`<section class="cc-compare"><h2>Antes e depois</h2><div class="cc-gallery">${figure(before, true)}${figure(after, true)}</div></section>`);

  const i = c.initial ?? {};
  const desafio = [field("Queixa principal", i.queixa), field("Diagnóstico", i.diagnostico), field("Condição clínica inicial", i.condicao), field("Histórico relevante", i.historico), field("Desafios e limitações", i.desafios), field("Expectativas do paciente", i.expectativas)].join("");
  if (desafio) out.push(`<section><h2>O desafio clínico</h2>${desafio}</section>`);
  const initialExtra = of("inicial", (m) => !(before && after && m.id === before.id));
  if (initialExtra.length || videosOf("inicial")) out.push(`<section><h2>${stepOnly ? "Antes" : "Documentação inicial"}</h2>${gallery(initialExtra)}${videosOf("inicial")}</section>`);

  const p = c.planning ?? {};
  const plan = [field("Objetivo do tratamento", p.objetivo), field("Plano de tratamento", p.plano), field("Justificativa clínica", p.justificativa), field("Alternativas consideradas", p.alternativas), field("Resultados esperados", p.esperado), field("Limitações previstas", p.limitacoes)].join("");
  if (plan || of("planejamento").length || videosOf("planejamento")) out.push(`<section><h2>Planejamento</h2>${plan}${gallery(of("planejamento"))}${videosOf("planejamento")}</section>`);

  if (steps.length) {
    const blocks = steps.map((s, idx) => {
      const prods = (s.products ?? []).map((x: any) => esc(x.name)).join(", ");
      return `<article class="cc-step"><h3>Etapa ${String(idx + 1).padStart(2, "0")} — ${esc(s.title || "Etapa")}</h3>`
        + (ccFormatDate(s.executed_on) ? `<p class="cc-meta">${esc(ccFormatDate(s.executed_on))}</p>` : "")
        + para(s.description) + gallery(media.filter((m) => m.section === "etapa" && m.step_id === s.id).sort((a, b) => a.position - b.position))
        + videosOf("etapa", s.id)
        + (prods ? `<p><strong>Produtos e tecnologias:</strong> ${prods}</p>` : "")
        + (String(s.technical_parameters ?? "").trim() ? `<p><strong>Parâmetros técnicos:</strong> ${esc(s.technical_parameters)}</p>` : "") + `</article>`;
    }).join("");
    out.push(`<section><h2>Step by step</h2>${blocks}</section>`);
  }

  const r = c.result ?? {};
  const res = [para(r.descricao), Array.isArray(r.aspectos) && r.aspectos.length ? `<p><strong>Aspectos avaliados:</strong> ${r.aspectos.map(esc).join(", ")}</p>` : "", field("Intercorrências", r.intercorrencias), field("Limitações", r.limitacoes), field("Necessidade de manutenção", r.manutencao)].join("");
  const resultExtra = of("resultado", (m) => !(before && after && m.id === after.id));
  if (res || resultExtra.length || videosOf("resultado")) out.push(`<section><h2>${stepOnly ? "Resultado" : "Resultado clínico"}</h2>${res}${gallery(resultExtra)}${videosOf("resultado")}</section>`);

  if (published.length) {
    const items = published.map((f, idx) => {
      const elapsed = ccElapsed(ref, f.evaluated_on);
      const aspects = Object.entries(f.aspects ?? {}).filter(([, v]: any) => v?.state && v.state !== "nao_avaliado" && v.state !== "nao_aplicavel")
        .map(([k, v]: any) => `<li>${esc(k)}: ${esc(CC_ASPECT_STATES[v.state as keyof typeof CC_ASPECT_STATES] || "")}${v.note ? ` — ${esc(v.note)}` : ""}</li>`).join("");
      const events = (f.events ?? []).map((e: string) => CC_FOLLOWUP_EVENTS[e as keyof typeof CC_FOLLOWUP_EVENTS]).filter(Boolean).join(", ");
      return `<article class="cc-followup"><h3>${esc(ccFormatDate(f.evaluated_on))}${elapsed ? ` — ${esc(elapsed)}` : ""}</h3>`
        + (f.condition ? `<p><strong>Condição clínica:</strong> ${esc(CC_FOLLOWUP_CONDITIONS[f.condition as keyof typeof CC_FOLLOWUP_CONDITIONS] || f.condition)}</p>` : "")
        + para(f.description) + (aspects ? `<ul>${aspects}</ul>` : "")
        + (events ? `<p><strong>Ocorrências:</strong> ${esc(events)}${f.events_description ? ` — ${esc(f.events_description)}` : ""}</p>` : "")
        + field("Limitações da avaliação", f.limitations)
        + gallery(media.filter((m) => m.section === "acompanhamento" && m.followup_id === f.id).sort((a, b) => a.position - b.position)) + `</article>`;
    }).join("");
    out.push(`<section><h2>Acompanhamento ao longo do tempo</h2>${items}</section>`);
  }

  const products = ccConsolidateProducts(steps);
  if (products.length) out.push(`<section><h2>Materiais e tecnologias</h2><ul>${products.map((x) => `<li>${x.url ? `<a href="${esc(x.url)}">${esc(x.name)}</a>` : esc(x.name)}${x.brand ? ` — ${esc(x.brand)}` : ""}</li>`).join("")}</ul></section>`);

  const k = c.conclusion ?? {};
  const fin = [para(k.consideracoes), field("Principais aprendizados", k.aprendizados), field("Dicas clínicas", k.dicas), field("Recomendações técnicas", k.recomendacoes), field("Limitações", k.limitacoes), field("Conflitos de interesse", k.conflitos), field("Relações comerciais ou patrocínio", k.relacoes)].join("");
  if (fin) out.push(`<section><h2>Considerações finais</h2>${fin}</section>`);
  if (String(k.referencias ?? "").trim()) out.push(`<section><h2>Referências</h2>${para(k.referencias)}</section>`);
  if (c.mode === "step") out.push(`<p class="cc-disclaimer"><em>Step by step documentado pelo(s) autor(es) para fins educacionais.</em></p>`);
  else out.push(`<p class="cc-disclaimer"><em>Relato de caso clínico documentado pelo(s) autor(es). Resultados individuais variam e não representam garantia de eficácia ou longevidade.</em></p>`);
  return out.join("\n");
}
