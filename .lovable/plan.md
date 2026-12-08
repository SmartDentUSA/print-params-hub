# Idioma automático pelo país do visitante

## Como está hoje (conferido no código)

- A Base de Conhecimento já existe em três idiomas, cada um com seu endereço: `/base-conhecimento` (português), `/en/knowledge-base` (inglês) e `/es/base-conocimiento` (espanhol). Artigos e produtos do catálogo já têm campos traduzidos.
- O idioma é decidido só pelo endereço aberto. Quem recebe o link em português vê em português, mesmo estando no México ou nos EUA. Existe uma detecção pelo idioma do navegador, mas o endereço a sobrescreve.
- As landing pages de produto (`/lp/...`) existem apenas em português: não há campos de tradução nem troca de idioma nelas.
- O site público (www) já passa por uma camada que conhece o país de cada visita a partir do IP, sem precisarmos guardar o IP.

## O que o visitante passa a ver

1. Na primeira visita, o sistema identifica o país pelo IP e escolhe o idioma:
   - Brasil, Portugal e países de língua portuguesa: português
   - Espanha e América Latina de língua espanhola: espanhol
   - Demais países: inglês
   - País não identificado: idioma do navegador; se não for nenhum dos três, português
2. Base de Conhecimento: o visitante é levado para o endereço do idioma dele, mantendo a mesma aba, categoria ou artigo.
3. Landing pages de produto: o mesmo endereço mostra o texto no idioma do visitante.
4. A escolha manual sempre vence: se a pessoa trocar o idioma no seletor, isso fica salvo e o país não muda mais a escolha.
5. Um link aberto já em inglês ou espanhol é respeitado; só o endereço padrão em português é ajustado pelo país.

## Etapas

### 1. Identificação do país
- Criar uma consulta leve no site público que devolve apenas o código do país da visita (ex.: `BR`, `MX`, `US`). O IP não é gravado nem enviado ao navegador.
- Guardar o resultado durante a visita para não consultar a cada página.
- Regra única "país → idioma", com teste automático cobrindo os casos acima.

### 2. Base de Conhecimento
- Aplicar a regra na abertura: sem escolha manual salva e em endereço português, levar ao endereço equivalente no idioma do país.
- Seletor de idioma passa a gravar "escolha manual".
- Buscadores e pré-visualizações de link (Google, WhatsApp etc.) nunca são redirecionados, e os avisos de idiomas alternativos já existentes são mantidos — assim o SEO em português não é afetado.

### 3. Landing pages de produto
- Adicionar tradução em inglês e espanhol para os textos da landing (título, subtítulo, blocos, botões).
- Tradução gerada automaticamente ao salvar a landing, com possibilidade de revisar e corrigir no editor (que continua em português). Sem tradução pronta, a página mostra o português.
- Textos fixos da página (rótulos, mensagens) entram nos dicionários de idioma existentes.
- As perguntas do formulário e os valores enviados ao CRM não mudam: apenas a apresentação é traduzida, sem campos novos e sem alterar origem, produto de interesse ou Regra de Ouro.
- Preços não entram em textos gerados por IA.

### 4. Conferência
- Testar no navegador simulando Brasil, México e EUA, no computador e no celular: primeira visita, troca manual, link direto em outro idioma e visita de buscador.

## Pontos de atenção

- IP indica o país, não o idioma da pessoa (um brasileiro viajando verá inglês até trocar). Por isso o seletor fica sempre visível e a escolha é lembrada.
- VPN e redes corporativas podem indicar país errado; o fallback é o idioma do navegador.
- A etapa 3 é a maior: depende de traduzir o conteúdo de cada landing. As etapas 1 e 2 podem ser entregues antes, sozinhas.

## Detalhes técnicos

- País: cabeçalho `x-vercel-ip-country` lido em uma função `api/geo` (ou no `middleware.ts`, hoje restrito a `/`), resposta `{country}` com `Cache-Control: private`; no domínio admin (Lovable) não há esse cabeçalho, então vale o fallback do navegador — páginas públicas já redirecionam para o www.
- `LanguageContext`: nova chave `language_manual` no armazenamento local; ordem de prioridade manual > idioma do endereço (`/en`, `/es`) > país > navegador > `pt`.
- `KnowledgeBase.tsx`: hoje faz `setLanguage(lang)` pela rota; o redirecionamento por país acontece antes, só em rotas `pt`, com `navigate(..., {replace: true})` preservando `tab`, `cat`, letra e slug; ignorado para user-agents de bots (lista já usada no `middleware.ts`).
- Landing: migration adicionando campos de tradução em `smartops_form_landing_pages` (conteúdo `en`/`es` em JSON espelhando os campos de texto atuais), com GRANT/RLS iguais aos atuais; função de tradução via Lovable AI Gateway chamada ao salvar; `PublicLandingPage.tsx` escolhe o conteúdo pelo idioma com fallback em português.
- `lead_page_views` e métricas de formulário continuam por formulário/host normalizado; idioma não divide totais.

## Ideias opcionais

- Registrar país e idioma exibido nas visitas para relatório de alcance internacional.
- Traduzir também as perguntas dos formulários das landings (somente rótulos, valores canônicos preservados).
