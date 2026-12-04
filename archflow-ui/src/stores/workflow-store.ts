import { create } from 'zustand';
import { workflowApi, executionApi } from '../services/api';
import type { WorkflowSummary, WorkflowDetail, ExecutionSummary } from '../services/api';
import { useTenantStore } from './useTenantStore';
import { isAnnotationStep } from '../components/FlowCanvas/constants';

/**
 * Desfecho de um fetchWorkflow. `status` é o código HTTP da falha (null quando ela não foi HTTP, ex.: rede): o
 * editor distingue "esse fluxo não existe ou não é seu" (404/403, RCHFLW-117) de uma falha comum por ele.
 */
export type WorkflowLoadResult =
    | { ok: true }
    | { ok: false; message: string; status: number | null };

interface WorkflowState {
    workflows: WorkflowSummary[];
    currentWorkflow: WorkflowDetail | null;
    executions: ExecutionSummary[];
    /**
     * Uma gravação (createWorkflow/updateWorkflow) em curso. O "Salvando…" do editor lia `loading`, que qualquer
     * leitura liga — a busca global ou o copiloto relendo a lista faziam o botão piscar e travar (QA8).
     */
    saving: boolean;
    loading: boolean;
    error: string | null;
    /**
     * O estado da lista `workflows`, escrito só pelo fetchWorkflows (RCHFLW-208). `loading`/`error` são do store
     * inteiro — qualquer ação os mexe —, e o copiloto precisa saber se a lista que ele vê é a de verdade antes de
     * afirmar um total: lista vazia por carregamento ou falha não é "0 fluxos".
     */
    workflowsStatus: 'idle' | 'loading' | 'loaded' | 'failed';
    /**
     * O estado da lista `executions`, escrito só pelo fetchExecutions (RCHFLW-266/199): o Início julgava as duas listas
     * pelo `error` do store inteiro, e uma falha só em /executions apagava também os números de fluxos.
     */
    executionsStatus: 'idle' | 'loading' | 'loaded' | 'failed';
    /**
     * A mensagem da falha da lista `executions`, escrita só pelo fetchExecutions — o par do `executionsStatus`. A tela
     * Execuções mostrava o `error` do store inteiro, que a releitura da lista de fluxos zera: o runWorkflow do Copilot,
     * relendo com a lista "failed", trocava o alerta "falha ao carregar execuções" por "Nenhuma execução" (revisão do
     * retrabalho do RCHFLW-307).
     */
    executionsError: string | null;
    /**
     * Quando a lista `workflows` chegou do servidor pela última vez (Date.now()), escrito só pelo fetchWorkflows que
     * deu certo. O chat do Copilot relê a lista de fundo quando abre e quando o usuário começa uma mensagem, se ela
     * não é recente (RCHFLW-307): a lista é o que o modelo recebe no contexto, e só era relida quando uma tela pedia.
     */
    workflowsFetchedAt: number | null;

