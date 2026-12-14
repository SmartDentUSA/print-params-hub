# Artes apenas de eventos não encerrados

## Objetivo
Em Social Publisher → Artes de eventos, mostrar somente artes de eventos futuros ou ainda em andamento. Eventos já encerrados não aparecem nem entram no total de artes.

## Situação conferida
- A lista consulta eventos com artes, mas não filtra suas datas.
- As 16 artes exibidas pertencem ao 19º CIPRO, encerrado em 19/09/2026.
- Os eventos futuros consultados não possuem artes geradas; portanto, após o ajuste, a lista pode ficar vazia.

## Alterações
1. Filtrar os eventos antes de limitar e contar os resultados: usar a data de encerramento; quando não houver, usar a data de início. Incluir o dia atual, considerando o calendário de Brasília. Eventos sem nenhuma data não entram nesta lista.
2. Ordenar pelos eventos mais próximos e manter o total restrito às artes dos eventos elegíveis.
3. Ajustar o aviso vazio para informar que não há artes de próximos eventos e orientar a geração pelo card do evento.
4. Preservar as artes e os eventos históricos, além das imagens já selecionadas em publicações. Não apagar nem alterar posts, agendamentos ou arquivos.

## Detalhes técnicos
- Ajustar `src/hooks/social/useEventMarketingAssets.ts` e a mensagem vazia em `src/components/social/editor/EventArtPicker.tsx`.
- Usar `start_date` e `end_date` existentes em `smartops_events`, sem alterações de estrutura ou permissões.
- Incluir a data de referência na chave de consulta para evitar reutilizar uma lista de outro dia.

## Validação
- Testar evento futuro, em andamento, encerrado, encerrando hoje, sem encerramento e sem datas.
- Conferir no navegador a ausência do CIPRO e o total correspondente à lista filtrada.
- Verificar que posts com artes antigas continuam intactos e conferir os erros de compilação após a alteração.
