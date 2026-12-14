# Auditoria — WE ARE DIGITAL / CIOSP 2027

Somente leitura. Nada foi alterado no sistema. Evento conferido: 44º Congresso Internacional de Odontologia de São Paulo (27–30/01/2027).

## Resultado por item do documento

| Item | O que já existe | O que falta |
|---|---|---|
| Evento | Ativo, tipo feira/congresso, 08h–19h, 4 dias, estande J161, capa PT/EN/ES, texto "sobre" em PT | Endereço público (slug) vazio; textos EN/ES vazios; sem campos de objetivo, orçamento e responsáveis |
| Rito de criação | Formulário de distribuição é criado sozinho ao criar o evento; existem rotinas para clonar o de leads e o de KOL Expansão; criação de pastas no Drive | Não há um passo único que gere tudo e possa ser repetido sem duplicar; reexecução ainda não testada |
| Formulários | 3 ativos e ligados ao evento: Cadastro de leads (11 campos), KOL Expansão (13), Distribuição (24); QR Code por formulário | 0 respostas e 0 landing pages ligadas; formulário WE ARE DIGITAL (participação) não existe |
| Rastreabilidade | Formulários guardam origem e UTM (source, medium, campaign, term); campanhas podem ser ligadas ao evento; links curtos | Sem link/QR por canal registrado para o evento; utm_content e versão do formulário a confirmar |
| CRM | Regra de Ouro, origem congelada, distribuição em funil próprio, KOL Expansão no funil KOL | Encaminhamento de "comunidade" e "educação" não existe; receita originada x influenciada por evento não é separada |
| Palestrantes | Página de autoagendamento, convites, regras 45 min + 30 min, cadastro de profissionais com nome artístico | 0 convites, 0 horários, lista de palestrantes vazia; sem campo de pilar; nenhum evento CIOSP 2026 cadastrado para recuperar temas |
| TV | Página da TV e agenda pública do evento existentes, lendo o próprio evento | Depende do slug; nada a construir — apenas teste de regressão |
| Landing oficial | Agenda pública em /evento/… | Landing única com pilares, especialistas, comunidade, experiências e "minha agenda" não existe |
| Comunidade | Sorteio público e formulários já registram autorização | Página "Faça parte", identificação segura, envio público de foto/vídeo, registro e revogação de autorização de imagem não existem; hoje o envio de mídia exige login da equipe |
| Drive | Pasta do evento criada com 32 destinos; envio de mídia com legenda por IA (usado no IN26: 552 mídias; CIPRO: 99) | 0 mídias no CIOSP; sem pasta por participante, sem status aprovado/editado/publicado, sem curadoria |
| Testeira LED / galeria | Nada | Tudo |
| Indicadores | Métricas por formulário, campanhas por evento, tabelas de participantes e vendas de evento (144 vendas de IN26 e CIPRO) | Tabelas de participantes/vendas sem tela; sem custo do evento, CPL, CAC, ROI; sem painel único do evento |
| IA e comparativos | Painéis de IA do evento (texto e imagem) | Resumos de perfil, objeções e comparação entre edições |

## Pontos de atenção

- O lançamento nos grupos (15/12) depende de um link funcional que ainda não existe: sem slug, sem landing e sem formulário de participação.
- Envio público de fotos e vídeos mexe com dados pessoais e imagem: precisa de autorização registrada e de limites de envio antes de abrir ao público.
- Itens marcados "a confirmar" precisam de uma segunda leitura antes de virar tarefa.

## Ordem sugerida de construção (após sua aprovação de cada etapa)

1. Definir o slug do evento e ligar os 3 formulários a links/QR por canal.
2. Formulário e página de participação WE ARE DIGITAL, com autorização de imagem e envio para pasta individual no Drive.
3. Curadoria (recebido, aprovado, editado, publicado).
4. Convites e programação dos palestrantes, com pilares; teste de regressão da TV.
5. Landing única do evento.
6. Painel do evento com custo, CPL, CAC e receita originada/influenciada.
7. Galeria, testeira LED, agenda pessoal, PDF e IA.

## Detalhes técnicos

- Evento: `smartops_events` id `1987fd7b-…a133`; `slug` nulo; `speakers` vazio; `speaker_rules` 45/30; `drive_subfolders` com 32 chaves.
- Formulários: `smartops_forms` com `event_id` (finalidades `feira_evento`, `kol_expansao`, `distribuicao`); 0 linhas em `smartops_form_landing_pages` e `lead_form_submissions`.
- Gatilho em `smartops_events`: só `trg_event_clone_distribuicao_form`; `fn_clone_lead_form_for_event` e `fn_clone_kol_expansao_form_for_event` existem, ponto de chamada a confirmar.
- `event-drive-media-upload` valida sessão do usuário (sem envio anônimo); `event_drive_media.status` é técnico, não de curadoria.
- `event_participants` (0 linhas) e `event_sales` (144) só aparecem nos tipos gerados, sem tela.
- TV (`/agenda-tv/:slug`) e agenda (`/evento/:slug`) leem `smartops_events` direto; não tocar.
- Sem tabelas de consentimento de imagem, galeria ou orçamento de evento.
