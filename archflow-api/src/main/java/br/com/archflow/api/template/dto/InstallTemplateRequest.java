package br.com.archflow.api.template.dto;

import java.util.Map;

/**
 * Request DTO for installing a workflow template as a new workflow.
 *
 * @param description a descrição do fluxo criado, no idioma de quem instala — a tela manda o resumo do modelo
 *                    traduzido, como já manda o nome. Opcional: sem ela vale a do template, em inglês ("Customer
 *                    Support workflow created from template"), que a lista em português mostrava assim (RCHFLW-300)
 */
public record InstallTemplateRequest(
        String name,
        Map<String, Object> parameters,
        String description
) {
    /** Sem descrição: a do template. */
    public InstallTemplateRequest(String name, Map<String, Object> parameters) {
        this(name, parameters, null);
    }
}
