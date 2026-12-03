package br.com.archflow.api.flow;

import br.com.archflow.conversation.form.FormData;
import br.com.archflow.engine.api.FlowEngine;
import br.com.archflow.model.engine.ExecutionContext;
import br.com.archflow.model.engine.ExecutionKeys;
import br.com.archflow.model.flow.FlowStep;
import br.com.archflow.model.flow.StepConnection;
import br.com.archflow.model.flow.StepResult;
import br.com.archflow.model.flow.StepType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;

/**
 * Nó {@code form}: o fluxo pede um formulário ao usuário dentro da conversa (RCHFLW-253).
 *
 * <p>O chat já sabia mostrar um formulário e o servidor já sabia suspender e retomar uma conversa, mas só o
 * {@code POST /api/conversations/suspend} feito à mão punha uma conversa à espera — nenhum fluxo pedia. Este passo
 * pede: ao ser alcançado, ele
 * <ol>
 *   <li>suspende a conversa da execução com o formulário do nó, ligada a esta execução ({@link ConversationForms});</li>
 *   <li>suspende a execução pelo mesmo caminho cooperativo e durável do nó de aprovação
 *       ({@link FlowEngine#requestApproval}): o estado fica {@code AWAITING_APPROVAL}, persistido, e sobrevive a
 *       restart — marcado como formulário ({@link ExecutionKeys#APPROVAL_KIND}), para a fila de Aprovações não
 *       oferecer "Aprovar" num pedido que espera dados;</li>
 *   <li>só então publica o formulário no chat.</li>
 * </ol>
 * O envio do formulário no chat já fazia o resto: {@code POST /api/conversations/resume} aprova o portão da execução
 * com os dados ({@code ConversationResumeService.resume → submitInput}) e o motor retoma. Na retomada este passo roda
 * de novo, encontra a decisão deste portão e conclui com os dados enviados como saída — os nós seguintes os leem como
 * <code>${&lt;id do nó&gt;.&lt;campo&gt;}</code>. Só os campos do formulário passam: um campo a mais no corpo do envio
 * não vira variável do fluxo.
 *
 * <p><b>Sem conversa, falha.</b> A conversa vem da entrada do run ({@link ExecutionKeys#CONVERSATION_ID}). Sem ela —
 * Executar do editor, API, gatilho sem a chave —, o passo falha dizendo isso, em vez de suspender como uma
 * aprovação: ninguém teria onde preencher o formulário (a fila de Aprovações não tem os campos), e aprovar de lá
 * seguiria o fluxo sem os dados que os nós seguintes leem.
 *
 * <p>Config do nó: {@code formTitle}, {@code formDescription}, {@code formSubmitLabel} (vazio: o chat usa o rótulo
 * traduzido) e {@code formFields} — a lista de campos no formato dos campos de {@link FormData}: {@code name},
 * {@code label}, {@code type} ({@code text}, {@code number}, {@code email}, {@code select}, além de
 * {@code textarea}, {@code checkbox} e {@code date}), {@code required}, {@code placeholder} e, na seleção,
 * {@code options} ({@code [{value, label}]} ou só os valores). Sem campos o fluxo é recusado antes do primeiro passo
 * ({@link SelfCheckingStep}).
 *
 * <p>{@code formTimeoutMinutes} — prazo próprio deste formulário, em minutos (como o {@code approvalTimeoutMinutes} do
 * nó de aprovação). Vazio: o global ({@code archflow.approval.timeout}). Gravado no estado da execução
 * ({@link ExecutionKeys#APPROVAL_TIMEOUT}), é o que a varredura de prazos lê — sobrevive a restart —, e a conversa
 * espera o mesmo prazo. Vencido, a execução é recusada como qualquer pedido vencido. Ao contrário da aprovação, que cai
 * no global com um aviso no log, um valor que não é número de minutos maior que zero recusa o fluxo antes do primeiro
 * passo: quem pôs prazo num formulário esperava aquele prazo.</p>
 */
public final class FormStep implements FlowStep, SelfCheckingStep {

    private static final Logger log = LoggerFactory.getLogger(FormStep.class);

    /** Os tipos de campo que o nó aceita — os que o formulário do chat ({@code FormRenderer}) desenha. */
    /** Prazo próprio do formulário, em minutos (ver o javadoc da classe). */
    static final String TIMEOUT_KEY = "formTimeoutMinutes";

    static final Set<String> FIELD_TYPES = Set.of("text", "number", "email", "select", "textarea", "checkbox", "date");

    private final String id;
    private final String label;
    private final List<StepConnection> connections;
    private final Map<String, Object> config;
    private final Supplier<FlowEngine> engineSupplier;
    private final Supplier<ConversationForms> formsSupplier;

