package br.com.archflow.engine.core;

import br.com.archflow.engine.exceptions.FlowValidationException;
import br.com.archflow.engine.persistence.FlowRepository;
import br.com.archflow.engine.validation.FlowValidator;
import br.com.archflow.engine.validation.RunInputRequirement;
import br.com.archflow.model.engine.DefaultExecutionContext;
import br.com.archflow.model.engine.ExecutionContext;
import br.com.archflow.model.flow.Flow;
import br.com.archflow.model.flow.FlowResult;
import br.com.archflow.model.flow.FlowStep;
import br.com.archflow.model.flow.RequiresRunInput;
import dev.langchain4j.memory.chat.MessageWindowChatMemory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ExecutionException;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * O nó Entrada com "Rejeitar execução se a entrada estiver ausente" ({@code inputRequired}) recusa, no motor e
 * antes do primeiro passo, a execução sem entrada (RCHFLW-246). Antes só a UI conhecia a chave.
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("DefaultFlowEngine — Entrada obrigatória (RCHFLW-246)")
class EntradaObrigatoriaNoMotorTest {

    @Mock ExecutionManager executionManager;
    @Mock FlowRepository flowRepository;
    @Mock StateManager stateManager;
    @Mock FlowValidator flowValidator;

    private DefaultFlowEngine engine;

    @BeforeEach
    void setUp() {
        engine = new DefaultFlowEngine(executionManager, flowRepository, stateManager, flowValidator);
    }

    /** Um passo como a Entrada do designer: {@code requiresRunInput} diz se o interruptor está ligado. */
    private static FlowStep entrada(boolean exige) {
        FlowStep step = mock(FlowStep.class, withSettings().extraInterfaces(RequiresRunInput.class));
        lenient().when(step.getId()).thenReturn("entrada-1");
        lenient().when(((RequiresRunInput) step).requiresRunInput()).thenReturn(exige);
        lenient().when(((RequiresRunInput) step).displayName()).thenReturn("\"Pedido\" (entrada-1)");
        return step;
    }

    private static Flow fluxo(String id, FlowStep... steps) {
        Flow flow = mock(Flow.class);
        lenient().when(flow.getId()).thenReturn(id);
        lenient().when(flow.getSteps()).thenReturn(List.of(steps));
        return flow;
    }

    private static ExecutionContext contexto(Object input) {
        ExecutionContext ctx = new DefaultExecutionContext("t1", null, null,
                MessageWindowChatMemory.builder().maxMessages(20).build());
        if (input != null) {
            ctx.set("input", input);
        }
        return ctx;
    }

    static Stream<Arguments> entradasAusentes() {
        return Stream.of(
                Arguments.of("sem input", null),
                Arguments.of("texto vazio (o que o RunInputSeeding semeia)", ""),
                Arguments.of("texto em branco", "   "),
                Arguments.of("o texto {}", "{}"),
                Arguments.of("objeto vazio", Map.of()));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("entradasAusentes")
    @DisplayName("com inputRequired, a execução sem entrada é recusada antes de qualquer passo")
    void recusaSemEntrada(String caso, Object input) {
        Flow flow = fluxo("f-req", entrada(true));

        assertThatThrownBy(() -> engine.execute(flow, contexto(input)).get())
                .isInstanceOf(ExecutionException.class)
                .rootCause()
                .isInstanceOf(FlowValidationException.class)
                .hasMessageContaining("O fluxo não passou na validação: 1 erro encontrado")
                .hasMessageContaining("o nó Entrada \"Pedido\" (entrada-1) exige uma entrada")
                .satisfies(e -> assertThat(((FlowValidationException) e).getErrors())
                        .extracting(err -> err.code())
                        .containsExactly(RunInputRequirement.CODE));

        verify(executionManager, never()).executeFlow(any(), any());
    }

    @Test
    @DisplayName("com inputRequired e entrada presente, a execução segue")
    void comEntradaSegue() throws Exception {
        Flow flow = fluxo("f-ok", entrada(true));
        when(executionManager.executeFlow(eq(flow), any())).thenReturn(mock(FlowResult.class));

        engine.execute(flow, contexto(Map.of("message", "meu boleto venceu"))).get();

        verify(executionManager).executeFlow(eq(flow), any());
    }

    @Test
    @DisplayName("sem inputRequired, a execução sem entrada segue como antes")
    void semAChaveNadaMuda() throws Exception {
        Flow flow = fluxo("f-livre", entrada(false));
        when(executionManager.executeFlow(eq(flow), any())).thenReturn(mock(FlowResult.class));

        engine.execute(flow, contexto("")).get();

        verify(executionManager).executeFlow(eq(flow), any());
    }

    @Test
    @DisplayName("startFlow aplica a mesma regra: objeto vazio é recusado, objeto com chaves segue")
    void startFlowTambem() throws Exception {
        Flow flow = fluxo("f-start", entrada(true));
        when(flowRepository.findById("f-start")).thenReturn(Optional.of(flow));

        assertThatThrownBy(() -> engine.startFlow("f-start", Map.of()).get())
                .hasRootCauseInstanceOf(FlowValidationException.class);
        assertThatThrownBy(() -> engine.startFlow("f-start", Map.of("input", " ")).get())
                .hasRootCauseInstanceOf(FlowValidationException.class);
        verify(executionManager, never()).executeFlow(any(), any());

        when(executionManager.executeFlow(eq(flow), any())).thenReturn(mock(FlowResult.class));
        engine.startFlow("f-start", Map.of("message", "oi")).get();
        verify(executionManager).executeFlow(eq(flow), any());
    }
}
