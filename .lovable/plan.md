# SDR - Para reuniões: fechar as lacunas entre o que foi estruturado e o que acontece

## O que conferi agora (código publicado e banco)

O relatório que você enviou está correto em quase tudo. Conferi ponto a ponto:

| Ponto do relatório | Situação conferida |
|---|---|
| Agendamento parou em "Informe e-mail ou telefone" | Confirmado na execução de 13h15. Já corrigido hoje (o telefone passou a ser enviado no formato aceito), mas nenhuma conversa nova passou por esse caminho depois da correção. |
| Ofereceu demonstração antes de explicar o produto | Confirmado nas respostas de 13h13 a 13h34. Há duas causas: a regra de "explicar antes" só foi publicada depois dessa conversa, e o fluxo "Interesse em equipamentos", configurado no agente, começa justamente com a pergunta "Quer conversar com um especialista para uma demonstração personalizada?". |
| Conhecimento do produto não chega à resposta | Confirmado. A base técnica tem 1.360 afirmações, só 135 revisadas, e nenhuma delas ligada a Chairside Smart A.I. Pro, Edge Mini, INO200 ou DentalCAD. O que chega é só descrição, 5 benefícios e 3 das perguntas frequentes do catálogo (o Chairside tem 12, a Edge Mini 24, o INO200 26). O DentalCAD não tem benefícios nem perguntas frequentes. |
| Nada publicado pelo Revenue Intelligence | Confirmado: 0 recomendações publicadas. |
| Respostas do chat não viram campos da ficha | Confirmado. O agente só lê os campos; o que o contato responde fica apenas no histórico da conversa e num resumo em texto. |
| Leitura incompleta da agenda passa como horário livre | Confirmado. Se a consulta ao Google falhar, o sistema segue só com os compromissos do CRM. |
| Falha ao criar o evento ainda diz "confirmada" | Confirmado. Sem evento no Google, a mensagem "Sua demonstração está confirmada" é enviada mesmo assim, sem link. |
| Sem datas bloqueadas para o recesso | Confirmado: lista vazia no agente. |
| Nenhuma oferta de horário registrada | Confirmado: 0 ofertas. |

Resumo: a estrutura existe, mas quatro elos estavam quebrados ou frágeis (cadastro, conhecimento, gravação das respostas e segurança da agenda), e a última conversa real foi anterior às correções de hoje.

## O que será feito

1. **Qualificar antes de oferecer demonstração.** Com a inteligência adaptativa ligada, o fluxo "Interesse em equipamentos" só faz a pergunta da demonstração depois que o agente explicou o produto e fez as perguntas essenciais do formulário (área, especialidade, scanner, impressora, CAD), ou quando o contato pedir demonstração por conta própria. A configuração do agente não é alterada; a regra fica no sistema.

2. **Levar mais conhecimento do catálogo para a resposta.** Em vez de 3 perguntas frequentes fixas, o agente recebe as perguntas frequentes e benefícios mais ligados à mensagem do contato (até 8), além da descrição completa. Afirmações não revisadas da base técnica continuam de fora.

3. **Gravar as respostas do chat na ficha.** Depois de cada resposta, o sistema identifica o que o contato informou e grava nos campos que já existem no formulário oficial do produto (sem criar campo novo), somente quando o campo está vazio, e registra na timeline "Informado na conversa com o SDR". Assim o card, a ficha da reunião e o vendedor veem área, especialidade, scanner, impressora etc.

4. **Agenda segura.** Se a consulta ao Google falhar, o agente não oferece horários: avisa e encaminha ao vendedor. Se o evento não for criado, o contato recebe "pedido registrado, o vendedor confirma o horário" em vez de "confirmada", e o vendedor é avisado da pendência.

5. **Encaminhamento sempre com dono.** Quando o encaminhamento acontecer sem negócio ou vendedor definidos, isso fica visível na tela de Agentes como pendência, em vez de aparecer como atendimento concluído.

6. **Teste real no seu celular (5519992612348)**, na ordem: nome → explicação do produto → perguntas de qualificação → respostas gravadas na ficha → três horários → reunião com link. Só depois disso digo que funciona.

## O que depende de você (não faço sozinho)

- **Datas do recesso** para bloquear na agenda do agente.
- **Conteúdo do DentalCAD**: o cadastro não tem benefícios nem perguntas frequentes; sem isso o agente continuará dizendo que um especialista confirma.
- **Seu nome**: o celular de teste está no cadastro "ZEZE DA RESINA", por isso ele não chama você de Danilo.
- **Revisão da base técnica** dos produtos (hoje nenhuma afirmação revisada para os quatro produtos citados).

## Detalhes técnicos

- `_shared/sdr-adaptive.ts`: regra "demonstração só após qualificação essencial ou pedido explícito", com prioridade sobre o primeiro passo dos fluxos quando `adaptive.enabled`; testes novos.
- `_shared/sdr-adaptive-load.ts` (`loadKnowledge`): seleção de FAQ/benefícios por relevância à última mensagem (sobreposição de termos normalizados), limite 8; descrição até 1.200 caracteres.
- Novo `_shared/sdr-answers.ts` + chamada em `crm-agent-reply`: extração estruturada (saída JSON restrita aos campos e opções do formulário do produto), gravação em `smartops_form_field_responses` e na coluna `db_column` de `lia_attendances` só quando vazia e com `.is("merged_into", null)`; evento em `lead_activity_log` com `dedupe_hash`. Não passa pelo `smart-ops-ingest-lead`, para não contar como nova conversão nem criar negócio. Falha aqui nunca bloqueia a resposta.
- `_shared/sdr-scheduling-load.ts`: `loadSellerBusy` devolve `calendar: null` como erro quando as chaves existem e a leitura falha; `scheduling.ts` trata como "agenda indisponível" → encaminhamento direto.
- `crm-agent-reply/scheduling.ts` + `smart-scheduling.ts`: mensagem alternativa quando `meeting.problems` inclui `agenda_google_sem_evento`; oferta fica `agendada_com_pendencias` e gera evento de pendência.
- Sem migração de banco, sem alterar instruções do agente, Lia, API oficial, captura AUTO ou Regra de Ouro.