    public FormStep(String id, String label, List<StepConnection> connections, Map<String, Object> config,
                    Supplier<FlowEngine> engineSupplier, Supplier<ConversationForms> formsSupplier) {
        this.id = id;
        this.label = label;
        this.connections = connections == null ? List.of() : List.copyOf(connections);
        this.config = config == null ? Map.of() : config;
        this.engineSupplier = engineSupplier;
        this.formsSupplier = formsSupplier;
    }

    @Override public String getId() { return id; }
    // Um portão humano, como a aprovação: suspende e só segue com a decisão.
    @Override public StepType getType() { return StepType.APPROVAL; }
    @Override public List<StepConnection> getConnections() { return connections; }

    @Override
    public List<String> configurationProblems() {
        return problems();
    }

    @Override
    public CompletableFuture<StepResult> execute(ExecutionContext context) {
        long start = System.nanoTime();

        // Retomada: o envio do formulário aprovou ESTE portão (a decisão de um portão anterior não vale aqui, como
        // no HumanApprovalStep, RCHFLW-47) e o motor reexecuta este passo, que suspendeu sem concluir.
        String decision = context.get(ExecutionKeys.APPROVAL_DECISION)
                .map(String::valueOf).filter(d -> !d.isBlank()).orElse(null);
        String pendingRequest = context.get(ExecutionKeys.APPROVAL_REQUEST_ID).map(String::valueOf).orElse("");
        String decidedStep = context.get(ExecutionKeys.APPROVAL_STEP_ID).map(String::valueOf).orElse(null);
        if (decision != null && pendingRequest.isBlank() && id.equals(decidedStep)) {
            return CompletableFuture.completedFuture(resumed(context, start));
        }

        List<String> problems = problems();
        if (!problems.isEmpty()) {
            return failed("O formulário do nó " + name() + " está incompleto: " + String.join("; ", problems), start);
        }

        String conversationId = context.get(ExecutionKeys.CONVERSATION_ID)
                .map(String::valueOf).map(String::trim).filter(c -> !c.isEmpty()).orElse(null);
        if (conversationId == null) {
            return failed("O nó Formulário " + name() + " só roda dentro de uma conversa: a execução não tem "
                    + "'" + ExecutionKeys.CONVERSATION_ID + "'. Dispare o fluxo com {\"" + ExecutionKeys.CONVERSATION_ID
                    + "\": \"<id da conversa>\"} na entrada para o formulário aparecer no chat dela.", start);
        }

        FlowEngine engine = engineSupplier != null ? engineSupplier.get() : null;
        ConversationForms forms = formsSupplier != null ? formsSupplier.get() : null;
        if (engine == null || forms == null) {
            return failed("O nó Formulário " + name() + " precisa do motor e das conversas do servidor", start);
        }
        String flowId = context.getState() != null ? context.getState().getFlowId() : null;
        if (flowId == null || flowId.isBlank()) {
            return failed("O nó Formulário " + name() + " precisa de uma execução com id", start);
        }

        FormData form = formData();
        String tenantId = context.getTenantId();
        Duration timeout = timeoutOf();
        try {
            forms.suspend(tenantId, conversationId, flowId, form, timeout);
        } catch (RuntimeException e) {
            return failed("O nó Formulário " + name() + " não pôde mostrar o formulário na conversa "
                    + conversationId + ": " + messageOf(e), start);
        }

        // As chaves descrevem só ESTE pedido (o detalhe da execução mostra título e descrição do que espera); o
        // prazo é o do nó (formTimeoutMinutes) ou, vazio, o global — limpo para não herdar o de um portão anterior.
        context.set(ExecutionKeys.APPROVAL_KIND, ExecutionKeys.APPROVAL_KIND_FORM);
        setOrClear(context, ExecutionKeys.APPROVAL_TITLE, form.getTitle());
        setOrClear(context, ExecutionKeys.APPROVAL_DESCRIPTION, form.getDescription());
        setOrClear(context, ExecutionKeys.APPROVAL_TIMEOUT, timeout != null ? timeout.toString() : null);
        Map<String, Object> proposal = new LinkedHashMap<>();
        proposal.put("conversationId", conversationId);
        proposal.put("formId", form.getId());
        proposal.put("fields", form.getFields().stream().map(FormData.FormField::getName).toList());

        String requestId;
        try {
            requestId = engine.requestApproval(flowId, id, proposal);
        } catch (RuntimeException e) {
            // A conversa não pode ficar esperando um formulário cujo envio não teria o que continuar.
            String reason = "A execução " + flowId + " não pôde esperar o formulário (" + messageOf(e) + ")";
            try {
                forms.withdraw(conversationId, reason);
            } catch (RuntimeException withdrawFailed) {
                log.warn("Falha ao retirar o formulário da conversa {}: {}", conversationId,
                        withdrawFailed.getMessage());
            }
            log.error("Falha ao suspender o fluxo {} no formulário {}", flowId, id, e);
            return failed(reason, start);
        }

        try {
            forms.announce(tenantId, conversationId);
        } catch (RuntimeException e) {
            // A conversa já espera (o GET dela devolve o formulário): só o aviso ao chat aberto se perdeu.
            log.warn("Formulário do fluxo {} não publicado no chat da conversa {}: {}", flowId, conversationId,
                    e.getMessage());
        }
        log.info("Fluxo {} suspenso no formulário {} da conversa {} (requestId={})",
                flowId, id, conversationId, requestId);
        return CompletableFuture.completedFuture(SimpleStepResult.suspended(id,
                Map.of("requestId", requestId, "conversationId", conversationId), elapsedMs(start)));
    }

