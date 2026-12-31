import { migratedGatewayFetch } from "../_shared/migrated-gateway.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireStaffOrService } from "../_shared/require-staff.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const CANONICAL_MODULES = `LISTA CANÔNICA DOS 15 MÓDULOS ULTIMATE LAB BUNDLE (sempre que o input for sobre exocad/DentalCAD/Ultimate Lab Bundle):
1. DentalCAD Core Version — Coroas, pontes, copings, inlays, onlays, overlays, facetas, enceramentos, telescópicas e fluxos restauradores essenciais.
2. Virtual Articulator — Simulação de movimentos mandibulares e análise de oclusão dinâmica.
3. Provisional Module — Desenho de provisórios, incluindo estruturas do tipo eggshell com base em escaneamentos pré-operatórios.
4. TruSmile™ Module — Visualização e renderização realista das restaurações.
5. ZRS Tooth Library — Biblioteca adicional de formas dentais naturais.
6. Implant Module — Pilares personalizados, coroas sobre implante e restaurações parafusadas.
7. Bar Module — Desenho de barras simples e complexas para soluções implantossuportadas.
8. DICOM Viewer Module — Visualização de dados volumétricos durante o processo de desenho. Não substitui o exoplan nem constitui ferramenta autônoma de diagnóstico.
9. Model Creator Module — Criação de modelos físicos a partir de escaneamentos digitais, para impressão 3D.
10. Smile Creator Module — Planejamento estético com integração de dados 2D e 3D.
11. Full Denture Module — Desenho digital de próteses totais, incluindo fluxos compatíveis previstos no pacote.
12. Inspira™ Denture Tooth Library — Biblioteca de dentes para fluxos digitais de prótese total, conforme disponibilidade da versão.
13. PartialCAD Module — Desenho de estruturas metálicas ou digitais para próteses parciais removíveis.
14. Bite Splint Module — Placas oclusais, night guards, splints e estruturas tabletop.
15. Jaw Motion Import Module — Importação de movimentos reais de sistemas de registro mandibular e arco facial digital.`;

const CANONICAL_FAQS = `LISTA CANÔNICA DE 25 FAQS (sempre que o input for sobre exocad/RMS/Ultimate Lab Bundle/DentalCAD):
1. O que é o exocad RMS? — RMS significa Regional Monthly Subscription (Assinatura Mensal Regional). É o modelo que permite ao seu laboratório utilizar a licença oficial e completa do exocad no Brasil através de uma assinatura mensal. Isso elimina a barreira do alto investimento inicial de uma licença perpétua, adequando-se perfeitamente ao seu fluxo de caixa.
2. A licença é oficial? — Sim. A licença é fornecida dentro da parceria e dos procedimentos oficiais da exocad, com ativação e validação exclusiva para o território brasileiro.
3. A licença será minha para sempre? — Não se trata de uma compra vitalícia ou perpétua. O cliente adquire o direito temporário de usar a licença oficial enquanto a assinatura estiver ativa. Ao interromper a mensalidade, o acesso ao software é pausado.
4. Preciso ter uma conta my.exocad? — Sim. A conta deve ser obrigatoriamente vinculada ao cliente e estar cadastrada com dados e país compatíveis com o Brasil.
5. Como funciona o pagamento da Ativação Inicial? — Para começar, você paga apenas o valor de Ativação e Implantação Inicial (de R$ 3.700 por R$ 2.390 na pré-venda). Este pagamento único no início já inclui o seu primeiro mês de uso da licença, além de todo o serviço de cadastramento, validação da conta, configuração, treinamento e acompanhamento de implantação pela Smart Dent.
6. Qual será o valor da minha mensalidade a partir do segundo mês? — Após o período coberto pela Ativação Inicial, a sua assinatura entra no ciclo de recorrência mensal. Na condição promocional de lançamento, a mensalidade cai de R$ 2.390,00 para R$ 1.199/mês, debitada automaticamente no cartão.
7. O pagamento é seguro? — Sim. O checkout e a cobrança são processados de forma 100% segura pela Stripe. A Smart Dent não recebe nem armazena os dados completos do seu cartão de crédito.
8. Quem fornece a licença e quem cobra? — A licença, a ativação e o suporte local são realizados pela MMTech Brasil / Smart Dent. O pagamento é processado pela MMTech North America LLC por meio da Stripe, conforme os documentos de contratação.
9. Quem aparece no extrato do cartão? — A descrição na sua fatura pode conter termos como MMTECH, SMART DENT, STRIPE ou LINK, dependendo do meio de pagamento e do banco emissor do seu cartão.
10. O que acontece se o cartão falhar na mensalidade? — A Stripe e a Smart Dent poderão enviar avisos e realizar novas tentativas de cobrança. A continuidade ou renovação da licença depende da regularização do pagamento antes do próximo ciclo de faturamento da exocad.
11. Posso cancelar a assinatura? — Sim, você pode cancelar seguindo os prazos e condições do contrato. O modelo RMS foi criado para oferecer previsibilidade sem amarras desnecessárias. Contudo, não há reembolso proporcional do período já iniciado, e uma contratação futura após o encerramento poderá exigir o pagamento de uma nova taxa de ativação.
12. O Ultimate Bundle inclui todos os produtos da exocad? — O pacote reúne a maior amplitude de módulos do DentalCAD voltada para laboratórios e clínicos (como Implant Module, Model Creator, Smile Creator, PartialCAD, Bite Splint, Provisional, Full Denture, Bar, DICOM Viewer, entre outros). No entanto, não inclui produtos independentes (como exoplan, ChairsideCAD ou exocam), nem add-ons que não façam parte do pacote vigente.
13. Existe cobrança por caso ou taxa de exportação (click fees)? — Não. O DentalCAD RMS Ultimate Lab Bundle permite um número ilimitado de casos e não possui click fees (taxas ocultas) para exportação.
14. Funciona com meu scanner, impressora ou fresadora? — Sim. O DentalCAD possui arquitetura aberta e ampla compatibilidade com o mercado. A integração específica depende do equipamento, do formato de arquivo, das bibliotecas e do fluxo utilizados. Nossa equipe orientará essa análise durante a implantação.
15. Terei direito a atualizações do exocad? — Sim. Enquanto a sua assinatura estiver ativa e regular, você terá acesso a todas as atualizações previstas no plano e disponibilizadas oficialmente pela exocad.
16. A inteligência artificial da exocad está incluída? — Na atual promoção de lançamento, os assinantes ganham 30 Créditos de I.A. por mês. No entanto, é importante ressaltar que os serviços de IA e seus créditos dependem da versão do software, do tipo de licença e da disponibilidade regional definida pela exocad, não sendo garantidos permanentemente fora destas condições específicas.
17. Ser um assinante Smart Dent traz outros benefícios? — Sim! Além do software completo, os assinantes ativos têm acesso a um pacote de cursos online completos e descontos exclusivos em toda a linha de resinas e insumos para odontologia digital do portfólio Smart Dent.
18. Posso usar em mais de um computador? — Não. Cada licença RMS não é flutuante; ela é por seat e fica limitada a um usuário final e a um computador por vez. Mudanças de equipamento precisam ser avaliadas, comunicadas e autorizadas previamente.
19. Posso acessar a licença de fora do Brasil? — Não. A modalidade RMS é estritamente regional e deve ser utilizada no Brasil. É proibido utilizar VPN, proxy, hospedagem remota (hosting) ou mecanismos semelhantes com a finalidade de mascarar ou contornar a localização geográfica, sob pena de suspensão.
20. Meu computador é compatível? — A compatibilidade técnica será analisada durante o nosso onboarding. De qualquer forma, o cliente é responsável por manter o computador, o sistema operacional, a conexão de internet e demais requisitos de hardware em condições adequadas para rodar o software.
21. Preciso estar conectado à internet? — Sim. A ativação inicial e a validação contínua da sua licença dependem de conexão com a internet para comunicação com os servidores da exocad.
22. Há uso de dongle físico (pen drive)? — A licença pode utilizar um dongle USB ou outro mecanismo de licenciamento digital, conforme a solução disponibilizada pela exocad. Caso haja um dispositivo físico, ele é entregue para uso temporário, não transfere propriedade ao cliente, e deve ser guardado com segurança e devolvido quando solicitado.
23. Acabei de realizar o pagamento da Ativação. E agora? — Bem-vindo ao ecossistema Smart Dent! Nossa equipe fará a conferência do pagamento e iniciará a implantação. Validaremos sua conta my.exocad, associaremos sua licença, auxiliaremos na configuração inicial e agendaremos seu treinamento.
24. O treinamento está incluído? — Sim. A ativação inicial inclui um treinamento remoto voltado à introdução do ambiente, fluxo de trabalho e recursos essenciais, realizado conforme o formato e a agenda definidos pela equipe Smart Dent.
25. O suporte técnico está incluído? — Sim, você terá suporte em português pelos canais oficiais da Smart Dent em horário comercial. O atendimento cobre o escopo técnico da licença (orientação, ativação, configuração e incidentes do software). Nota: O suporte não inclui a execução/desenho de casos para o laboratório, responsabilidade clínica ou manutenção de equipamentos não contratados.`;

