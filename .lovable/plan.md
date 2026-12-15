# Auditoria — BEYOND DIGITAL / CIOSP 2027

Somente leitura. Nada foi alterado no sistema. Base: documento BEYOND DIGITAL e o arquivo "Fluxo padrão de eventos". Evento conferido: 44º Congresso Internacional de Odontologia de São Paulo (27–30/01/2027).

Nome da campanha: **BEYOND DIGITAL.** — Real People. Real Stories. Real Impact. (substitui "WE ARE DIGITAL" dos documentos enviados). O nome ainda não aparece em nenhum formulário, página ou texto do sistema.

## Resultado por item do documento

| Item | O que já existe | O que falta |
|---|---|---|
| Evento | Ativo, tipo feira/congresso, 08h–19h, 4 dias, estande J161, capa PT/EN/ES, texto "sobre" em PT | Endereço público (slug) vazio; textos EN/ES vazios; sem campos de objetivo, orçamento e responsáveis; sem as 10 fases do ciclo de vida (hoje só ativo/inativo) |
| Rito de criação | Ao criar o evento, os 3 formulários (leads, KOL Expansão, distribuição) nascem sozinhos; criação de pastas no Drive conforme os dias | Formulários sempre criados, sem escolher por tipo de evento; landing rascunho, links e QR por canal não são gerados; repetir o processo sem duplicar ainda não testado |
| Formulários | 3 ativos e ligados ao evento: Cadastro de leads (11 campos), KOL Expansão (13), Distribuição (24); QR Code por formulário | 0 respostas e 0 landing pages ligadas; formulário BEYOND DIGITAL (participação) não existe |
| Rastreabilidade | Formulários guardam origem e UTM (source, medium, campaign, term); campanhas podem ser ligadas ao evento; links curtos | Sem link/QR por canal para o evento; UTM Content é lido pela página, mas a gravação na entrada do lead precisa ser confirmada; formulário sem número de versão; QR sem identificador próprio |
| CRM | Regra de Ouro, origem congelada, distribuição em funil próprio, KOL Expansão no funil KOL | Encaminhamento de "comunidade" e "educação" não existe; receita originada x influenciada por evento não é separada |
| Palestrantes | Página de autoagendamento, convites, regras 45 min + 30 min, cadastro de profissionais com nome artístico | 0 convites, 0 horários, lista de palestrantes vazia; sem campo de pilar; nenhum evento CIOSP 2026 cadastrado para recuperar temas |
| TV | Página da TV e agenda pública do evento existentes, lendo o próprio evento | Depende do slug; nada a construir — apenas teste de regressão |
| Landing oficial | Agenda pública em /evento/… | Landing única com pilares, especialistas, comunidade e experiências não existe; agenda do visitante e PDF também não |
| Comunidade | Sorteio público e formulários já registram autorização | Página "Faça parte", identificação segura, envio público de foto/vídeo, registro e revogação de autorização de imagem não existem; hoje o envio de mídia exige login da equipe |
| Drive | Pasta do evento criada com 32 destinos; envio de mídia com legenda por IA (usado no IN26: 552 mídias; CIPRO: 99) | 0 mídias no CIOSP; sem pasta por participante, sem status aprovado/editado/publicado, sem curadoria |
| Testeira LED / galeria | Nada | Tudo |
| Indicadores | Métricas por formulário, campanhas por evento, tabelas de participantes e vendas de evento (144 vendas de IN26 e CIPRO) | Tabelas de participantes/vendas sem tela; sem custo do evento, CPL, CAC, ROI; sem painel único do evento |
| IA e comparativos | Painéis de IA do evento (texto e imagem) | Resumos de perfil, objeções e comparação entre edições |

## Pontos de atenção

- O lançamento nos grupos (15/12) depende de um link funcional que ainda não existe: sem slug, sem landing e sem formulário de participação.
- Envio público de fotos e vídeos mexe com dados pessoais e imagem: precisa de autorização registrada e de limites de envio antes de abrir ao público.
- Itens marcados "a confirmar" precisam de uma segunda leitura antes de virar tarefa.

## Distinção de arquitetura (terceiro arquivo)