    /** O envio deste formulário: os campos dele, como saída do passo e entrada do seguinte. */
    private StepResult resumed(ExecutionContext context, long start) {
        Object payload = context.get(ExecutionKeys.APPROVAL_PAYLOAD).orElse(null);
        Map<?, ?> sent = payload instanceof Map<?, ?> m ? m : Map.of();
        Map<String, Object> data = new LinkedHashMap<>();
        for (Map<String, Object> field : fields()) {
            String name = text(field.get("name"));
            if (name != null && sent.containsKey(name) && sent.get(name) != null) {
                data.put(name, sent.get(name));
            }
        }
        // O envio pelo chat já confere os obrigatórios (ConversationResumeService); conferido de novo porque é este
        // passo que entrega os dados ao fluxo, venha a decisão por onde vier.
        List<String> missing = formData().missingRequired(data);
        if (!missing.isEmpty()) {
            return SimpleStepResult.failed(id, "O formulário do nó " + name() + " foi retomado sem os campos "
                    + "obrigatórios: " + String.join(", ", missing), elapsedMs(start));
        }
        log.info("Step {} retomado com o formulário enviado ({} campo(s))", id, data.size());
        context.set(id, data);
        context.set(ComponentStep.INPUT_KEY, data);
        return SimpleStepResult.ok(id, data, elapsedMs(start));
    }

    /** O formulário do nó, no formato que a conversa e o chat já usam. */
    FormData formData() {
        FormData.Builder builder = FormData.builder()
                .id("form-" + id)
                .title(firstNonBlank(text(config.get("formTitle")), label, "Formulário"))
                .description(text(config.get("formDescription")))
                // Vazio, o chat usa o rótulo traduzido do botão; o padrão do FormData ("Submit") ficaria em inglês.
                .submitLabel(firstNonBlank(text(config.get("formSubmitLabel")), "", ""));
        for (Map<String, Object> field : fields()) {
            builder.addField(toField(field));
        }
        return builder.build();
    }

    private static FormData.FormField toField(Map<String, Object> field) {
        String name = text(field.get("name"));
        String label = firstNonBlank(text(field.get("label")), name, name);
        String type = typeOf(field);
        FormData.FormField.Builder b = switch (type) {
            case "number" -> FormData.FormField.number(name, label);
            case "email" -> FormData.FormField.email(name, label);
            case "textarea" -> FormData.FormField.textarea(name, label);
            case "checkbox" -> FormData.FormField.checkbox(name, label);
            case "date" -> FormData.FormField.date(name, label);
            case "select" -> FormData.FormField.select(name, label, List.of()).options(optionsOf(field));
            default -> FormData.FormField.text(name, label);
        };
        b.required(flag(field.get("required")));
        String placeholder = text(field.get("placeholder"));
        if (placeholder != null) {
            b.placeholder(placeholder);
        }
        return b.build();
    }

    /**
     * O prazo próprio do formulário ({@code formTimeoutMinutes}), ou {@code null} para o global. Só chamado depois de
     * {@link #problems()} vazio: um valor inválido já recusou o fluxo.
     */
    Duration timeoutOf() {
        Double minutes = timeoutMinutes();
        if (minutes == null || !Double.isFinite(minutes) || Math.round(minutes * 60) < 1) {
            return null;
        }
        return Duration.ofSeconds(Math.round(minutes * 60));
    }

    /** Os minutos de {@code formTimeoutMinutes}; {@code null} vazio; {@code NaN} quando não é número. */
    private Double timeoutMinutes() {
        Object raw = config.get(TIMEOUT_KEY);
        if (raw == null || String.valueOf(raw).isBlank()) {
            return null;
        }
        try {
            return raw instanceof Number n ? n.doubleValue() : Double.parseDouble(String.valueOf(raw).trim());
        } catch (NumberFormatException e) {
            return Double.NaN;
        }
    }

