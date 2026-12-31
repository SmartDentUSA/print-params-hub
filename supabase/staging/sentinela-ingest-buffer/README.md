# Proteção da captura do Sentinela (estágio — nada aqui está em produção)

Objetivo: permitir a compactação física de `public.sentinela_group_messages` sem perder mensagem.
Esta pasta fica fora de `supabase/functions` e de `supabase/migrations` de propósito: nada é publicado nem aplicado.

## Evidências (31/12/2026)
- Servidor da Evolution responde versão **2.2.3**. No código dessa versão (`webhook.controller.ts`, tag 2.2.3) o aviso é
  reenviado quando a resposta não é 2xx ou a conexão falha: **10 tentativas, 30 s fixos entre elas** (~4,5 min), em memória
  (perde-se se o processo da Evolution reiniciar) e sem lista de códigos "não reenviáveis". Não foi conferido se o servidor
  roda o código original sem alterações.
- Hoje o fan-out responde 200 sempre, então a Evolution nunca reenvia: uma gravação que falhe ou passe de 15 s é perdida.
- `pg_repack` 1.5.2 está disponível no banco (não instalado). A documentação do Supabase indica uso com `-k`.

## Desenho
1. Fan-out recebe o aviso → `plan()` decide se é do Sentinela (mesmas regras fixas do receptor: evento de mensagem,
   instância ativa, grupo ou conversa individual autorizada, não enviada pela instância, com ID).
2. `sentinela_buffer_enqueue` guarda o aviso (sem a chave da instância) **antes** do 200. Chave única: instância + IDs.
3. Entrega imediata ao receptor existente. Resposta só vale como entregue se nenhuma mensagem voltar com erro.
4. Falhou ou demorou: fica na fila; `drainOnce` reenvia com reserva (lease), espera crescente 30 s → 15 min, limite de 60
   tentativas → `dead` (conteúdo guardado, aparece no relatório).
5. Fila indisponível e receptor sem comprovar: **503**; a Evolution reenvia. O handler legado só é chamado quando o aviso
   é aceito, e nunca recebe reenvio da fila (sem lead, timeline ou envio duplicado).
6. `sentinela_buffer_report` confere por instância + ID que tudo que a fila entregou existe na tabela.
7. Retenção: conteúdo sai na confirmação; comprovantes entregues saem após 7 dias (`prune`, chamado a cada rodada de reenvio); fila recusa acima de 20.000 avisos ou 1 GB.
8. `Deps.instances` e `Deps.enabled` devem lançar erro quando a leitura falhar, nunca copiar o valor reserva do receptor.
   Erro ao ler a chave liga/desliga mantém a proteção; só `enabled=false` lido com sucesso desliga.

## Testes
- `deno test supabase/staging/sentinela-ingest-buffer/buffer_test.ts`
- `nix shell nixpkgs#postgresql_17 -c bash supabase/staging/sentinela-ingest-buffer/run.sh`

## Implantação estreita (etapa futura, com autorização)
1. Migração com o conteúdo de `schema.sql` + chave `ingest_buffer` (`enabled=false`) em `sentinela_archive_control`.
2. Mover `buffer.ts` para `evolution-webhook-fanout/`, ligar `ingest()` antes do fan-out e uma chamada `drain` com chave de
   serviço; publicar **somente** `evolution-webhook-fanout`.
3. Ligar `ingest_buffer.enabled`; observar captura real (sem mensagem de teste) e `sentinela_buffer_report`.
4. Agendar o reenvio (1/min = 1.440 execuções/dia — decisão do Danilo) só durante a janela de manutenção.

## Rollback
`ingest_buffer.enabled=false` devolve o comportamento atual na hora. Com `pending=0` e `dead=0`: republicar o fan-out
anterior e aplicar `rollback.sql`.

## Limites conhecidos
- Mensagem sem ID segue o caminho atual (sem proteção).
- O receptor trata falha ao localizar o grupo como aviso e salva sem `group_id` (comportamento atual, mantido).
- Tempo total até a resposta à Evolution (guardar + entrega + legado) ainda não medido contra o tempo de espera dela; medir ao ligar o fan-out.
- Reenvio pela Evolution só cobre ~4,5 min e depende do processo dela continuar no ar.