const CANONICAL_MODULE_ITEMS: Array<{ name: string; application: string }> = [
  { name: "DentalCAD Core Version", application: "Coroas, pontes, copings, inlays, onlays, overlays, facetas, enceramentos, telescópicas e fluxos restauradores essenciais." },
  { name: "Virtual Articulator", application: "Simulação de movimentos mandibulares e análise de oclusão dinâmica." },
  { name: "Provisional Module", application: "Desenho de provisórios, incluindo estruturas do tipo eggshell com base em escaneamentos pré-operatórios." },
  { name: "TruSmile™ Module", application: "Visualização e renderização realista das restaurações." },
  { name: "ZRS Tooth Library", application: "Biblioteca adicional de formas dentais naturais." },
  { name: "Implant Module", application: "Pilares personalizados, coroas sobre implante e restaurações parafusadas." },
  { name: "Bar Module", application: "Desenho de barras simples e complexas para soluções implantossuportadas." },
  { name: "DICOM Viewer Module", application: "Visualização de dados volumétricos durante o processo de desenho. Não substitui o exoplan nem constitui ferramenta autônoma de diagnóstico." },
  { name: "Model Creator Module", application: "Criação de modelos físicos a partir de escaneamentos digitais, para impressão 3D." },
  { name: "Smile Creator Module", application: "Planejamento estético com integração de dados 2D e 3D." },
  { name: "Full Denture Module", application: "Desenho digital de próteses totais, incluindo fluxos compatíveis previstos no pacote." },
  { name: "Inspira™ Denture Tooth Library", application: "Biblioteca de dentes para fluxos digitais de prótese total, conforme disponibilidade da versão." },
  { name: "PartialCAD Module", application: "Desenho de estruturas metálicas ou digitais para próteses parciais removíveis." },
  { name: "Bite Splint Module", application: "Placas oclusais, night guards, splints e estruturas tabletop." },
  { name: "Jaw Motion Import Module", application: "Importação de movimentos reais de sistemas de registro mandibular e arco facial digital." },
];