    /**
     * `force`: pede de novo mesmo com uma leitura em voo — quem acabou de criar um fluxo no servidor precisa da
     * lista de depois do POST, e a leitura em voo pode ser de antes. Só a resposta do pedido mais recente vale.
     *
     * `background`: releitura de uma lista já carregada que não mexe no `loading`/`error` do store inteiro — só a
     * lista (e a idade dela) muda; a falha deixa tudo como estava. É a do chat do Copilot (RCHFLW-307), que acontece
     * em qualquer página: a Execuções e a Fluxos mostram esse `loading`/`error`, e zerar o erro trocava "falha ao
     * carregar execuções" por "nenhuma execução". Sem lista carregada, ou substituindo (`force`) uma leitura comum em
     * voo, é uma leitura comum. E uma leitura comum não se junta a uma de fundo em voo: começa a sua, e quem pediu a
     * de fundo recebe o desfecho dela (revisão do RCHFLW-307) — juntando-se, a tela que montava ou o Ativar da lista
     * ficavam sem o carregando e sem o erro da falha.
     *
     * Devolve se a lista do store é, ao terminar, a desta leitura ou a de uma mais nova que deu certo: `false` quando
     * a leitura falhou ou o tenant mudou no meio. Nunca rejeita. O runWorkflow do Copilot julga por isso antes de
     * dizer que um fluxo não existe (revisão do RCHFLW-307): a falha deixava a lista de antes, e a recusa afirmava
     * "não há fluxo X, mesmo relendo a lista" sem ter relido nada.
     */
    fetchWorkflows: (opts?: { force?: boolean; background?: boolean }) => Promise<boolean>;
    /**
     * Devolve o desfecho deste fetch. Quem precisa saber se o fluxo carregou (o editor) julga por ele, não por
     * `error`: esse campo é do store inteiro, e um fetchWorkflows que falha em paralelo (a busca global e o
     * copiloto listam os fluxos ao montar) o preenche mesmo com este fetch dando certo.
     */
    fetchWorkflow: (id: string) => Promise<WorkflowLoadResult>;
    createWorkflow: (workflow: Partial<WorkflowDetail>) => Promise<WorkflowDetail>;
    /** `expectedUpdatedAt`: a versão lida; o servidor responde 409 se o fluxo mudou desde então (RCHFLW-125). */
    updateWorkflow: (id: string, workflow: Partial<WorkflowDetail>, expectedUpdatedAt?: string) => Promise<void>;
    deleteWorkflow: (id: string) => Promise<void>;
    executeWorkflow: (id: string, input?: Record<string, unknown>) => Promise<string>;
    fetchExecutions: (workflowId?: string, limit?: number) => Promise<void>;
    /**
     * Patches the flow-level LLM defaults on the in-memory currentWorkflow.
     * Does NOT hit the backend — the editor's Save persists currentWorkflow.
     * These defaults are the "flow" tier of the model inheritance chain.
     */
    patchFlowLlmConfig: (patch: Record<string, unknown>) => void;
    /**
     * Renomeia o currentWorkflow só em memória (metadata.name). Como o patchFlowLlmConfig, não chama o
     * backend: o Salvar do editor grava o documento inteiro, e gravar aqui à parte poderia regravar uma
     * cópia velha por cima de um YAML recém-salvo.
     */
    renameCurrent: (name: string) => void;
    clearCurrent: () => void;
    clearError: () => void;
}

// Several always-mounted consumers (layout search, dashboard, copilot
// context) ask for the workflow list on mount — collapse concurrent
// requests into a single GET instead of firing one per consumer.
let workflowsFetchInFlight: Promise<boolean> | null = null;
/** O pedido de lista mais recente: a resposta de um anterior (ex.: de antes de um POST) não sobrescreve a dele. */
let workflowsRequestSeq = 0;
/** Se o pedido em voo (o mais recente) é de fundo: não liga nem desliga o `loading`, não grava o `error`. */
let workflowsFetchQuiet = false;
/** O pedido cuja lista está no store: quem foi substituído e volta depois sabe se a lista já é de depois dele. */
let workflowsLoadedSeq = 0;

// Fluxos e execuções são do tenant da requisição (RCHFLW-73). Cada troca de personificação inicia uma
// "geração"; uma resposta pedida na geração anterior é do tenant anterior e é descartada, em vez de
// repovoar a lista do tenant novo com fluxos que ali respondem 404.
let tenantGeneration = 0;

/**
 * A geração do tenant: muda a cada troca de personificação e a cada logout. Quem espera uma leitura e depois decide
 * pela lista do store (o runWorkflow do Copilot) a guarda antes e confere depois — trocado o tenant no meio, a lista do
 * store é a do outro, e um nome resolvido nela executava o fluxo homônimo de lá (revisão do retrabalho do RCHFLW-307).
 */
export function workflowsTenantGeneration(): number {
    return tenantGeneration;
}

