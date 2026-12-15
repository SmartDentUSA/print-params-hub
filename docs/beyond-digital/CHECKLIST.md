# BEYOND DIGITAL — checklist permanente

Atualizado em 15/12/2026. Situações: Preexistente · Desenvolvido · Publicado · Testado · Homologado.
"Homologado" só é marcado por uma pessoa da Smart Dent; nada aqui está homologado.

## Indicadores de progresso (somente itens deste projeto)

| Indicador | Quantidade |
|---|---|
| Funcionalidades preexistentes aproveitadas (não contam como progresso) | 9 |
| Desenvolvidas neste projeto | 16 |
| Publicadas | 15 (falta o campo Nome abreviado) |
| Testadas | 14 |
| Homologadas | 0 |
| Pendentes de decisão ou de login de administrador | 4 |
| Ainda não iniciadas (P0.2 a P0.6) | 34 |

## Preexistentes (fora da conta de progresso)

TV das palestras · agenda pública · cadastro de eventos · três formulários por evento · cards de indicadores · pasta do Drive · autoagendamento de palestrantes · sorteio · artes de eventos.

## P0.0 — Segurança

| Requisito | Situação | Evidência | Dependência | Critério de aceitação |
|---|---|---|---|---|
| Indicadores antigos do evento fechados a visitantes | Desenvolvido, testado | Sonda: 401 | — | Sem login responde "sem permissão"; cards do admin iguais |
| Pasta do Drive e dados internos do evento ocultos a visitantes | Desenvolvido, testado | Sonda: 401 nas colunas internas, 200 nas públicas | — | TV e agenda idênticas no antes/depois |
| Indicadores do card só para equipe interna | Desenvolvido, testado | Verificação na migração 20261215031119 | — | Admin vê; conta sem função não vê |
| Foto de palestrante não acionável por visitante | Desenvolvido, testado | Sonda: 401 | — | TV mantém fotos; troca só pelo cadastro do profissional |
| Funções administrativas de eventos fechadas | Testado | Sonda: 401 em infraestrutura, fases, planejamento, registro | — | Só administrador logado usa o painel |
| Classificação dos achados do verificador | Entregue | docs/beyond-digital/SEGURANCA-2026-12-15.md | — | Cada grupo com gravidade, exposição e decisão |
| Leads, vendas, reuniões e cópias fechados a visitantes | Desenvolvido, testado | Sonda + 32 páginas públicas iguais | — | Nenhuma página pública com falha nova |
| Painel comercial sem login | Pendente de decisão | Abre sem login hoje | Decisão do usuário | Definido se exige login |
| Contas sem função interna leem dados internos após login | Pendente | 253 rotinas e 49 visões | Autorização | Só equipe interna lê |

## P0.1 — Infraestrutura universal

| Requisito | Situação | Evidência | Dependência | Critério de aceitação |
|---|---|---|---|---|
| Endereço, planejamento, dez fases, registro | Desenvolvido, publicado, testado | CIOSP 2027: 10 fases, 77 registros, 0 erros | — | Painel mostra tudo sem dados fictícios |
| Provisionamento repetido sem duplicar | Testado | 11 execuções, só a primeira criou | — | Reexecução cria 0 |
| Recuperação de falha parcial | Testado (roteiro com rollback) | supabase/tests/event-provisioning.sql | — | Só o que falta é refeito |
| Provisionamento simultâneo (duas sessões reais) | Não testado | — | Login de administrador | Dois cliques ao mesmo tempo criam 1 conjunto |
| Compatibilidade com os 15 eventos | Testado | 30 formulários ligados, 14 eventos sem alteração | — | Nenhum evento perde dado |
| IDs dos formulários do CIOSP preservados | Testado | 315a64ed…, ee30d283…, 98112197… | — | IDs e links iguais |
| Indicador "Indicadores" detectado (não fixo) | Desenvolvido, publicado | Migração 20261215031119 | Conferir na tela | Pendente quando o evento não tem formulário |
| Nome abreviado do evento | Desenvolvido | Campo na edição do evento | Publicar | Campo aparece no site publicado |
| Endereços antigos | Pendente de decisão | 0 endereços antigos hoje | Decisão (toca a rota da TV/agenda) | Endereço antigo abre o evento |
| Nomes de formulário usados por indicadores | Avaliado | 9 rotinas ligam por nome | Decisão antes de renomear com leads | Renomear nunca desliga lead do formulário |
| Roteiro de homologação administrativa | Entregue | docs/beyond-digital/HOMOLOGACAO-ETAPA1.md | Administrador | Roteiro executado e assinado |

## P0.2 a P0.6 — não iniciados (aguardam autorização)

Rastreabilidade (12 requisitos) · Comunidade (7) · Jornada do participante (5) · Autorização e mídias (6) · Landing inicial (4).