const CANONICAL_FAQ_ITEMS: Array<{ q: string; a: string }> = [
  { q: "O que é o exocad RMS?", a: "RMS significa Regional Monthly Subscription (Assinatura Mensal Regional). É o modelo que permite ao seu laboratório utilizar a licença oficial e completa do exocad no Brasil através de uma assinatura mensal. Isso elimina a barreira do alto investimento inicial de uma licença perpétua, adequando-se perfeitamente ao seu fluxo de caixa." },
  { q: "A licença é oficial?", a: "Sim. A licença é fornecida dentro da parceria e dos procedimentos oficiais da exocad, com ativação e validação exclusiva para o território brasileiro." },
  { q: "A licença será minha para sempre?", a: "Não se trata de uma compra vitalícia ou perpétua. O cliente adquire o direito temporário de usar a licença oficial enquanto a assinatura estiver ativa. Ao interromper a mensalidade, o acesso ao software é pausado." },
  { q: "Preciso ter uma conta my.exocad?", a: "Sim. A conta deve ser obrigatoriamente vinculada ao cliente e estar cadastrada com dados e país compatíveis com o Brasil." },
  { q: "Como funciona o pagamento da Ativação Inicial?", a: "Para começar, você paga apenas o valor de Ativação e Implantação Inicial (de R$ 3.700 por R$ 2.390 na pré-venda). Este pagamento único no início já inclui o seu primeiro mês de uso da licença, além de todo o serviço de cadastramento, validação da conta, configuração, treinamento e acompanhamento de implantação pela Smart Dent." },
  { q: "Qual será o valor da minha mensalidade a partir do segundo mês?", a: "Após o período coberto pela Ativação Inicial, a sua assinatura entra no ciclo de recorrência mensal. Na condição promocional de lançamento, a mensalidade cai de R$ 2.390,00 para R$ 1.199/mês, debitada automaticamente no cartão." },
  { q: "O pagamento é seguro?", a: "Sim. O checkout e a cobrança são processados de forma 100% segura pela Stripe. A Smart Dent não recebe nem armazena os dados completos do seu cartão de crédito." },
  { q: "Quem fornece a licença e quem cobra?", a: "A licença, a ativação e o suporte local são realizados pela MMTech Brasil / Smart Dent. O pagamento é processado pela MMTech North America LLC por meio da Stripe, conforme os documentos de contratação." },
  { q: "Quem aparece no extrato do cartão?", a: "A descrição na sua fatura pode conter termos como MMTECH, SMART DENT, STRIPE ou LINK, dependendo do meio de pagamento e do banco emissor do seu cartão." },
  { q: "O que acontece se o cartão falhar na mensalidade?", a: "A Stripe e a Smart Dent poderão enviar avisos e realizar novas tentativas de cobrança. A continuidade ou renovação da licença depende da regularização do pagamento antes do próximo ciclo de faturamento da exocad." },
  { q: "Posso cancelar a assinatura?", a: "Sim, você pode cancelar seguindo os prazos e condições do contrato. O modelo RMS foi criado para oferecer previsibilidade sem amarras desnecessárias. Contudo, não há reembolso proporcional do período já iniciado, e uma contratação futura após o encerramento poderá exigir o pagamento de uma nova taxa de ativação." },
  { q: "O Ultimate Bundle inclui todos os produtos da exocad?", a: "O pacote reúne a maior amplitude de módulos do DentalCAD voltada para laboratórios e clínicos (como Implant Module, Model Creator, Smile Creator, PartialCAD, Bite Splint, Provisional, Full Denture, Bar, DICOM Viewer, entre outros). No entanto, não inclui produtos independentes (como exoplan, ChairsideCAD ou exocam), nem add-ons que não façam parte do pacote vigente." },
  { q: "Existe cobrança por caso ou taxa de exportação (click fees)?", a: "Não. O DentalCAD RMS Ultimate Lab Bundle permite um número ilimitado de casos e não possui click fees (taxas ocultas) para exportação." },
  { q: "Funciona com meu scanner, impressora ou fresadora?", a: "Sim. O DentalCAD possui arquitetura aberta e ampla compatibilidade com o mercado. A integração específica depende do equipamento, do formato de arquivo, das bibliotecas e do fluxo utilizados. Nossa equipe orientará essa análise durante a implantação." },
  { q: "Terei direito a atualizações do exocad?", a: "Sim. Enquanto a sua assinatura estiver ativa e regular, você terá acesso a todas as atualizações previstas no plano e disponibilizadas oficialmente pela exocad." },
  { q: "A inteligência artificial da exocad está incluída?", a: "Na atual promoção de lançamento, os assinantes ganham 30 Créditos de I.A. por mês. No entanto, é importante ressaltar que os serviços de IA e seus créditos dependem da versão do software, do tipo de licença e da disponibilidade regional definida pela exocad, não sendo garantidos permanentemente fora destas condições específicas." },
  { q: "Ser um assinante Smart Dent traz outros benefícios?", a: "Sim! Além do software completo, os assinantes ativos têm acesso a um pacote de cursos online completos e descontos exclusivos em toda a linha de resinas e insumos para odontologia digital do portfólio Smart Dent." },
  { q: "Posso usar em mais de um computador?", a: "Não. Cada licença RMS não é flutuante; ela é por seat e fica limitada a um usuário final e a um computador por vez. Mudanças de equipamento precisam ser avaliadas, comunicadas e autorizadas previamente." },
  { q: "Posso acessar a licença de fora do Brasil?", a: "Não. A modalidade RMS é estritamente regional e deve ser utilizada no Brasil. É proibido utilizar VPN, proxy, hospedagem remota (hosting) ou mecanismos semelhantes com a finalidade de mascarar ou contornar a localização geográfica, sob pena de suspensão." },
  { q: "Meu computador é compatível?", a: "A compatibilidade técnica será analisada durante o nosso onboarding. De qualquer forma, o cliente é responsável por manter o computador, o sistema operacional, a conexão de internet e demais requisitos de hardware em condições adequadas para rodar o software." },
  { q: "Preciso estar conectado à internet?", a: "Sim. A ativação inicial e a validação contínua da sua licença dependem de conexão com a internet para comunicação com os servidores da exocad." },
  { q: "Há uso de dongle físico (pen drive)?", a: "A licença pode utilizar um dongle USB ou outro mecanismo de licenciamento digital, conforme a solução disponibilizada pela exocad. Caso haja um dispositivo físico, ele é entregue para uso temporário, não transfere propriedade ao cliente, e deve ser guardado com segurança e devolvido quando solicitado." },
  { q: "Acabei de realizar o pagamento da Ativação. E agora?", a: "Bem-vindo ao ecossistema Smart Dent! Nossa equipe fará a conferência do pagamento e iniciará a implantação. Validaremos sua conta my.exocad, associaremos sua licença, auxiliaremos na configuração inicial e agendaremos seu treinamento." },
  { q: "O treinamento está incluído?", a: "Sim. A ativação inicial inclui um treinamento remoto voltado à introdução do ambiente, fluxo de trabalho e recursos essenciais, realizado conforme o formato e a agenda definidos pela equipe Smart Dent." },
  { q: "O suporte técnico está incluído?", a: "Sim, você terá suporte em português pelos canais oficiais da Smart Dent em horário comercial. O atendimento cobre o escopo técnico da licença (orientação, ativação, configuração e incidentes do software). Nota: O suporte não inclui a execução/desenho de casos para o laboratório, responsabilidade clínica ou manutenção de equipamentos não contratados." },
];

