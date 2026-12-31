# Proteção da captura do Sentinela (estágio — nada aqui está em produção)

Objetivo: permitir a compactação física de `public.sentinela_group_messages` sem perder mensagem.
Esta pasta fica fora de `supabase/functions` e de `supabase/migrations` de propósito: nada é publicado nem aplicado.
Estado: PREPARAÇÃO, NÃO HOMOLOGADO PARA PRODUÇÃO. Implantação, instalação de extensão e compactação dependem de autorização separada.

## Evidências lidas em produção (31/12/2026, só leitura, agregadas)
- 23 instâncias ativas no Sentinela (1 sem conversa individual), nenhuma inativa, nenhuma colisão de nome normalizado; 0 mensagens sem ID;
  `wa_groups.group_jid` e `sentinela_config.group_id` são únicos (não há grupo nem configuração em duplicidade).
- `whatsapp_inbox` tem chave única (instância, ID da mensagem): o handler legado NÃO duplica a conversa nem a timeline numa repetição.
  Ele não é idempotente em dois pontos: registro de "mensagem enviada" nas instâncias da LIA e repasse à Dra. LIA do número de teste.
- Nos últimos 7 dias, 2 instâncias que não estão no cadastro do Sentinela geraram 59 conversas na caixa de entrada: com a proteção
  ligada, avisos de mensagem dessas instâncias iriam para quarentena (`instancia_desconhecida`) e contam no limite da fila.
- Registro do encaminhador (3 avisos visíveis): origem `instance_key`/`instance_verified`, campos `event, instance, data, destination,
  date_time, sender, server_url, apikey`. Nenhum aviso de mensagem nem do Evolution GO apareceu na amostra: a origem dos avisos de
  mensagem reais NÃO foi comprovada.
- Papel do REST em produção: `lock_timeout=8s` e `statement_timeout=8s` na sessão; `service_role` sem limite próprio.
- Evolution 2.2.3 (código-fonte da tag): reenvia sem 2xx, 10 tentativas, 30 s, só em memória. Evolution GO: regra desconhecida.
  A proteção não depende de reenvio do provedor; ele só é usado no caso 503.
- O receptor só aceita `messages.upsert`/`message.received`: o evento `Message` do Evolution GO é ignorado por ele hoje. Mensagens de
  grupo que cheguem nesse formato não são capturadas pelo Sentinela com ou sem esta fila.

## Desenho
1. `buffer.ts` só LÊ o aviso (sem rede, sem banco): uma entrada por mensagem, com instância como veio escrita, ID, conversa e
   "enviada por mim". Não infere nada: instância ausente fica nula; `sender` e `instanceId` não são nome de instância.
2. `sentinela_buffer_enqueue` decide tudo numa transação, com a configuração lida ali (fotografia gravada na linha):
   - `pending`: elegível; `excluded`: inelegível COM evidência no ingresso (instância cadastrada e inativa, captura de grupo/individual
     desligada, endereço não suportado, enviada por mim confirmada no conteúdo, monitoramento do grupo desligado naquele instante) —
     guarda a regra e a fotografia, não o conteúdo; `quarantine`: tudo o que não dá para provar (instância ausente, desconhecida ou
     ambígua, sem JID, JID ou "enviada por mim" não confirmados, formato desconhecido, corpo ilegível) — guarda o conteúdo inteiro.
   - Recusa origem não comprovada (`42501`) e aviso com chave de acesso; limite de linhas/bytes atômico, contando o que entra.
3. Quem fecha a linha é o banco, conferindo instância exata + ID + conversa + conteúdo. Mudança de configuração DEPOIS do ingresso
   (monitoramento desligado, captura desligada, instância desativada) vai para quarentena com o conteúdo; nunca apaga.
4. Resposta: o 200 sai logo depois da gravação na fila (uma chamada ao banco). Em segundo plano e em paralelo: caminho de leads e
   entregas ao receptor (4 por vez, orçamento de 40 s; o que não começar fica para a rotina de reenvio).
5. Tabela bloqueada: antes de entregar, o banco testa a tabela por 300 ms; se bloqueada, não entrega (a gravação ficaria presa
   ocupando conexões) e a rotina de reenvio também não insiste linha a linha.
6. Caminho de leads (handler legado), por aviso: `reserved` (reserva atômica para UM chamador; repetições simultâneas ou posteriores
   não acionam) → `sending` (marcado antes de sair) → `done`. Qualquer resultado sem confirmação clara vira `ambiguous`: corpo
   guardado, aparece no relatório, NÃO é reenviado sozinho; só `sentinela_buffer_legacy_release` (decisão explícita) autoriza um novo
   envio. Reserva vencida que nunca começou comprovadamente não saiu: a rotina faz o primeiro envio. Não é "exatamente uma vez":
   é "no máximo uma vez sem decisão humana", com o handler legado real idempotente para a caixa de entrada.
