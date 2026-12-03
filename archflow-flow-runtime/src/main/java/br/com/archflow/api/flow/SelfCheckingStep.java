package br.com.archflow.api.flow;

import java.util.List;

/**
 * Um passo que sabe dizer, antes da execução, o que falta na própria configuração (RCHFLW-253).
 *
 * <p>O {@link ExecutableNodesValidator} recusa o fluxo antes do primeiro passo com cada problema daqui, nomeando o nó.
 * Sem isto o nó só falhava ao ser alcançado — depois dos passos anteriores, com efeito (chamadas pagas ao modelo) — e
 * o passo do servidor (que vive no archflow-api) não tinha como chegar à regra, que vive neste módulo.</p>
 */
public interface SelfCheckingStep {

    /** O que impede o nó de rodar, uma frase por problema; vazio quando a configuração serve. */
    List<String> configurationProblems();
}
