# Roteiro de homologação — Etapa 1 (infraestrutura dos eventos)

Quem executa: administrador logado em admin.smartdent.com.br. Evento: CIOSP 2027.
Nada é marcado como homologado pelo sistema; marque só depois de conferir.

| # | Passo | Resultado esperado | Conferido |
|---|---|---|---|
| 1 | SmartOps → Eventos → CIOSP 2027 → ícone de infraestrutura | Painel abre com 13 recursos, todos sem "Homologado" | ☐ |
| 2 | Clicar em "Completar estrutura" | "Nada a criar: a estrutura já estava completa" | ☐ |
| 3 | Duas pessoas clicam em "Completar estrutura" ao mesmo tempo | Nenhum formulário, fase ou pasta duplicada; Registro mostra as duas execuções | ☐ |
| 4 | Aba Fases: mudar "Planejamento" para "Em andamento", pôr responsável e prazo, salvar | Salva; aparece no histórico com seu e-mail | ☐ |
| 5 | Aba Planejamento: digitar orçamento "abc" e salvar | Recusa com "Orçamento inválido" | ☐ |
| 6 | Aba Planejamento: desligar "KOL Expansão", salvar, voltar a Recursos | Formulários mostra 2 de 2; o formulário KOL continua existindo | ☐ |
| 7 | Religar "KOL Expansão" e salvar | Formulários volta a 3 de 3 | ☐ |
| 8 | Recursos: marcar "TV" como "Em validação" e depois "Automático" | Mostra seu e-mail e a hora; volta ao detectado | ☐ |
| 9 | Abrir /agenda-tv/44-congresso-internacional-de-odontologia-de-sao-paulo e /evento/… | TV e agenda abrem como antes | ☐ |
| 10 | Editar o evento: campo "Nome abreviado" | Mostra "CIOSP 2027" (após publicar) | ☐ |
| 11 | Abrir os três formulários do CIOSP pelos links antigos | Abrem normalmente, com os novos nomes | ☐ |
| 12 | Card do evento na lista | Leads, ganhos e vendedores aparecem como antes | ☐ |
| 13 | Entrar com uma conta sem função interna e abrir Eventos | Não vê indicadores | ☐ |

Em caso de falha: anote o passo, a hora e a mensagem; nada precisa ser desfeito, pois os passos 4 a 8 são reversíveis na própria tela.
