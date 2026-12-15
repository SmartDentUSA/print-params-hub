# BEYOND DIGITAL — Implementação da Fase P0

Base: sua autorização da Fase P0 e a auditoria já feita. Evento de lançamento: CIOSP 2027 (27–30/01/2027). Execução por etapas: ao fim de cada uma entrego as evidências e paro até você aprovar a seguinte.

## Proteções válidas em todas as etapas

- Página da TV das palestras: nenhum arquivo, dado ou comportamento alterado; teste de regressão a cada etapa.
- Regra de Ouro e origem original do lead intactas; novas interações registradas à parte.
- Nenhuma base nova de profissionais: a comunidade aponta para o cadastro central.
- Nada duplicado ao repetir automações; eventos existentes recebem os recursos sem recriação.
- Nenhuma mídia publicada automaticamente; jornada pública fechada até homologação e termo aprovado.

## Etapas

### Etapa 1 — Padronização universal dos eventos (autorizada; única a executar agora)
Vale para qualquer evento, nacional ou internacional, com ou sem BEYOND DIGITAL. CIOSP 2027 é o primeiro a usar.
- Slug automático, único e editável; endereços antigos continuam abrindo quando o slug muda.
- Dados novos do evento: objetivos, orçamento, responsáveis e cronograma.
- Ciclo de vida em dez fases (Criação, Planejamento, Infraestrutura, Programação, Divulgação, Pré-evento, Execução, Pós-evento, Conversão comercial, Inteligência e encerramento), cada uma com status, responsáveis, prazo, pendências e histórico de alterações. Encerrar o evento não interrompe o acompanhamento comercial.
- Painel de infraestrutura do evento (só equipe) com a situação de cada recurso: cadastro, Drive, formulários, landing, links rastreáveis, QR Codes, campanhas, palestrantes, programação, TV, comunidade, brindes e indicadores. Estados: Não aplicável, Pendente, Configurado, Em validação, Homologado, Erro. "Homologado" só é marcado por pessoa, nunca automático.
- Botão "Completar estrutura": gera só o que falta, sem duplicar nem sobrescrever o que já existe. Nesta etapa cobre slug, fases, Drive e formulários; landing, links e QR aparecem como Pendente até as etapas 2 e 6.
- Aplicação ao CIOSP 2027 e conferência dos demais eventos existentes.
- TV: nenhum arquivo, tela ou dado da TV alterado; teste de regressão antes e depois, incluindo os endereços atuais.

Critérios obrigatórios desta etapa (seus, de 15/12):
- Usar o evento CIOSP 2027 existente, sem criar outro; preservar os 3 formulários, seus IDs e vínculos; preservar dados e relacionamentos de todos os eventos.
- Provisionamento testado em execuções repetidas e simultâneas; falha parcial permite completar só o que ficou pendente.
- Registro de cada operação de provisionamento: resultado, erros, responsável e horário.
- Objetivos, orçamento e responsáveis ficam vazios até alguém preencher; nada fictício. Nenhum recurso marcado como homologado automaticamente.
- Auditoria de regras de acesso, permissões e funções com privilégio elevado: nenhuma função administrativa executável por anônimo.
- TV e agenda pública existentes não são alteradas. Se os endereços antigos de slug exigirem mexer nelas, interrompo só essa parte e apresento alternativas.
- Entrega final inclui também o comparativo antes/depois e os testes de segurança e permissões.

Evidências desta etapa: arquivos modificados, migrações, funções e regras de acesso, capturas das telas administrativas, teste de repetição sem duplicar, compatibilidade com eventos existentes, regressão da TV, resultado no CIOSP 2027, pendências e limitações, e procedimento de reversão. Depois disso paro e aguardo sua aprovação para a Etapa 2.

### Etapa 2 — Rastreabilidade
- Links e QR Codes por canal e por formulário, cada um com identificador próprio e ligado ao evento.
- Conferir e garantir a gravação de todos os UTMs, incluindo UTM Content, e da versão do formulário em cada resposta.
- Registro da cadeia evento → campanha → canal → link/QR → landing → formulário → resposta → profissional → participação.
- Atribuição separada, sem dupla contagem: origem original do lead, origem da oportunidade, eventos que influenciaram a oportunidade, receita originada e receita influenciada. Cliente existente pode gerar nova oportunidade originada pelo evento. Exibição no painel só no P1.

### Etapa 3 — Comunidade BEYOND DIGITAL
- Vínculo permanente de pertencimento ao movimento, preso ao cadastro central.
- Registro consolidado por profissional e evento, aceitando várias respostas, interações, envios e atividades, sem sobrescrever os anteriores.
- Estrutura de brindes e benefícios por evento (modelos, cores, tamanhos, estoque, reservas, entregas, movimentações), só os dados; a tela de gestão fica no P1. Tamanho guardado na reserva.
- Entrar na comunidade não cria oportunidade comercial.

