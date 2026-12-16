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

### Indicadores em cada modelo
Na frente de cada modelo liberado pelo administrador, na aba do CRM, aparecem quatro números:
- **Enviados**: mensagens enviadas com aquele modelo;
- **Lidos**: mensagens lidas pelo lead;
- **Saiba mais**: leads que tocaram no botão 1 (inicia o SDR - Para reuniões);
- **Ativados**: leads que tocaram no botão 2 e abriram o WhatsApp do vendedor.

O vendedor vê os números dos próprios envios; o administrador vê o total e pode filtrar por vendedor.

### O que o lead recebe no disparo feito pelo vendedor
1. A mensagem é exatamente a que o administrador montou: modelo aprovado, variáveis, imagem e textos já preenchidos. O vendedor não altera nada.
2. **Botão 1**: ao tocar, o **SDR - Para reuniões** inicia a qualificação daquele lead no número oficial.
3. **Botão 2**: é a única parte que muda conforme o vendedor que dispara. Ao tocar, o lead recebe na hora a **foto do vendedor** com o botão **"Fale agora com o [vendedor]"**, que abre o WhatsApp dele com a mensagem pronta: "Olá [nome do vendedor], meu nome é [nome do lead], quero mais informações."
4. Foto, nome e número são sempre os do vendedor logado que disparou.

### Registro na timeline do lead
- mensagem enviada (texto completo já preenchido), modelo, vendedor, data e hora do envio;
- entrega, leitura ou recusa pela Meta;
- toque no botão 1 e toda a conversa com o SDR (perguntas e respostas);
- toque no botão 2 (abriu o WhatsApp do vendedor);
- qualquer resposta escrita pelo lead e o "SAIR".

## Regras que vou aplicar
- Só entram modelos já aprovados na Meta, como hoje. Para liberar ao CRM, o modelo precisa ter dois botões; a tela avisa quando o escolhido não serve.
- Vendedor sem foto ou sem WhatsApp no cadastro da equipe não consegue disparar e vê o motivo.
- O toque no botão 1 de um disparo do CRM vai para o SDR - Para reuniões (hoje, quem recebeu campanha fica 7 dias com o atendimento de campanha; essa exceção vale só para os disparos do CRM).
- O vendedor envia somente para leads dos negócios que são dele; administradores enviam para qualquer um (mesma regra do funil).
- No envio por funil ou etapa entram só negócios em aberto, um envio por lead mesmo que tenha vários negócios, e ficam de fora leads sem telefone e os marcados para não receber contato.
- O envio sai sempre pelo número oficial em que o modelo foi preenchido, nunca pelo WhatsApp do vendedor.
- Os limites de envio por hora e por dia e a janela de 07h30 às 19h continuam valendo.
- As variáveis (nome, produto etc.) são preenchidas com os dados de cada lead na hora do envio; o vendedor não edita o texto.
- Respostas por botão e a pergunta de categoria continuam funcionando como nas campanhas atuais.

## Pontos para você confirmar ao aprovar
- **Envio em massa pelo vendedor**: cada mensagem da API oficial é cobrada. O plano libera funil/etapas para qualquer vendedor com acesso ao CRM, limitado aos próprios negócios. Se preferir que só administradores disparem para funil/etapas, eu restrinjo.
- **Nome da aba**: "Disparo WhatsApp".
- **Significado de "Saiba mais" e "Ativados"**: considerei Saiba mais = toque no botão 1 e Ativados = toque no botão 2. Se "Ativados" for outra coisa (por exemplo, lead que virou negócio ou reunião agendada), me diga ao revisar.
- **Foto do vendedor**: ela vai na resposta do botão 2, junto com o botão "Fale agora com o [vendedor]"; a imagem da campanha continua sendo a que o administrador escolheu.
- **Conversa no WhatsApp do vendedor**: depois que o lead toca no botão 2, a conversa acontece no número do vendedor; ela entra na timeline pelos vendedores cujo WhatsApp já está conectado ao sistema.

## Detalhes técnicos
- Nova tabela `crm_wa_templates` (somente serviço): nome, conta/perfil oficial, modelo e idioma, mapa de variáveis, imagem do cabeçalho, links e respostas dos botões, limites por hora/dia, custo por mensagem, evento opcional, quem criou, ativo.
- `zernio-wa-broadcast`: nova ação `save_crm_template` (administrador, mesma validação do `send`, sem criar campanha nem envio); o `send` é extraído para uma função reutilizável que aceita uma lista de leads já resolvida no servidor.
- `crm-actions`: ações `wa_templates` (lista), `wa_template_preview` (prévia por lead), `wa_template_send` (alvo: negócio, funil ou etapas) e `wa_template_remove` (administrador). O público é resolvido no servidor com `ownerScope`/`canAccessDeal`, nunca vindo do navegador; o envio reutiliza a lógica do `zernio-wa-broadcast` (sessão, log por lead, regras de botão) com origem `crm_disparo` e o vendedor registrados.
- Front: `SmartOpsCampaigns.tsx` (escolha de rota e pulo da etapa 2), `WhatsAppTemplateMapper.tsx` (modo sem público e botão "Disponibilizar para o CRM"), `CrmHome.tsx` (aba nova), novo `CrmWaDispatch.tsx`, `CrmDealCard.tsx` + `CrmBoard.tsx` (botão azul e diálogo), `src/lib/crm/api.ts`.
- Botão 2: regra por envio em `wa_button_reply_rules` com o vendedor do disparo; `zernio-wa-button-reply` responde dentro da janela de 24 h aberta pelo toque com mensagem interativa (imagem = `team_members.photo_url`, botão de link) apontando para um link curto próprio que registra o clique na timeline e redireciona para `wa.me/<vendedor>?text=...` com os nomes do vendedor e do lead. Se o modelo aprovado tiver botão de link com parte variável em vez de resposta rápida, a parte variável recebe esse mesmo link curto. Primeiro passo: confirmar na Zernio o envio de mensagem interativa com imagem e botão de link; se não for aceito, envia a foto seguida do texto com o link.
- Botão 1: `wa_button_reply_rules` do disparo marcado como `crm_sdr`; `zernio-wa-button-reply` não responde e `crm-agent-reply`/`trg_dispatch_crm_agent` assumem o contato mesmo dentro dos 7 dias pós-campanha, com a origem do agente.
- Timeline: `lead_activity_log` com eventos `whatsapp_crm_disparo_enviado`, `..._botao_sdr`, `..._botao_vendedor`, além dos registros já existentes de status, respostas e conversa do agente.
- Indicadores por modelo: agregados no servidor em `crm-actions` `wa_templates` a partir de `campaign_send_log` (enviados/lidos) e dos eventos de clique dos dois botões, com o mesmo escopo de dono do funil.
- Testes: resolução de público (dono, negócios abertos, deduplicação por lead, exclusões) e validação do modelo salvo.
- Regra registrada em `src/components/crm/AGENTS.md` e `src/components/campaigns/AGENTS.md`.
