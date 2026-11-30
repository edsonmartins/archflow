# Alinhamento com o time do VendaX: o que o Core passa a receber

Documento de 30/11/2026, a partir do código do archflow: main × PR #145 (`fix/qa2-vendax-uso`) × branch `fix/qa2-185-gate-agente`.

**Limite:** o código do VendaX Core não está disponível para o time do archflow, então nada foi conferido do lado do Core. Cada item diz o que muda **no que o archflow envia** (antes e depois) e o que o time do VendaX precisa conferir.

**Como foi feito:**
1. um agente por grupo de tickets mapeou as mudanças no código e nos testes;
2. um revisor independente conferiu cada afirmação;
3. as correções dele foram incorporadas ao texto, conferidas de novo no código. Onde o código não decidiu, o ponto está em "Em aberto".

**Hipotético:** o RCHFLW-207 não tem código; o item dele descreve o que mudaria se fosse implementado.

**Nada foi mesclado.** O #145 e o branch do 185 seguem segurados até este alinhamento (RCHFLW-231).


## Resumo

| Ticket | Superfície | Risco para o Core |
|---|---|---|
| RCHFLW-165 | webhook resultado | 🟠 médio |
| RCHFLW-165 | invoke HTTP | 🟠 médio |
| RCHFLW-165 | /uso | 🟡 baixo |
| RCHFLW-166 | stream SSE | 🟠 médio |
| RCHFLW-166 | stream SSE | 🟠 médio |
| RCHFLW-166 | /uso | 🟠 médio |
| RCHFLW-167 | webhook resultado | 🟠 médio |
| RCHFLW-167 | webhook resultado | 🟠 médio |
| RCHFLW-171 | webhook resultado | 🟠 médio |
| RCHFLW-165 | invoke HTTP | 🟡 baixo |
| RCHFLW-165/166 | tools MCP | 🟠 médio |
| RCHFLW-165 | webhook resultado | 🟠 médio |
| RCHFLW-165 | invoke HTTP | 🟡 baixo |
| RCHFLW-165/166 | webhook resultado | 🟡 baixo |
| RCHFLW-167 | /uso | 🟡 baixo |
| RCHFLW-168 | stream SSE | 🟠 médio |
| RCHFLW-168 | invoke HTTP | 🟠 médio |
| RCHFLW-168 | webhook resultado | 🟡 baixo |
| RCHFLW-168 | stream SSE | 🟡 baixo |
| RCHFLW-168 | outro | ⚪ nenhum |
| RCHFLW-168 | invoke HTTP | 🟡 baixo |
| RCHFLW-168 | /uso | 🟡 baixo |
| RCHFLW-168 | outro | 🟡 baixo |
| RCHFLW-168 | stream SSE | 🟡 baixo |
| RCHFLW-168 | stream SSE | 🟡 baixo |
| RCHFLW-168 | stream SSE | 🟡 baixo |
| RCHFLW-169 | decisao@1 | 🔴 alto |
| RCHFLW-169 | decisao@1 | 🟡 baixo |
| RCHFLW-170 | decisao@1 | 🟡 baixo |
| RCHFLW-170 | webhook resultado | 🟠 médio |
| RCHFLW-170 | webhook resultado | 🔴 alto |
| RCHFLW-170 | webhook resultado | 🔴 alto |
| RCHFLW-170 | webhook resultado | 🟠 médio |
| RCHFLW-170 | webhook resultado (rota em stream) | 🟡 baixo |
| RCHFLW-170 | /api/v1/public/archflow/uso | 🟠 médio |
| RCHFLW-190 (item 1) | stream SSE | 🟠 médio |
| RCHFLW-190 (item 1) | webhook resultado | 🟡 baixo |
| RCHFLW-190 (item 2) | invoke HTTP | 🟠 médio |
| RCHFLW-190 (item 2, efeito colateral) | invoke HTTP | 🟡 baixo |
| RCHFLW-190 (item 3) | outro | ⚪ nenhum |
| RCHFLW-190 (item 2, omissão: métodos não POST) | invoke HTTP | 🟡 baixo |
| RCHFLW-190 (item 2, omissão: limites da chave com barra) | invoke HTTP | 🟡 baixo |
| RCHFLW-190 (item 1, omissão: `true` não é 'transitório') | stream SSE | 🟠 médio |
| RCHFLW-190 (item 1, omissão: rota assíncrona) | webhook resultado | 🟡 baixo |
| RCHFLW-167 (referência cruzada, mesmo PR #145) | tools MCP | 🟡 baixo |
| RCHFLW-185 | outro | ⚪ nenhum |
| RCHFLW-185 | webhook resultado | 🔴 alto |
| RCHFLW-185 | webhook resultado | ⚪ nenhum |
| RCHFLW-185 | stream SSE | 🔴 alto |
| RCHFLW-185 | outro | 🟠 médio |
| RCHFLW-185 | outro | 🟠 médio |
| RCHFLW-185 | outro | 🟡 baixo |
| RCHFLW-185 | outro | 🟠 médio |
| RCHFLW-185 | /uso | 🔴 alto |
| RCHFLW-185 | outro | 🟠 médio |
| RCHFLW-185 | webhook resultado | 🟡 baixo |
| RCHFLW-185 | outro | 🟠 médio |
| RCHFLW-207 (hipotético) | outro | 🟠 médio |
| RCHFLW-207 (hipotético) | outro | ⚪ nenhum |

## Relato de uso e resultado CANCELADO (165, 166, 167, 171)

### RCHFLW-165 · webhook resultado · risco 🟠 médio

**Antes (main):** Rota assíncrona (POST /api/agents/invoke) cancelada por POST /{key}/cancel: 202 {"status":"cancelling"} e nenhum POST /result, nem o ERROR+CANCELADO nem o uso. O cancel interrompe a thread do pool, AgentFlowRunner restaura a flag e lança, e enviar() chama o sender com a flag ligada. Com a flag já ligada, HttpClient.send lança InterruptedException ANTES de despachar (testado: 0 requisições no servidor). Resultado: INTERROMPIDA, só um WARN, sem reentrega. Só um /cancel que caísse no meio do POST podia deixar a 1ª tentativa chegar ao Core, sem que o archflow lesse a resposta. O motor seguia rodando.

**Depois (PR):** Chega UM POST /result: ERROR, encerradoPor {"name":"CANCELADO"}, 'Execução cancelada pelo chamador', a mesma idempotencyKey e o uso, com reentrega em 5xx (1, 3 e 9 s). Sai depois de o motor parar (o passo em curso termina; chamada bloqueante não é interrompida). Teto: o MENOR entre validoAte e início do fluxo + timeout_ms (padrão 120 s). Como é medido do início, a espera após o 202 é só o que resta. Dentro do teto o uso traz o passo em curso completo. Passado o teto, o CANCELADO leva o corte (pode ser null) e o resto vai em /uso APOS_PRAZO.

**O Core precisa conferir:** (1) O handler de /result aceita ERROR + encerradoPor CANCELADO na rota ASSÍNCRONA. Antes ele quase nunca chegava (só por corrida com um POST em voo) e nunca com reentrega. O Core pode ter assumido que cancelar = nada vem. (2) O uso desse CANCELADO entra no teto de custo. (3) A chegada tardia (até o teto, no máximo 120 s por padrão) é aceita e o uso é contado. (4) A deduplicação por idempotencyKey cobre as reentregas desse ERROR.

<sub>Evidência: '…/' = archflow-api/src/main/java/br/com/archflow/api/agent/. main: …/vendax/AgentFlowRunner.java:219-225; …/vendax/VendaxResultSender.java:154-156 (INTERROMPIDA) e PR :241 (http.send bloqueante). PR: …/vendax/VendaxAgentDispatcher.java:334 e :369-380 (liberar + Thread.interrupted); :561-573 (comPrazo espera até validoAte); …/vendax/AgentFlowRunner.java:230-249, :42 e :568-585 (aguardarOMotor até início+timeout_ms). Turno completo dentro do teto: UsoRelatadoUmaVezTest.java:427-443 (2600 tokens, nenhum relato). CanceladoChegaAoCoreTest.java:151-193 usa mock que soma 1500 ANTES do cancel e lança na hora (:160-170). Ele prova a entrega, não a espera pelo motor.</sub>

### RCHFLW-165 · invoke HTTP · risco 🟠 médio

**Antes (main):** A chave só saía do registro no finally, DEPOIS do envio. Um /cancel durante o POST /result respondia 202, interrompia o HTTP e o resultado se perdia, inclusive um OK pronto. Uma /invoke/stream com a mesma chave levava 409 nesse intervalo. enviar() decidia 'cancelado' pela CHAVE (execucoes.cancelada(key)): cancelar outra execução da mesma chave transformava o ERROR desta em CANCELADO.

**Depois (PR):** A execução sai do registro, por identidade, em liberar(), logo antes do envio. Um /cancel a partir daí responde 404 {"error":"nenhuma execução em andamento..."}, e o OK ou ERROR é entregue. Um 2º /cancel DURANTE a espera pelo motor (até o teto) ainda responde 202 'cancelling', sem efeito; só a partir do envio dá 404. Durante as reentregas (até 1+3+9 s), uma NOVA execução da mesma chave é admitida sem 409, fica cancelável, e uma terceira chamada em fluxo leva 409. 'Cancelado' passa a ser decidido pela execução (registro.cancelamento()).

**O Core precisa conferir:** (1) 404 em /cancel pode significar 'já está sendo entregue': não é erro fatal nem motivo para reemitir o invoke. Esperar o /result. (2) 202 repetido em /cancel não indica novo efeito. (3) Reenviar o invoke com a mesma chave logo após o envio pode ser admitido enquanto o CANCELADO anterior está em reentrega. Os dois results têm a mesma idempotencyKey, e a deduplicação do Core precisa distinguir isso (ou não reenviar antes do result). (4) Um OK que antes se perdia por cancel tardio agora chega após o pedido de cancelamento: decidir se o aceita.

<sub>Evidência: main: …/vendax/VendaxAgentDispatcher.java:311-318 (cancelada por chave), :216-217 (concluir no finally). PR: …/vendax/VendaxAgentDispatcher.java:334, :369-380 (liberar), :224-229; …/stream/ExecucoesEmAndamento.java:82-92 (cancelar devolve true, logo 202, enquanto registrada) e :123-127 (concluir por identidade, não :124-128); …/vendax/AgentFlowRunner.java:568-585 (aguardarOMotor ignora nova interrupção); …/stream/InvocacaoEmFluxo.java:197 (stream: concluir depois de executarEmFluxo). Teste: CanceladoChegaAoCoreTest.java:197-220.</sub>

### RCHFLW-165 · /uso · risco 🟡 baixo

**Antes (main):** Rota assíncrona, execução sem result (fluxo suspenso → SUSPENSO; QP sem cotação → SEM_RESULT): o relato saía de dentro de runFluxo/runQp com a chave ainda registrada. Um /cancel durante o POST /uso respondia 202, interrompia o HTTP e o relato se perdia (WARN 'Relato de uso ... interrompido').

**Depois (PR):** O relato sai de runAndReport via relatarSemResult, depois de liberar a chave. Um /cancel nessa janela responde 404 e o relato chega com as reentregas normais (3 tentativas: 0,5 s e 1 s). Conteúdo (motivo, uso, execucaoId) igual.

**O Core precisa conferir:** Nada novo no formato. Só um 404 no /cancel nesse momento, em vez de 202, e o relato que antes podia faltar agora chega.

<sub>Evidência: main: …/vendax/VendaxAgentDispatcher.java:550 (SUSPENSO) e :647 (SEM_RESULT), com a chave registrada. PR: …/vendax/VendaxAgentDispatcher.java:177-180, :203-206, :347-352 (relatarSemResult). Os dois únicos 'return null' que chegam a ele são :671 (runFluxo suspenso, volta por :179) e :763 (runQp sem cotação, volta por :205). :717 é prazoRestante; :729, :737, :846, :855 e :964 são helpers. Teste: CanceladoChegaAoCoreTest.java:224-252.</sub>

### RCHFLW-166 · stream SSE · risco 🟠 médio

**Antes (main):** POST /api/agents/invoke/stream cancelado por chave (fim na conexão) ou com a conexão derrubada (webhook): ERROR + encerradoPor CANCELADO + texto parcial (richObjectType text) com "uso": null quando o cancel pegava o 1º turno no meio do stream. O turno abortado não era anotado, e AgentFlowRunner devolvia na hora.

**Depois (PR):** O uso vem como objeto. O turno de stream interrompido conta em llmTurns e turnsWithoutCost, sem tokens nem custo. Só esse turno: "tokens": null e "costCents": null explícitos; model, provider e execucaoId preenchidos; toolCalls (0 sem tool) e durationMs (inclui a espera pelo motor) presentes; msAtePrimeiroToken se algum delta saiu; outputReminders se não nulo; inputTokens, outputTokens, declaredCostUsd e costReais AUSENTES; llmTurns 1; turnsWithoutCost 1; modelUsage [{requestedProvider, requestedModel, effective*/inputTokens/outputTokens/declaredCostUsd: null}]. Com turnos anteriores, os totais são PARCIAIS. Só ocorre no nó final que transmite texto (sem saidaSchema). Nos demais, o turno em voo é bloqueante e entra completo.

**O Core precisa conferir:** (1) O parser do uso aceita objeto com tokens null e costCents null. Antes, o CANCELADO vinha com uso null ou com números. (2) O teto de custo trata turnsWithoutCost > 0 como custo DESCONHECIDO/incompleto, não zero nem total. (3) Somar tokens null não vira 0 silencioso nem quebra a soma. Vale para o fim SSE e para o webhook.

<sub>Evidência: main: …/stream/InvocacaoEmFluxo.java:162-165; …/vendax/AgentFlowRunner.java:219-225. PR: …/mcp/McpAgentRunner.java:510-511 (somarTurnoInterrompido só se streaming != null); …/mcp/ContadorDeUso.java:152-154 e :426-433; …/vendax/VendaxResult.java:123-158 (NON_NULL por campo) e :188-191 (TurnoUso sem NON_NULL, exceto generationId), :247-256 (Uso.de). Nulls explícitos porque ambos usam ObjectMapper próprio: VendaxResultSender.java:34 e …/stream/SessaoSse.java:22, :108 e :177. O non_null global (application.yml:20) não se aplica. Formato deduzido, sem serialização real; o teste só afirma llmTurns, turnsWithoutCost, tokens e costCents (UsoRelatadoUmaVezTest.java:356-363).</sub>

### RCHFLW-166 · stream SSE · risco 🟠 médio

**Antes (main):** Depois do POST /{key}/cancel (202), o fim CANCELADO saía logo, assim que a thread de espera era interrompida.

**Depois (PR):** O fim CANCELADO (ou o webhook, se a conexão caiu) só é montado depois de o motor parar. Se o passo em curso é o nó final transmitindo texto, o laço desiste na hora e a espera é curta. Se é BLOQUEANTE (mcp-agent intermediário, nó com saidaSchema, decision), o fim espera o passo terminar. Teto: o MENOR entre validoAte e início do fluxo + timeout_ms (padrão 120 s). Nesse intervalo o batimento continua e o uso inclui o turno bloqueante completo. Um 2º /cancel nesse intervalo ainda responde 202.

**O Core precisa conferir:** O cliente de stream, depois do cancel, deve tolerar a espera pelo fim até o teto. Se fechar a conexão por timeout próprio, o CANCELADO vai pelo webhook /result, e o Core precisa recebê-lo lá.

<sub>Evidência: PR: …/vendax/AgentFlowRunner.java:230-249 e :568-585; …/vendax/VendaxAgentDispatcher.java:561-573 (comPrazo: aguardarOMotor até validoAte; a thread interna desiste em início+timeout_ms e completa o futuro); …/mcp/McpAgentComponent.java:275-279; …/stream/InvocacaoEmFluxo.java:191-201. CHANGELOG do PR, linhas 350-359.</sub>

### RCHFLW-166 · /uso · risco 🟠 médio

**Antes (main):** Depois de um ERROR + CANCELADO (stream ou assíncrona), nenhum relato. O que o passo em curso gastava depois não ia a lugar nenhum.

**Depois (PR):** NOVO, só para agentes FLUXO (com ou sem validoAte) e para o roteiro do CPA. Se o passo em curso passa do teto (o menor entre validoAte e início + timeout_ms; no CPA, o prazo do roteiro ou prazoInterativo, padrão 20 s), o CANCELADO leva só o corte (pode ser uso null). Quando o motor termina, sai POST /uso com motivo APOS_PRAZO, o MESMO execucaoId e só o resto, numa thread virtual própria. QP, CS e AP-narração NÃO passam por comPrazo: cancelados, não esperam o motor, não cortam o contador e nunca geram APOS_PRAZO. Resto vazio → nenhum POST (comportamento que já existia). Raro: resto só com turno de stream abortado → APOS_PRAZO com llmTurns 1 e tokens null.

**O Core precisa conferir:** (1) Aceitar APOS_PRAZO para um execucaoId cujo result foi ERROR + CANCELADO, e não só ERROR por prazo. (2) Somar os dois canais: a deduplicação é por execucaoId + motivo, e RESULT ≠ APOS_PRAZO. (3) O APOS_PRAZO pode chegar bem depois do CANCELADO. (4) Não esperar APOS_PRAZO de QP/CS cancelados.

<sub>Evidência: PR: …/vendax/VendaxAgentDispatcher.java:408-418 (relatarOQueAindaRoda), :502-511 (APOS_PRAZO em quandoTudoParar), :421-426 (relatar com filtro semTurnos, que já existia na main :334-336; não :340-345, que é javadoc). comPrazo só em :482 (CPA, prazo :478, padrão :52 = 20 s) e :634 (runFluxo). runQp :744-765 e runCs :773 chamam o runner direto. CHANGELOG do PR, linha 365 ('QP, CS e CPA') contradiz o código. …/mcp/ContadorDeUso.java:340-353 e :472-494. Teste: UsoRelatadoUmaVezTest.java:375-390.</sub>

### RCHFLW-167 · webhook resultado · risco 🟠 médio

**Antes (main):** validoAte estourado (fluxo, rotas assíncrona e stream): /result ERROR 'O fluxo de <agente> não respondeu até <validoAte>'. O uso era o gasto até o prazo, ou null se o 1º turno estava em voo. Quando era null, enviar() relia o contador no envio e podia levar um turno terminado depois do prazo. Nenhum POST /uso: o relato APOS_PRAZO ficava pendurado na thread do prazo, que terminava na hora, e disparava vazio. O motor seguia para os passos seguintes (cancel(true) só completava a future).

**Depois (PR):** Mesmo ERROR, mesmo texto. O uso é o CORTE fixo do instante do prazo: null se nada tinha terminado. Um turno terminado entre o prazo e o envio vai só no relato. NOVO: quando o motor de fato para, sai POST /uso APOS_PRAZO, mesmo execucaoId, com o resto (no teste, tokens 1500), mesmo que o passo termine depois do timeout_ms. O motor é parado depois do passo em curso: passos seguintes não rodam, e as tool calls MCP deles deixam de chegar ao Core depois do ERROR.

**O Core precisa conferir:** (1) Para um único turno longo o ERROR continua com uso null: o gasto chega SÓ pelo APOS_PRAZO, e o teto de custo precisa somá-lo. (2) Aceitar APOS_PRAZO vindo da rota stream e de fluxos FLUXO; antes ele só aparecia de fato no CPA. (3) Se o Core contava com efeitos (tool calls MCP) de passos posteriores ao prazo, eles deixam de acontecer.

<sub>Evidência: main: …/vendax/VendaxAgentDispatcher.java:535-542 (ate = uso.resumo()), :416-421; …/vendax/AgentFlowRunner.java:219-225. PR: …/vendax/VendaxAgentDispatcher.java:636-647 (ate = uso.cortar()), :502-511; …/vendax/AgentFlowRunner.java:230-249, :486-493 (quandoTudoParar), :555-561 (pararOMotor → FlowEngine.cancel). Parada cooperativa fora do diff: DefaultFlowEngine.java:480 e :1204-1210. Testes: UsoRelatadoUmaVezTest.java:146-190 e :248-258.</sub>

### RCHFLW-167 · webhook resultado · risco 🟠 médio

**Antes (main):** definicao.politica.timeout_ms vencido (as duas rotas): ERROR 'Falha ao executar o fluxo: TimeoutException'. O uso era o do contador no envio, null se o 1º turno estava em voo. Nenhum relato posterior, e o motor continuava para os passos seguintes. No stream: evento erro com recuperavel true e o ERROR pelo webhook.

**Depois (PR):** ERROR 'Falha ao executar o fluxo: não terminou em <N> ms (politica.timeout_ms)', ou '(teto padrão, sem politica.timeout_ms)' com o padrão de 120 s. A mudança de texto é do RCHFLW-190; o prefixo é o mesmo. O uso é o corte (null se nada terminou antes). NOVO: POST /uso APOS_PRAZO, mesmo execucaoId, quando o passo em curso termina; antes esse relato só existia para validoAte/CPA. O motor é parado depois do passo em curso. No stream, recuperavel continua true.

**O Core precisa conferir:** (1) Regra que case o texto 'TimeoutException' deixa de casar. (2) Aceitar e somar APOS_PRAZO depois de um ERROR de timeout_ms. (3) O ERROR pode continuar com uso null, e o gasto vem só no relato.

<sub>Evidência: main: …/vendax/AgentFlowRunner.java:226-227 (catch Exception → causaDe). PR: …/vendax/AgentFlowRunner.java:250-262 (PrazoDoFluxo + pararOMotor), :42; …/vendax/VendaxAgentDispatcher.java:212, :408-418. Teste: UsoRelatadoUmaVezTest.java:212-230. CHANGELOG do PR, linhas 373-386.</sub>

### RCHFLW-171 · webhook resultado · risco 🟠 médio

**Antes (main):** POST /api/agents/invoke/stream com fluxo que suspende num nó approval. SSE: evento erro '... suspendeu aguardando decisão humana e não cabe numa resposta em fluxo'. O Core recebia DOIS POSTs com o mesmo execucaoId e o mesmo gasto: /uso com motivo SUSPENSO e /result ERROR com o mesmo uso. Como a deduplicação é por execucaoId + motivo, o gasto era contado duas vezes.

**Depois (PR):** Só o /result ERROR (mesmo texto) com o uso; nenhum /uso SUSPENSO na rota stream. O evento SSE erro não muda (recuperavel false). Na rota assíncrona o conteúdo não muda: sem result, o gasto vai como SUSPENSO, agora enviado depois de liberar a chave.

**O Core precisa conferir:** (1) Se o Core compensou a contagem dupla (ignorar o uso do ERROR quando já havia SUSPENSO, ou contar só o SUSPENSO), com o PR esse gasto seria contado ZERO vezes. Ele precisa contar o uso do ERROR. (2) Se o Core usava o /uso SUSPENSO como sinal de 'aguardando aprovação' na rota stream, esse sinal some: resta só o texto do ERROR.

<sub>Evidência: main: …/vendax/VendaxAgentDispatcher.java:549 (relatar SUSPENSO antes do if emFluxo) e :550-554; …/stream/InvocacaoEmFluxo.java:196-208. PR: …/vendax/VendaxAgentDispatcher.java:652-671 (sem relato quando emFluxo) e :177-180 (SUSPENSO só na assíncrona). Teste: UsoRelatadoUmaVezTest.java:263-300. docs/streaming-invoke.md do PR, linhas 125-127; CHANGELOG do PR, linhas 396-400.</sub>

### RCHFLW-165 · invoke HTTP · risco 🟡 baixo

**Antes (main):** No cancelamento assíncrono, o worker do pool vendax-agent desistia na hora e voltava ao pool.

**Depois (PR):** Em agentes FLUXO (e no CPA-roteiro), o worker fica preso até o motor parar, com teto no menor entre validoAte e início + timeout_ms (padrão 120 s; CPA: prazo do roteiro, 20 s). O pool é ThreadPoolExecutor(32, 32, ArrayBlockingQueue 256, AbortPolicy), de threads virtuais. O 503 {"error":"executor de agentes temporariamente saturado"} em POST /api/agents/invoke só aparece com as 32 ocupadas e a fila de 256 cheia, o que muitos cancelamentos de chamadas bloqueantes longas tornam mais provável. O desligamento do bean é shutdown (gracioso, sem interromper), não shutdownNow.

**O Core precisa conferir:** Tratar 503 no invoke como saturação transitória, com retry e backoff. Se o Core cancela em rajada (ex.: o usuário saiu da tela), considerar o efeito sobre a vazão.

<sub>Evidência: PR: …/vendax/AgentFlowRunner.java:230-249 e :42; …/vendax/VendaxInvokeController.java:68-72 (503); archflow-api/…/config/ArchflowBeanConfiguration.java:1653-1666 (@Bean(destroyMethod="shutdown"), pool). workers.shutdownNow() fica em …/invocation/AgentInvocationConsumer.java:494-512, outro executor. application.yml:100-101.</sub>

### RCHFLW-165/166 · tools MCP · risco 🟠 médio

**Antes (main):** Depois de um /cancel, AgentFlowRunner fazia execucao.cancel(true), que só completava a future. A travessia do motor seguia: o laço mcp-agent já desistia (soCancelamento), mas nós tool, decision e condition seguintes rodavam e chamavam tools MCP do Core depois do CANCELADO.

**Depois (PR):** pararOMotor chama FlowEngine.cancel. A parada é cooperativa: o passo em curso termina e os passos SEGUINTES não rodam. As chamadas MCP de passos posteriores ao cancelamento deixam de chegar ao Core. O mapa só descrevia isso para os prazos.

**O Core precisa conferir:** Se o Core dependia de efeitos (tool calls MCP, registros) de passos posteriores a um cancelamento, eles deixam de acontecer. Os do passo em curso ainda podem chegar depois do 202.

<sub>Evidência: main: …/vendax/AgentFlowRunner.java:219-225. PR: …/vendax/AgentFlowRunner.java:230-249 e :555-561 (pararOMotor → motor.cancel). Fora do diff (git diff f72af20..PR em archflow-core/archflow-agent vazio): DefaultFlowEngine.java:480 (cancel), :1204-1210 (stopRequested) e :362; DefaultExecutionManager.java:110-116 e :152-154.</sub>

### RCHFLW-165 · webhook resultado · risco 🟠 médio

**Antes (main):** Rota assíncrona, agentes por nome (QP, CS, AP-narração, CPA-roteiro) cancelados por /{key}/cancel: o ERROR também saía com a flag ligada e se perdia (INTERROMPIDA, sem reentrega).

**Depois (PR):** O conserto está no enviar()/liberar() genérico, então o ERROR + encerradoPor CANCELADO passa a chegar ao Core também para esses agentes, com reentrega. QP, CS e AP-narração não esperam o motor: o result sai assim que a thread interrompida volta. O uso é o já contado e pode ser null: o turno bloqueante interrompido não é anotado, só o de stream é. O CPA-roteiro espera até o prazo do roteiro (20 s por padrão) e pode ser seguido de /uso APOS_PRAZO.

**O Core precisa conferir:** (1) Aceitar ERROR + CANCELADO de QP/CS/AP/CPA, que antes nunca chegava. (2) Tolerar uso null nesse CANCELADO. (3) No CPA, somar um eventual APOS_PRAZO posterior.

<sub>Evidência: PR: …/vendax/VendaxAgentDispatcher.java:158-161 (registrar para toda execução, antes do switch), :186-198 (switch por nome), :208-213 (catch → relatarOQueAindaRoda + enviar), :334 (liberar → cancelado), :408-412 (sem ExecucaoEmCurso não há corte nem relato), :482 (CPA via comPrazo); …/mcp/McpAgentRunner.java:510-511.</sub>

### RCHFLW-165 · invoke HTTP · risco 🟡 baixo

**Antes (main):** Na main, a thread cancelada lançava na hora, então a janela entre o /cancel e a saída da chave do registro (no finally, após o envio) era curta. Uma /invoke/stream com a mesma chave levava 409 'idempotencyKey já está em execução' quase só durante o envio.

**Depois (PR):** A execução cancelada fica no registro enquanto o worker espera o motor (até o teto: o menor entre validoAte e início + timeout_ms, padrão 120 s). Nessa janela, uma /invoke/stream com a mesma chave continua levando 409, e um /cancel repetido responde 202. Só depois, em liberar(), vem a janela de admissão durante as reentregas descrita no item de invoke HTTP.

**O Core precisa conferir:** Reenviar com a mesma chave logo depois de cancelar pode dar 409 por até o teto. Tratar como 'anterior ainda parando': esperar o /result CANCELADO, ou usar chave nova.

<sub>Evidência: PR: …/vendax/AgentFlowRunner.java:230-249 e :568-585; …/vendax/VendaxAgentDispatcher.java:369-380; …/stream/InvocacaoEmFluxo.java:134 (409 'idempotencyKey já está em execução') e :197; …/stream/ExecucoesEmAndamento.java:82-92.</sub>

### RCHFLW-165/166 · webhook resultado · risco 🟡 baixo

**Antes (main):** CANCELADO (quando chegava) saía na hora, com o uso até o instante do cancel. O passo em curso continuava gastando num contador que ninguém lia.

**Depois (PR):** Quando o motor termina dentro do teto, o CANCELADO leva TUDO, inclusive o passo bloqueante completo, e não sai nenhum /uso. O durationMs do uso passa a incluir a espera pelo motor.

**O Core precisa conferir:** Não usar durationMs de um CANCELADO como latência do modelo. Não esperar /uso complementar quando o CANCELADO chegou dentro do teto.

<sub>Evidência: Teste do PR: UsoRelatadoUmaVezTest.java:427-443 (timeout_ms 5000, sem validoAte: um único result com 2600 tokens e nenhum relato). PR: …/vendax/VendaxAgentDispatcher.java:383-391 (comUso → resumoDoResultado), :421-426 (resto vazio, sem POST); VendaxResult.java:133 (durationMs).</sub>

### RCHFLW-167 · /uso · risco 🟡 baixo

**Antes (main):** Com validoAte e timeout_ms, o relato pendurado na thread do prazo disparava vazio quando ela desistia no teto do timeout_ms, e o turno que o motor ainda anotava depois se perdia.

**Depois (PR):** Prazos vencendo juntos, ou o motor passando também do timeout_ms, geram UM único APOS_PRAZO. quandoTudoParar desce em cascata até o motor e só relata quando nada mais anota no contador. Não há teto para essa chegada: o APOS_PRAZO pode vir bem depois do timeout_ms, quando a chamada bloqueante enfim termina.

**O Core precisa conferir:** Aceitar APOS_PRAZO sem janela máxima depois do ERROR (não descartar por idade). Esperar no máximo um APOS_PRAZO por execucaoId.

<sub>Evidência: PR: …/vendax/AgentFlowRunner.java:486-493 (quandoTudoParar/emCursoEm); …/vendax/VendaxAgentDispatcher.java:502-511 e :643-647. Testes citados pelo revisor: UsoRelatadoUmaVezTest.java:174-209 (linhas não reconferidas).</sub>

#### Em aberto (o código não decide)
- Item 1 (antes): o revisor diz que a 1ª tentativa podia chegar ao Core por corrida; o mapa diz NENHUM. Teste local com JDK 21.0.9: com a flag já ligada, HttpClient.send lança antes de despachar (0 requisições), o que dá razão ao mapa para o caso comum. A corrida só existe com um /cancel no meio do POST. O runtime é Temurin 25 e não foi testado nele.
- Item 4: o formato do uso com turno interrompido (nulls explícitos) é deduzido das anotações e do ObjectMapper próprio de VendaxResultSender:34 e SessaoSse:22. Nenhuma serialização real foi executada.
- Agentes por nome (QP/CS) cancelados: se a chamada bloqueante de modelo respeita Thread.interrupt depende do cliente HTTP do langchain4j. O código do repo não decide se o CANCELADO sai na hora ou só quando a chamada volta, nem se o uso é null ou completo.


## Stream sem idempotencyKey (168)

### RCHFLW-168 · stream SSE · risco 🟠 médio

**Antes (main):** POST /api/agents/invoke/stream sem idempotencyKey e sem sourceMessageId usa a chave derivada `AGENT:traceId` (ou `AGENT:conversationId`) (VendaxResult.java:345-355, igual na main). Se outra chamada com essa chave tinha terminado OK nos últimos 10 min (result-ttl, padrão PT10M) NA MESMA RÉPLICA (guarda em memória), a rota não executava: main InvocacaoEmFluxo.java:102 `buscar` → :108 `reenviarFim` (:140-146). A conexão recebia SÓ o `fim`, sem `inicio`/`delta`/`tool`/batimento, e com `seq: 0` (SessaoSse nova, SessaoSse.java:175; não continua a numeração original). Esse `fim` era o VendaxResult guardado da chamada anterior: `richObject`, `conversationId` (caso B: `qa2-c-1` recebia `qa2-c-0`) e `uso` daquela execução, inclusive `uso.execucaoId`. Modelo e MCP não eram chamados. Em outra réplica, ou após ERROR/CANCELADO, a 2ª chamada já executava.

**Depois (PR):** PR InvocacaoEmFluxo.java:103 `reaproveitavel = chaveIdentificaAMensagem(invoke)` (VendaxResult.java:367-370): true só com idempotencyKey ou sourceMessageId não vazios. Sem os dois, :107-108 pula o `buscar` e :193-195 não guarda o OK. Cada chamada executa e recebe a sequência completa: `inicio` (:167, idempotencyKey = a chave derivada de sempre, e traceId), `delta`/`tool`, o batimento como comentário SSE (`: batimento`, SessaoSse.java:138, não é evento nomeado) e `fim` com o resultado DESTA mensagem (conversationId próprio, texto próprio, `uso` novo com execucaoId novo, ContadorDeUso novo em :160). Falha sai como `erro`. Com idempotencyKey ou sourceMessageId nada muda: a repetição dentro do TTL segue recebendo só o `fim` guardado.

**O Core precisa conferir:** (1) O Core reenvia a MESMA mensagem pelo stream sem idempotencyKey/sourceMessageId (retentativa após queda/timeout) contando com o `fim` guardado? Agora ela REEXECUTA: modelo e ferramentas de novo, custo novo, resposta possivelmente diferente. Se existe, o Core deve mandar idempotencyKey ou sourceMessageId. (2) O parser aceita `inicio`/`delta` e o comentário de batimento a partir da 2ª chamada da conversa, e `seq` começando de novo por conexão? (3) Uso: o `fim` reenviado repetia `uso` e `execucaoId`. O javadoc de VendaxResultSender.java:74-76 afirma que o Core conta uso uma vez por execucaoId; confirmar se isso vale também para o `fim` do stream. Se vale, não havia dupla contagem na main; agora cada `fim` é consumo real.

<sub>Evidência: origin/main InvocacaoEmFluxo.java:97-109, :140-146, :182-184 (guarda só OK). PR InvocacaoEmFluxo.java:103, :107-108, :160, :167, :193-195. VendaxResult.java:345-355 (sem diff entre main e PR) e :367-370 (novo). SessaoSse.java:29/:175-178 (seq por sessão), :138 (comentário). Testes PR InvocacaoEmFluxoTest: chaveDaConversaNaoReaproveita (:470), chaveDaSessaoNaoReaproveita (:484), chaveDaMensagemReaproveita (:497-507, cobre só sourceMessageId); idempotencyKey coberta pelo teste antigo `idempotencia` (:226).</sub>

### RCHFLW-168 · invoke HTTP · risco 🟠 médio

**Antes (main):** Na main, com um OK guardado para a chave derivada (mesma réplica, dentro do TTL), o `buscar` (:102) vinha ANTES do limite de concorrência (:111-115) e do registro (:122-126). Toda chamada recebia `200 text/event-stream` com o `fim` reenviado, MESMO com outra execução da mesma chave em andamento. Exceção: resultado guardado de outro tenantId → `409 {"error":"idempotencyKey em uso por outra execução"}` (:105-106), ou seja, outro tenant com o mesmo `AGENT:traceId`/`AGENT:conversationId` levava 409 por até 10 min. Sem OK guardado (1ª mensagem, após TTL, após ERROR, outra réplica), chamadas concorrentes da mesma chave já levavam `409 idempotencyKey já está em execução` (:123-126).

**Depois (PR):** Chave derivada passa sempre pela admissão normal. (a) Pode levar `429 limite de execuções em fluxo simultâneas atingido` + `Retry-After` (PR :117-121; controller :76-78). (b) Some o 409 'em uso por outra execução' para chave derivada: outro tenant com o mesmo traceId/conversationId agora EXECUTA. (c) A regra do 409 'idempotencyKey já está em execução' é a mesma (PR :131-135), mas ele fica MAIS FREQUENTE: ex., mensagens 2 e 3 da mesma conversa em sequência rápida, dentro de 10 min após um OK; na main as duas recebiam 200 + `fim` da msg 1; no PR a 2 executa e a 3 leva 409. O registro é por chave, sem tenant (ExecucoesEmAndamento.java:48-56), e compartilhado com a rota assíncrona (VendaxAgentDispatcher.java:158-161, mesmo bean). (d) Não muda: 400 sem conversationId e sem idempotencyKey (controller :55-58) e o cancel por chave derivada.

**O Core precisa conferir:** Se o Core trata 409 nesta rota como 'já respondido/ignore' ou 'outro tenant', o 409 de tenant some para chamadas sem chave. Mensagens rápidas da mesma conversa sem chave (ou com o mesmo traceId), ou com uma invocação assíncrona da mesma chave em curso, que antes recebiam 200 + `fim` reenviado dentro do TTL, agora levam 409 'já está em execução': o Core precisa tratar (fila por conversa, ou idempotencyKey/sourceMessageId por mensagem). Tratar 429/Retry-After nas chamadas seguintes de uma conversa.

<sub>Evidência: origin/main InvocacaoEmFluxo.java:102-115 (buscar → 409 tenant → 429), :122-126. PR InvocacaoEmFluxo.java:107-121, :131-135. ExecucoesEmAndamento.java:48-56. VendaxAgentDispatcher.java:158-161. ArchflowBeanConfiguration.java:1802-1803 (bean ExecucoesEmAndamento), injetado no dispatcher em :1782/:1789 (setExecucoes) e no InvocacaoEmFluxo em :1820. InvocacaoEmFluxoController.java:55-58, :73-79.</sub>

### RCHFLW-168 · webhook resultado · risco 🟡 baixo

**Antes (main):** O reenvio do `fim` guardado nunca chamava o webhook (main reenviarFim :140-146 não passa por `entregar`). Só o OK é guardado (main :182-184), então a mesma chave derivada JÁ gerava vários resultados finais diferentes no stream após ERROR/CANCELADO (a chamada seguinte executava e podia entregar ERROR pelo webhook), após o TTL, em outra réplica e com result-ttl=PT0S. Na rota assíncrona (POST /api/agents/invoke) isso era o padrão: nada é guardado (ResultadoGuardado só existe em InvocacaoEmFluxo) e cada mensagem sem chave gera um POST de result com a mesma idempotencyKey derivada. No stream, dentro do TTL e na mesma réplica após um OK, as chamadas seguintes recebiam cópias do 1º resultado.

**Depois (PR):** Cada chamada sem chave é uma execução própria e passa por `entregar` (PR :201, :207-224). Se a conexão cai antes do `fim`, se a execução falha (`erro`) ou é cancelada, sai um POST de result pelo VendaxResultSender (entregarPorWebhook, :219 → VendaxAgentDispatcher.java:278-280) com OK, ERROR ou ERROR+CANCELADO, levando a MESMA idempotencyKey derivada das outras mensagens da conversa/sessão. O PR torna normal no stream o que antes só acontecia nos casos acima e já era padrão na rota assíncrona. docs/streaming-invoke.md:114 ('exatamente um resultado final por chave') vale por execução, não por chave derivada.

**O Core precisa conferir:** O Core descarta result por idempotencyKey já vista ('já recebi resultado para AGENT:conv')? Se sim, descartaria a resposta legítima da 2ª mensagem que chegou por webhook. Antes isso era raro no stream, mas já era o padrão na rota assíncrona: se o Core já trata vários results com a mesma chave derivada vindos da assíncrona, a mesma regra vale aqui. VendaxResultSender.java:74-76 afirma que 'o Core processa cada result pela idempotencyKey — a cotação tem a guarda por mensagem, o CS fecha a leitura pelo trace, o uso conta uma vez por execucaoId': é isso que o time do Core precisa confirmar, incluindo como casa um webhook que chega depois de um `fim` de outra mensagem com a mesma chave.

<sub>Evidência: origin/main InvocacaoEmFluxo.java:140-146 (reenvio sem webhook), :182-184 (só OK guardado). PR InvocacaoEmFluxo.java:193-201, :207-224. VendaxAgentDispatcher.java:278-280. VendaxResult.java:313/:329/:338 (ok/cancelado/error com idempotencyKeyOf). git grep ResultadoGuardado em src/main: só stream/* e ArchflowBeanConfiguration. VendaxResultSender.java:74-76. docs/streaming-invoke.md:112-123 no PR. Risco baixo porque o padrão já existia na rota assíncrona; sobe se o Core tratar o stream com regra diferente.</sub>

### RCHFLW-168 · stream SSE · risco 🟡 baixo

**Antes (main):** Borda: idempotencyKeyOf testa só `!= null` e concatena o valor cru (VendaxResult.java:352-354). Com `sourceMessageId: ""`, ou `traceId: ""` com sourceMessageId nulo, a chave vira `AGENT:`; com sourceMessageId só de espaços vira `AGENT:` seguido dos mesmos espaços (compartilhada só entre chamadas com exatamente esse valor). sourceMessageId "" ignora até um traceId preenchido, porque `!= null` vence. Na main, após o 1º OK, qualquer chamada desse agente que também mandasse o mesmo valor vazio, no mesmo tenant, recebia por 10 min o `fim` de outra conversa; de outro tenant, 409.

**Depois (PR):** chaveIdentificaAMensagem usa `isBlank` (VendaxResult.java:367-370): sourceMessageId vazio/brancos NÃO identifica a mensagem; a chave não é guardada nem reenviada e cada chamada executa. A chave em si não muda, então continua: (a) `409 idempotencyKey já está em execução` para outra chamada com o mesmo valor vazio enquanto uma roda na réplica, de qualquer conversa e tenant (ExecucoesEmAndamento.java:48-56); (b) `POST /api/agents/invoke/AGENT:/cancel` cancela a que estiver rodando, seja de quem for; (c) os results dessas conversas saem com a mesma idempotencyKey.

**O Core precisa conferir:** Confirmar que o Core nunca manda sourceMessageId ou traceId como string vazia ou só espaços. Se manda, o vazamento entre conversas some com o PR, mas a colisão de 409/cancelamento e a idempotencyKey repetida continuam; o Core deve omitir o campo (null) ou mandar idempotencyKey.

<sub>Evidência: PR VendaxResult.java:349-354 (`!= null`, valor cru) contra :367-370 (`isBlank`). ExecucoesEmAndamento.java:48-56.</sub>

### RCHFLW-168 · outro · risco ⚪ nenhum

**Antes (main):** Rota assíncrona POST /api/agents/invoke: não guarda resultado (ResultadoGuardado só é usado por InvocacaoEmFluxo). Registra a chave derivada no mesmo ExecucoesEmAndamento só para cancelamento e 409. Com result-ttl=PT0S a guarda já estava desligada no stream (ResultadoGuardadoEmMemoria.java:53-55 não grava com validade zero).

**Depois (PR):** Sem mudança do 168 na lógica da rota assíncrona (ver a entrada de cancelamento cruzado para o efeito indireto). Sem mudança observável no stream para quem manda idempotencyKey ou sourceMessageId, e para deployments com result-ttl=PT0S. A derivação (idempotencyKeyOf) e o valor de `inicio.idempotencyKey`/`fim.idempotencyKey`/webhook não mudam. A troca de `concluir(chave)` por `concluir(Execucao)` (:197) é do RCHFLW-165.

**O Core precisa conferir:** Saber qual result-ttl a produção usa: com PT0S o 168 não muda nada no stream. Saber se o Core manda idempotencyKey/sourceMessageId em toda chamada de stream: se manda, o 168 também não muda nada.

<sub>Evidência: git grep -l ResultadoGuardado em origin/fix/qa2-vendax-uso src/main: InvocacaoEmFluxo, ResultadoGuardado, ResultadoGuardadoEmMemoria, ArchflowBeanConfiguration. ResultadoGuardadoEmMemoria.java:53-55. VendaxAgentDispatcher.java:158-161. CHANGELOG do PR, 'Chave derivada na rota em fluxo (RCHFLW-168)'.</sub>

### RCHFLW-168 · invoke HTTP · risco 🟡 baixo

**Antes (main):** Uma chamada sem chave que caía no reenvio (OK guardado, mesma réplica, TTL) não ocupava vaga do limite de concorrência: o `buscar` vinha antes do `ativas.incrementAndGet()` (main :102 → :111).

**Depois (PR):** Toda chamada sem chave ocupa uma vaga de `archflow.agent.stream.max-concurrent` (padrão 50, por réplica) durante toda a execução (PR :117-121, liberada em :203). Com mais execuções reais, o `429` + `Retry-After` (padrão 5 s) fica mais provável para QUALQUER chamada de stream na réplica, inclusive as que mandam idempotencyKey ou sourceMessageId, não só para a chamada derivada.

**O Core precisa conferir:** O Core trata 429 + Retry-After em todas as chamadas de stream (com ou sem chave)? Dimensionar max-concurrent em produção considerando que cada mensagem sem chave agora executa.

<sub>Evidência: ArchflowBeanConfiguration.java:1822 (`max-concurrent:50`), :1824 (`retry-after-seconds:5`). origin/main InvocacaoEmFluxo.java:102-115. PR InvocacaoEmFluxo.java:117-121, :203.</sub>

### RCHFLW-168 · /uso · risco 🟡 baixo

**Antes (main):** O reenvio do `fim` (main :140-146) nunca gerava relato em `/api/v1/public/archflow/uso`. Além disso, na main o caminho de stream (`executarEmFluxo`) não chamava `relatarOQueAindaRoda`.

**Depois (PR):** Cada chamada sem chave agora executa e pode gerar relato próprio: quando a execução sai por exceção com um passo ainda em curso (prazo `validoAte` / `politica.timeout_ms`), o catch de executarEmFluxo chama `relatarOQueAindaRoda` (VendaxAgentDispatcher.java:265 → :408-418) e, quando o motor para, sai um relato `motivo: APOS_PRAZO` com o execucaoId daquela execução (relatarDepoisDoPrazo :503-513). O mecanismo é do RCHFLW-167 (grupo 'uso'); o 168 multiplica as execuções que podem gerá-lo.

**O Core precisa conferir:** O Core aceita relatos APOS_PRAZO vindos de execuções de stream, inclusive de mensagens que antes só recebiam o `fim` reenviado, e conta cada (execucaoId, motivo) uma vez?

<sub>Evidência: git diff origin/main..origin/fix/qa2-vendax-uso VendaxAgentDispatcher.java: `+ relatarOQueAindaRoda` no catch de executarEmFluxo (PR :265). PR :408-418, :503-513. docs/streaming-invoke.md:102-107 no PR. VendaxResult.java:102 (o Core conta cada (execução, motivo) uma vez).</sub>

### RCHFLW-168 · outro · risco 🟡 baixo

**Antes (main):** Cancelamento cruzado com a rota assíncrona: VendaxAgentDispatcher.java:158-161 registra a chave derivada da invocação assíncrona, mas não recusa quando o registro falha (Optional vazio, a execução segue). Na main, enquanto o stream só reenviava o `fim` guardado, ele não registrava nada, e a assíncrona da mesma chave conseguia o registro.

**Depois (PR):** Agora a 2ª chamada de stream de uma conversa EXECUTA e ocupa a chave no registro. Uma invocação assíncrona da mesma chave derivada que chega nesse meio-tempo roda SEM registro: `POST /{chave}/cancel` cancela a execução de stream, não a assíncrona, e a assíncrona não pode ser cancelada. (A mesma situação já ocorria na main quando o stream executava, ex. 1ª mensagem ou após TTL; o PR a torna mais frequente.)

**O Core precisa conferir:** O Core usa as duas rotas para a mesma conversa sem idempotencyKey/sourceMessageId? Se sim, um cancel por chave derivada pode atingir a execução errada; mandar chave por mensagem evita.

<sub>Evidência: PR VendaxAgentDispatcher.java:158-161 (registrar sem recusa), :223-226 (concluir só se registrado). ExecucoesEmAndamento.java:48-56. PR InvocacaoEmFluxo.java:131-135.</sub>

### RCHFLW-168 · stream SSE · risco 🟡 baixo

**Antes (main):** A 2ª chamada sem chave dentro do TTL (mesma réplica) nunca falhava: recebia sempre 200 + o `fim` OK guardado.

**Depois (PR):** Agora ela pode terminar em `erro` (com `recuperavel`) + POST de result ERROR pelo webhook, e herda os comportamentos novos dos outros tickets do mesmo PR: `recuperavel: false` para documento de fluxo inválido (RCHFLW-190, VendaxAgentDispatcher.java:270-271, grupo 'menores'); suspensão para aprovação como `erro` + ERROR com uso só nesse ERROR e sem relato SUSPENSO (RCHFLW-171, docs/streaming-invoke.md:125-127, grupo 'uso'); CANCELADO com uso parcial e `turnsWithoutCost` (docs/streaming-invoke.md:96-107). Os detalhes estão nos grupos 'uso' e 'menores'; aqui só o efeito de que passam a valer para toda mensagem sem chave.

**O Core precisa conferir:** O tratamento de `erro`/ERROR/CANCELADO validado nos grupos 'uso' e 'menores' precisa cobrir também mensagens de conversa em curso (2ª em diante) sem chave.

<sub>Evidência: PR InvocacaoEmFluxo.java:184-188, :207-224. VendaxAgentDispatcher.java:259-271. docs/streaming-invoke.md:96-107, :122-127 no PR. Grupos 'uso' (RCHFLW-165/166/167/171) e 'menores' (RCHFLW-190) do mesmo mapa.</sub>

### RCHFLW-168 · stream SSE · risco 🟡 baixo

**Antes (main):** O `fim` da 2ª chamada era o VendaxResult serializado de outra execução, que podia ter outro formato: ex., o 1º invoke com `saidaSchema` (objeto estruturado, sem delta) e o 2º sem (texto).

**Depois (PR):** `richObjectType`, `toolCalls` e `encerradoPor` correspondem à definição DESTE invoke: sem `saidaSchema` a saída é texto com `delta` e `richObjectType: text` (InvocacaoEmFluxo.java:124, :179-183); com ele, objeto e nenhum delta.

**O Core precisa conferir:** O Core que fixava o formato do resultado pela conversa (ou pela 1ª resposta) precisa aceitar que cada mensagem traga o formato da própria definição.

<sub>Evidência: PR InvocacaoEmFluxo.java:124 (temSchema), :145-148, :179-183. origin/main InvocacaoEmFluxo.java:140-146 (fim reenviado tal como guardado).</sub>

### RCHFLW-168 · stream SSE · risco 🟡 baixo

**Antes (main):** Em `uso` do `fim` da 2ª chamada, `msAtePrimeiroToken`, `durationMs`, `llmTurns` e `toolCalls` eram os da 1ª execução, copiados.

**Depois (PR):** Medem a chamada atual (ContadorDeUso novo por execução, PR :160). Métricas de latência e custo por mensagem no Core mudam de valor a partir da 2ª mensagem de cada conversa sem chave (antes repetiam a 1ª).

**O Core precisa conferir:** Painéis/alertas do Core que usam msAtePrimeiroToken, durationMs, llmTurns ou toolCalls por mensagem: esperar a mudança de valores (agora reais) para mensagens 2+ sem chave.

<sub>Evidência: PR VendaxResult.java:127-139 (record Uso: execucaoId, llmTurns, toolCalls, durationMs, msAtePrimeiroToken). PR InvocacaoEmFluxo.java:160.</sub>

#### Em aberto (o código não decide)
- Dupla contagem de uso pelo `fim` reenviado na main: o mapa diz que o Core contava em dobro se somasse sem deduplicar; o revisor diz que o javadoc VendaxResultSender.java:74-76 afirma que o Core conta uma vez por execucaoId. Esse javadoc é uma afirmação do archflow sobre o Core e fala de results por webhook; o código do archflow não decide se vale para o `fim` do stream.
- Regra de dedupe de results no Core (item webhook): o mesmo javadoc diz 'cada result pela idempotencyKey' com guarda por mensagem na cotação; não dá para saber pelo archflow se o Core trata results de stream com a mesma regra da rota assíncrona. O risco 'baixo' atribuído depende disso.


## Envelope de decisão decisao@1 (169, 170)

### RCHFLW-169 · decisao@1 · risco 🔴 alto

**Antes (main):** Main: DecisaoNoResult.java:107 grava `valor = r.get("value")`. No `noul`, `value` é a PROBABILIDADE (DecisionComponent.java:444, main; Answer.YesNo.value() = probability). O booleano só existe em `answers.<id>.result` (:465), que o envelope descarta. O Core recebia, por exemplo, `"urgente":{"tipo":"noul","valor":0.945...,"confianca":0.89,"rota":"REVIEW"}`. Isso VIOLAVA o contrato publicado, que já documentava `"valor": true` para `noul` (main docs/decision-component.md:332; docs/RESPOSTA-2026-10-18-vendax-no-de-decisao.md:95). Um Core escrito a partir do documento, tipando `valor` como booleano, falhava na desserialização ou lia `false` (asBoolean sobre DoubleNode) em todo noul.

**Depois (PR):** PR: DecisaoNoResult.java:113 grava `valor = "noul".equals(type) ? result : value`. O `valor` do noul passa a ser booleano JSON: `true` quando p >= 0,5, inclusive 0,5 exato (DecisionComponent.java:484 PR). Assim o PR passa a cumprir o contrato documentado. Não mudam: `tipo`, `confianca` (|2p−1|, com teto 0,89 no `llm`), `rota`, os tipos choice/score e a recusa (`refused`, `valor: null`). A probabilidade não vai explícita no envelope (ver entrada própria sobre reconstrução). Vale para qualquer provider. Só existe envelope quando `decision` é o último passo (AgentFlowRunner.java:401-404 PR). A mudança chega no richObject do POST /result e no `fim` do SSE com status OK. O motor não muda: `answers.<id>.value` continua sendo a probabilidade.

**O Core precisa conferir:** 1) Cenário MAIS provável: o Core seguiu o documento e trata `valor` do noul como booleano. No main ele falhava ou recebia `false` para todo noul; agora funciona. Revisar decisões passadas tomadas com esse `false` espúrio. 2) Se em vez disso o DTO tipou o valor do noul como Double/BigDecimal, a partir do main real, ele quebra ou converte errado. 3) Regras que comparavam `valor` com 0,5 ou outro limiar perdem o número. 4) Históricos e analytics ficam com tipos misturados (número antes, booleano depois).

<sub>Evidência: main archflow-api/.../vendax/DecisaoNoResult.java:107; PR :113; main archflow-decision/.../DecisionComponent.java:444,465 (PR :463,484); Answer.java YesNo.value()=probability; main docs/decision-component.md:332 e docs/RESPOSTA-2026-10-18-vendax-no-de-decisao.md:95 (`"valor": true`); teste PR DecisaoNoResultTest#noulDoComponenteRealEhBooleano (linhas 106-150).</sub>

### RCHFLW-169 · decisao@1 · risco 🟡 baixo

**Antes (main):** Main: `valor` do noul = p (probabilidade crua), com `confianca` = |2p−1| limitada pelo teto `maxConfidence` do provider `llm` (padrão 0,89). A probabilidade era lida diretamente.

**Depois (PR):** PR: só sobram `valor` booleano e `confianca`. Dá para reconstruir p = (1+confianca)/2 com valor=true e p = (1−confianca)/2 com valor=false, MAS só quando o teto não foi aplicado. Com |2p−1| > 0,89 no `llm`, a confiança vem cortada em 0,89 e a probabilidade real se perde (p=0,99 e p=0,945 dão o mesmo envelope). `confianca` e `rota` não mudam.

**O Core precisa conferir:** Se o Core precisa da probabilidade, por exemplo por ter um limiar próprio, e pretende reconstruí-la pela `confianca`, a conta erra sempre que o teto do `llm` foi aplicado. Nesse caso é preciso pedir a probabilidade como campo novo do envelope. Se o Core não usa p, nada a fazer.

<sub>Evidência: Answer.java YesNo.confidence = |2p−1|; LlmDecisionProvider.java:71-72 PR (teto `maxConfidence`, DEFAULT_MAX_CONFIDENCE); PR DecisaoNoResult.java:113 (só `result` vai em `valor`).</sub>

### RCHFLW-170 · decisao@1 · risco 🟡 baixo

**Antes (main):** Main: `modelo` do envelope = `saida.model` (DecisaoNoResult.java:87) = `result.model()` = `call.model()`, o `model` escrito no nó (LlmDecisionProvider.java:97 main). Nó sem `model` → `modelo` AUSENTE. Nó com `model` → a string do nó, literal. `provedor` = "llm". `uso` do envelope = {entrada, saida}, sem `custoUsd`.

**Depois (PR):** PR (LlmDecisionProvider.java:114-116): `modelo` = `resposta.modelName()`; se for null, o modelo RESOLVIDO; se esse também faltar, `call.model()`. Na prática vem quase sempre preenchido. Só fica ausente se o provedor não devolver nome, o `resolve` falhar e o nó não tiver `model`. O valor é o nome DEVOLVIDO pelo provedor, que pode trazer sufixo de versão e não tem prefixo de provider. Com nó que declarava `model`, pode deixar de ser a string do nó. `provedor` continua "llm". `uso` do envelope continua {entrada, saida}, sem custoUsd (DecisionComponent.java:502-507 PR). O mesmo valor aparece em `${no.model}` e em `cascade[].model`.

**O Core precisa conferir:** 1) A ausência de `modelo` era usada como sinal (por exemplo, "decisão por llm")? Agora ele vem preenchido. 2) Não juntar `decisao.modelo` com `VendaxResult.uso.model`. As origens são diferentes: o primeiro é o nome devolvido pelo provedor, o segundo é o modelo resolvido com prefixo do provider. Podem diferir no prefixo e no sufixo de versão. 3) Comparações de `modelo` com o `model` configurado no nó podem deixar de bater.

<sub>Evidência: main DecisaoNoResult.java:87; main LlmDecisionProvider.java:97 (`new DecisionResult(answers, call.model(), ID, false, uso)`); PR LlmDecisionProvider.java:111-116; PR DecisionComponent.java:500,502-507; teste PR UsoDaDecisaoPorLlmTest#modeloDoResultado (ChatModel falso).</sub>

### RCHFLW-170 · webhook resultado · risco 🟠 médio

**Antes (main):** Fluxo que é só a decisão `llm`. Main ContadorDeUso.onDecision (:238-240) rotula `provedor/modelo`. Nó sem `model` → rótulo nulo: soma tokens e o provedor "llm", sem modelo (somarContadores :206-220). `VendaxResult.uso` = {model: null, provider: "llm", costCents: null, costReais ausente, modelUsage: [{requestedProvider: "llm", requestedModel: null}], turnsWithoutCost: 1}, mesmo com preço cadastrado. Nó com `model: m` → rótulo "llm/m" (requestedModel "llm/m"), que nunca casa com a tabela → costCents null.

**Depois (PR):** PR: Usage leva billedProvider/billedModel = provider e modelo RESOLVIDOS (LlmDecisionProvider.java:84-85,97-103), e relatarUso os usa (DecisionComponent.java:338-347). O rótulo vira "<provider resolvido>/<modelo>" (ContadorDeUso:253 PR). O provider NÃO é fixo: vem de `archflow.llm.provider` (padrão "openai"/"gpt-4o-mini", ArchflowBeanConfiguration.java:1340-1342) ou da config do tenant. Com deploy em OpenRouter: model "openrouter/<m>", provider "openrouter", costCents (arredondado para cima) e costReais quando há preço. `declaredCostUsd` continua ausente, turnsWithoutCost continua 1. Se `resolve` falhar (configDoUso → null, :119-129), cai no fallback provider "llm" + result.model(), que agora é o nome devolvido: rótulo "llm/<nome>", não nulo. Vale também para `fim` do SSE e /archflow/uso.

**O Core precisa conferir:** 1) O teto de custo passa a ver `costCents` numérico onde antes vinha null: ver como o null era tratado e se os limites comportam o valor novo. 2) Agrupamentos por `uso.provider == "llm"` ou `modelUsage[].requestedProvider == "llm"` deixam de achar decisões, que aparecem com o provider do deploy. 3) `costReais` passa a existir na conciliação. 4) `declaredCostUsd` não muda.

<sub>Evidência: main ContadorDeUso.java:206-220,238-240; PR ContadorDeUso.java:253; PR LlmDecisionProvider.java:84-103,114-129; PR DecisionComponent.java:318-347; PR ArchflowBeanConfiguration.java:1340-1342 (`archflow.llm.provider:openai`); PR VendaxAgentDispatcher.java:383-395; teste PR UsoDaDecisaoPorLlmTest#precificada (configura OpenRouter, linhas 38-39).</sub>

### RCHFLW-170 · webhook resultado · risco 🔴 alto

**Antes (main):** Fluxo agente → decisão `llm` (derivado do código, fora do CHANGELOG). Decisão sem `model`: o turno não registra modelo, mas soma tokens e acrescenta "llm" aos provedores. `uso.model` = "<p>/A" (só o do agente), `uso.provider` = "<p>,llm", `costCents` = tokens totais × preço de A (TabelaDePrecos:191-203 main): a decisão era cobrada pelo preço do agente. Decisão com `model: m` → `uso.model` = "<p>/A,llm/m" → costCents/costReais null (regra da vírgula). `modelUsage[]` da decisão = {requestedProvider: "llm", requestedModel: null | "llm/m"}, com effective* null.

**Depois (PR):** PR: a decisão é rotulada "<p'>/D", em que p' é o provider resolvido e D o modelo resolvido para ela. Se o rótulo é igual ao do agente: `uso.model` não muda, `uso.provider` passa de "<p>,llm" a "<p>", e o custo é o mesmo. Se D != A (agente com `model` próprio e decisão no padrão, ou o contrário): `uso.model` = "<p>/A,<p>/D", e costCents/costReais passam de NÚMERO a NULL. Com `model: m` == A, o que antes era null passa a ter preço. `modelUsage[]` da decisão = {"<p'>", "<p'>/<D>"}, com effective* null nos dois lados.

**O Core precisa conferir:** 1) Levantar os fluxos VendaX que terminam em agente → decisão `llm` com modelos diferentes nos dois nós. Neles o `costCents` some do result, e o teto do Core precisa lidar com null. 2) Filtros que esperavam "...,llm" em `uso.provider` ou `requestedModel` null/"llm/m". 3) Ver também a entrada sobre `tier`, que gera D != A sem `model` em nó nenhum.

<sub>Evidência: main ContadorDeUso.java:113-116,132-137,206-220,238-240; main TabelaDePrecos.java:191 (`contains(",")` → null), :195-203; PR TabelaDePrecos sem mudança; PR McpAgentRunner.java:461-463,1114-1121 (rótulo do agente); PR LlmDecisionProvider.java:77-85 (cai no platformDefault sem `model`).</sub>

### RCHFLW-170 · webhook resultado · risco 🔴 alto

**Antes (main):** Main: sem `model` em nó nenhum, um invoke com `tier` faz o agente usar o modelo mapeado A (AgentFlowRunner → CTX_TIER → McpAgentRunner → DefaultLLMConfigResolver.aplicarTier). A decisão `llm` não passa tier e não tem rótulo de modelo: os tokens dela entram sem rótulo, e `costCents` = tokens totais × preço de A.

**Depois (PR):** PR: LlmDecisionProvider monta o pedido SEM tier (:77-84) e resolve para o modelo padrão D. Quando o TierModelResolver mapeia o tier para A != D, `uso.model` = "<p>/A,<p>/D", e `costCents`/`costReais` passam de número a NULL (TabelaDePrecos:191). Nenhum nó precisa declarar `model` para isso acontecer.

**O Core precisa conferir:** Conferir os fluxos agente → decisão `llm` acionados com `tier` (decidido pelo Playbook) cujo mapa tier→modelo difere do padrão. Neles o custo do result vira null depois do PR, e o teto precisa tolerar isso.

<sub>Evidência: PR AgentFlowRunner.java:198-203 (invoke.tier()); PR McpAgentRunner.java:453 (`.tier(options.tier())`); PR DefaultLLMConfigResolver.java:123-128 (aplicarTier); PR LlmDecisionProvider.java:77-84 (sem `.tier`); main TabelaDePrecos.java:191.</sub>

### RCHFLW-170 · webhook resultado · risco 🟠 médio

**Antes (main):** Main: quando o `parse` da resposta `llm` lança, o uso ainda não foi montado (LlmDecisionProvider.java:91-97), e DecisionComponent.tentar (:318-327) só relata quando dá certo. Com `onError: ESCALATE` e a decisão no último passo, sai o envelope `degradada` ({"decisao":{}, rota ESCALATE, confianca 0, erro}), status OK, um POST. `VendaxResult.uso` fica AUSENTE num fluxo só de decisão (turnos==0 → não anexa; `uso` é NON_NULL, VendaxResult.java:34-35). Em agente → decisão só o agente aparece. Com `onError: FAIL` (:261): status ERROR, sem esse uso.

**Depois (PR):** PR: o uso é montado antes do parse e sai junto com a exceção (`e.withUsage`, :97-110), e tentar o relata antes de relançar (:320-327). Contam as seis exceções do parse: texto nulo ou vazio "o LLM não respondeu" (:201), sem JSON (:211), pergunta faltando (:217), opção inválida (:223), score inválido (:235), probabilidade inválida (:247). Envelope, status, `erro` e número de POSTs /result não mudam. Muda só o `uso`: aparece com llmTurns 1, tokens e custo (se houver preço); em agente → decisão, llmTurns vai a 2. Em cascade/fallbacks/consenso, cada falha dessas é um turno sem custo: se o provider que resolveu declara custo (http-decisions), `declaredCostUsd` some e turnsWithoutCost sobe. Ficam fora a falha antes da resposta (:90-92) e a resposta sem tokenUsage.

**O Core precisa conferir:** 1) Escalações por falha (`erro` no envelope) passam a trazer `uso` com tokens e custo. A ausência de `uso` não serve mais para inferir "sem gasto" ou "falha antes do LLM". 2) O teto passa a contar essas chamadas. 3) Com fallback http-decisions depois de um llm que falhou, `declaredCostUsd` pode sumir. 4) Um segundo rótulo de modelo zera costCents (ver as entradas de agente → decisão).

<sub>Evidência: main LlmDecisionProvider.java:91-97; PR LlmDecisionProvider.java:90-110,201,211,217,223,235,247; main DecisionComponent.java:261,318-327,493; PR DecisionComponent.java:261,318-331,512-520; PR DecisionException (withUsage); VendaxResult.java:34-35; PR ContadorDeUso.java:272-284,310-313,426-434; teste PR UsoDaDecisaoPorLlmTest#falhaContada.</sub>

### RCHFLW-170 · webhook resultado (rota em stream) · risco 🟡 baixo

**Antes (main):** Main: na rota SSE, uma decisão com `onError: FAIL` produz um result ERROR. A conexão recebe o evento `erro` (só `error` e `recuperavel`), e o result completo vai pelo webhook. Esse result não tinha o uso da decisão que falhou depois de responder.

**Depois (PR):** PR: o caminho é o mesmo (InvocacaoEmFluxo.java:207-219: ERROR → `sessao.erro`, depois `entregarPorWebhook`). O `uso` novo da decisão que falhou chega ao Core pelo WEBHOOK, não pelo `fim` do SSE. A quantidade de POSTs é igual à do main; muda só o conteúdo. Na rota assíncrona, vai no POST /result. A frase do mapa "chega no `fim` do SSE" vale só para o envelope com status OK.

**O Core precisa conferir:** Na rota em stream, o consumidor que lê `uso` só do `fim` não vê o uso dos ERROR de decisão. Ele precisa vir do webhook de result. Confirmar que o webhook em ERROR é processado para o teto e para a conciliação.

<sub>Evidência: PR archflow-api/src/main/java/br/com/archflow/api/agent/stream/InvocacaoEmFluxo.java:207-219; PR DecisionComponent.java:261,320-327.</sub>

### RCHFLW-170 · /api/v1/public/archflow/uso · risco 🟠 médio

**Antes (main):** Main: `relatar` só envia com turnos > 0 (VendaxAgentDispatcher.java:334-340). Exemplo: fluxo decisão `llm` → (ESCALATE) → APPROVAL, em que a decisão falha depois de responder e `onError: ESCALATE` leva à aprovação, que suspende. O contador fica vazio e, se nada mais gastou, nenhum relato SUSPENSO é enviado (:550). O mesmo vale para APOS_PRAZO quando a única chamada depois do corte é uma decisão assim (:420).

**Depois (PR):** PR: o turno da decisão que falhou é contado (DecisionComponent.java:320-327). Sai UM POST novo em /archflow/uso com motivo SUSPENSO (VendaxAgentDispatcher.java:179 → :421-427), com llmTurns 1, tokens e custo se houver preço. No APOS_PRAZO (:511) pode surgir um relato que antes não existia. SEM_RESULT não é afetado: é do QP, não de fluxo. A afirmação do mapa de que a quantidade de POSTs não muda vale para /result, não para /uso.

**O Core precisa conferir:** O Core passa a receber relatos de uso que antes não chegavam nessas execuções. O endpoint precisa aceitá-los e deduplicá-los por execucaoId + motivo, e o teto e a conciliação precisam somá-los.

<sub>Evidência: main VendaxAgentDispatcher.java:334-340,420,550,647; PR VendaxAgentDispatcher.java:179,421-427,505-511; PR DecisionComponent.java:320-327.</sub>

#### Em aberto (o código não decide)
- Provider do rótulo de uso: o código não fixa "openrouter". O rótulo é `resolvido.provider()/resolvido.model()`, e o padrão do código é openai/gpt-4o-mini (ArchflowBeanConfiguration.java:1340-1342). Nenhum yml do repositório define `archflow.llm.provider` para produção (application.yml só traz as preferências ZDR comentadas). Os valores exatos de `uso.provider`, `uso.model` e `modelUsage[]` dependem da variável ARCHFLOW_LLM_PROVIDER e da config de tenant do deploy VendaX, que não estão no código.
- String exata de `decisao.modelo`: vem de `ChatResponse.modelName()` do provedor real, e os testes do PR usam ChatModel falso. O código não decide se haverá sufixo de versão nem qual é o formato.
- Como o Core de fato desserializa `valor` do noul (booleano, como no documento, ou número, como no main real): o código do Core não está neste repositório. O risco da entrada RCHFLW-169 depende disso.
- Divergência menor resolvida pelo código, sem consenso registrado: o revisor diz que, com falha de `resolve`, o rótulo "volta a ser o de antes (llm ou nulo)". Pelo PR, no caminho de sucesso ele vira "llm/<nome devolvido pelo provedor>", porque result.model() agora é modelName() (LlmDecisionProvider.java:114-116 + DecisionComponent.java:338-347). Só no caminho de falha o fallback é `modeloDoNo`, que pode ser nulo. Ficou o que o código mostra.


## Ajustes menores do invoke e uso (190)

### RCHFLW-190 (item 1) · stream SSE · risco 🟠 médio

**Antes (main):** Em POST /api/agents/invoke/stream, toda exceção que saía de runFluxo virava `erro` com `recuperavel: true` (main VendaxAgentDispatcher.java:256). Havia dois caminhos, com textos diferentes. (a) Documento recusado na validação do motor: chegava como `Falha ao executar o fluxo: <motivo>` (main AgentFlowRunner.java:226-227 → causaDe :506-516). A validação roda antes do 1º passo (DefaultFlowEngine.java:200/209), então sem gasto de modelo. (b) Exceção de deserializer.toFlow (main :159, sem try): saía crua e SEM prefixo, porque causeOf só lê a mensagem do topo (main VendaxAgentDispatcher.java:976). Exemplo: `mcp-agent: 'tools' deve ser uma lista`. O `Error executing flow: <uuid>` do ticket é do build de validação, não da main.

**Depois (PR):** Os dois caminhos passam a dar `recuperavel: false`, com o texto de `error` igual ao de antes nos dois casos. (b) Qualquer RuntimeException de toFlow vira FluxoInvalido com e.getMessage(), ou com o nome da classe quando não há mensagem (PR AgentFlowRunner.java:159-167). Isso inclui o IllegalArgumentException do initialize de mcp-agent e de decision, que roda dentro de toFlow (DefaultFlowStepFactory.java:208; PortableFlowStepFactory.java:381). (a) Qualquer FlowValidationException na cadeia de causas (PR :262-271, :545-552) dá false. Isso cobre todos os códigos: NODE_TYPE_NOT_EXECUTABLE, NODE_REQUIRES_SERVER, CONTROL_EXPRESSION_INVALID, NODE_DISCONNECTED (ExecutableNodesValidator.java:53-56), FLOW_EMPTY, FLOW_CYCLE_DETECTED, STEP_ID/TYPE_REQUIRED e INVALID_CONNECTION_SOURCE/TARGET. O dispatcher passa `!FluxoInvalido.em(e)` (PR VendaxAgentDispatcher.java:270-271). Com `validoAte` vale o mesmo, porque comPrazo relança a original (PR :574-578). Os eventos continuam os mesmos: um `erro` e depois um POST /result ERROR.

**O Core precisa conferir:** Se o Core decide retry pelo `erro.recuperavel`, esses documentos deixam de ser repetidos. É preciso confirmar que o ramo `false` leva a um estado terminal visível. O critério é mais largo que a lista 'fantasma, ciclo, nó solto, steps []' da doc: cobre qualquer falha ao ler o documento e qualquer código de validação. O texto de `error` dos documentos ilegíveis continua sem o prefixo 'Falha ao executar o fluxo:', então quem classifica o erro pelo prefixo não os pega.

<sub>Evidência: main AgentFlowRunner.java:159, :226-227, :506-516; main VendaxAgentDispatcher.java:256, :976. PR AgentFlowRunner.java:159-167, :262-271, :545-552; PR VendaxAgentDispatcher.java:270-271. Teste PR ErroDeterministicoNoInvokeTest: cobre só o caminho da validação (fantasma, ciclo, sem passos). O caminho do deserializer não tem teste.</sub>

### RCHFLW-190 (item 1) · webhook resultado · risco 🟡 baixo

**Antes (main):** Quando `politica.timeout_ms` vencia (main AgentFlowRunner.java:218), o `error` era `Falha ao executar o fluxo: TimeoutException`, porque a TimeoutException não tem mensagem e causaDe caía no nome da classe (main :506-516). Esse texto ia no POST /result da rota assíncrona (main VendaxAgentDispatcher.java:206) e, na rota em fluxo, no `erro.error` do SSE e no /result que vem depois. Esse ERROR já levava `uso`, com o resumo lido na hora do envio (comUso, main :321-326).

**Depois (PR):** Com `timeout_ms` Number > 0, o texto passa a ser `Falha ao executar o fluxo: não terminou em <N> ms (politica.timeout_ms)`. Sem ele, ou com um valor inválido (string "1500", 0), o texto é `... não terminou em 120000 ms (teto padrão, sem politica.timeout_ms)` (PR AgentFlowRunner.java:250-261, timeoutDeclarado :587-591, timeoutDe :593-603, TIMEOUT_PADRAO_MS :41). O teto de 120 s já existia na main (main :412-422): o que muda é que agora ele aparece no texto. O prefixo continua igual, o status continua ERROR, sai um único /result e o SSE continua com `recuperavel: true`. Quando o `validoAte` vence antes, o texto continua `O fluxo de <agente> não respondeu até <validoAte>`.

**O Core precisa conferir:** Procurar no Core comparações com a string `TimeoutException` ou com o texto antigo inteiro (classificação, métricas, mensagem ao vendedor) e trocá-las por algo baseado no prefixo ou em `não terminou em`. Conferir se o Core manda `timeout_ms` como número JSON. Referência cruzada, fora do 190 (RCHFLW-167): o ERROR já levava `uso` na main. O que muda é que o `uso` passa a ser o corte no prazo e o resto chega num POST /api/v1/public/archflow/uso com `motivo: APOS_PRAZO` e o mesmo execucaoId.

<sub>Evidência: PR AgentFlowRunner.java:250-261 (PrazoDoFluxo com a mensagem nova). Teste PR ErroDeterministicoNoInvokeTest.timeoutDaPolitica: 'Falha ao executar o fluxo: não terminou em 300 ms (politica.timeout_ms)', recuperavel true. main AgentFlowRunner.java:218, :226-227, :412-422; main VendaxAgentDispatcher.java:256 → comUso :321-326.</sub>

### RCHFLW-190 (item 2) · invoke HTTP · risco 🟠 médio

**Antes (main):** Nenhuma rota recusa '/' na chave na admissão (main InvocacaoEmFluxoController.java:55-58). A chave usada no registro de canceláveis é a do Core ou, sem ela, a derivada `agent + ":" + (sourceMessageId ?? traceId ?? conversationId)` (main VendaxResult.java:344-355; usada em InvocacaoEmFluxo.java:98 e VendaxAgentDispatcher.java:160). Qualquer parte dela pode trazer '/', inclusive traceId, conversationId ou o agent. `@PostMapping("/{idempotencyKey}/cancel")` casa um segmento só (main :87). O resultado: POST /api/agents/invoke/pedido/123/cancel → 404 padrão do Spring (sem rota), e com %2F → 400 do Tomcat, antes da aplicação. Nos dois casos a execução não era cancelada e terminava normalmente.

**Depois (PR):** A rota nova `@PostMapping("/{*caminho}")` exige o sufixo `/cancel`, tira o '/' inicial e chama o mesmo cancelar() (PR InvocacaoEmFluxoController.java:111-120). Com as barras literais, a resposta é 202 {"status":"cancelling"}, ou 404 {"error":"nenhuma execução em andamento com esta chave nesta instância"}, ou 401/503 pela chave de serviço (PR :87-99, :122-131). Vale para a rota em fluxo e para a assíncrona (mesmo registro). O %2F continua 400 do Tomcat: não há configuração de barra codificada nem Spring Security/StrictHttpFirewall em nenhum ref. A jusante: o cancel agora para a execução. A rota em fluxo termina com ERROR + `encerradoPor: {name: CANCELADO}`, e a assíncrona manda um POST /result CANCELADO (RCHFLW-165, mesmo PR). Na main, a assíncrona cancelada não mandava result.

**O Core precisa conferir:** (a) Ver se o Core gera idempotencyKey, ou sourceMessageId/traceId/conversationId/agent sem chave explícita, com '/'. Se não gera, nada muda. (b) Se gera, a URL do cancel precisa ir com as barras literais. A maioria dos URI builders codifica como %2F, e nesse caso o Core continua recebendo 400. (c) Ver se o Core trata um 400 não-JSON no cancel e se aceita o resultado CANCELADO de execuções que antes completavam.

<sub>Evidência: PR InvocacaoEmFluxoController.java:101-120. O padrão `{*}` depende do PathPatternParser, que é o padrão do Boot 4; não há ant_path_matcher nem configurePathMatch. Teste PR InvocacaoEmFluxoControllerTest.cancelaChaveComBarra usa standaloneSetup, sem filtros. O JWT casa por prefixo (main JwtAuthenticationFilter.java:100, :314-321). O 400 do Tomcat vem do ticket e da doc, não foi reproduzido.</sub>

### RCHFLW-190 (item 2, efeito colateral) · invoke HTTP · risco 🟡 baixo

**Antes (main):** Um POST sem rota sob /api/agents/invoke/... (ex.: /api/agents/invoke/qa2/pedido) caía no 404 padrão do Spring Boot. Não há @ControllerAdvice para NoResourceFoundException/NoHandlerFoundException: o GlobalExceptionHandler só trata IllegalArgument/IllegalState. Também não há fallback de SPA. Pelo padrão do Boot, viria {timestamp,status:404,error:'Not Found',path} com Accept JSON, ou a página whitelabel com Accept text/html. Isso é inferido, não foi reproduzido.

**Depois (PR):** O mesmo POST cai na rota coringa e responde 404 {"error":"rota inexistente"} (PR InvocacaoEmFluxoController.java:114-117), antes de checar a chave de serviço, ou seja, também sem Authorization. Isso inclui '/cancel' sem chave e '//cancel'. /stream, /{key}/cancel e POST /api/agents/invoke (VendaxInvokeController, mapeamento exato e incondicional) continuam como antes. Com `archflow.agent.stream.enabled=false` o controller inteiro some, como antes.

**O Core precisa conferir:** Só importa se o Core interpreta o corpo de um 404 sob /api/agents/invoke/. Nos dois casos de cancel com chave, o corpo do 404 continua 'nenhuma execução em andamento...'.

<sub>Evidência: PR InvocacaoEmFluxoController.java:32-34 (@ConditionalOnProperty), :111-118. main GlobalExceptionHandler.java:20-28. Teste PR InvocacaoEmFluxoControllerTest (POST /api/agents/invoke/qa2/pedido → 404).</sub>

### RCHFLW-190 (item 3) · outro · risco ⚪ nenhum

**Antes (main):** GET /api/executions/{id} devolvia `usage` = {inputTokens, outputTokens, costCents, costReais, declaredCostUsd, withoutPrice} (main SpringExecutionController.java:187-195). Na main atual, por causa do RCHFLW-195 (depois do merge-base f72af20), UsoSomado.de conta execuções distintas em `execucoes` e em `execucoesSemPreco`, ou seja, `withoutPrice` = execuções distintas sem preço (main UsoSomado.java:41-66). O modelo do lançamento era descartado.

**Depois (PR):** `usage` ganha `models`: os 'provedor/modelo' sem repetição, na ordem em que aparecem, separados por vírgula no lançamento, e lista vazia quando nenhum registrou o modelo (PR UsoSomado.java:28-30, :60-84). A tela de detalhe mostra 'Modelos'. Atenção: o PR foi escrito sobre a base antiga, em que `withoutPrice` contava lançamentos (PR UsoSomado.java:53-66). `git merge-tree` acusa conflito em UsoSomado.java, na linha `return new UsoSomado(...)`, que foi alterada dos dois lados. A forma final depende da resolução, e ela pode reverter o RCHFLW-195. UsoSomado não vai ao Core: não entra em VendaxResult.uso nem no /archflow/uso.

**O Core precisa conferir:** Nada, a menos que o Core consuma GET /api/executions/{id}, que é a API do designer e não o contrato VendaX. Se consumir, recebe um campo novo `models`, e `withoutPrice` deve continuar contando execuções distintas se o conflito for resolvido preservando o RCHFLW-195.

<sub>Evidência: git merge-base = f72af20; main c9b1705 com 345 arquivos de diferença, entre eles UsoSomado.java, SpringExecutionController.java e ExecutionDetailPage.tsx. `git merge-tree --write-tree origin/main origin/fix/qa2-vendax-uso` → CONFLITO (conteúdo) em UsoSomado.java. Testes PR RegistroDeUsoTest, ExecutionDetailPage.usage.test.ts.</sub>

### RCHFLW-190 (item 2, omissão: métodos não POST) · invoke HTTP · risco 🟡 baixo

**Antes (main):** GET/PUT/DELETE em /api/agents/invoke/x ou /api/agents/invoke/x/y não casavam nenhum padrão e respondiam 404 padrão.

**Depois (PR):** `/{*caminho}` casa qualquer caminho sob /api/agents/invoke/, mas só para POST. Um método que não é POST passa a dar 405 Method Not Allowed com `Allow: POST`, pela semântica do RequestMappingHandlerMapping. Isso só acontece com stream.enabled=true. É inferido, não foi reproduzido.

**O Core precisa conferir:** Importa só se o Core ou algum health-check/sonda faz GET nesses caminhos e espera 404.

<sub>Evidência: PR InvocacaoEmFluxoController.java:111 (só @PostMapping). Não há outro mapeamento sob /api/agents/invoke/** além de /stream e /{key}/cancel (POST).</sub>

### RCHFLW-190 (item 2, omissão: limites da chave com barra) · invoke HTTP · risco 🟡 baixo

**Antes (main):** Chave com '/' não era cancelável de jeito nenhum.

**Depois (PR):** O Tomcat normaliza o caminho antes do Spring: barras duplas viram uma, e '.'/'..' são resolvidos. Uma chave com segmento vazio ('a//b'), ou com segmento '.' ou '..', não chega intacta a cancelar() e responde 404 'nenhuma execução em andamento...'. Uma chave terminada em '/' ('pedido/') gera '...//cancel'. Depois da normalização, isso vira cancel de outra chave ('pedido') ou cai em 'rota inexistente' (PR :114 exige caminho.length() > 8). O path variable chega decodificado (%20 → espaço), como no cancel de um segmento.

**O Core precisa conferir:** Para que o cancel funcione, as chaves com '/' precisam ter todos os segmentos não vazios e diferentes de '.' e '..'.

<sub>Evidência: PR InvocacaoEmFluxoController.java:113-118. A normalização do Tomcat é comportamento do servidor, não está no repositório e não foi reproduzida.</sub>

### RCHFLW-190 (item 1, omissão: `true` não é 'transitório') · stream SSE · risco 🟠 médio

**Antes (main):** Toda exceção dava `recuperavel: true`.

**Depois (PR):** Falhas determinísticas na execução de um passo continuam com `true`, porque viram 'Fluxo falhou: ...' (PR AgentFlowRunner.java:273-274) e não FluxoInvalido. Exemplos: decision sem chave de API ('sem chave de API para o provedor ...', DecisionComponent.java:315), provedor de decisão desconhecido (:300), componente fora de allowedComponents ou 'component not found' resolvido na execução, e mcp-agent sem a tool de saída exigida. O dispatcher diz explicitamente que não distingue transitório (PR VendaxAgentDispatcher.java:266-269).

**O Core precisa conferir:** Se o Core repete o invoke com base em `true`, esses casos continuam sendo repetidos indefinidamente. A política de retry do Core precisa de um teto próprio de tentativas.

<sub>Evidência: PR AgentFlowRunner.java:273-274; DecisionComponent.java:300, :315 (DecisionException); PR VendaxAgentDispatcher.java:266-271.</sub>

### RCHFLW-190 (item 1, omissão: rota assíncrona) · webhook resultado · risco 🟡 baixo

**Antes (main):** POST /result ERROR sem campo `recuperavel`.

**Depois (PR):** Nada muda. A mesma definição inválida dá `erro.recuperavel=false` no stream e não dá sinal nenhum no POST /result ERROR da rota assíncrona. O texto de `error` também não muda, e o documento ilegível continua sem prefixo.

**O Core precisa conferir:** Quem decide retry na rota assíncrona pelo `error` textual não ganha nada com o 190. Para tratar documento inválido como terminal ali, o Core precisa da sua própria heurística ou de um campo novo, que não existe.

<sub>Evidência: main/PR VendaxAgentDispatcher.java (rota assíncrona: VendaxResult.error(invoke, causeOf(e)), main :206); o VendaxResult não tem `recuperavel`.</sub>

### RCHFLW-167 (referência cruzada, mesmo PR #145) · tools MCP · risco 🟡 baixo

**Antes (main):** Quando `timeout_ms` vencia, o ERROR saía mas o motor seguia rodando (main AgentFlowRunner.java:218-227 não cancelava o future no TimeoutException). Os passos seguintes ainda podiam fazer chamadas MCP/tools ao Core depois do ERROR.

**Depois (PR):** O motor é parado no prazo (pararOMotor → motor.cancel(execucaoId), PR AgentFlowRunner.java:258, :555-561). O passo em curso pode terminar, e o gasto dele vai depois no /archflow/uso APOS_PRAZO. Os passos seguintes deixam de rodar, então param de chegar ao Core chamadas de tools posteriores ao ERROR do `timeout_ms`.

**O Core precisa conferir:** Se o Core tolerava ou contava efeitos (tools chamadas, cotações parciais) depois do ERROR por timeout, eles deixam de ocorrer, exceto os do passo que estava em curso.

<sub>Evidência: PR AgentFlowRunner.java:250-261, :555-561. Comportamento do motor no cancel inferido, não reproduzido.</sub>

#### Em aberto (o código não decide)
- Item 3: a forma final de `usage` em GET /api/executions/{id} depende de como for resolvido o conflito de conteúdo em UsoSomado.java (`git merge-tree` main × PR). O PR conta `execucoes`/`withoutPrice` por lançamento; a main (RCHFLW-195) conta por execução distinta. O código não decide qual vence. Fora do contrato do Core.
- Item 2 (efeito colateral): o corpo exato do 404 da main para POST sem rota (JSON padrão do Boot ou whitelabel, conforme o Accept). O revisor infere pela ausência de handler (GlobalExceptionHandler só trata IllegalArgument/IllegalState), mas o comportamento vem do framework e não foi reproduzido.
- Item 2: o 400 do Tomcat para %2F e o 202 do cancel com barra passando pela cadeia de filtros real. O código mostra que não há config de barra codificada nem Spring Security, mas o teste usa standaloneSetup e nenhum dos dois foi reproduzido.
- Omissões 405 (métodos não POST na rota coringa) e normalização de '//', '.', '..' pelo Tomcat: inferidas da semântica do Spring/Tomcat. Não há código no repositório que as decida, e não foram reproduzidas.
- RCHFLW-207 não faz parte do grupo 'menores'. Nenhuma entrada hipotética foi necessária.


## Aprovação no agente MCP (185 e 207)

### RCHFLW-185 · outro · risco ⚪ nenhum

**Antes (main):** Gatilho (igual nos dois lados). A única fonte de aprovação de tool no runtime é a config `aprovacaoHumana` de um nó `mcp-agent`, cruzada com a allowlist (McpAgentComponent.java:240-248, main). Os `case` AP (runApNarracao), CPA (runCpaRoteiro) e CS (runCs) passam `ToolApprovalPolicy.none()` (VendaxAgentDispatcher.java:356, :386 e :664). O QP vai por QpAgentService.java:126, `new McpAgentRunner.Options(toolPolicy)`, que fixa `none()` (McpAgentRunner.java:1626-1627). Nenhum `case` suspende. Só uma `definicao.fluxo` (FLUXO) com `mcp-agent` e `aprovacaoHumana` não vazia suspende.

**Depois (PR):** O gatilho é o mesmo. O 185 não muda quem suspende. Muda só o que acontece depois que o nó suspende dentro do motor.

**O Core precisa conferir:** Conferir se algum documento de fluxo que o Core manda em `definicao.fluxo` tem nó `mcp-agent` com `aprovacaoHumana` não vazia. Se nenhum tem, nada abaixo (185 e 207) muda para o Core.

<sub>Evidência: Por leitura no main c9b1705. VendaxAgentDispatcher.java:183-193 (os case), :352/:375/:630/:658 (os métodos), :356/:386/:664 (`none()`). QpAgentService.java:126. McpAgentRunner.java:1626-1627. `requiringFor` só aparece em McpAgentComponent.java:248 e RetomadaDoLaco.java:155. Correção do revisor aplicada: o mapa atribuía uma das linhas ao QP.</sub>

### RCHFLW-185 · webhook resultado · risco 🔴 alto

**Antes (main):** Rota assíncrona, `mcp-agent` COM nós depois dele. O passo devolve a suspensão como saída comum `{text, toolCalls, suspended:true, approvalRequestId, pendingTool}`. `text` = `textoDaSaida(...)`: o texto parcial do modelo (`session.lastText`) ou o resultado de uma tool `saidaDaTool` anterior, possivelmente vazio. O motor segue, os nós seguintes rodam sobre esse valor e a execução termina COMPLETED. `reduzir` lê só o último passo. Chega UM `POST /result`, de um destes tipos: OK com o richObject do nó final, `decisao@1` se o último nó é `decision`, ou ERROR "não devolveu um JSON". `toolCalls` vem só do último passo. `uso` traz o gasto total, nós seguintes incluídos. Não sai `/uso`.

**Depois (PR):** O nó vira `McpAgentStep`. Na suspensão ele chama `FlowEngine.requestApproval`, a execução fica AWAITING_APPROVAL, a entrada anterior volta para `input` e nenhum nó seguinte roda. O motor devolve PAUSED, o AgentFlowRunner devolve `Saida(null,true)` e o dispatcher não manda `/result`, nem na hora nem depois. Sai UM `POST /uso` com `motivo: SUSPENSO`, a `idempotencyKey` do invoke, `uso.execucaoId` e o gasto até a suspensão. Só sai se houve turno de LLM.

**O Core precisa conferir:** 1) O Core aceita um invoke assíncrono que termina só com `/uso SUSPENSO`, sem `/result`? Isso já acontece no main com o agente como último nó e com qualquer fluxo FLUXO que tenha nó `approval` (PAUSED → `Saida(null,true)`, coberto por FluxoPausadoTest). Agora vale também para o agente no meio do fluxo. Ver se há timeout ou alarme de "result não chegou", ou uma tela esperando. 2) Some o envelope de nó posterior: por exemplo `decisao@1` de um `decision` depois do agente. 3) O `uso` deixa de trazer o gasto dos nós seguintes; vem só o gasto até a suspensão.

<sub>Evidência: Por leitura; nada executado. Main c9b1705: McpAgentComponent.java:451-483, :463 e :493-503; McpAgentRunner.java:974; AgentFlowRunner.java:230-240 e 353-371; VendaxAgentDispatcher.java:545-557 e 569-590. FluxoPausadoTest existe no main. Branch ca41bb7: McpAgentStep.java:137-184 e DefaultFlowStepFactory.java:211-213. O comportamento do main está reproduzido no ticket. Nenhum teste do branch passa pelo dispatcher: McpAgentGateSeguraOFluxoTest usa só o motor.</sub>

### RCHFLW-185 · webhook resultado · risco ⚪ nenhum

**Antes (main):** Rota assíncrona, `mcp-agent` como ÚLTIMO nó. A saída tem `suspended: true`, que vira `Saida(texto, true)`. O dispatcher manda `/uso SUSPENSO` e nenhum `/result`.

**Depois (PR):** Igual na hora do invoke: PAUSED → `Saida(null,true)` → `/uso SUSPENSO`, sem `/result`. Muda só o que vem depois da decisão (itens pós-decisão).

**O Core precisa conferir:** Nada novo na hora do invoke. Ver os itens pós-decisão.

<sub>Evidência: Por leitura no main c9b1705: AgentFlowRunner.java:236-240, :356 e :366; VendaxAgentDispatcher.java:545-557. AgentFlowRunner, VendaxAgentDispatcher, VendaxResultSender, InvocacaoEmFluxo e DefaultFlowEngine são idênticos entre main e branch (`git diff --stat` vazio).</sub>

### RCHFLW-185 · stream SSE · risco 🔴 alto

**Antes (main):** POST /api/agents/invoke/stream, `mcp-agent` COM nós depois dele. A suspensão não aparece. O nó final roda; se for `mcp-agent` marcado `transmitirTexto`, emite `delta`. Depois vem `event: fim` com OK na conexão, sem webhook. O OK fica guardado por `result-ttl` para reenvio da mesma chave. Com o agente como último nó, o resultado já é o descrito no depois.

**Depois (PR):** Vale para o agente em qualquer posição. `executarEmFluxo` devolve ERROR "O fluxo de <agent> suspendeu aguardando decisão humana e não cabe numa resposta em fluxo" com `recuperavel=false`. Na conexão sai `event: erro`, sem `fim` e sem `delta` do nó final. Depois chega UM `POST /result` ERROR com `uso`. Nada fica guardado (só OK é guardado), então a mesma chave reenviada executa de novo. No main também sai `/uso SUSPENSO` com o mesmo gasto (dupla contagem). O #145 (RCHFLW-171) tira esse `relatar` do ramo `emFluxo`.

**O Core precisa conferir:** 1) O cliente SSE trata `erro` (`recuperavel:false`) + webhook ERROR para um agente que antes respondia `fim` OK? 2) Se o 185 entrar antes do #145, o gasto chega duas vezes (`/uso SUSPENSO` e `uso` no ERROR). 3) Um reenvio da mesma chave reexecuta, suspende de novo e abre outro pedido de aprovação.

<sub>Evidência: Por leitura no main c9b1705: VendaxAgentDispatcher.java:241-256 e 545-557; InvocacaoEmFluxo.java:148-211; AgentFlowRunner.java:153-156 e 272-298. O efeito do #145 foi conferido no diff de VendaxAgentDispatcher (o `relatar(SUSPENSO)` sai do ramo `emFluxo`). Não conferidos: docs/streaming-invoke.md:95-110 e o trecho do CHANGELOG.</sub>

### RCHFLW-185 · outro · risco 🟠 médio

**Antes (main):** Fila de aprovações (main). O pedido do laço vai para a fila AVULSA: `flowId` = UUID da rodada do laço, `stepId` = nome da tool, `expiresAt` = null (nunca vence). Proposta, `requestId` e decisão são do laço, fora do FlowState.

**Depois (PR):** O pedido vai para a fila do motor como portão da execução: `flowId` = `execucaoId` do AgentFlowRunner, `stepId` = id do nó, proposta = `pendingArguments`. O prazo é o global `archflow.approval.timeout` (padrão PT24H), porque o McpAgentStep limpa o prazo do nó. O decisor e o comentário ficam gravados. O laço some da fila avulsa e não pode mais ser decidido por ela. Um envio de formulário de conversa para essa execução é recusado.

**O Core precisa conferir:** 1) Se o Core lê `/api/approvals`, mudam `requestId`, `flowId`, `stepId` e `expiresAt`, e a proposta passa a ser os argumentos da tool. 2) Depois de 24h (ou do valor configurado), uma aprovação pendente vira recusa e a tool não roda mais. Algum processo do Core contava com aprovar "a qualquer momento"?

<sub>Evidência: Por leitura. Main c9b1705: ApprovalQueueService.java:269-291; ArchflowBeanConfiguration.java:576 (PT24H). Branch ca41bb7: McpAgentStep.java:154-184 e :165; RetomadaDoLaco.java:97-147; ApprovalQueueService.java:440 e :574-589; ArchflowBeanConfiguration.java:558 (PT24H; o mapa citava :576, que é a linha do main). Ressalva: o inverso de ebf470e conflita com o main em ApprovalQueueService (submitDecision ~:470 e expireStale ~:666 vs `auditarDecisao`, RCHFLW-195). As linhas do branch em ApprovalQueueService/ArchflowBeanConfiguration não são as do código que de fato entraria.</sub>

### RCHFLW-185 · outro · risco 🟠 médio

**Antes (main):** APROVAR no main. `RetomadaDoLaco.decidir` roda na thread HTTP de quem aprovou. A tool roda no servidor MCP do Core SEM `X-Vendax-Janela/Trace/Cliente/Vendedor/Task`, porque não há `CorrelacaoMcp.definir` nesse caminho. O laço continua com `LLMConfigPatch` nulo: modelo padrão e tier gravado, não os do nó. Não existe implementação de `OuvinteDaRetomada` (só a injeção), então não sai `/result` nem `/uso`. Com nós depois do agente, isso acontece depois de o Core já ter recebido um OK.

**Depois (PR):** O motor retoma e as variáveis persistidas voltam. As chaves `vendax.correlacao.*`, `vendax.identidade.*`, `vendax.origem.task` e `archflow.llm.tier` não têm o prefixo transient. O nó repõe os `X-Vendax-*` e retoma o laço com a config do próprio nó. A tool roda, os nós seguintes rodam e a execução termina COMPLETED. Mesmo assim não sai `/result` nem `/uso`: o gasto pós-aprovação, que agora inclui os nós seguintes, vai só para o RegistroDeUsoListener interno. O laço retomado usa o transcript gravado.

**O Core precisa conferir:** 1) O MCP do Core pode receber, horas depois do invoke, a tool aprovada COM `X-Vendax-*`, atribuída à conversa, cliente, vendedor e task originais. Antes vinha sem esses headers. O Core grava eventos ou credita venda por eles numa chamada tardia? 2) O Core nunca recebe o desfecho nem o gasto pós-decisão, nem antes nem depois do 185. Se precisa disso, falta um ouvinte.

<sub>Evidência: Por leitura. Main c9b1705: RetomadaDoLaco.java:112-165 (patch nulo em :157); ArchflowBeanConfiguration.java:602-610; CorrelacaoMcp.java:100-104; ExecutionKeys.java:31-46. Branch ca41bb7: DefaultFlowEngine.java:256-257; McpAgentComponent.java:328 e :339; ArchflowBeanConfiguration.java:858-859. Os headers na retomada saem só da leitura do código, sem teste: McpAgentGateSeguraOFluxoTest (:208-300) não os confere.</sub>

### RCHFLW-185 · outro · risco 🟡 baixo

**Antes (main):** RECUSAR no main. A recusa volta ao modelo como resultado da tool e o laço continua: mais turnos e talvez outras tools sem gate, sem `X-Vendax-*`. Não há prazo; o pedido fica pendente para sempre. Nada é relatado ao Core.

**Depois (PR):** RECUSAR ou VENCER o prazo. A execução fica STOPPED, o laço é apagado, a tool nunca roda e o modelo não é chamado de novo. Nada é relatado ao Core.

**O Core precisa conferir:** Se o Core contava com a recusa ser repassada ao modelo, que podia responder ao cliente ou tentar outra tool, isso deixa de acontecer: a execução para. O Core não é avisado de nenhum desfecho.

<sub>Evidência: Por leitura. Main c9b1705: McpAgentRunner.java:369-407 e ApprovalQueueService.java:629-654 (expireStale só varre FlowState). Branch ca41bb7: DefaultFlowEngine.java:646-662; ApprovalQueueService.java:401 e :589. Teste do branch: McpAgentGateSeguraOFluxoTest.recusa (STOPPED), só pelo motor.</sub>

### RCHFLW-185 · outro · risco 🟠 médio

**Antes (main):** Num documento de fluxo, uma aresta ou condição sobre a saída do agente suspenso (`${agente.suspended} == true`, `approvalRequestId`, `pendingTool`) dispara, porque o passo conclui com essa saída.

**Depois (PR):** Numa execução durável (todo invoke FLUXO passa pelo motor com `execucaoId`), essa aresta nunca dispara: a travessia para no nó. `suspended: true` como saída só existe sem motor. A saída ganha `pendingArguments`, que não chega ao Core nem a nó nenhum.

**O Core precisa conferir:** Procurar, nos fluxos que o Core gera, `condition`, `branch` ou `switch` que leiam `suspended`, `approvalRequestId` ou `pendingTool` de um `mcp-agent`. Eles deixam de ser alcançados.

<sub>Evidência: Por leitura. Branch ca41bb7: McpAgentStep.java:91-98 (sem motor, cai no componente), :137-145 e :171-172. Não conferido: o trecho do design 0007.</sub>

### RCHFLW-185 · /uso · risco 🔴 alto

**Antes (main):** Rota assíncrona, agente no meio do fluxo. O Core recebia um `/result` (OK ou ERROR) e não tinha motivo para reenviar o invoke.

**Depois (PR):** O invoke termina só com `/uso SUSPENSO`. Se o Core reenviar por falta de `/result`, o archflow executa tudo de novo, porque a rota assíncrona não tem resultado guardado nem dedup por chave e cada execução gera um `execucaoId` novo. O reenvio suspende de novo e abre um SEGUNDO pedido na fila, com outro `flowId`/`requestId`, para a mesma tool e os mesmos argumentos. Sai um segundo `/uso SUSPENSO` com a mesma `idempotencyKey` e outro `uso.execucaoId`, que nasce por contador. Se os dois pedidos forem aprovados, a tool roda duas vezes no MCP do Core.

**O Core precisa conferir:** 1) O Core reenvia invoke assíncrono sem `/result`? Se sim, desativar para esse caso. 2) A deduplicação de `/uso`: por `idempotencyKey`+motivo conta uma vez; por `execucaoId` conta duas. 3) Aprovadores podem ver pedidos duplicados para a mesma tool.

<sub>Evidência: Por leitura. Main c9b1705: AgentFlowRunner.java:151 (`UUID.randomUUID()` por invoke); ContadorDeUso.java:51 (`execucaoId` por contador); VendaxAgentDispatcher.java:160-180 (rota assíncrona; o registro por chave serve só a cancelamento, não guarda resultado). Omissão apontada pelo revisor e confirmada no código.</sub>

### RCHFLW-185 · outro · risco 🟠 médio

**Antes (main):** Agente no meio do fluxo (main). As tools chamadas pelos nós seguintes (outros `mcp-agent`, por exemplo) rodavam na hora do invoke, sobre o texto parcial, com `X-Vendax-*`, e com a memória (`CTX_MEMORIA`), as imagens (`CTX_IMAGENS`) e a `SaidaDeTexto` do invoke disponíveis.

**Depois (PR):** Essas chamadas passam para a hora da decisão humana, horas depois, e todas levam `X-Vendax-*` do contexto restaurado. As chaves transient não voltam: um `mcp-agent` posterior roda sem a memória do cliente e sem as imagens, e pode chamar tools diferentes das que chamaria na hora do invoke. O laço retomado tem a memória cercada só no transcript gravado. Na recusa ou no vencimento do prazo, nenhuma dessas chamadas acontece.

**O Core precisa conferir:** 1) O MCP do Core passa a ver chamadas de tool de nós posteriores com atraso, atribuídas à conversa original. 2) Fluxos cujo nó posterior depende de `memoria` ou `imagens` do invoke perdem esse contexto depois de uma aprovação.

<sub>Evidência: Por leitura. Main c9b1705: McpAgentComponent.java:87-96 (CTX_MEMORIA e CTX_IMAGENS com TRANSIENT_PREFIX); AgentFlowRunner.java:199-212 (o próprio comentário diz que um passo depois da retomada roda sem a memória); ExecutionKeys.java:31-46. Branch ca41bb7: DefaultFlowEngine.java:256-257. Omissão apontada pelo revisor e confirmada.</sub>

### RCHFLW-185 · webhook resultado · risco 🟡 baixo

**Antes (main):** No main, um `mcp-agent` com tool sob aprovação nunca terminava FAILED por causa do gate: concluía (COMPLETED/OK) ou ficava SUSPENSO.

**Depois (PR):** Desfecho novo: se `FlowEngine.requestApproval` falhar, o passo vira FAILED com "Failed to request approval for tool <X>: ..." e o laço é descartado. O motor devolve FAILED e o AgentFlowRunner lança `IllegalStateException("Fluxo falhou: ...")`. Na rota assíncrona o Core recebe `POST /result` ERROR com `uso`. No stream recebe `erro` com `recuperavel: true` e depois o webhook ERROR. Com o #145 continua `true`, porque essa exceção não é `FluxoInvalido`.

**O Core precisa conferir:** Tratar um ERROR "Fluxo falhou: Failed to request approval..." e, no stream, `recuperavel:true`: um reenvio é aceito e pode suspender normalmente.

<sub>Evidência: Por leitura. Branch ca41bb7: McpAgentStep.java:173-183. Main c9b1705: AgentFlowRunner.java:230-231; VendaxAgentDispatcher.java:252-256. #145 (05a1e51): AgentFlowRunner.java:268 (`FluxoInvalido` só na validação) e :274 (`Fluxo falhou` é `IllegalStateException` comum). Teste do branch: McpAgentGateSeguraOFluxoTest.portaoQueNaoAbre, só pelo motor.</sub>

### RCHFLW-185 · outro · risco 🟠 médio

**Antes (main):** Main, agente no meio do fluxo. Se o invoke estourava `validoAte` ou `politica.timeout_ms` (padrão 120s), o Core recebia ERROR ("não respondeu até..." ou "Falha ao executar o fluxo..."). O motor não era parado: TimeoutException cai no catch genérico, e o `execucao.cancel(true)` do caminho `validoAte` só completa a future, sem `stopFlow`. A travessia seguia sobre o texto parcial e, se pedisse aprovação, o pedido ia para a fila avulsa sem headers.

**Depois (PR):** A travessia que segue depois do ERROR pode suspender no nó e abrir na fila do motor um pedido de um invoke que o Core já deu como falho. Aprovado, roda a tool e os nós seguintes COM `X-Vendax-*`. A retomada não confere `validoAte`: roda mesmo com o prazo do envelope vencido há horas. Com o #145, o AgentFlowRunner chama `pararOMotor` (`FlowEngine.cancel`) nos dois prazos. A parada é cooperativa: o passo em curso termina.

**O Core precisa conferir:** Pode aparecer na fila, e ser aprovada, uma tool de um invoke que o Core recebeu como ERROR de prazo. Se aprovada, executa com a identidade original. Combinar se aprovações de invokes vencidos devem ser bloqueadas.

<sub>Evidência: Por leitura. Main c9b1705: AgentFlowRunner.java:42 (120_000), :218-227 (sem cancel no TimeoutException); DefaultFlowEngine.java:410-425 (só TimeoutException dispara stopFlow); VendaxAgentDispatcher.java:451-470 e 510-541. Branch ca41bb7: `validoAte` só no dispatcher/VendaxInvoke (grep em src/main). #145: AgentFlowRunner.java:230-258 e 555-561; o comentário diz que "o execucao.cancel(true) ... não parava nada". Sem teste: PrazoNoFluxoTest (main) não confere o motor parado.</sub>

### RCHFLW-207 · outro · risco 🟠 médio · **HIPOTÉTICO (sem código)**

**Antes (main):** Main, com o 185 segurado. Toda aprovação de tool de um invoke FLUXO fica na fila avulsa com `expiresAt: null`. `expireStale` só varre FlowState AWAITING_APPROVAL, então o pedido fica pendente para sempre (no ticket, 36h com PT5M). Quando alguém decide: aprovar roda a tool sem `X-Vendax-*`, recusar devolve ao modelo, e nada é relatado ao Core.

**Depois (se implementado):** Não há código. (A) Se for implementado como vencimento por `RetomadaDoLaco.decidir(id,false,null)` com `system:timeout`: o sweeper retoma o laço com "RECUSADO..." e o modelo continua com o modelo padrão (patch nulo), pode chamar outras tools sem gate no MCP do Core SEM `X-Vendax-*` e pode suspender de novo com outro `requestId`. Nada gera `/result` ou `/uso`. (B) Se for implementado como descarte do McpAgentState, como o 185 faz no portão: a tool não roda, nenhum modelo é chamado, nada chega ao Core. Nos dois casos, decidir depois do prazo dá 404/NoSuchElement.

**O Core precisa conferir:** Se o 207 entrar sem o 185: 1) Com A, o Core pode ver chamadas de tool no vencimento, sem correlação nem identidade, e gasto de LLM que não lhe é relatado (o teto de custo conta menos). Combinar A ou B. 2) Nos dois casos, um pedido pendente há mais que `archflow.approval.timeout` (padrão PT24H) deixa de ser aprovável.

<sub>Evidência: Por leitura; o RCHFLW-207 não tem código. Main c9b1705: ApprovalQueueService.java:269-291, :579-607 (REJECTED em :592-593) e :629-654; RetomadaDoLaco.java:112-165; McpAgentRunner.java:369-407 e 395-407; ArchflowBeanConfiguration.java:576. Não conferido: ApprovalTimeoutSweeper.java:133-154.</sub>

### RCHFLW-207 · outro · risco ⚪ nenhum · **HIPOTÉTICO (sem código)**

**Antes (main):** Com o 185 mesclado, o laço de um `mcp-agent` em execução durável fica preso ao fluxo e sai da fila avulsa (`decididoAqui`). Ele já vence pelo `archflow.approval.timeout` como REJECTED (`expireStale` → STOPPED e descarte do laço).

**Depois (se implementado):** Se for implementado só sobre a fila avulsa, o 207 alcança apenas laços avulsos: `mcp-agent` sem motor ou flowId, AG-UI, API de agente. Nenhum invoke VendaX cria laço avulso: o AgentFlowRunner sempre roda pelo motor com `execucaoId`, e os `case` (inclusive o QP) usam `none()`.

**O Core precisa conferir:** Nada, se o 185 entrar antes do 207 ou junto. A ordem de mescla decide se o 207 afeta o Core.

<sub>Evidência: Por leitura. Branch ca41bb7: RetomadaDoLaco.java:97-147 (`decididoAqui` em :124); ApprovalQueueService.java:574-589; McpAgentStep.java:91-98 e :165. Main c9b1705: AgentFlowRunner.java:151-162 e 217; VendaxAgentDispatcher.java:356/386/664; QpAgentService.java:126.</sub>

#### Em aberto (o código não decide)
- Com o #145, `pararOMotor` chama `FlowEngine.cancel`, que mantém a execução em `activeExecutions` (DefaultFlowEngine.java:482-503, main). Se o prazo vence com o `mcp-agent` ainda em curso e o laço suspende depois, `requestApproval` (DefaultFlowEngine.java:512-556, branch) não lança FlowNotFound e grava AWAITING_APPROVAL. Pela leitura não dá para dizer se o estado final é STOPPED ou AWAITING_APPROVAL, nem se o pedido fica na fila. Nenhum teste cobre isso (PrazoNoFluxoTest não confere o motor parado).
- Ordem de mescla 185 x main: o inverso de ebf470e conflita com o main em ApprovalQueueService.submitDecision e expireStale (`auditarDecisao` do RCHFLW-195 x `descartarLaco` do 185). A resolução precisa manter as duas coisas. Até lá, as linhas citadas do branch nesses arquivos não são as do código que de fato entraria.