BEYOND DIGITAL é um movimento permanente; o CIOSP 2027 é só o lançamento. A comunidade precisa de cadastro próprio, independente do evento, com histórico de participações em vários eventos. Hoje não existe nada disso: nem cadastro da comunidade, nem autorização de imagem, nem controle de camisetas (tamanho, modelo, status, retirada, estoque).

## Ordem de construção (a do seu arquivo, após aprovação de cada etapa)

P0
1. Slug e endereço público do evento.
2. Criação padronizada de eventos, repetível sem duplicar e com formulários conforme o tipo.
3. Rastreabilidade de formulários, links e QR Codes por canal.
4. Cadastro da comunidade BEYOND DIGITAL (inclui camisetas).
5. Formulário público de participação, reutilizando perguntas existentes.
6. Identificação segura de clientes existentes, sem duplicar nem sobrescrever origem.
7. Autorização de imagem (com revogação) e envio para pasta individual no Drive.
8. Landing inicial para divulgação.

P1
9. Curadoria de fotos e vídeos. 10. Agendamento dos palestrantes. 11. Seis pilares. 12. Landing completa. 13. Galeria. 14. Testeira LED. 15. Painel operacional e comercial.

P2
16. Agenda pessoal e PDF. 17. IA e comparativos.

Protegido em todas as etapas: página da TV. Divulgação pública só depois de homologar formulário, identificação e envio seguro.

## Regras definidas por você (quarto arquivo)

- Comunidade permanente, internacional e independente dos eventos, usando o cadastro central existente: nenhuma base nova de profissionais, só o vínculo de pertencimento e as participações por evento.
- Participar da comunidade não depende de haver camiseta.
- Tamanho da camiseta fica na participação/reserva, não na ficha comercial do lead.
- Camisetas (proposta): tradicional marinho para participantes; polo marinho para KOLs e parceiros; polo laranja para equipe operacional; camisa social marinho para equipe institucional e comercial. Tamanhos PP a XXG. Fluxo: validação da participação, tamanho, reserva conforme estoque, retirada no estande J161, registro da entrega.
- Autorização de imagem separada da autorização de comunicação comercial; registrar versão do termo, data, horário, finalidade, participante, arquivos e revogação.
- Rito de criação: slug automático, único e editável; formulários conforme o tipo; landing rascunho; QR por canal e formulário; comunidade e brindes opcionais; painel automático.
- Identificação pública sem expor dados cadastrais. Regra de Ouro intacta; nova participação nunca sobrescreve a origem.

## Pendências suas antes de liberar ao público

- Aprovar modelos e distribuição das camisetas e confirmar tamanhos com o fornecedor.
- Validação jurídica do termo de imagem (o texto sugerido entra como versão 1, marcada como "em validação").
- Autorização expressa para a pergunta "tamanho da camiseta" no formulário de participação, exceção à regra de não criar campos novos.
- Programação do CIOSP 2026: não existe no sistema; preciso que seja enviada.

## Primeira entrega proposta ao aprovar (14–18/12)

Etapas 1 a 8 do P0, nesta ordem, cada uma conferida antes da seguinte. Camisetas, curadoria, palestrantes, galeria, LED e painel ficam para as datas do seu cronograma (07–22/01).

## Detalhes técnicos

- Evento: `smartops_events` id `1987fd7b-…a133`; `slug` nulo; `speakers` vazio; `speaker_rules` 45/30; `drive_subfolders` com 32 chaves.
- Formulários: `smartops_forms` com `event_id` (finalidades `feira_evento`, `kol_expansao`, `distribuicao`); 0 linhas em `smartops_form_landing_pages` e `lead_form_submissions`.
- Gatilho de inserção em `smartops_events` (`trg_event_clone_distribuicao_form`) gera os três formulários, chamando `fn_clone_lead_form_for_event` e `fn_clone_kol_expansao_form_for_event` (regra em supabase/functions/AGENTS.md).
- `smartops_events` não tem colunas de fase, orçamento, objetivo ou responsáveis.
- `event-drive-media-upload` valida sessão do usuário (sem envio anônimo); `event_drive_media.status` é técnico, não de curadoria.
- `event_participants` (0 linhas) e `event_sales` (144) só aparecem nos tipos gerados, sem tela.
- TV (`/agenda-tv/:slug`) e agenda (`/evento/:slug`) leem `smartops_events` direto; não tocar.
- Sem tabelas de consentimento de imagem, galeria ou orçamento de evento.