### Etapa 4 — Formulário público e identificação segura
- Formulário "BEYOND DIGITAL" criado no gerenciador existente, com perguntas já existentes, ligado ao evento.
- Identificação por celular e e-mail seguida de verificação de identidade (código enviado ao próprio contato cadastrado): conhecer os dados de alguém não basta para vincular mídia, autorização ou participação. A tela nunca mostra dados do cadastro. Sem verificação, vira cadastro simplificado ou revisão manual.
- Entrada dessas respostas fora do funil de Vendas, registrando a participação e a interação na timeline.

### Etapa 5 — Autorização de imagem e envio de arquivos
- Termo versionado, separado do consentimento comercial; versão 1 marcada "em validação jurídica".
- Registro de participante, finalidade, versão, data, horário, arquivos e revogação; revogar tira o material de qualquer uso público controlado.
- Envio de fotos e vídeos com os limites aprovados (10 arquivos; fotos JPG/PNG/HEIC até 15 MB; vídeos MP4/MOV até 200 MB), ajustáveis pela administração sem mexer em código, conferência do conteúdo real do arquivo, armazenamento privado e acesso só da equipe.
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
- Antes da abertura pública: validar compatibilidade, processamento, segurança, armazenamento e custos do envio de arquivos.
- Programação do CIOSP 2026 (só para o P1).

## Fora desta fase

P1: curadoria, palestrantes, seis pilares, landing completa, galeria, testeira LED, gestão de benefícios, painel. P2: agenda pessoal, PDF, IA e comparativos.

## Detalhes técnicos

- Estado confirmado: `smartops_events` sem slug no CIOSP e sem colunas de fase, orçamento, objetivos ou responsáveis; gatilho de inserção gera os 3 formulários; `event-drive-media-upload` exige sessão; `event_participants` vazia e sem tela; nenhuma tabela de comunidade, consentimento ou brindes. Gravação de `utm_content` na entrada do lead ainda não confirmada: é o primeiro passo da etapa 2.
- Etapa 1: migração com colunas `objectives`, `budget`, `owners`, `schedule`, `resource_settings` em `smartops_events`; tabelas `smartops_event_slug_aliases`, `smartops_event_phases` (10 linhas por evento, únicas por evento+fase), `smartops_event_phase_history` (preenchida por gatilho) e `smartops_event_resource_status` (única por evento+recurso; estado manual de validação/homologação separado do estado detectado); função `fn_event_complete_structure(event_id)` idempotente, só admin; slug gerado por gatilho apenas quando vazio; RLS e grants só para equipe, nada para anônimo. `EventAgendaTV.tsx` e `EventPublicAgenda.tsx` não são editados: antes de escrever, conferir como resolvem o slug e, se um alias exigir mudança neles, parar e consultar você. Reversão: migração inversa documentada (colunas e tabelas novas removíveis sem tocar dados existentes) e restauração do slug anterior do CIOSP (vazio).
- Etapa 1, complementos: `fn_event_complete_structure` usa trava por evento (advisory lock) e `ON CONFLICT DO NOTHING`; tabela `smartops_event_provisioning_log` (evento, recurso, ação, resultado, erro, executado por, horário) só para equipe; `REVOKE EXECUTE ... FROM PUBLIC, anon` em toda função nova e conferência das funções SECURITY DEFINER tocadas; testes automatizados de repetição, concorrência, retomada após falha e chamada anônima negada.
- Etapa 2: tabela de links rastreáveis por evento/formulário/canal reutilizando o encurtador existente; coluna de versão em `smartops_forms` copiada para a resposta; ajuste em `smart-ops-ingest-lead` seguindo o AGENTS.md da função.
- Etapa 3: tabelas `community_members` (lead_id único, canônico, `merged_into IS NULL`), `community_participations` (membro + evento, única), `event_benefits`, `event_benefit_stock`, `event_benefit_reservations`, `event_benefit_movements`; RLS só equipe; sem acesso anônimo.
- Etapa 4: nova finalidade de formulário `comunidade`, roteada no ingest para um handler próprio (sem lia-assign, sem deal), como já ocorre com `distribuicao` e `kol_expansao`; função pública de identificação que devolve apenas um token de participação.
- Etapa 5: tabelas `image_consent_terms` (versões) e `image_consents`; bucket privado; função pública de envio validando token, tipo real do arquivo e limites por participação; cópia para o Drive pela função de pastas existente; `event_drive_media` ganha vínculo com a participação.
- Etapa 6: `smartops_form_landing_pages` ligada ao formulário da comunidade, com `resolveAssetUrl` para imagens no www.
- Testes: unitários para slug, idempotência, roteamento sem deal, identificação sem vazamento e limites de envio; conferência no navegador das telas e regressão da TV.
