package br.com.archflow.api.workflow.dto;

/**
 * Descriptor of a registered MCP server exposed to the workflow editor
 * so users can pick from known servers instead of typing raw commands.
 *
 * @param name       unique server name
 * @param transport  {@code stdio}, {@code sse} ou {@code http} — os de {@code archflow.mcp.servers.<ref>}, que só
 *                   levam o nome: endereço e token ficam no servidor (RCHFLW-267)
 * @param command    sempre null na lista do editor ({@code GET /api/workflow/mcp-servers}), que responde a qualquer
 *                   autenticado: o comando MCP é configuração de administração (RCHFLW-233)
 * @param url        sempre null na lista do editor, pelo mesmo motivo (RCHFLW-233)
 * @param toolCount  number of tools currently exposed by the server
 */
public record McpServerDto(
        String name,
        String transport,
        String command,
        String url,
        int toolCount
) {}