function isExocadContext(...parts: Array<string | null | undefined>): boolean {
  const hay = parts.filter(Boolean).join(" ").toLowerCase();
  return /exocad|dentalcad|\brms\b|ultimate\s*lab\s*bundle/.test(hay);
}

// Só a LP do DentalCAD (Ultimate Lab Bundle) usa os 15 módulos/25 FAQs canônicos.
// exoplan, ChairsideCAD etc. são produtos exocad diferentes.
function isDentalCadBundleContext(formCtx: string): boolean {
  const hay = formCtx.toLowerCase();
  if (/exoplan|chairside|exocam|guide\s*creator/.test(hay)) return false;
  return /dentalcad|dentcad|ultimate\s*lab\s*bundle/.test(hay);
}

function enforceCanonicalContent(content: any): any {
  if (!content || typeof content !== "object") return content;
  const modules = (content.modules && typeof content.modules === "object") ? content.modules : {};
  const faq = (content.faq && typeof content.faq === "object") ? content.faq : {};
  content.modules = {
    ...modules,
    eyebrow: modules.eyebrow ?? "O que está incluído",
    title: modules.title ?? "Um pacote para o laboratório inteiro",
    subtitle: modules.subtitle ?? "O Ultimate Lab Bundle reúne 15 módulos do DentalCAD — do fluxo restaurador básico até prótese total, implantes, barras, splints e planejamento estético.",
    items: CANONICAL_MODULE_ITEMS,
  };
  content.faq = {
    ...faq,
    title: faq.title ?? "Perguntas frequentes",
    items: CANONICAL_FAQ_ITEMS,
  };
  return content;
}

// Seções exclusivas da LP do exocad DentalCAD RMS. Em qualquer outra landing page
// elas ficam desabilitadas (o conteúdo é preservado, apenas não renderiza).
const EXOCAD_ONLY_SECTIONS = ["positioning", "conditions", "regionalRules", "implementation"] as const;

// O catálogo guarda especificações como array [{label,value}] OU objeto {chave: valor}.
function normalizeSpecs(raw: unknown): Array<{ label: string; value: string }> {
  const pretty = (k: string) => k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const val = (v: unknown) => (v && typeof v === "object" ? JSON.stringify(v) : String(v ?? "")).trim();
  if (Array.isArray(raw)) {
    return raw
      .map((s: any) => ({ label: String(s?.label ?? s?.name ?? "").trim(), value: val(s?.value) }))
      .filter((s) => s.label && s.value);
  }
  if (raw && typeof raw === "object") {
    return Object.entries(raw as Record<string, unknown>)
      .map(([k, v]) => ({ label: pretty(k), value: val(v) }))
      .filter((s) => s.label && s.value && s.value !== "null");
  }
  return [];
}

function buildComparisonFromRag(
  specs: Array<{ label?: string; value?: string }>,
  compare: unknown[],
): Record<string, unknown> | null {
  // 1) Comparativo real com concorrentes, quando o RAG traz linhas tabuladas.
  const cmpRows = (compare ?? [])
    .map((row) => {
      if (Array.isArray(row)) return row.map((c) => String(c ?? "").trim());
      if (row && typeof row === "object") return Object.values(row as Record<string, unknown>).map((c) => String(c ?? "").trim());
      return null;
    })
    .filter((r): r is string[] => !!r && r.length >= 2 && r.some((c) => c.length > 0));

  if (cmpRows.length) {
    const width = Math.max(...cmpRows.map((r) => r.length));
    const header = compare[0] && typeof compare[0] === "object" && !Array.isArray(compare[0])
      ? Object.keys(compare[0] as Record<string, unknown>).map((k) => k.replace(/_/g, " "))
      : ["Recurso", ...Array.from({ length: width - 1 }, (_, i) => `Opção ${i + 1}`)];
    return {
      title: "Tabela comparativa",
      subtitle: "Comparativo técnico oficial do produto.",
      columns: header.slice(0, width),
      rows: cmpRows.map((cells) => ({
        cells: Array.from({ length: width }, (_, i) => cells[i] ?? "—"),
      })),
    };
  }

  // 2) Fallback: especificações técnicas do catálogo.
  const specRows = (specs ?? [])
    .map((s) => ({ label: String(s?.label ?? "").trim(), value: String(s?.value ?? "").trim() }))
    .filter((s) => s.label && s.value);
  if (!specRows.length) return null;

  return {
    title: "Tabela comparativa",
    subtitle: "Especificações técnicas oficiais do produto.",
    columns: ["Especificação", "Valor"],
    rows: specRows.map((s) => ({ cells: [s.label, s.value] })),
  };
}

