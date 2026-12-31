# Proteção da captura do Sentinela (estágio — nada aqui está em produção)

Objetivo: permitir a compactação física de `public.sentinela_group_messages` sem perder mensagem.
Esta pasta fica fora de `supabase/functions` e de `supabase/migrations` de propósito: nada é publicado nem aplicado.
Estado: PREPARAÇÃO. Implantação, instalação de extensão e compactação dependem de autorização separada.

## Evidências (31/12/2026)
- 23 instâncias ativas no Sentinela (22 com conversa individual), nenhuma colisão de nome normalizado, 0 mensagens sem ID na tabela.
- Dois servidores no cadastro da equipe: Evolution (porta 8080, responde versão 2.2.3) e Evolution GO (porta 8081, 20 instâncias
  com endereço cadastrado; não expõe versão). Qual deles envia cada aviso ao encaminhador não foi comprovado.
- Evolution 2.2.3, código-fonte da tag: reenvia quando a resposta não é 2xx ou a conexão falha, 10 tentativas, 30 s fixos, só em
  memória. NÃO comprovado: se o servidor roda esse código sem alterações, o que acontece num reinício real e qual é a regra do
  Evolution GO. Por isso a proteção não depende do reenvio do provedor para a janela de bloqueio; ele só é usado no caso 503.
- `pg_repack` 1.5.2 disponível no banco (não instalado).
- Medição em banco descartável com dados sintéticos do mesmo formato (`measure.sh`): 34.803 linhas, 7 índices, 6,72 GB alocados
  (6,64 GB de TOAST), 54 MB vivos → `VACUUM FULL` em 1,16 s na 1ª rodada (0,29 s nas seguintes), tabela com 75,7 MB depois,
  mesmas linhas e mesmo conteúdo; uma gravação concorrente esperou 1,0 s. É outro hardware, sem carga e sem réplica: serve de
  ordem de grandeza, não de garantia. O espaço devolvido em produção só vale depois de medido lá.

## Desenho
1. `planItems` divide o aviso em UMA LINHA POR MENSAGEM elegível (mesmas regras fixas do receptor). O que o receptor ignora
   por regra (evento que não é mensagem, instância inativa, enviada pela própria instância, captura desligada) não entra,
   com motivo explícito. Chaves de acesso saem do topo e do bloco `instance`; o conteúdo da mensagem não é alterado.
2. `sentinela_buffer_enqueue` grava tudo ou nada, antes do 200. Chave única: instância exata + ID + sha256 do conteúdo
   (variante do mesmo ID, como mídia que chega depois, vira linha própria). Limite de linhas/bytes conferido sob trava,
   contando o que está entrando e avisos simultâneos.
3. Quem fecha a linha é o banco (`sentinela_buffer_settle`/`claim`), conferindo na tabela do Sentinela: `exact` (instância
   exata, ID, conversa e conteúdo idêntico), `covered` (registro existente contém tudo), `variant` (ID existe com conteúdo
   diferente → quarentena), `monitoring_off` (exclusão comprovada na configuração), `missing`. A resposta do receptor não fecha nada.
4. Fail-closed: erro ao ler a chave liga/desliga mantém a proteção; configuração de instâncias ilegível, instância ambígua,
   instância não confirmada ou formato que o receptor leria diferente → linha em quarentena com o conteúdo; fila indisponível
   ou cheia → 503 sem chamar o legado.
5. Mensagem sem ID: guardada e entregue uma vez; nunca reenviada automaticamente (duplicaria); conferida pelo conteúdo exato;
   sem confirmação vai para quarentena. `sentinela_buffer_release` é a decisão explícita de reenviar. Não existe descarte.
6. Reenvio (`?drain=1`, só com a chave de serviço): antes de reenviar o banco confere se já está salvo; com a tabela bloqueada
   não reenvia nem gasta tentativa; espera 30 s → 15 min; 60 tentativas → `dead` com conteúdo.
7. Legado: recebe o aviso original uma vez; repetição idêntica do provedor só o aciona de novo se a primeira vez não foi
   confirmada (`legacy_state`). A fila nunca reenvia ao legado.
8. `sentinela_buffer_report`: esperado x gravado; só há "zero faltas" com `unresolved = 0` e `delivered_now_missing = 0`.
9. Retenção: conteúdo sai só após conferência ou exclusão comprovada; comprovantes saem após 7 dias; aberto nunca sai.

## Testes (ambiente descartável, dados sintéticos)
`nix shell nixpkgs#postgresql_17 -c bash supabase/staging/sentinela-ingest-buffer/run.sh`
Postgres próprio, funções SQL reais, encaminhador em estágio, receptor e legado simulados por HTTP, bloqueio exclusivo real.

## Implantação estreita (etapa futura, com autorização)
1. Migração com `schema.sql` + chave `ingest_buffer` (`enabled=false`) em `sentinela_archive_control`.
2. Levar `buffer.ts`/`fanout.ts` para `evolution-webhook-fanout`, mantendo `captureNow` e o registro de saúde atuais; publicar só essa função.
3. Ligar a chave; observar captura real (sem mensagem de teste) e o relatório.
4. Agendar `?drain=1` (1/min = 1.440 execuções/dia — decisão do Danilo) só durante a janela.

## Rollback
`ingest_buffer.enabled=false` devolve o caminho atual na hora. Com `unresolved = 0`: republicar o encaminhador anterior e aplicar `rollback.sql`.

## Limites conhecidos
- O receptor e o legado simulados nos testes reproduzem as decisões dos reais, mas não são eles.
- Entre o legado receber e a marcação `legacy_state`, uma queda faz a repetição do provedor acioná-lo de novo (como hoje).
- Durante o bloqueio cada mensagem leva até ~2 s a mais na resposta (tempo da entrega + conferência); o tempo de espera do provedor não foi medido.
- Texto com caractere nulo é recusado pelo banco (hoje também não é gravado): cai em 503.
