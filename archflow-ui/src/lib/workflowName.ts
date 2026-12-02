/**
 * Teto do nome de um fluxo — o mesmo do servidor (SpringWorkflowCrudController.NAME_MAX_LENGTH, QA8): sem ele um
 * título de 5.000 caracteres era aceito e ocupava a lista e o cabeçalho.
 */
export const WORKFLOW_NAME_MAX_LENGTH = 200