function applySpecsSections(
  content: any,
  specs: Array<{ label?: string; value?: string }>,
  compare: unknown[],
): any {
  if (!content || typeof content !== "object") return content;
  const enabled = { ...(content.sectionsEnabled ?? {}) };

  const comparison = buildComparisonFromRag(specs, compare);
  if (comparison) {
    content.comparison = comparison;
    enabled.comparison = true;
  }

  // Garante que a seção de Especificações Técnicas reflita sempre o catálogo atual.
  const specRows = (specs ?? []).filter((s) => s?.label && s?.value);
  if (specRows.length) {
    content.modules = {
      ...(content.modules ?? {}),
      eyebrow: content.modules?.eyebrow || "Especificações técnicas",
      title: content.modules?.title || "Especificações técnicas",
      items: specRows.map((s) => ({ name: String(s.label).trim(), application: String(s.value).trim() })),
    };
    enabled.modules = true;
  } else if (Array.isArray(content.modules?.items)) {
    // Remove módulos canônicos do DentalCAD que a IA possa ter copiado.
    const canon = new Set(CANONICAL_MODULE_ITEMS.map((m) => m.name));
    const items = content.modules.items.filter((m: any) => !canon.has(String(m?.name ?? "").trim()));
    content.modules = { ...content.modules, items };
    if (!items.length) enabled.modules = false;
  }

  content.sectionsEnabled = enabled;
  return content;
}

function applyNonExocadPolicy(
  content: any,
  specs: Array<{ label?: string; value?: string }>,
  compare: unknown[],
): any {
  if (!content || typeof content !== "object") return content;
  content.sectionsEnabled = { ...(content.sectionsEnabled ?? {}) };
  for (const key of EXOCAD_ONLY_SECTIONS) content.sectionsEnabled[key] = false;
  return applySpecsSections(content, specs, compare);
}

const CONTENT_SCHEMA_DOC = `Retorne APENAS JSON válido no schema abaixo. Nada de HTML, CSS, markdown, comentários, texto fora do JSON.

{
  "brandName": string (opcional, ex: "SMART DENT"),
  "resellerBadge": string OPCIONAL (ex: "Official Reseller exocad"),
  "nav": { "items": [ { "label": string, "anchor": string } ] (4-6 itens curtos, ex: Produto, Módulos, Como funciona, Preço, FAQ), "cta": string (ex: "Assinar Agora") },
  "hero": {
    "badge": string (obrigatório, ex: "Licença Oficial · RMS para o Brasil"),
    "eyebrow": string OPCIONAL (curto, uppercase),
    "headline": string (uma frase impactante, 6-14 palavras),
    "headlineParts": [ { "text": string, "highlight": boolean } ] (3-5 chunks que somados reconstroem a headline letra por letra; marque 1 chunk semanticamente central como highlight:true — será renderizado em gradiente roxo→laranja),
    "sub": string (uma frase de apoio, 12-24 palavras),
    "trustInline": [ { "icon": "shield"|"headphones"|"infinity"|"check"|"clock", "label": string } ] (2-4 selos inline curtos),
    "pricePill": { "label": string (ex: "Ativação + 1º mês"), "value": string (ex: "R$ 2.390"), "note": string OPCIONAL (ex: "depois"), "noteStrong": string OPCIONAL (ex: "R$ 1.199/mês") } (OPCIONAL — SÓ inclua se houver preço EXPLÍCITO no input; caso contrário OMITA),
    "primaryCta": string,
    "secondaryCta": string OPCIONAL,
    "productCardCaption": string OPCIONAL (ex: "Revenda Oficial exocad")
  },
  "positioning": { "eyebrow": string, "headline": string (use o placeholder literal "{strike}" onde entra o preço-âncora), "strikePrice": string OPCIONAL, "highlightPrice": string OPCIONAL, "body": string OPCIONAL } (OPCIONAL — SÓ quando o input compara preço anterior vs. atual),
  "howItWorks": { "title": string, "items": [ { "title": string, "desc": string } ] (exatamente 3 passos) },
  "price": {
    "ribbon": string (ex: "Ativação inicial"),
    "title": string,
    "priceLabel": string OPCIONAL (SÓ inclua se o briefing trouxer preço EXPLÍCITO),
    "priceNote": string OPCIONAL,
    "includes": string[] (4-7 itens),
    "cta": string,
    "footnote": string OPCIONAL
  },
  "benefits": { "title": string, "items": [ { "icon": "licenca"|"computador"|"treinamento"|"cartao"|"suporte"|"brasil"|"modulos"|"shield"|"sparkles"|"rocket"|"clock", "title": string, "desc": string } ] (6 itens) },
  "modules": { "eyebrow": string OPCIONAL (uppercase curto, ex: "O QUE ESTÁ INCLUÍDO"), "title": string, "subtitle": string, "items": [ { "name": string, "application": string } ], "footnote": string OPCIONAL } (OPCIONAL — só inclua se o input listar módulos/features explicitamente; NUNCA invente módulos além dos oficialmente listados),
  "regionalRules": { "title": string, "intro": string OPCIONAL, "items": string[], "footnote": string OPCIONAL } (OPCIONAL — regras de uso da licença; tom institucional e informativo, NUNCA ameaçador),
  "implementation": { "title": string, "subtitle": string OPCIONAL, "activation": { "title": string, "items": string[] }, "training": { "title": string, "body": string }, "support": { "title": string, "items": string[] } } (OPCIONAL — para treinamento, use exatamente: "Treinamento inicial remoto, conforme agenda e formato definidos pela Smart Dent, voltado à introdução ao ambiente, fluxo de trabalho e recursos essenciais do plano."),
  "testimonials": { "title": string, "items": [ { "quote": string, "author": string, "role": string } ] (2-3; OMITA se sem depoimentos reais) },
  "comparison": { "title": string, "subtitle": string OPCIONAL, "columns": string[] (3-5 colunas, primeira = "Recurso"), "rows": [ { "cells": string[] } ] (mesma quantidade de células que columns), "footnote": string OPCIONAL } (OPCIONAL — só inclua se o input trouxer comparativo com concorrentes),
  "faq": { "title": string, "items": [ { "q": string, "a": string } ] (5-8 itens genéricos; 25 itens obrigatórios quando o input for sobre exocad/RMS/Ultimate Lab Bundle/DentalCAD, usando a lista canônica abaixo) },
  "finalCta": { "headline": string, "sub": string, "cta": string },
  "legal": string
}

REGRAS CRÍTICAS:
- NUNCA invente preços, prazos, números, depoimentos ou dados fora do input.
- Sem preço explícito → OMITA priceLabel/priceNote e hero.pricePill.
- headline + headlineParts DEVEM ser consistentes: concatenar todos os "text" na ordem deve reproduzir "headline" letra por letra.
- positioning só quando o input compara preços; use exatamente "{strike}" como placeholder.
- Sem depoimentos reais → OMITA "testimonials".
- Tom Smart Dent: profissional, direto, PT-BR. Copy curta e potente.
- Icons apenas da lista permitida.
- SOMENTE para landing pages do DentalCAD / Ultimate Lab Bundle, a seção "modules" DEVE conter os 15 módulos canônicos abaixo. Para exoplan, ChairsideCAD ou qualquer outro produto, "modules" = especificações técnicas do produto do input; NUNCA use os módulos do DentalCAD.
- SOMENTE para landing pages do DentalCAD / Ultimate Lab Bundle, a seção "faq" DEVE conter as 25 FAQs canônicas abaixo. Para outros produtos, escreva FAQs do produto do input.

${CANONICAL_MODULES}

${CANONICAL_FAQS}`;