7. Origem: usa a MESMA `evolutionProof` dos handlers publicados. Sem prova, nada é gravado na fila e o aviso segue como hoje
   (os dois destinos, 200) — o protocolo de produção não muda e a fila não vira ponto de gravação anônima. Consequência: aviso
   candidato sem prova fica sem proteção durante a janela (registrado como `candidato_sem_prova`).
8. Sem ID: entregue uma vez, nunca reenviada sozinha; sem confirmação vai para quarentena. Não existe função de descarte.
9. `sentinela_buffer_report`: só há "zero faltas" com `unresolved = 0`, `delivered_now_missing = 0` e `legacy_unconfirmed = 0`.

## Testes (ambiente descartável, dados sintéticos, rede restrita a 127.0.0.1)
`nix shell nixpkgs#postgresql_17 nixpkgs#postgrest -c bash supabase/staging/sentinela-ingest-buffer/run.sh`
Postgres e PostgREST próprios; os módulos REAIS `sentinela-webhook-receiver`, `evolution-webhook-handler` e
`_shared/evolution-webhook-auth.ts` são carregados sem alteração (só o `Deno.serve` deles é interceptado para montá-los num
roteador local). Simulado: servidor da Evolution, Dra. LIA e as falhas injetadas (erro 500, atraso, "200 sem gravar", queda de chamada ao banco).
`run.sh` falha se qualquer teste de regras ou integrado falhar.

## O que os testes NÃO provam (bloqueios para homologar)
- Tabelas do ambiente descartável são mínimas e sem os gatilhos de produção (timeline da caixa de entrada, por exemplo).
- A plataforma real de funções (tempo máximo, `waitUntil`, limites de memória) não foi exercitada; os tempos medidos são locais.
- A origem dos avisos de mensagem reais e o formato/origem do Evolution GO não foram observados.
- O encaminhador em estágio ainda não contém `captureNow` e o registro de saúde do atual (entram por `extra`/`log` na implantação).

## Implantação estreita (etapa futura, com autorização)
1. Migração com `schema.sql` + chave `ingest_buffer` (`{"enabled": false}`) em `sentinela_archive_control`, na mesma transação.
2. Levar `buffer.ts`/`fanout.ts` para `evolution-webhook-fanout`, mantendo `captureNow` e o registro de saúde; publicar só essa função.
3. Ligar a chave; observar captura real (sem mensagem de teste) e o relatório.
4. Agendar `?drain=1` (1/min = 1.440 execuções/dia — decisão do Danilo) só durante a janela.

## Rollback
`ingest_buffer.enabled=false` devolve o caminho atual na hora. Com `unresolved = 0` e `legacy_unconfirmed = 0`: republicar o encaminhador anterior e aplicar `rollback.sql` (ele mesmo recusa se houver algo em aberto).

## Limites conhecidos
- Resposta 503 (fila cheia, fila indisponível, conferência de origem indisponível): nada foi guardado e a mensagem depende do
  reenvio do provedor. Só a regra da Evolution 2.2.3 foi lida; a do Evolution GO é desconhecida.
- Corpo que não é JSON e contém texto parecido com chave de acesso (`apikey`, `token`, `authorization`, `bearer`): só tamanho e
  sha256 ficam guardados, não o conteúdo — não dá para retirar a chave de um texto ilegível. É o único caso de conteúdo não guardado sem prova de inelegibilidade.
- Antes do 200 ainda há a conferência de origem (igual à de hoje; até 6 s quando precisa consultar o servidor da Evolution, depois fica em memória por 6 h).
- Aviso sem origem comprovada, evento que o receptor ignora pelo nome e proteção desligada seguem o caminho de hoje, que espera os dois destinos (até 15 s).
- `rollback.sql` recusa-se a rodar com conteúdo não resolvido ou aviso sem confirmação do caminho de leads.
- Mensagem antiga já reduzida que o provedor reenviar cai em quarentena como variante (seguro, aumenta pendências).
- Bloqueio que começa depois do teste de 300 ms deixa a gravação do receptor presa até o limite de 8 s do REST; a linha fica pendente e o banco fecha depois sem reenviar.
- Linhas em quarentena sem instância confirmada não têm entrega automática nem liberação: são evidência para decisão manual.
- Com a proteção ligada, cada aviso de mensagem com origem comprovada grava 1 registro de aviso + 1 linha por mensagem (inclusive as excluídas, sem conteúdo), removidos após 7 dias quando resolvidos.
