# CRM nativo — Fase 1: Funil de vendas de cada vendedor

## Objetivo
Uma página "Meu funil" em que cada vendedor, ao entrar com o próprio login, vê apenas os seus negócios do Funil de vendas, no formato das telas enviadas: colunas por etapa, cards com atalhos e uma janela do negócio com abas. O administrador vê o funil de qualquer vendedor.

Esta fase cobre só o Funil de vendas. Distribuição, KOLs, Outra oportunidade, propostas com assinatura, agenda individual do Google e importação de notas ficam nas fases seguintes (lista no fim).

## O que o vendedor vai ver

```text
Meu funil — Funil de vendas            [buscar nome/telefone/e-mail] [+ Novo negócio]
Ordenar: última atividade | Período | (admin: Responsável)        N negócios · R$ total

Sem contato | C1 | C2 | C3 | SDR/Nutrição | Apresentação/Visita | Proposta | Negociação | LTV | Fechamento
 R$ · qtd     ...
 [card]  nome · empresa · nº do negócio
         produto de interesse
         etapa · última atividade   (ligar) (conversa) (+)
```

- Colunas: as 10 etapas oficiais do Funil de vendas, na ordem do PipeRun, com valor somado e quantidade. Arrastar o card muda a etapa.
- Card: nome, empresa, número do negócio, produto de interesse, data da última atividade ou atividade pendente, e os atalhos ligar, abrir conversa e "+" (Registrar atividade, Adicionar nota, Abrir conversa).
- Registrar atividade: Ligação, Reunião, Follow-up ou Tarefa, com descrição, data/hora e responsável.
- Conversa: painel lateral com o histórico de WhatsApp do lead e campo de resposta, pelo número do próprio vendedor.
- Janela do negócio, com navegação "1 de N":
  - lateral: nome, etapa, Ligar, Abrir conversa, Enviar e-mail, Agendar reunião, Ganho, Perdido (com motivo), responsável, Resumo da IA (dossiê já existente) e resumo do lead;
  - Histórico: a mesma timeline completa do lead que existe hoje no Público / Lista (formulários, CRM, loja, WhatsApp, e-mails, cursos, navegação), somada aos eventos do próprio negócio (mudança de etapa, notas, atividades, reuniões);
  - Atividades: lista de tarefas com marcar como concluída;
  - Agendamentos: reuniões marcadas;
  - Arquivos: anexos do negócio;
  - Informações do Contato: dados da pessoa/organização e campos personalizados já existentes na base de leads;
  - Ficha do lead: praticamente tudo que o Público / Lista mostra hoje (histórico, análise cognitiva, oportunidades, fluxo, ações, CS, ERP, financeiro, dossiê e equipamentos), reaproveitando a ficha atual sem redesenhá-la;
  - Informações do Negócio: número, valor, data de criação e a trilha de etapas clicável.
- Visual: mesma disposição das telas de referência, nas cores e fontes do padrão da marca (marinho, laranja só como acento).

## Regras
- Vendedor só enxerga e só altera negócios em que ele é o responsável; o filtro é aplicado no servidor, não na tela.
- Administrador vê todos e pode escolher o responsável.
- Regra de Ouro, sorteio de distribuição e demais regras de entrada de leads não mudam. "Novo negócio" criado pelo vendedor passa pelo mesmo caminho da Inserção CRM da Agenda (bloqueia se outro vendedor já tem negócio aberto em Vendas).
- Enquanto o PipeRun continuar em uso, toda ação feita aqui (mudar etapa, ganho, perdido, nota, atividade) é gravada também no PipeRun. Sem isso, a sincronização que roda a cada 30 minutos desfaria a alteração.
- Etapas com trava no PipeRun são respeitadas: C1, C2, SDR/Nutrição e Apresentação/Visita não permitem ganhar/perder; C3 só permite perder.
- Excluir negócio: fica só para administrador.
- A ficha e a timeline do lead só abrem para o vendedor quando ele é o responsável por um negócio daquele lead; a lista geral do Público / Lista continua só para administrador.

