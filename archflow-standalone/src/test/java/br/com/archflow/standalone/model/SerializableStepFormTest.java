package br.com.archflow.standalone.model;

import br.com.archflow.model.flow.StepType;
import br.com.archflow.standalone.YamlFlowSerializer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * O nó Formulário ({@code type: form}, RCHFLW-253) atravessa o transporte YAML como o designer o grava: o tipo cru
 * continua {@code form} — é por ele que a fábrica do servidor reconhece o nó — e os campos do formulário chegam
 * inteiros. O {@link StepType} derivado é {@code TOOL}, a regra de todo tipo que não é nome de enum.
 */
@DisplayName("nó Formulário no transporte standalone/YAML")
class SerializableStepFormTest {

    private static final String YAML = """
            id: cadastro
            metadata: { name: cadastro, version: 1.0.0 }
            steps:
              - id: dados
                type: form
                componentId: form
                label: Seus dados
                config:
                  formTitle: Seus dados
                  formFields:
                    - { name: email, label: E-mail, type: email, required: true }
                    - { name: plano, type: select, options: [ { value: pro, label: Pro } ] }
            """;

    @Test
    @DisplayName("o tipo cru e os campos sobrevivem à ida e à volta")
    void idaEVolta() throws Exception {
        YamlFlowSerializer yaml = new YamlFlowSerializer();
        SerializableFlow flow = yaml.deserialize(YAML);
        SerializableStep step = (SerializableStep) flow.getSteps().get(0);

        assertThat(step.getTypeAsText()).isEqualTo("form");
        assertThat(step.getType()).isEqualTo(StepType.TOOL);
        assertThat((List<?>) step.getConfiguration().get("formFields")).hasSize(2);

        SerializableStep voltou = (SerializableStep) yaml.deserialize(yaml.serialize(flow)).getSteps().get(0);
        assertThat(voltou.getTypeAsText()).isEqualTo("form");
        assertThat(voltou.getComponentId()).isEqualTo("form");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> campos = (List<Map<String, Object>>) voltou.getConfiguration().get("formFields");
        assertThat(campos).extracting(c -> c.get("name")).containsExactly("email", "plano");
        assertThat(campos.get(0)).containsEntry("required", true).containsEntry("type", "email");
    }
}