function buildSystemPrompt(form: { name: string; slug: string; form_purpose: string }) {
  return `Você é copywriter sênior da Smart Dent (odontologia digital premium). Sua tarefa é preencher o conteúdo estruturado de uma landing page.

O design é fixo (template React premium já feito). Você SÓ escreve o conteúdo em JSON.

${CONTENT_SCHEMA_DOC}

${CANONICAL_MODULES}

${CANONICAL_FAQS}

FORMULÁRIO ALVO: "${form.name}" — finalidade ${form.form_purpose} — slug ${form.slug}.`;
}

function summarizePlaybook(raw: string): { summary: string; parsed: any } | null {
  try {
    const p = JSON.parse(raw);
    return summarizePlaybookObject(p);
  } catch {
    return null;
  }
}

function summarizePlaybookObject(p: any): { summary: string; parsed: any } {
    const bi = p?.basic_info ?? {};
    const md = p?.marketing_data ?? {};
    const specs = Array.isArray(p?.technical_specs) ? p.technical_specs : [];
    const vars = Array.isArray(p?.product_variations) ? p.product_variations : [];
    const seo = p?.seo_data ?? {};
    const cmp = Array.isArray(p?.competitor_comparison) ? p.competitor_comparison : [];
    const clinical = Array.isArray(p?.clinical_indications) ? p.clinical_indications : [];
    const lines: string[] = [];
    lines.push(`Produto: ${bi.name ?? "(sem nome)"}`);
    if (bi.category || bi.subcategory) lines.push(`Categoria: ${[bi.category, bi.subcategory].filter(Boolean).join(" / ")}`);
    if (bi.brand) lines.push(`Marca: ${bi.brand}`);
    if (bi.price) lines.push(`Preço cheio: ${bi.currency ?? "BRL"} ${bi.price}`);
    if (bi.promo_price) lines.push(`Preço promocional: ${bi.currency ?? "BRL"} ${bi.promo_price}`);
    if (bi.description) lines.push(`\nDescrição oficial:\n${bi.description}`);
    if (md.sales_pitch) lines.push(`\nSales pitch (base editorial — respeite tom e argumentos):\n${md.sales_pitch}`);
    if (Array.isArray(md.benefits) && md.benefits.length) lines.push(`\nBenefícios: ${md.benefits.join(" | ")}`);
    if (Array.isArray(md.features) && md.features.length) lines.push(`\nFeatures: ${md.features.join(" | ")}`);
    if (Array.isArray(md.unique_selling_points) && md.unique_selling_points.length) lines.push(`\nDiferenciais (USPs): ${md.unique_selling_points.join(" | ")}`);
    if (Array.isArray(md.target_audience) && md.target_audience.length) lines.push(`\nPúblico-alvo: ${md.target_audience.join(" | ")}`);
    if (specs.length) {
      lines.push(`\nEspecificações técnicas (use como "modules.items" — name=label, application=value):`);
      for (const s of specs) lines.push(`- ${s?.label ?? ""}: ${s?.value ?? ""}`);
    }
    if (clinical.length) {
      lines.push(`\nIndicações clínicas: ${clinical.join(" | ")}`);
    }
    if (cmp.length) {
      lines.push(`\nComparativo com concorrentes (use como seção "comparison" — columns=cabeçalhos, rows=linhas):`);
      for (const row of cmp) lines.push(`- ${typeof row === "string" ? row : JSON.stringify(row)}`);
    }
    if (vars.length) {
      lines.push(`\nVariações do produto:`);
      for (const v of vars) lines.push(`- ${JSON.stringify(v)}`);
    }
    if (Array.isArray(seo.primary_keywords) && seo.primary_keywords.length) lines.push(`\nKeywords: ${seo.primary_keywords.join(", ")}`);
    if (seo.seo_title) lines.push(`SEO title: ${seo.seo_title}`);
    if (seo.seo_description) lines.push(`SEO description: ${seo.seo_description}`);
    return { summary: lines.join("\n"), parsed: p };
}

