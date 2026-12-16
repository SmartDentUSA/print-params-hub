# Disparo CRM pelo WhatsApp Oficial

## O que muda para quem usa

### Central de Campanhas
1. Ao escolher **WhatsApp Oficial (API Meta)** na primeira etapa, aparece uma escolha nova: **Segmentação de leads** ou **Disparo CRM**.
2. **Segmentação de leads**: tudo continua exatamente como hoje (público, modelo, agendamento).
3. **Disparo CRM**: a etapa de público é pulada e a tela vai direto para a seleção do modelo. O indicador de etapas mostra só duas etapas nesse caminho.
4. Na tela do modelo, depois de preencher (modelo, variáveis, imagem, links e respostas dos botões), ficam dois botões:
   - **Agendar campanha / Disparar**: como hoje. No caminho Disparo CRM ele fica desativado com a explicação "sem público selecionado", porque nenhum público foi escolhido.
   - **Disponibilizar para o CRM**: guarda o modelo já preenchido com o nome da campanha, sem enviar nada a ninguém. Aparece nos dois caminhos.
5. O envio de teste continua disponível antes de disponibilizar.

### CRM
1. **Nova aba "Disparo WhatsApp"**, ao lado de Revenue Intelligence:
   - lista dos modelos disponibilizados (nome, prévia da mensagem, quem disponibilizou e quando);
   - o vendedor escolhe um modelo e o destino: **um funil inteiro** ou **etapas específicas** do funil;
   - mostra quantos leads vão receber e o custo estimado, e pede confirmação antes de enviar;
   - histórico dos envios feitos pela aba;
   - administradores podem retirar um modelo da lista.
2. **Novo botão no card do lead**: ícone de WhatsApp azul, ao lado do ícone de conversa que já existe. Abre a lista de modelos disponíveis, mostra a prévia já preenchida com os dados daquele lead e envia só para ele após confirmação.
3. Cada envio aparece na timeline do lead e no "Histórico WhatsApp API" da Central de Campanhas, com o nome do modelo e do vendedor.

## Regras que vou aplicar
- O vendedor envia somente para leads dos negócios que são dele; administradores enviam para qualquer um (mesma regra do funil).
- No envio por funil ou etapa entram só negócios em aberto, um envio por lead mesmo que tenha vários negócios, e ficam de fora leads sem telefone e os marcados para não receber contato.
- O envio sai sempre pelo número oficial em que o modelo foi preenchido, nunca pelo WhatsApp do vendedor.
- Os limites de envio por hora e por dia e a janela de 07h30 às 19h continuam valendo.
- As variáveis (nome, produto etc.) são preenchidas com os dados de cada lead na hora do envio; o vendedor não edita o texto.
- Respostas por botão e a pergunta de categoria continuam funcionando como nas campanhas atuais.

## Pontos para você confirmar ao aprovar
- **Envio em massa pelo vendedor**: cada mensagem da API oficial é cobrada. O plano libera funil/etapas para qualquer vendedor com acesso ao CRM, limitado aos próprios negócios. Se preferir que só administradores disparem para funil/etapas, eu restrinjo.
- **Nome da aba**: "Disparo WhatsApp".
- Um lead que recebeu disparo fica 7 dias sob o atendimento das campanhas (regra atual), e não do agente SDR.

## Detalhes técnicos
- Nova tabela `crm_wa_templates` (somente serviço): nome, conta/perfil oficial, modelo e idioma, mapa de variáveis, imagem do cabeçalho, links e respostas dos botões, limites por hora/dia, custo por mensagem, evento opcional, quem criou, ativo.
- `zernio-wa-broadcast`: nova ação `save_crm_template` (administrador, mesma validação do `send`, sem criar campanha nem envio); o `send` é extraído para uma função reutilizável que aceita uma lista de leads já resolvida no servidor.
- `crm-actions`: ações `wa_templates` (lista), `wa_template_preview` (prévia por lead), `wa_template_send` (alvo: negócio, funil ou etapas) e `wa_template_remove` (administrador). O público é resolvido no servidor com `ownerScope`/`canAccessDeal`, nunca vindo do navegador; o envio reutiliza a lógica do `zernio-wa-broadcast` (sessão, log por lead, regras de botão) com origem `crm_disparo` e o vendedor registrados.
- Front: `SmartOpsCampaigns.tsx` (escolha de rota e pulo da etapa 2), `WhatsAppTemplateMapper.tsx` (modo sem público e botão "Disponibilizar para o CRM"), `CrmHome.tsx` (aba nova), novo `CrmWaDispatch.tsx`, `CrmDealCard.tsx` + `CrmBoard.tsx` (botão azul e diálogo), `src/lib/crm/api.ts`.
- Testes: resolução de público (dono, negócios abertos, deduplicação por lead, exclusões) e validação do modelo salvo.
- Regra registrada em `src/components/crm/AGENTS.md` e `src/components/campaigns/AGENTS.md`.