    /** O que impede o formulário de existir — o validador recusa o fluxo com isto, nomeando o nó. */
    private List<String> problems() {
        List<String> problems = new ArrayList<>();
        Double minutes = timeoutMinutes();
        if (minutes != null && (minutes.isNaN() || minutes.isInfinite() || minutes <= 0
                || Math.round(minutes * 60) < 1)) {
            problems.add("o prazo do formulário (" + TIMEOUT_KEY + ") precisa ser um número de minutos maior que zero, "
                    + "não '" + config.get(TIMEOUT_KEY) + "' — vazio usa o prazo global");
        }
        List<Map<String, Object>> fields = fields();
        if (fields.isEmpty()) {
            problems.add("o formulário precisa de ao menos um campo (formFields)");
            return problems;
        }
        Set<String> names = new HashSet<>();
        for (int i = 0; i < fields.size(); i++) {
            Map<String, Object> field = fields.get(i);
            String name = text(field.get("name"));
            String where = "o campo " + (i + 1);
            if (name == null) {
                problems.add(where + " não tem nome");
                continue;
            }
            where = "o campo '" + name + "'";
            if (!names.add(name)) {
                problems.add(where + " aparece mais de uma vez");
            }
            String type = typeOf(field);
            if (!FIELD_TYPES.contains(type)) {
                problems.add(where + " tem o tipo '" + type + "', que o formulário não mostra (use "
                        + String.join(", ", FIELD_TYPES.stream().sorted().toList()) + ")");
            } else if ("select".equals(type) && optionsOf(field).isEmpty()) {
                problems.add(where + " é uma seleção sem opções");
            }
        }
        return problems;
    }

    /** {@code formFields} como lista de mapas; um item que não é mapa conta como campo sem nome. */
    private List<Map<String, Object>> fields() {
        Object raw = config.get("formFields");
        if (!(raw instanceof List<?> list)) {
            return List.of();
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object item : list) {
            Map<String, Object> field = new LinkedHashMap<>();
            if (item instanceof Map<?, ?> m) {
                m.forEach((k, v) -> field.put(String.valueOf(k), v));
            }
            out.add(field);
        }
        return out;
    }

    private static String typeOf(Map<String, Object> field) {
        String type = text(field.get("type"));
        return type == null ? "text" : type.toLowerCase(Locale.ROOT);
    }

    /** As opções da seleção: {@code [{value, label}]} ou só os valores. */
    private static List<FormData.FormOption> optionsOf(Map<String, Object> field) {
        List<FormData.FormOption> options = new ArrayList<>();
        if (field.get("options") instanceof List<?> list) {
            for (Object item : list) {
                if (item instanceof Map<?, ?> m) {
                    String value = text(m.get("value"));
                    if (value != null) {
                        options.add(new FormData.FormOption(value, firstNonBlank(text(m.get("label")), value, value)));
                    }
                } else {
                    String value = text(item);
                    if (value != null) {
                        options.add(new FormData.FormOption(value, value));
                    }
                }
            }
        }
        return options;
    }

    private String name() {
        return label != null && !label.isBlank() ? "\"" + label + "\" (" + id + ")" : id;
    }

    private CompletableFuture<StepResult> failed(String message, long start) {
        log.warn("Step {}: {}", id, message);
        return CompletableFuture.completedFuture(SimpleStepResult.failed(id, message, elapsedMs(start)));
    }

    /** Ver {@code HumanApprovalStep.setOrClear}: o mapa de variáveis não aceita null, e "limpo" é "". */
    private static void setOrClear(ExecutionContext context, String key, String value) {
        if (value != null) {
            context.set(key, value);
        } else if (context.get(key).isPresent()) {
            context.set(key, "");
        }
    }

    private static boolean flag(Object value) {
        return value instanceof Boolean b ? b : value != null && "true".equalsIgnoreCase(String.valueOf(value).trim());
    }

    private static String text(Object value) {
        if (value == null) {
            return null;
        }
        String s = String.valueOf(value).trim();
        return s.isEmpty() ? null : s;
    }

    private static String firstNonBlank(String first, String second, String fallback) {
        if (first != null && !first.isBlank()) {
            return first;
        }
        return second != null && !second.isBlank() ? second : fallback;
    }

    private static String messageOf(Throwable t) {
        return t.getMessage() != null ? t.getMessage() : t.toString();
    }

    private static long elapsedMs(long startNanos) {
        return (System.nanoTime() - startNanos) / 1_000_000;
    }
}
