# Ganho no CRM → pedido em Faturar na Omie

## Fluxo que será implementado

1. Ao vendedor marcar um negócio de Vendas como **Ganho**, o servidor exige:
   - uma proposta com status **aceita** (`assinada`), usando a mais recente;
   - dados completos da PF ou PJ escolhida: nome/razão social, CPF/CNPJ, e-mail, telefone e endereço (logradouro, número, bairro, CEP, cidade e UF; complemento e IE continuam opcionais);
   - SKU preenchido em todos os itens, pois ele será o `codigo_produto` da Omie.
2. Se faltar algo, o Ganho é recusado com uma mensagem objetiva; PipeRun, CRM e Omie permanecem inalterados.
3. O sistema cria ou atualiza o cliente na Omie pelo CPF/CNPJ e abre o pedido com os itens e valores da proposta aceita, usando **etapa `50` — Faturar**. O CRM não ganha uma etapa chamada Faturar.
4. Somente após a Omie confirmar o pedido, o fechamento segue pelo caminho atual do CRM/PipeRun. Se o PipeRun recusar depois, uma nova tentativa reutiliza o pedido já criado.
5. O resultado (número/códigos do pedido) ou a falha fica registrado na timeline do negócio, sem expor chaves da Omie.

## Proteções

- Registro service-only `crm_omie_exports`, com uma exportação por negócio, trava contra cliques simultâneos e chave de integração `CRM:<id do negócio>` para impedir pedidos duplicados.
- Consulta do pedido pelo código de integração antes de uma nova tentativa; nenhuma alteração em propostas, itens ou regras de preço.
- Escopo inicial: funil Vendas (`18784`). Ganhos/perdas dos demais funis continuam como estão.
- Nenhum cliente ou pedido real será criado durante os testes automatizados. Um teste real será feito somente com autorização e um negócio de homologação indicado pelo usuário.

## Detalhes técnicos

- Nova rotina compartilhada de montagem/validação dos payloads e chamadas HTTP à Omie, com timeout e tratamento das mensagens de erro.
- Migração com GRANT apenas para `service_role`, RLS e índices de consulta/idempotência.
- Integração em `crm-actions` antes do fechamento; resposta da ação informa o pedido Omie criado ou reutilizado.
- Testes das regras concretas: proposta aceita obrigatória, PF/PJ completa, SKU obrigatório, etapa `50`, totais preservados, idempotência e ausência de escrita quando a validação falha.
- Conferência read-only da etapa de faturamento e implantação das funções; build e testes do CRM antes de concluir.