function buildUserPrompt(mode: "ai" | "briefing" | "playbook" | "rag", input: string) {
  if (mode === "briefing") {
    return `MODO: BRIEFING (fidelidade total).\n\nProduza o JSON de conteúdo baseado FIELMENTE no briefing abaixo — respeitando preços, ofertas, módulos e textos citados. Não invente nada que não esteja no briefing.\n\n=== BRIEFING ===\n${input}\n=== FIM DO BRIEFING ===`;
  }
  if (mode === "playbook" || mode === "rag") {
    const s = summarizePlaybook(input);
    if (!s) {
      return `MODO: PLAYBOOK.\n\nO JSON recebido é inválido — trate como briefing textual literal:\n\n${input}`;
    }
    return `MODO: ${mode === "rag" ? "RAG" : "PLAYBOOK"} (fidelidade máxima ao produto real do catálogo).

Você recebe o AI Playbook estruturado de um produto real. Preencha o JSON de conteúdo da landing page USANDO EXCLUSIVAMENTE os dados abaixo. Regras:

- Use o nome oficial do produto na headline/hero.
- Use o "Sales pitch" como base editorial do hero.sub, positioning.body e das descrições de benefícios — respeite tom, argumentos e vocabulário (pode encurtar, nunca inventar).
- Se houver "Preço cheio" e "Preço promocional", monte hero.pricePill (label="De R$ X por", value="R$ Y") e positioning.strikePrice / highlightPrice; senão OMITA priceLabel/pricePill.
- benefits.items (6) devem sair dos USPs / benefícios / features / sales pitch — nada inventado.
- modules.items DEVEM ser as especificações técnicas (name=label, application=value). NÃO use os módulos canônicos de exocad quando o produto não for exocad/DentalCAD.
- howItWorks: 3 passos coerentes com o produto (ex.: escaneia → envia ao slicer → imprime), extraídos do pitch/specs.
- Se o produto NÃO for exocad/DentalCAD/RMS, OMITA seções regionalRules e implementation (Smart Dent-genérico).
- faq (5-8) baseado em objeções típicas do pitch e specs. NUNCA use as 25 FAQs canônicas de exocad se o produto não for exocad.
 - Se houver "Comparativo com concorrentes", preencha a seção "comparison" com columns=["Recurso", "<nome do produto>", "Concorrente A", ...] e rows=[{cells:[...]}].
- finalCta coerente com o tom do sales pitch.
- legal: uma linha curta institucional Smart Dent.

=== PLAYBOOK RESUMIDO ===
${s.summary}
=== FIM DO PLAYBOOK ===`;
  }
  return `MODO: IA (expansão criativa).\n\nA ideia central da landing page é:\n\n${input}\n\nProduza o JSON de conteúdo com hero envolvente, prova social, benefícios e FAQ. NÃO invente preços — se não houver preço na ideia, omita priceLabel.`;
}