## Passos de construção
1. Identificar o responsável de forma confiável: hoje quase todos os negócios abertos de Vendas têm o responsável só pelo nome (o código do responsável está vazio em cerca de 3.800 negócios). Preencher o código a partir do histórico do PipeRun e fazer a sincronização gravá-lo sempre, mantendo a guarda anti-regressão.
2. Acesso do vendedor: regra no banco "sou membro ativo da equipe e este negócio é meu", usada em funções de leitura dedicadas (lista do funil, detalhe do negócio, conversa). As tabelas de leads, pessoas e negócios continuam fechadas para leitura direta.
3. Funis e etapas em tabelas próprias (nome, ordem, cor, travas), carregadas do PipeRun, com agrupamento dos nomes antigos na etapa atual (ex.: "Contato Feito", "Etapa 00"). Os nomes dos funis e das etapas podem ser alterados pelo administrador em "Configurar"; a troca vale só para a exibição, sem perder negócios nem histórico, e nomes antigos continuam reconhecidos.
4. Atividades, notas e arquivos do negócio em tabelas novas, com espelho na timeline do lead.
5. Função de ações do CRM (mover etapa, ganho/perdido, nota, atividade, reunião): confere sessão e posse do negócio, grava no PipeRun e no sistema, registra na timeline.
6. Página "Meu funil" com kanban, painel de conversa e janela do negócio. No menu lateral, o item "Bowtie" deixa de aparecer e "CRM" entra no lugar dele (primeira posição do Smart Ops); a tela do Bowtie não é apagada, só fica oculta. O vendedor sem perfil de administrador vê apenas o item CRM.
7. Agendar reunião: nesta fase usa o Google Meet já existente (agenda da empresa) e registra em Agendamentos; a agenda individual entra na Fase 2.
8. Testes das regras (vendedor não lê nem move negócio de outro; travas de etapa; ganho/perdido) e conferência na tela com um vendedor real.

## Pendências que dependem de você
- Logins: dos vendedores ativos, só Evandro Silva tem login hoje. Janaína, Lucas, Daniel, Daniele, Thiago Godoy, Paulo Sérgio e Patricia precisam de conta com o mesmo e-mail do cadastro em Equipe. Posso preparar o convite, mas a criação é uma ação sua em Equipe.
- "Ligar": na referência há discador. Aqui o botão abrirá a chamada no aparelho/WhatsApp do vendedor e registrará a ligação; não há telefonia integrada.

## Detalhes técnicos
- `deals.owner_id` nulo com `owner_name` preenchido na maioria dos negócios abertos de 18784; backfill a partir de `lia_attendances.piperun_deals_history` e ajuste em `fn_sync_normalized_from_lead`/`upsertDealHistory` sem remover a cláusula `piperun_updated_at`.
- Nova função `fn_current_team_member()` (security definer, e-mail confirmado ↔ `team_members.email`, `ativo`), revogada de `anon`; RPCs `fn_crm_board(p_pipeline, p_owner)`, `fn_crm_deal_detail(p_deal)`, `fn_crm_conversation(p_deal)` com filtro `owner_id = piperun_owner_id` do chamador ou `is_admin`; sempre `merged_into IS NULL`.
- Novas tabelas: `crm_pipeline_stages`, `crm_activities`, `crm_notes`, `crm_deal_files` (bucket privado), todas com GRANT + RLS (service role e leitura via RPC).
- Edge function `crm-actions` (JWT validado em código, Zod): usa `moveDealToStage`, `addDealNote`, `createLiveScheduledActivity` e os helpers `piperunPut`; envio de WhatsApp reaproveita `smart-ops-wa-send`/Zernio com checagem de posse e da janela de 24 h.
- Ficha/timeline: reutilizar `LeadDetailPanel` como está (sem editar o arquivo), dentro da janela do negócio; ele lê `smart-ops-leads-api?action=detail`. Primeiro passo da construção: conferir como essa função autentica hoje e fazê-la aceitar a sessão do vendedor apenas para leads com negócio dele (admin inalterado). As consultas diretas do painel (ex.: `lead_page_views`) passam por RPC com a mesma checagem.
- Frontend: `src/pages/CrmFunil.tsx`, componentes em `src/components/crm/` com `@dnd-kit` (já instalado), `useQuery`/`useMutation`; em `systemMenu.ts` o item `so-bowtie` sai da lista visível e `so-crm` entra na mesma posição (o menu do Copilot acompanha; ajustar `SECTION_SUBTABS` e a seção inicial padrão se hoje for o Bowtie), com caso novo no `AdminViewSecure`; rota `/crm` para vendedor sem papel admin. `LeadDetailPanel.tsx` não é alterado.
- Funis/etapas: `crm_pipelines` e `crm_pipeline_stages` com chave própria, `display_name` editável (admin), id oficial do PipeRun e lista de apelidos (nomes antigos normalizados). Negócios do espelho são encaixados pelo id oficial e, na falta, por funil + apelido, pois o mesmo id aparece com nomes diferentes no espelho; nenhuma regra de código compara pelo nome exibido. Renomear aqui não renomeia no PipeRun.

## Fases seguintes (já decididas, fora desta entrega)
- Fase 2: kanbans "Distribuição" (39047), KOLs – Clientes (107400), KOL expansão (109840) e Outra oportunidade (109841), com leitura de volta do PipeRun; dashboard do vendedor; agenda Google de cada vendedor e transcrição da reunião nas notas do lead.
- Fase 3: proposta com assinatura eletrônica (IP, data, hora e hash); importação das notas antigas do PipeRun; campos personalizados por pessoa, organização e negócio.
- Limpeza: desligar as rotinas dos funis extintos (Atos, E-book, Insumos, Interesse em cursos, Ganhos Aleatórios), ignorar "Distribuidor de Leads" e descartar Tulip-Teste. `piperun-api-test` fica como está.