/**
 * Os passos que a lista conta, como o servidor (SpringWorkflowCrudController.toSummary): as anotações do canvas não são
 * passos. O Copilot recebe o stepCount da lista no contexto (RCHFLW-307), e a nota adesiva contada aqui sumia na
 * próxima leitura.
 */
function stepCountOf(doc: WorkflowDetail): number {
    return (doc.steps ?? []).filter((s) => !isAnnotationStep(s as { componentId?: unknown; type?: unknown })).length;
}

/**
 * A lista com a entrada do fluxo seguindo o documento lido: nome e passos (RCHFLW-307). O Salvar YAML grava por outro
 * caminho e recarrega o documento pelo fetchWorkflow; sem isto a lista seguia com o nome e os passos de antes. A mesma
 * lista quando o fluxo não está nela ou nada mudou: uma lista nova refaria o contexto do Copilot a cada fluxo aberto.
 */
function withDocumentSummary(workflows: WorkflowSummary[], id: string, doc: WorkflowDetail): WorkflowSummary[] {
    const listed = workflows.find((w) => w.id === id);
    if (!listed) return workflows;
    const name = doc.metadata?.name ?? listed.name;
    const stepCount = stepCountOf(doc);
    if (listed.name === name && listed.stepCount === stepCount) return workflows;
    return workflows.map((w) => (w.id === id ? { ...w, name, stepCount } : w));
}