Deno.serve(async (req) => {
  { const __denied = await requireStaffOrService(req); if (__denied) return __denied; }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (!LOVABLE_API_KEY) {
    return new Response(JSON.stringify({ error: "Missing LOVABLE_API_KEY" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();
    const { form_id, mode } = body ?? {};
    let { input } = body ?? {};
    // RAG do produto: usados para montar a "Tabela comparativa" pós-geração.
    let ragSpecs: Array<{ label?: string; value?: string }> = [];
    let ragCompare: unknown[] = [];
    if (
      !form_id ||
      (mode !== "ai" && mode !== "briefing" && mode !== "playbook" && mode !== "rag")
    ) {
      return new Response(JSON.stringify({ error: "invalid_input" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (mode !== "rag" && (typeof input !== "string" || !input.trim())) {
      return new Response(JSON.stringify({ error: "invalid_input" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
    const { data: form, error: formErr } = await admin
      .from("smartops_forms")
      .select("id,name,slug,form_purpose,title,subtitle,product_catalog_id")
      .eq("id", form_id)
      .maybeSingle();

    if (formErr || !form) {
      return new Response(JSON.stringify({ error: "form_not_found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (mode === "rag") {
      const pcId = (form as any).product_catalog_id;
      if (!pcId) {
        return new Response(JSON.stringify({ error: "no_product_linked" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data: sysA } = await admin
        .from("system_a_catalog")
        .select("id,name,description,price,promo_price,currency,product_category,product_subcategory,technical_specs,extra_data,clinical_indications,keywords,image_url,external_id")
        .eq("id", pcId)
        .maybeSingle();
      if (!sysA) {
        return new Response(JSON.stringify({ error: "product_not_found" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data: pc } = await admin
        .from("products_catalog")
        .select("product_id,name,description,sales_pitch,benefits,features,target_audience,applications,faq,competitor_comparison,technical_specifications")
        .eq("system_a_product_id", (sysA as any).id)
        .maybeSingle();

      const merged = {
        product_id: (sysA as any).id,
        basic_info: {
          name: (pc as any)?.name || (sysA as any).name,
          description: (pc as any)?.description || (sysA as any).description,
          category: (sysA as any).product_category,
          subcategory: (sysA as any).product_subcategory,
          price: (sysA as any).price,
          promo_price: (sysA as any).promo_price,
          currency: (sysA as any).currency ?? "BRL",
        },
        marketing_data: {
          sales_pitch: (pc as any)?.sales_pitch ?? "",
          benefits: (pc as any)?.benefits ?? [],
          features: (pc as any)?.features ?? [],
          target_audience: (pc as any)?.target_audience ?? [],
          unique_selling_points: (pc as any)?.features ?? [],
        },
        // Cascata: tabela editada no catálogo (system_a_live) → sync do Sistema A
        // (extra_data.technical_specifications) → coluna technical_specs → products_catalog.
        technical_specs: (() => {
          const extra = ((sysA as any).extra_data ?? {}) as Record<string, any>;
          const sources = [
            extra?.system_a_live?.technical_specs,
            extra?.technical_specifications,
            (sysA as any).technical_specs,
            (pc as any)?.technical_specifications,
          ];
          for (const src of sources) {
            const n = normalizeSpecs(src);
            if (n.length) return n;
          }
          return [];
        })(),
        clinical_indications: (sysA as any).clinical_indications ?? [],
        competitor_comparison: (pc as any)?.competitor_comparison ?? [],
        applications: (pc as any)?.applications ?? [],
        faq_seed: (pc as any)?.faq ?? [],
        seo_data: {
          primary_keywords: (sysA as any).keywords ?? [],
        },
      };
      ragSpecs = Array.isArray((merged as any).technical_specs) ? (merged as any).technical_specs : [];
      ragCompare = Array.isArray((merged as any).competitor_comparison) ? (merged as any).competitor_comparison : [];
      input = JSON.stringify(merged);
    }

    // Cascade: GPT-5.5 → GPT-5.4 → Gemini 3.1 Pro → Gemini 3 Flash. Todos com JSON mode.
    const messages = [
      { role: "system", content: buildSystemPrompt(form) },
      { role: "user", content: buildUserPrompt(mode, input as string) },
    ];
    const callModel = async (model: string, opts: { priority?: boolean } = {}) => {
      const body: Record<string, unknown> = {
        model,
        messages,
        max_tokens: 8000,
        response_format: { type: "json_object" },
        stream: true,
      };
      if (!model.startsWith("openai/")) body.temperature = 0.55;
      if (opts.priority) body.service_tier = "priority";
      return migratedGatewayFetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Lovable-API-Key": LOVABLE_API_KEY,
        },
        body: JSON.stringify(body),
      });
    };

    // Consome o SSE do gateway e devolve o texto acumulado. Chamada bufferizada
    // estourava o limite de ~2min do runtime e o cliente recebia erro genérico.
    const readStream = async (res: Response): Promise<string> => {
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let out = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const chunk = JSON.parse(payload);
            out += chunk?.choices?.[0]?.delta?.content ?? "";
          } catch {
            // linha parcial/keep-alive — ignora
          }
        }
      }
      return out;
    };

    const cascade: Array<{ model: string; priority?: boolean }> = [
      { model: "google/gemini-3.8-flash" },
      { model: "openai/gpt-5.6-sol", priority: true },
      { model: "google/gemini-3.1-pro-preview" },
    ];

    let aiRes: Response | null = null;
    let usedModel = "";
    for (const step of cascade) {
      const t0 = Date.now();
      aiRes = await callModel(step.model, { priority: step.priority });
      console.log(`[lp-gen] ${step.model} status=${aiRes.status} in ${Date.now() - t0}ms mode=${mode}`);
      if (aiRes.ok) { usedModel = step.model; break; }
      if (![400, 402, 404, 429, 500, 502, 503].includes(aiRes.status)) break;
    }

    if (!aiRes || !aiRes.ok) {
      const errText = await aiRes.text();
      const status = aiRes.status;
      console.error(`[lp-gen] falha gateway status=${status} detail=${errText.slice(0, 300)}`);
      return new Response(
        JSON.stringify({
          error: status === 429 ? "rate_limited" : status === 402 ? "credits_exhausted" : "ai_error",
          detail: errText.slice(0, 500),
        }),
        { status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    let raw = await readStream(aiRes);
    raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
    console.log(`[lp-gen] modelo=${usedModel} chars=${raw.length}`);
    let content: unknown;
    try {
      content = JSON.parse(raw);
    } catch {
      // try to salvage — extract first {...} block
      const m = raw.match(/\{[\s\S]*\}/);
      if (m) {
        try {
          content = JSON.parse(m[0]);
        } catch {
          return new Response(
            JSON.stringify({ error: "ai_invalid_json", detail: raw.slice(0, 400) }),
            { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      } else {
        return new Response(
          JSON.stringify({ error: "ai_invalid_json", detail: raw.slice(0, 400) }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    // No modo playbook, as specs vêm do JSON colado.
    if (mode === "playbook" && !ragSpecs.length) {
      try {
        const p = JSON.parse(input as string);
        ragSpecs = normalizeSpecs(p?.technical_specs ?? p?.technical_specifications);
        if (!ragCompare.length && Array.isArray(p?.competitor_comparison)) ragCompare = p.competitor_comparison;
      } catch { /* briefing textual */ }
    }

    const formCtx = [form?.title, form?.subtitle, form?.name].filter(Boolean).join(" ");
    if (isDentalCadBundleContext(formCtx)) {
      // LP do DentalCAD Ultimate Lab Bundle: módulos e FAQ canônicos.
      content = enforceCanonicalContent(content);
    } else if (isExocadContext(input, formCtx)) {
      // Outros produtos exocad (ex.: exoplan RMS): mantém seções RMS, mas a
      // tabela técnica vem do produto, nunca dos módulos do DentalCAD.
      content = applySpecsSections(content, ragSpecs, ragCompare);
    } else {
      content = applyNonExocadPolicy(content, ragSpecs, ragCompare);
    }

    return new Response(JSON.stringify({ content }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ error: "unexpected", detail: (e as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
