package br.com.archflow.engine.validation;

import br.com.archflow.engine.exceptions.FlowValidationException;
import br.com.archflow.engine.exceptions.ValidationError;
import br.com.archflow.model.flow.Flow;
import br.com.archflow.model.flow.FlowStep;
import br.com.archflow.model.flow.RequiresRunInput;

import java.util.List;
import java.util.Map;

/**
 * Recusa a execução sem entrada de um fluxo cujo nó Entrada pede uma ({@code inputRequired}, RCHFLW-246).
 *
 * <p>Roda no motor ({@code DefaultFlowEngine.execute/startFlow}), depois da validação do fluxo e antes do
 * primeiro passo: é por ali que passam o Executar (REST), o AG-UI, o MCP, o invoke do VendaX, os gatilhos, o
 * standalone e o SDK embarcado. A recusa tem a forma das outras validações ({@link FlowValidationException}),
 * então a execução termina FAILED com "O fluxo não passou na validação: 1 erro encontrado: …" e quem lê por
 * programa encontra o código {@value #CODE}.</p>
 *
 * <p>Sem nenhum passo que peça a entrada, nada muda: a execução sem entrada segue com {@code input = ""}.</p>
 */
public final class RunInputRequirement {

    public static final String CODE = "RUN_INPUT_REQUIRED";

    private RunInputRequirement() {
    }

    /**
     * @param input a entrada da execução como os passos a veem (a variável {@code input})
     * @throws FlowValidationException quando algum passo exige a entrada e ela está ausente ou vazia
     */
    public static void check(Flow flow, Object input) throws FlowValidationException {
        if (flow == null || flow.getSteps() == null || !RequiresRunInput.isAbsent(input)) {
            return;
        }
        List<ValidationError> errors = flow.getSteps().stream()
                .filter(RequiresRunInput.class::isInstance)
                .map(RequiresRunInput.class::cast)
                .filter(RequiresRunInput::requiresRunInput)
                .map(RunInputRequirement::error)
                .toList();
        if (!errors.isEmpty()) {
            throw new FlowValidationException(errors);
        }
    }

    private static ValidationError error(RequiresRunInput step) {
        String id = step instanceof FlowStep s ? s.getId() : step.displayName();
        return new ValidationError(
                "step.configuration.inputRequired",
                "execução recusada: o nó Entrada " + step.displayName()
                        + " exige uma entrada e nenhuma foi enviada (\"Rejeitar execução se a entrada estiver"
                        + " ausente\" está ligado)",
                CODE,
                Map.of("node", id == null ? "" : id));
    }
}