export const useWorkflowStore = create<WorkflowState>((set, get) => ({
    workflows: [],
    currentWorkflow: null,
    executions: [],
    saving: false,
    loading: false,
    error: null,
    workflowsStatus: 'idle',
    executionsStatus: 'idle',
    executionsError: null,
    workflowsFetchedAt: null,

    fetchWorkflows: async (opts) => {
        const background = opts?.background === true;
        // Junta-se à leitura em voo, exceto uma comum à de fundo (revisão do RCHFLW-307): a de fundo não grava o
        // `loading` nem o `error` que a tela que pediu esta mostra.
        if (workflowsFetchInFlight && opts?.force !== true && (background || !workflowsFetchQuiet)) {
            return workflowsFetchInFlight;
        }
        const seq = ++workflowsRequestSeq;
        // Uma lista já carregada continua valendo enquanto se relê: é a que a tela mostra (RCHFLW-208).
        const keepLoaded = () => get().workflowsStatus === 'loaded';
        // Substituir uma leitura comum em voo sem desligar o `loading` dela o deixaria ligado para sempre; uma de fundo
        // em voo não ligou nada, e substituí-la continua de fundo (o runWorkflow relê com força sobre a do chat).
        const quiet = background && keepLoaded() && (!workflowsFetchInFlight || workflowsFetchQuiet);
        workflowsFetchQuiet = quiet;
        if (!quiet) set({ loading: true, error: null, workflowsStatus: keepLoaded() ? 'loaded' : 'loading' });
        const generation = tenantGeneration;
        const current = () => generation === tenantGeneration && seq === workflowsRequestSeq;
        const request = (async (): Promise<boolean> => {
            try {
                const workflows = await workflowApi.list();
                if (current()) {
                    workflowsLoadedSeq = seq;
                    set(quiet
                        ? { workflows, workflowsStatus: 'loaded', workflowsFetchedAt: Date.now() }
                        : { workflows, loading: false, workflowsStatus: 'loaded', workflowsFetchedAt: Date.now() });
                    return true;
                }
            } catch (e) {
                if (current()) {
                    if (!quiet) {
                        set({ loading: false, error: e instanceof Error ? e.message : 'Failed to load workflows',
                            workflowsStatus: keepLoaded() ? 'loaded' : 'failed' });
                    }
                    return false;
                }
            } finally {
                // Só limpa o pedido mais recente da própria geração: o de um tenant anterior já foi substituído.
                if (current()) workflowsFetchInFlight = null;
            }
            // Substituído (revisão do RCHFLW-307): a resposta deste não vale, e o desfecho é o de quem o substituiu —
            // a que ainda está no ar, ou a que já chegou. O tenant que mudou no meio não tem a lista deste pedido.
            if (generation !== tenantGeneration) return false;
            // A lista já é de uma leitura mais nova que deu certo: é o contrato (revisão do retrabalho do RCHFLW-307).
            // Seguindo antes a leitura no ar, o desfecho era o de uma terceira, que começou depois e podia falhar — e o
            // runWorkflow dizia "não consegui ler a lista" com a lista relida depois do pedido já no store.
            if (workflowsLoadedSeq > seq) return true;
            if (workflowsFetchInFlight) return workflowsFetchInFlight;
            return false;
        })();
        workflowsFetchInFlight = request;
        return request;
    },

    fetchWorkflow: async (id) => {
        set({ loading: true, error: null });
        try {
            const workflow = await workflowApi.get(id);
            set((state) => ({
                currentWorkflow: workflow,
                loading: false,
                workflows: withDocumentSummary(state.workflows, id, workflow),
            }));
            return { ok: true };
        } catch (e) {
            const message = e instanceof Error ? e.message : 'Failed to load workflow';
            // `status` lido por forma, não por `instanceof ApiError`: é o mesmo campo, e não acopla o store
            // à classe (mocks de services/api nos testes não a exportam).
            const status = (e as { status?: unknown } | null)?.status;
            set({ loading: false, error: message });
            return { ok: false, message, status: typeof status === 'number' ? status : null };
        }
    },

    createWorkflow: async (workflow) => {
        set({ loading: true, saving: true, error: null });
        try {
            const created = await workflowApi.create(workflow);
            set((state) => ({
                workflows: [...state.workflows, {
                    id: created.id,
                    name: created.metadata.name,
                    description: created.metadata.description,
                    version: created.metadata.version,
                    status: 'draft',
                    updatedAt: new Date().toISOString(),
                    stepCount: stepCountOf(created),
                }],
                loading: false,
                saving: false,
            }));
            // Uma leitura em voo pode ser de antes do POST e sobrescreveria a lista sem este fluxo (RCHFLW-208).
            if (get().workflowsStatus === 'loaded') get().fetchWorkflows({ force: true }).catch(() => { /* a lista segue a que já tem o fluxo */ });
            return created;
        } catch (e) {
            set({ loading: false, saving: false, error: e instanceof Error ? e.message : 'Failed to create workflow' });
            throw e;
        }
    },

    updateWorkflow: async (id, workflow, expectedUpdatedAt) => {
        set({ loading: true, saving: true, error: null });
        try {
            const updated = await workflowApi.update(id, workflow, expectedUpdatedAt);
            set((state) => ({
                currentWorkflow: updated,
                // O stepCount também (RCHFLW-307): o fluxo criado vazio, montado e salvo seguia com 0 passos na lista
                // — e no contexto do Copilot — até alguém relê-la.
                workflows: state.workflows.map((w) => (w.id === id ? {
                    ...w,
                    name: updated.metadata.name,
                    stepCount: stepCountOf(updated),
                    updatedAt: new Date().toISOString(),
                } : w)),
                loading: false,
                saving: false,
            }));
        } catch (e) {
            set({ loading: false, saving: false, error: e instanceof Error ? e.message : 'Failed to update workflow' });
            // Rethrow (like createWorkflow) so callers can block dependent
            // actions — the editor must not report "saved" or run a stale
            // version when the PUT failed.
            throw e;
        }
    },

    deleteWorkflow: async (id) => {
        set({ loading: true, error: null });
        try {
            await workflowApi.delete(id);
            set((state) => ({
                workflows: state.workflows.filter((w) => w.id !== id),
                currentWorkflow: state.currentWorkflow?.id === id ? null : state.currentWorkflow,
                loading: false,
            }));
        } catch (e) {
            // Rethrow sem o erro global: quem pediu a exclusão (o diálogo) mostra o motivo ali mesmo — o 409
            // de um fluxo com execução em andamento ou pausada (RCHFLW-122) diz o que fazer antes de excluir.
            set({ loading: false });
            throw e;
        }
    },

    executeWorkflow: async (id, input) => {
        set({ loading: true, error: null });
        try {
            const { executionId } = await workflowApi.execute(id, input);
            set({ loading: false });
            return executionId;
        } catch (e) {
            set({ loading: false, error: e instanceof Error ? e.message : 'Failed to execute workflow' });
            throw e;
        }
    },

    fetchExecutions: async (workflowId, limit) => {
        set({ loading: true, error: null, executionsStatus: 'loading', executionsError: null });
        const generation = tenantGeneration;
        try {
            const executions = await executionApi.list({ workflowId, limit });
            if (generation === tenantGeneration) set({ executions, loading: false, executionsStatus: 'loaded' });
        } catch (e) {
            if (generation === tenantGeneration) {
                const message = e instanceof Error ? e.message : 'Failed to load executions';
                set({ loading: false, error: message, executionsStatus: 'failed', executionsError: message });
            }
        }
    },

    patchFlowLlmConfig: (patch) => {
        set((state) => {
            if (!state.currentWorkflow) return {};
            const cfg = (state.currentWorkflow.configuration ?? {}) as Record<string, unknown>;
            const llmConfig = { ...(cfg.llmConfig as Record<string, unknown> ?? {}), ...patch };
            return {
                currentWorkflow: {
                    ...state.currentWorkflow,
                    configuration: { ...cfg, llmConfig },
                },
            };
        });
    },

    renameCurrent: (name) => {
        set((state) => {
            if (!state.currentWorkflow) return {};
            return {
                currentWorkflow: {
                    ...state.currentWorkflow,
                    metadata: { ...state.currentWorkflow.metadata, name },
                },
            };
        });
    },

    clearCurrent: () => set({ currentWorkflow: null }),
    clearError: () => set({ error: null }),
}));

