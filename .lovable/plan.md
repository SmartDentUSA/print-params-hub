# BEYOND DIGITAL — Implementação da Fase P0

Base: sua autorização da Fase P0 e a auditoria já feita. Evento de lançamento: CIOSP 2027 (27–30/01/2027). Execução por etapas: ao fim de cada uma entrego as evidências e paro até você aprovar a seguinte.

## Proteções válidas em todas as etapas

- Página da TV das palestras: nenhum arquivo, dado ou comportamento alterado; teste de regressão a cada etapa.
- Regra de Ouro e origem original do lead intactas; novas interações registradas à parte.
- Nenhuma base nova de profissionais: a comunidade aponta para o cadastro central.
- Nada duplicado ao repetir automações; eventos existentes recebem os recursos sem recriação.
- Nenhuma mídia publicada automaticamente; jornada pública fechada até homologação e termo aprovado.

## Etapas

### Etapa 1 — Padronização dos eventos
- Slug automático, único e editável; o endereço antigo continua funcionando quando o slug muda.
- Novos dados do evento: objetivos, orçamento, responsáveis, cronograma e fase do ciclo de vida (10 fases).
- Recursos por evento, liga/desliga: formulários aplicáveis, comunidade BEYOND DIGITAL, brindes e benefícios.
- Botão "Completar estrutura" que gera só o que falta (Drive, formulários, landing rascunho, links), sem duplicar.
- Aplicar ao CIOSP 2027, que hoje está sem slug.

### Etapa 2 — Rastreabilidade
- Links e QR Codes por canal e por formulário, cada um com identificador próprio e ligado ao evento.
- Conferir e garantir a gravação de todos os UTMs, incluindo UTM Content, e da versão do formulário em cada resposta.
- Registro da cadeia evento → campanha → canal → link/QR → landing → formulário → resposta → profissional → participação.
- Receita originada x influenciada: definida nesta etapa como regra de cálculo (originada = primeira origem é o evento; influenciada = participou depois de já ter origem), exibida no painel só no P1.

### Etapa 3 — Comunidade BEYOND DIGITAL
- Vínculo permanente de pertencimento ao movimento, preso ao cadastro central.
- Participações por evento (várias por pessoa), com histórias, depoimentos e mídias.
- Estrutura de brindes e benefícios por evento (modelos, cores, tamanhos, estoque, reservas, entregas, movimentações), só os dados; a tela de gestão fica no P1. Tamanho guardado na reserva.
- Entrar na comunidade não cria oportunidade comercial.

### Etapa 4 — Formulário público e identificação segura
- Formulário "BEYOND DIGITAL" criado no gerenciador existente, com perguntas já existentes, ligado ao evento.
- Identificação por celular e e-mail: a tela nunca mostra dados do cadastro encontrado; o vínculo é feito internamente. Sem correspondência segura, vira cadastro simplificado; caso duvidoso vai para revisão manual.
- Entrada dessas respostas fora do funil de Vendas, registrando a participação e a interação na timeline.

### Etapa 5 — Autorização de imagem e envio de arquivos
- Termo versionado, separado do consentimento comercial; versão 1 marcada "em validação jurídica".
- Registro de participante, finalidade, versão, data, horário, arquivos e revogação; revogar tira o material de qualquer uso público controlado.
- Envio de fotos e vídeos com limites de tamanho, quantidade e formato, conferência do conteúdo real do arquivo, armazenamento privado e acesso só da equipe.
- Pasta individual do participante no Drive do evento, criada uma única vez.
- Confirmação de recebimento ao participante.

### Etapa 6 — Landing inicial
- Página BEYOND DIGITAL. — Real People. Real Stories. Real Impact., com a identidade enviada, informações do CIOSP 2027, chamada para participar, formulário integrado e confirmação.
- Feita na estrutura de landing pages existente; fica em rascunho até a homologação.

### Etapa 7 — Homologação P0
- Cenários: criar evento; repetir criação; cliente existente; novo participante; envio público; revogação; QR por canal; venda posterior; TV sem regressão.

## Evidências entregues ao fim de cada etapa

Arquivos e telas alterados; tabelas, funções e regras de acesso criadas ou alteradas; testes executados e resultado; verificação de duplicidade, segurança, rastreabilidade e compatibilidade com eventos existentes; pendências e limitações. Nada é dado como homologado só por estar implementado.

## Pendências suas (não bloqueiam as etapas 1 a 3)

- Validação jurídica do termo de imagem (bloqueia a liberação pública).
- Aprovação da pergunta "tamanho da camiseta" e das regras de distribuição (fica fora do formulário até lá).
- Limites de envio: proponho 10 arquivos por participação, fotos até 15 MB (JPG, PNG, HEIC) e vídeos até 200 MB (MP4, MOV).
- Programação do CIOSP 2026 (só para o P1).

## Fora desta fase

P1: curadoria, palestrantes, seis pilares, landing completa, galeria, testeira LED, gestão de benefícios, painel. P2: agenda pessoal, PDF, IA e comparativos.

## Detalhes técnicos

- Estado confirmado: `smartops_events` sem slug no CIOSP e sem colunas de fase, orçamento, objetivos ou responsáveis; gatilho de inserção gera os 3 formulários; `event-drive-media-upload` exige sessão; `event_participants` vazia e sem tela; nenhuma tabela de comunidade, consentimento ou brindes. Gravação de `utm_content` na entrada do lead ainda não confirmada: é o primeiro passo da etapa 2.
- Etapa 1: migração com colunas novas em `smartops_events`, tabela de aliases de slug (mesmo padrão dos aliases de distribuição) e função idempotente de provisionamento; `EventAgendaTV` e `EventPublicAgenda` não são editados, apenas resolvem o slug como hoje.
- Etapa 2: tabela de links rastreáveis por evento/formulário/canal reutilizando o encurtador existente; coluna de versão em `smartops_forms` copiada para a resposta; ajuste em `smart-ops-ingest-lead` seguindo o AGENTS.md da função.
- Etapa 3: tabelas `community_members` (lead_id único, canônico, `merged_into IS NULL`), `community_participations` (membro + evento, única), `event_benefits`, `event_benefit_stock`, `event_benefit_reservations`, `event_benefit_movements`; RLS só equipe; sem acesso anônimo.
- Etapa 4: nova finalidade de formulário `comunidade`, roteada no ingest para um handler próprio (sem lia-assign, sem deal), como já ocorre com `distribuicao` e `kol_expansao`; função pública de identificação que devolve apenas um token de participação.
- Etapa 5: tabelas `image_consent_terms` (versões) e `image_consents`; bucket privado; função pública de envio validando token, tipo real do arquivo e limites por participação; cópia para o Drive pela função de pastas existente; `event_drive_media` ganha vínculo com a participação.
- Etapa 6: `smartops_form_landing_pages` ligada ao formulário da comunidade, com `resolveAssetUrl` para imagens no www.
- Testes: unitários para slug, idempotência, roteamento sem deal, identificação sem vazamento e limites de envio; conferência no navegador das telas e regressão da TV.
