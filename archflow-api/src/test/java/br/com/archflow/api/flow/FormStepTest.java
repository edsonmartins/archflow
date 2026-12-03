package br.com.archflow.api.flow;

import br.com.archflow.conversation.form.FormData;
import br.com.archflow.engine.api.FlowEngine;
import br.com.archflow.model.engine.DefaultExecutionContext;
import br.com.archflow.model.engine.ExecutionContext;
import br.com.archflow.model.engine.ExecutionKeys;
import br.com.archflow.model.flow.FlowState;
import br.com.archflow.model.flow.StepResult;
import dev.langchain4j.memory.chat.MessageWindowChatMemory;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** O passo do nó Formulário (RCHFLW-253): a configuração, o formulário montado e a ordem da suspensão. */
@DisplayName("FormStep — nó Formulário")
class FormStepTest {

    private static FormStep step(Map<String, Object> config, FlowEngine engine, ConversationForms forms) {
        return new FormStep("dados", "Seus dados", List.of(), config, () -> engine, () -> forms);
    }

    private static ExecutionContext context(Map<String, Object> vars) {
        ExecutionContext ctx = new DefaultExecutionContext("acme", "u", "exec-1",
                MessageWindowChatMemory.builder().maxMessages(5).build());
        ctx.setState(FlowState.builder().tenantId("acme").flowId("exec-1").build());
        vars.forEach(ctx::set);
        return ctx;
    }

    @Test
    @DisplayName("sem campos, campo sem nome, nome repetido, tipo desconhecido e seleção sem opções são problemas")
    void problemasDeConfiguracao() {
        assertThat(step(Map.of(), null, null).configurationProblems())
                .containsExactly("o formulário precisa de ao menos um campo (formFields)");
        assertThat(step(Map.of("formFields", List.of(
                Map.of("label", "Sem nome"),
                Map.of("name", "a"), Map.of("name", "a"),
                Map.of("name", "b", "type", "arquivo"),
                Map.of("name", "c", "type", "select"))), null, null).configurationProblems())
                .containsExactly("o campo 1 não tem nome",
                        "o campo 'a' aparece mais de uma vez",
                        "o campo 'b' tem o tipo 'arquivo', que o formulário não mostra (use checkbox, date, email, "
                                + "number, select, text, textarea)",
                        "o campo 'c' é uma seleção sem opções");
        assertThat(step(Map.of("formFields", List.of(Map.of("name", "ok"))), null, null).configurationProblems())
                .isEmpty();
    }

    @Test
    @DisplayName("o formulário sai no formato do FormData: tipos, obrigatórios, opções e o rótulo do nó como título")
    void montaOFormData() {
        FormData form = step(Map.of("formFields", List.of(
                Map.of("name", "email", "label", "E-mail", "type", "email", "required", true),
                Map.of("name", "plano", "type", "select", "options", List.of("pro", Map.of("value", "free",
                        "label", "Grátis"))))), null, null).formData();

        assertThat(form.getId()).isEqualTo("form-dados");
        assertThat(form.getTitle()).as("sem formTitle, o nome do nó").isEqualTo("Seus dados");
        assertThat(form.getSubmitLabel()).isEmpty();
        assertThat(form.getFields()).extracting(FormData.FormField::getType).containsExactly("email", "select");
        assertThat(form.getFields().get(0).isRequired()).isTrue();
        assertThat(form.getFields().get(1).getLabel()).as("sem rótulo, o nome").isEqualTo("plano");
        assertThat(form.getFields().get(1).getOptions()).extracting(FormData.FormOption::label)
                .containsExactly("pro", "Grátis");
    }

    @Test
    @DisplayName("suspende a conversa antes da execução e só então publica o formulário no chat")
    void ordemDaSuspensao() {
        FlowEngine engine = mock(FlowEngine.class);
        when(engine.requestApproval(eq("exec-1"), eq("dados"), any())).thenReturn("req-1");
        ConversationForms forms = mock(ConversationForms.class);
        ExecutionContext ctx = context(Map.of(ExecutionKeys.CONVERSATION_ID, "conv-1"));

        StepResult result = step(Map.of("formFields", List.of(Map.of("name", "email"))), engine, forms)
                .execute(ctx).join();

        assertThat(result.getOutput()).contains(Map.of("requestId", "req-1", "conversationId", "conv-1"));
        var ordem = inOrder(forms, engine);
        ordem.verify(forms).suspend(eq("acme"), eq("conv-1"), eq("exec-1"), any(), eq(null));
        ordem.verify(engine).requestApproval(eq("exec-1"), eq("dados"), any());
        ordem.verify(forms).announce("acme", "conv-1");
        assertThat(ctx.get(ExecutionKeys.APPROVAL_KIND)).contains(ExecutionKeys.APPROVAL_KIND_FORM);
    }