/**
 * Ao entrar num tenant (personificação) ou sair dele, o que está em memória é do tenant anterior: a
 * lista, o fluxo aberto e as execuções. Limpa tudo e recarrega a lista — a busca do layout e o
 * copiloto a leem sem remontar, e mostrariam os fluxos do outro tenant até um F5.
 */
/**
 * Ao sair (logout), a lista, o fluxo aberto e as execuções são de quem saiu. O logout não recarrega a página: sem
 * isto, quem entrasse na mesma aba via a lista do usuário anterior — e o copiloto a tratava como carregada
 * (RCHFLW-208). Como na troca de tenant, mas sem recarregar: não há sessão para pedir a lista.
 */
export function onSessionEnded(): void {
    tenantGeneration += 1;
    workflowsFetchInFlight = null;
    workflowsFetchQuiet = false;
    useWorkflowStore.setState({
        workflows: [], currentWorkflow: null, executions: [], loading: false, error: null, workflowsStatus: 'idle', executionsStatus: 'idle',
        executionsError: null, workflowsFetchedAt: null,
    });
}

export function onTenantChanged(): void {
    tenantGeneration += 1;
    workflowsFetchInFlight = null;
    workflowsFetchQuiet = false;
    useWorkflowStore.setState({
        workflows: [], currentWorkflow: null, executions: [], loading: false, error: null, workflowsStatus: 'idle', executionsStatus: 'idle',
        executionsError: null, workflowsFetchedAt: null,
    });
    useWorkflowStore.getState().fetchWorkflows().catch(() => { /* a página que precisar mostra o erro */ });
}

let impersonatedTenant = useTenantStore.getState().impersonating?.id ?? null;
useTenantStore.subscribe((state) => {
    const tenant = state.impersonating?.id ?? null;
    if (tenant === impersonatedTenant) return;
    impersonatedTenant = tenant;
    onTenantChanged();
});
