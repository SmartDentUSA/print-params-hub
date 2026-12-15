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

## P0.2 — Rastreabilidade (15/12/2026)

| Requisito | Situação | Evidência |
|---|---|---|
| Identificador único de cada link e de cada QR Code | Desenvolvido; testes de código | `event_tracked_links`, código próprio de 8 caracteres |
| Links por evento, formulário, campanha e canal (17 canais) | Desenvolvido; testes de código | Painel "Links e QR Codes" no evento |
| Os cinco UTMs, inclusive UTM Content | Desenvolvido; testes de código | Formulário, conversa e cadastro repassam; gravado na interação |
| Formulário por identificador permanente | Desenvolvido | Indicadores do card usam o identificador; nome só como reserva |
| Versões dos formulários e versão respondida | Desenvolvido | Versão 1 registrada para todos os formulários |
| Histórico de interações | Desenvolvido | `event_touchpoints`, com respostas antigas copiadas |
| Receita originada × influenciada sem dupla contagem | Desenvolvido | Regra do usuário: o contato origina o próximo negócio do lead |
| Teste do banco (versão, duplicidade, receita) | Não executado | Recusado pelo usuário em 15/12; roteiro em supabase/tests/event-tracking.sql |
| Acesso sem login fechado | Testado | Sonda: 46 verificações ok |
| TV e agenda | Testado | 5 páginas idênticas ao estado anterior |
| Aplicação ao CIOSP 2027 | Pendente | Criar os links pelo painel (exige login da equipe) |
| Publicação | Pendente | Site precisa ser publicado |

## Fluxo BEYOND DIGITAL (15/12/2026)

| Requisito | Situação | Evidência |
|---|---|---|
| Landing /beyond-digital | Desenvolvido; testado no navegador | "Em breve" sem publicação; formulário na pré-visualização; celular sem rolagem lateral |
| Link para grupos de WhatsApp | Desenvolvido | Área administrativa, com link curto e QR Code |
| Identificação silenciosa / cadastro simplificado | Desenvolvido; regra testada | Mesma resposta exista ou não cadastro |
| Autorização de imagem versionada | Desenvolvido; regra testada | Versão 1 em rascunho; aguarda validação jurídica e aprovação |
| Envio de fotos, vídeos e história ao Drive | Desenvolvido; testado só com servidor simulado | Falta um envio real por administrador logado |
| Registro no cadastro central | Desenvolvido | Pertencimento, participante do evento e linha do tempo |
| Curadoria | Desenvolvido | Botão de pessoas na linha do evento |
| Programação do CIOSP 2027 | Desenvolvido | Lista sessões quando existirem; link para a agenda |
| Publicação pública | Bloqueada de propósito | Só com termo aprovado e homologação por administrador |
| Homologado | Não | — |

## P0.3 a P0.6 — itens restantes (backlog pós-lançamento)

Galeria pública e testeira LED · camisetas · verificação de identidade por código · painel consolidado (CPL, CAC, ROI) · endereços antigos.
