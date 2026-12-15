# Segurança — correções e classificação dos achados (15/12/2026)

O verificador listava 669 achados antes das correções e 519 depois.

## Corrigido

| O que estava exposto sem login | Gravidade | Antes | Depois |
|---|---|---|---|
| Cadastro completo de leads (nome, e-mail, telefone) | Crítica | Legível | Fechado |
| Rotina que troca chaves do cofre do sistema | Crítica | Acionável | Só o sistema |
| Vendas, desempenho por vendedor, relatórios mensais, reuniões gravadas | Alta | Legível | Fechado |
| 9 cópias de segurança (endereços, telefones, grupos, páginas) | Alta | Legível e alterável | Só o sistema |
| Indicadores de eventos por vendedor (antigo, card e extras) | Alta | Legível | Fechado / só equipe |
| Pasta do Drive, anotações e regras internas dos eventos | Média | Legível | Oculto |
| Foto de palestrante exibida na TV | Média | Alterável | Só pelo cadastro |
| 135 rotinas internas (filas, travas, painéis, manutenção) | Média a alta | Acionáveis | Fechadas |

Mantido aberto de propósito (páginas públicas usam): turmas com vagas, cores de resina, profissionais dos cursos, sorteio, consultores, combos e cupons do formulário, contagens de visualização, avaliação de curso, inscrição, verificações de função usadas pelas regras de acesso, e as seis leituras do painel comercial.

## Classificação do que resta (519)

| Grupo | Qtde | Exposição real | Gravidade | Relação com eventos | Decisão |
|---|---|---|---|---|---|
| Rotinas com permissão do dono acionáveis por quem está logado | 253 | Qualquer conta cadastrada (cerca de 100 sem função interna) lê relatórios e leads | Alta | 6 de eventos (2 já protegidas) | Aguardando autorização |
| Visões com permissão do dono | 50 | Fechadas a visitantes (49); abertas a contas logadas | Alta | Nenhuma | Aguardando autorização |
| Rotinas com permissão do dono acionáveis sem login | 70 | 39 são gatilhos (não acionáveis de fora); 25 públicas por desenho; 6 do painel comercial | Baixa, exceto painel (média) | 4 públicas de eventos | Painel: aguardando decisão |
| Rotinas sem caminho de busca fixo | 106 | Risco teórico, exige outra falha | Baixa | Nenhuma nova | Não mexer agora |
| Tabelas com proteção ligada e sem regra | 29 | Só o sistema acessa (seguro) | Informativo | event_participants, event_sales | Nenhuma ação |
| Tabelas sem proteção por linha | 5 | Fechadas a visitantes; dados de referência | Baixa | Nenhuma | Ligar proteção depois |
| Visão materializada na API | 1 | Fechada a visitantes | Baixa | Nenhuma | Nenhuma ação |
| Extensões no esquema público | 3 | Sem exposição de dados | Baixa | Nenhuma | Não mexer |
| Proteção contra senhas vazadas desligada | 1 | Senhas fracas aceitas | Média | Nenhuma | Ligar nas configurações de autenticação |
| Versão do banco com correções pendentes | 1 | Depende da atualização | Média | Nenhuma | Agendar atualização |

## Evidências

- Sonda de acesso sem login: `bash supabase/tests/anon-access-probe.sh` — 29 verificações, todas corretas.
- TV e agenda pública: 5 páginas idênticas antes e depois, 0 erros.
- Site público: 32 páginas sem falha nova; painel comercial conferido após a reabertura.
- Indicadores de eventos: administrador vê, conta sem função interna não vê (verificação embutida na migração).

## Riscos remanescentes

1. Contas logadas sem função interna ainda leem dados internos.
2. Painel comercial aberto a quem tiver o link.
3. Sistemas externos que usavam a chave pública para ler relatórios deixam de funcionar; nenhum foi encontrado no código.
4. Palestrantes na leitura pública trazem as sessões completas, usadas pela TV.

## Reversão

Cada correção é só de permissão; nenhum dado foi alterado. Para desfazer um item, conceder de novo a permissão ao visitante naquele objeto:
- Eventos: `GRANT SELECT ON public.smartops_events TO anon;` e `GRANT EXECUTE ON FUNCTION public.fn_event_lead_stats_legacy(uuid) TO anon;`
- Indicadores do card: remover as portas de entrada e renomear `fn_event_lead_stats_core` / `fn_event_extra_stats_core` de volta.
- Demais: `GRANT EXECUTE ON FUNCTION <rotina> TO anon;` ou `GRANT SELECT ON <visão> TO anon;` — lista completa na migração 20261215031716.