    @Test
    @DisplayName("formTimeoutMinutes inválido, zero ou negativo recusa o fluxo; vazio e positivo valem")
    void prazoProprioValidado() {
        List<Map<String, Object>> campos = List.of(Map.of("name", "email"));
        for (Object ruim : List.of("abc", 0, -5, "0", "-1")) {
            assertThat(step(Map.of("formFields", campos, "formTimeoutMinutes", ruim), null, null)
                    .configurationProblems())
                    .as("formTimeoutMinutes=%s", ruim)
                    .singleElement().asString()
                    .contains("formTimeoutMinutes").contains("maior que zero").contains("'" + ruim + "'");
        }
        for (Object bom : List.of("", "30", 45, 1.5)) {
            assertThat(step(Map.of("formFields", campos, "formTimeoutMinutes", bom), null, null)
                    .configurationProblems()).as("formTimeoutMinutes=%s", bom).isEmpty();
        }
        assertThat(step(Map.of("formFields", campos, "formTimeoutMinutes", "30"), null, null).timeoutOf())
                .isEqualTo(java.time.Duration.ofMinutes(30));
        assertThat(step(Map.of("formFields", campos, "formTimeoutMinutes", ""), null, null).timeoutOf()).isNull();
    }

    @Test
    @DisplayName("com prazo próprio, ele vai ao estado da execução e à conversa; sem, o de um portão anterior é limpo")
    void prazoProprioGravado() {
        FlowEngine engine = mock(FlowEngine.class);
        when(engine.requestApproval(anyString(), anyString(), any())).thenReturn("req-1");
        ConversationForms forms = mock(ConversationForms.class);

        ExecutionContext ctx = context(Map.of(ExecutionKeys.CONVERSATION_ID, "conv-1"));
        step(Map.of("formFields", List.of(Map.of("name", "email")), "formTimeoutMinutes", 90), engine, forms)
                .execute(ctx).join();
        assertThat(ctx.get(ExecutionKeys.APPROVAL_TIMEOUT)).contains("PT1H30M");
        verify(forms).suspend(eq("acme"), eq("conv-1"), eq("exec-1"), any(), eq(java.time.Duration.ofMinutes(90)));

        ExecutionContext herdado = context(Map.of(ExecutionKeys.CONVERSATION_ID, "conv-1",
                ExecutionKeys.APPROVAL_TIMEOUT, "PT5M"));
        step(Map.of("formFields", List.of(Map.of("name", "email"))), engine, forms).execute(herdado).join();
        assertThat(herdado.get(ExecutionKeys.APPROVAL_TIMEOUT)).as("vazio = prazo global").contains("");
    }

    @Test
    @DisplayName("a execução que não consegue esperar tira o formulário da conversa e falha")
    void motorRecusaRetiraOFormulario() {
        FlowEngine engine = mock(FlowEngine.class);
        when(engine.requestApproval(anyString(), anyString(), any())).thenThrow(new IllegalStateException("sem fluxo"));
        ConversationForms forms = mock(ConversationForms.class);

        StepResult result = step(Map.of("formFields", List.of(Map.of("name", "email"))), engine, forms)
                .execute(context(Map.of(ExecutionKeys.CONVERSATION_ID, "conv-1"))).join();

        assertThat(result.getStatus().name()).isEqualTo("FAILED");
        verify(forms).withdraw(eq("conv-1"), any());
        verify(forms, never()).announce(anyString(), anyString());
    }

    @Test
    @DisplayName("na retomada devolve só os campos do formulário, e falta de obrigatório falha")
    void retomada() {
        Map<String, Object> config = Map.of("formFields", List.of(
                Map.of("name", "email", "required", true), Map.of("name", "qtd", "type", "number")));
        Map<String, Object> decidido = Map.of(
                ExecutionKeys.APPROVAL_DECISION, "APPROVED",
                ExecutionKeys.APPROVAL_REQUEST_ID, "",
                ExecutionKeys.APPROVAL_STEP_ID, "dados");

        ExecutionContext ctx = context(Map.of());
        decidido.forEach(ctx::set);
        ctx.set(ExecutionKeys.APPROVAL_PAYLOAD, Map.of("email", "a@b.c", "extra", "x"));
        StepResult ok = step(config, null, null).execute(ctx).join();
        assertThat(ok.getOutput()).contains(Map.of("email", "a@b.c"));
        assertThat(ctx.get("dados")).contains(Map.of("email", "a@b.c"));

        ExecutionContext semEmail = context(Map.of());
        decidido.forEach(semEmail::set);
        semEmail.set(ExecutionKeys.APPROVAL_PAYLOAD, Map.of("qtd", 2));
        assertThat(step(config, null, null).execute(semEmail).join().getStatus().name()).isEqualTo("FAILED");
    }

    @Test
    @DisplayName("um nó de aprovação depois do formulário apaga a marca de formulário — a fila volta a decidi-lo")
    void aprovacaoDepoisLimpaAMarca() {
        FlowEngine engine = mock(FlowEngine.class);
        when(engine.requestApproval(anyString(), anyString(), any())).thenReturn("req-2");
        ExecutionContext ctx = context(Map.of(ExecutionKeys.APPROVAL_KIND, ExecutionKeys.APPROVAL_KIND_FORM));

        new HumanApprovalStep("gate", List.of(), Map.of(), () -> engine).execute(ctx).join();

        assertThat(ctx.get(ExecutionKeys.APPROVAL_KIND)).contains("");
    }
}
