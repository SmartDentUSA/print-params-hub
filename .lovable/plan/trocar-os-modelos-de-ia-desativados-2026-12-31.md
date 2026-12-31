# Trocar os modelos de IA desativados

## Situação confirmada

O catálogo atual lista como **aposentados** (o pedido já é atendido pelo substituto; o nome antigo é só um apelido) ou **em desativação** os modelos abaixo, ainda escritos no código. O catálogo não informa data de corte para os aposentados. Para os em desativação, informa: `gemini-3.7-flash` em 28/01/2027 e `gpt-4o-transcribe` em 26/02/2027.

| Modelo no código | Estado | Novo modelo | Onde é usado |
|---|---|---|---|
| google/gemini-2.5-flash | aposentado | google/gemini-3.8-flash | Dra. LIA (principal), metadados de artigos, palavras-chave, extração de PDF, avaliações Google, Sentinela (análise), eventos (texto e mídia), expertise comercial, backfill de leads, checagem de integrações |
| google/gemini-2.5-flash-lite | aposentado | google/gemini-3.1-flash-lite | Dra. LIA (classificações e reserva), mensagens de WhatsApp, atribuição de leads, leads estagnados, checagem de integrações |
| google/gemini-2.5-pro | aposentado | google/gemini-3.8-flash | extração de PDF especializada (1 tipo) |
| google/gemini-3.6-flash | aposentado | google/gemini-3.8-flash | lives do YouTube (texto e miniatura), gerador de landing page |
| google/gemini-3-pro-image-preview | aposentado | google/gemini-3-pro-image | imagem de evento |
| openai/gpt-5-mini, openai/gpt-5-nano | aposentados | openai/gpt-6-luna | reservas da Dra. LIA |
| google/gemini-3.7-flash | em desativação | google/gemini-3.8-flash | roteiro da imagem de capa do formulário |
| openai/gpt-4o-transcribe | em desativação, sem substituto indicado | openai/gpt-transcribe (já usado em outras transcrições do sistema) | depoimentos e mídia de eventos |

## O que será feito

1. Em cada chamada, confirmar que ela passa pelo Lovable AI Gateway; chamadas a outros provedores (ex.: resumo do chamado técnico via OpenRouter) ficam como estão.
2. Trocar apenas o nome do modelo, conforme a tabela, sem mudar instruções, limites de resposta, ordem de reserva ou tratamento de erro.
3. Na Dra. LIA, as duas reservas OpenAI passam a ser o mesmo modelo; a última tentativa repetida é removida, mantendo a reserva fora do Gateway.
4. Atualizar a lista de sugestões da tela "Roteamento de IA" para os nomes atuais, sem alterar configurações já salvas.
5. Publicar as funções alteradas (cerca de 22) e testar: uma chamada curta real a cada modelo novo e uma transcrição de áudio de teste; conferir a Dra. LIA com uma pergunta real.

## Diferenças esperadas

- Aposentados: sem mudança de comportamento ou custo, porque o substituto já atende hoje.
- `gemini-3.7-flash` → `3.8-flash` e `gpt-4o-transcribe` → `gpt-transcribe`: troca real de modelo; texto e transcrição podem variar um pouco, e o custo por uso segue a tabela do novo modelo. Informo os preços do catálogo na entrega.

## Fora do escopo

Modelos ativos (`gemini-3-flash-preview`, `gpt-6-astra`, `gpt-5.6-sol`, `gemini-3.1-pro-preview` e demais), publicação do site e qualquer outra área.

## Detalhes técnicos

- Troca literal de strings em `supabase/functions/**` (dra-lia, ai-metadata-generator, backfill-keywords, backfill-lia-leads, extract-pdf-raw, extract-pdf-specialized, extract-commercial-expertise, event-generate-about, event-media-copy, event-generate-image, google-reviews-respond, sync-google-reviews, sentinela-analyzer, smart-ops-integration-check, smart-ops-lia-assign, smart-ops-stagnant-processor, _shared/wa-messaging.ts, _shared/testimonial-pipeline.ts, youtube-live-create, youtube-live-thumbnail, landing-page-generator, form-hero-brief) e em `src/components/SmartOpsAIRouting.tsx`.
- `google-reviews-respond` usa o nome do modelo como rótulo de provedor; conferir se o rótulo é gravado antes de trocar.
- Transcrição: conferir o formato de resposta de `openai/gpt-transcribe` em `/audio/transcriptions` (campo `text`).
- `deno check` nas funções alteradas e testes existentes.
