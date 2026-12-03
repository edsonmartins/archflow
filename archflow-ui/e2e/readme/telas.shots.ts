import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    adminUser, authHandlers, fulfillJson, installApiRouter, installSession, superadminUser,
    type ApiHandler, type MockUser,
} from '../support/api';
import { installSilentEventSource } from '../support/browser';
import { editorGovernanceProfiles, editorPatterns, editorPersonas } from '../support/editor';

/**
 * Telas do README, capturadas da UI real com a API mockada (`npm run screenshots:readme`).
 *
 * Não é teste: não roda na suíte e2e (o nome não casa com *.spec.ts e a config própria é
 * playwright.readme.config.ts). O fluxo mostrado é o template `support-triage` de public/templates, lido do
 * arquivo e convertido como o clone da galeria converte — a tela e o template não têm como divergir.
 * Relógio congelado, fuso UTC e UI em inglês: rodar duas vezes dá os mesmos PNGs.
 */

const OUT_DIR = resolve(process.cwd(), '../docs/images/telas');
const NOW = new Date('2026-11-28T15:42:00Z');
const WORKFLOW_ID = 'wf-support-triage';
const EXECUTION_ID = 'exec-7f3a2c91';
const CONVERSATION_ID = 'conv-5c1e88';

// ── O fluxo: o template da galeria no formato do documento (arestas dentro de cada passo) ─────────────────

type TemplateStep = {
    id: string; type: string; componentId: string; label: string;
    position: { x: number; y: number }; config: Record<string, unknown>;
};
type TemplateConnection = { sourceId: string; targetId: string; isErrorPath: boolean; branch?: string };

const template = JSON.parse(
    readFileSync(resolve(process.cwd(), 'public/templates/support-triage.json'), 'utf-8'),
) as { name: string; summary: string; steps: TemplateStep[]; connections: TemplateConnection[] };

function workflowDocument() {
    return {
        id: WORKFLOW_ID,
        metadata: {
            name: template.name,
            description: template.summary,
            version: '1.3.0',
            category: 'customer_support',
            tags: ['triage', 'decision', 'rag'],
        },
        steps: template.steps.map((s) => ({
            id: s.id,
            type: s.type,
            componentId: s.componentId,
            label: s.label,
            position: s.position,
            // A cópia do usuário já tem a base escolhida (no template ela fica em aberto).
            configuration: s.id === 's3' ? { ...s.config, knowledgeBaseId: 'kb-help-center' } : { ...s.config },
            connections: template.connections
                .filter((c) => c.sourceId === s.id)
                .map((c) => ({ sourceId: c.sourceId, targetId: c.targetId, isErrorPath: c.isErrorPath,
                    ...(c.branch ? { branch: c.branch } : {}) })),
        })),
        configuration: { variables: { company_name: 'Acme' }, templateId: 'support-triage' },
        updatedAt: '2026-11-28T14:05:12Z',
    };
}

// ── Dados ─────────────────────────────────────────────────────────────────────────────────────────────────

const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

const providers = [
    {
        id: 'openrouter', displayName: 'OpenRouter', requiresApiKey: true, supportsStreaming: true, group: 'Cloud',
        models: [
            { id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5', contextWindow: 200000, maxTemperature: 1.0 },
            { id: 'openai/gpt-4.1-mini', name: 'GPT-4.1 mini', contextWindow: 1000000, maxTemperature: 2.0 },
        ],
    },
    {
        id: 'anthropic', displayName: 'Anthropic', requiresApiKey: true, supportsStreaming: true, group: 'Cloud',
        models: [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', contextWindow: 200000, maxTemperature: 1.0 }],
    },
];

const workflows = [
    { id: WORKFLOW_ID, name: template.name, description: template.summary, version: '1.3.0', status: 'active',
      publishedVersion: 4, updatedAt: minutesAgo(97), stepCount: 7 },
    { id: 'wf-invoice-extract', name: 'Invoice data extraction',
      description: 'Reads PDF invoices, extracts line items and posts them to the ERP.', version: '2.1.0',
      status: 'active', publishedVersion: 7, updatedAt: minutesAgo(60 * 26), stepCount: 5 },
    { id: 'wf-lead-qualify', name: 'Lead qualification',
      description: 'Scores inbound leads with a decision node and books a call for the hot ones.', version: '1.0.2',
      status: 'active', publishedVersion: 2, updatedAt: minutesAgo(60 * 50), stepCount: 6 },
    { id: 'wf-docs-qa', name: 'Product docs Q&A',
      description: 'Answers developer questions from the API reference with citations.', version: '1.4.0',
      status: 'active', publishedVersion: 5, updatedAt: minutesAgo(60 * 75), stepCount: 3 },
    { id: 'wf-pr-review', name: 'Pull request reviewer',
      description: 'Lints the diff, runs a security scan and drafts a review comment.', version: '0.9.0',
      status: 'draft', publishedVersion: null, updatedAt: minutesAgo(60 * 5), stepCount: 6 },
    { id: 'wf-weekly-digest', name: 'Weekly churn digest',
      description: 'Summarises churn signals from the CRM every Monday and emails the team.', version: '1.1.0',
      status: 'archived', publishedVersion: 3, updatedAt: minutesAgo(60 * 24 * 19), stepCount: 4 },
];

// ── Infra da captura ──────────────────────────────────────────────────────────────────────────────────────

const unhandled: string[] = [];

async function prepare(
    page: Page, user: MockUser, handlers: ApiHandler[], options: { navCollapsed?: boolean; palette?: boolean } = {},
) {
    await installSession(page, { roles: user.roles, role: user.roles[0] });
    await page.addInitScript(({ navCollapsed, palette }) => {
        localStorage.setItem('archflow-color-scheme', '"light"');
        localStorage.setItem('archflow-nav-collapsed', String(navCollapsed));
        localStorage.setItem('archflow-editor-palette-visible', String(palette));
        localStorage.setItem('archflow-editor-properties-visible', 'true');
        // Sem animação nem cursor piscando: a foto sai igual em toda execução.
        const style = () => {
            const el = document.createElement('style');
            el.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;'
                + 'caret-color:transparent!important}'
                // Fora da foto: o lançador flutuante do Copilot (cobre o canto do painel), o botão do resumo
                // acessível do canvas (fica sob a seta do painel e sai cortado) e o minimapa (quase vazio em 7 nós).
                + '.copilotKitButton,.af-canvas-outline-toggle,.react-flow__minimap{display:none!important}';
            document.head.appendChild(el);
        };
        if (document.head) style(); else document.addEventListener('DOMContentLoaded', style);
    }, { navCollapsed: options.navCollapsed ?? false, palette: options.palette ?? true });
    await page.clock.setFixedTime(NOW);
    await installApiRouter(page, [
        ...authHandlers(user, { loginShape: 'token', workflows }),
        ...handlers,
        async ({ path, method, route }) => {
            unhandled.push(`${method} ${path}`);
            await fulfillJson(route, { message: `not mocked: ${method} ${path}` }, 404);
            return true;
        },
    ]);
}

function get(path: string | RegExp, body: unknown): ApiHandler {
    return async ({ path: p, method, route }) => {
        if (method !== 'GET') return false;
        if (typeof path === 'string' ? p !== path : !path.test(p)) return false;
        await fulfillJson(route, typeof body === 'function' ? (body as () => unknown)() : body);
        return true;
    };
}

async function shot(page: Page, name: string, height?: number) {
    mkdirSync(OUT_DIR, { recursive: true });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    await page.screenshot({
        path: resolve(OUT_DIR, `${name}.png`),
        // Recorte opcional quando a tela termina antes do fim da janela (sem uma faixa vazia na foto).
        ...(height ? { clip: { x: 0, y: 0, width: 1440, height } } : {}),
    });
}

test.afterAll(() => {
    if (unhandled.length > 0) console.log(`[readme] not mocked:\n  ${[...new Set(unhandled)].join('\n  ')}`);
});

// ── Telas ─────────────────────────────────────────────────────────────────────────────────────────────────

test('editor', async ({ page }) => {
    await prepare(page, adminUser, [
        get(`/workflows/${WORKFLOW_ID}`, workflowDocument),
        get('/workflow/providers', providers),
        get('/workflow/agent-patterns', editorPatterns),
        get('/workflow/personas', editorPersonas),
        get('/workflow/governance-profiles', editorGovernanceProfiles),
        get('/workflow/mcp-servers', []),
        get(/^\/catalog\/[a-z-]+$/, []),
        get('/knowledge-bases', [
            { id: 'kb-help-center', tenantId: 'acme', workspaceId: null, name: 'Help center', createdAt: minutesAgo(9000) },
        ]),
    ], { navCollapsed: true, palette: false });

    await page.goto(`/editor/${WORKFLOW_ID}`);
    await expect(page.locator('.react-flow__node')).toHaveCount(7);
    await page.locator('.react-flow__node').filter({ hasText: 'Triage' }).first().click();
    await page.locator('.react-flow__controls-fitview').click();
    await shot(page, 'editor');
});

// ── Execuções ─────────────────────────────────────────────────────────────────────────────────────────────

const at = (iso: string, plusMs: number) => new Date(new Date(iso).getTime() + plusMs).toISOString();
const RUN_START = '2026-11-28T15:31:04.120Z';

/** Uma execução do ramo AUTO: triagem confiante, busca no help center e resposta; o ramo humano não roda. */
function executionDetail() {
    const step = (stepId: string, type: string, index: number, startMs: number, durationMs: number, output: unknown) => ({
        stepId, type, stepIndex: index, stepCount: 7, status: 'COMPLETED',
        startedAt: at(RUN_START, startMs), finishedAt: at(RUN_START, startMs + durationMs), durationMs,
        output: typeof output === 'string' ? output : JSON.stringify(output),
    });
    return {
        id: EXECUTION_ID,
        workflowId: WORKFLOW_ID,
        workflowName: template.name,
        status: 'COMPLETED',
        startedAt: RUN_START,
        completedAt: at(RUN_START, 6_840),
        duration: 6_840,
        error: null,
        traceId: 'trace-9d41c07e5b2a',
        workflowDraft: false,
        workflowVersionId: 'ver-4',
        workflowVersionNumber: 4,
        steps: [
            step('s1', 'INPUT', 0, 0, 3, {
                message: 'Hi! I ordered a standing desk last Tuesday (#A-10482). When will it arrive?',
                channel: 'web',
            }),
            step('s2', 'CUSTOM', 1, 3, 1_412, {
                route: 'AUTO',
                confidence: 0.87,
                decision: 'order_status',
                answers: {
                    intent: { value: 'order_status', confidence: 0.89, route: 'AUTO' },
                    needs_human: { value: false, confidence: 0.87, route: 'AUTO' },
                },
                model: 'anthropic/claude-sonnet-4.5',
            }),
            step('s3', 'CUSTOM', 2, 1_415, 1_986, {
                answer: 'Orders ship in 2–3 business days; standard delivery takes 3–5 business days after shipping.',
                sources: ['shipping-times.md', 'track-your-order.md'],
            }),
            step('s4', 'CUSTOM', 3, 3_401, 3_431,
                'Thanks for reaching out! Orders ship within 2–3 business days and standard delivery takes 3–5 '
                + 'business days after that, so order #A-10482 should arrive by next Friday. You can follow it '
                + 'anytime from "My orders → Track".'),
            step('s7', 'OUTPUT', 4, 6_832, 8, { reply: 'Thanks for reaching out! Orders ship within 2–3 business days…' }),
        ],
        usage: {
            inputTokens: 3_912,
            outputTokens: 418,
            costCents: 7,
            costReais: 0.0672,
            declaredCostUsd: 0.0121,
            withoutPrice: 0,
            models: ['openrouter/anthropic/claude-sonnet-4.5'],
        },
    };
}

const executionList = [
    { id: EXECUTION_ID, workflowId: WORKFLOW_ID, workflowName: template.name, status: 'COMPLETED',
      startedAt: RUN_START, completedAt: at(RUN_START, 6_840), duration: 6_840, error: null },
    { id: 'exec-51b0e2d4', workflowId: WORKFLOW_ID, workflowName: template.name, status: 'PAUSED',
      startedAt: minutesAgo(18), completedAt: null, duration: null, error: null },
    { id: 'exec-2c9f7a10', workflowId: 'wf-invoice-extract', workflowName: 'Invoice data extraction',
      status: 'COMPLETED', startedAt: minutesAgo(42), completedAt: minutesAgo(41), duration: 21_300, error: null },
    { id: 'exec-0d7c55e2', workflowId: 'wf-docs-qa', workflowName: 'Product docs Q&A', status: 'FAILED',
      startedAt: minutesAgo(30), completedAt: minutesAgo(30), duration: 2_310,
      error: 'Node s2: the knowledge base kb-api-ref is being re-indexed.' },
    { id: 'exec-88e1b3f6', workflowId: 'wf-lead-qualify', workflowName: 'Lead qualification', status: 'COMPLETED',
      startedAt: minutesAgo(65), completedAt: minutesAgo(65), duration: 4_120, error: null },
];

test('workflows', async ({ page }) => {
    await prepare(page, adminUser, [
        get('/executions', executionList),
    ]);
    await page.goto('/workflows');
    await expect(page.getByTestId(`workflow-card-${WORKFLOW_ID}`)).toBeVisible();
    await shot(page, 'workflows');
});

test('execution', async ({ page }) => {
    await prepare(page, adminUser, [
        get(`/executions/${EXECUTION_ID}`, executionDetail),
        get(`/workflows/${WORKFLOW_ID}`, workflowDocument),
    ]);
    await page.goto(`/executions/${EXECUTION_ID}`);
    await expect(page.getByTestId('execution-detail')).toBeVisible();
    await expect(page.getByTestId('execution-step-s2')).toBeVisible();
    // A saída da triagem aberta (rota, confiança por pergunta) e a página rolada até o uso e os passos.
    await page.getByTestId('execution-step-s2').getByText('Triage (s2)').click();
    await expect(page.getByTestId('execution-step-s2')).toHaveAttribute('data-expanded', 'true');
    await page.waitForTimeout(600); // o Collapse do passo termina de abrir antes de medir
    // Rola até o card de uso ficar logo abaixo do cabeçalho fixo: a foto mostra custo e passos, não os cards do topo.
    await page.evaluate(() => {
        const card = document.querySelector('[data-testid="execution-usage"]')?.closest('.mantine-Paper-root');
        const header = document.querySelector('header');
        if (!card) return;
        const top = card.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? 0) - 20;
        window.scrollTo({ top: window.scrollY + top, behavior: 'instant' });
    });
    await shot(page, 'execution');
});

// ── Conversa ligada ao fluxo, com o formulário do nó Form ─────────────────────────────────────────────────

test('conversation', async ({ page }) => {
    const form = template.steps.find((s) => s.id === 's5')!.config as {
        formTitle: string; formDescription: string; formSubmitLabel: string;
        formFields: { name: string; label: string; type: string; required?: boolean;
            options?: { value: string; label: string }[] }[];
    };
    await prepare(page, adminUser, [
        get(`/conversations/${CONVERSATION_ID}`, {
            id: CONVERSATION_ID,
            workflowId: WORKFLOW_ID,
            linkedWorkflowId: WORKFLOW_ID,
            linkedWorkflowName: template.name,
            tenantId: 'acme',
            userId: 'customer-3381',
            channel: 'WEB',
            status: 'SUSPENDED',
            title: 'Cracked desk top',
            resumeToken: 'resume-5c1e88',
            executionId: 'exec-51b0e2d4',
            createdAt: minutesAgo(19),
            updatedAt: minutesAgo(18),
            messageCount: 2,
            formData: {
                id: 'form-s5',
                title: form.formTitle,
                description: form.formDescription,
                submitLabel: form.formSubmitLabel,
                fields: form.formFields.map((f) => ({
                    id: f.name, label: f.label, type: f.type.toUpperCase(), required: f.required,
                    options: f.options,
                })),
            },
        }),
        get(`/conversations/${CONVERSATION_ID}/messages`, [
            { id: 'm1', role: 'user', timestamp: minutesAgo(19),
              content: 'My desk arrived cracked. Can I get a new one?' },
            { id: 'm2', role: 'assistant', timestamp: minutesAgo(18),
              content: "Sorry about that! I just need a few details first." },
        ]),
    ]);
    await installSilentEventSource(page);
    // O transcript ouve o canal por fetch + ReadableStream; um corpo vazio do mock fecharia o stream e a tela
    // mostraria "Reconnecting". Aqui o canal abre e fica aberto, sem eventos.
    await page.addInitScript(() => {
        const original = window.fetch.bind(window);
        window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            if (url.includes('/api/stream/')) {
                return Promise.resolve(new Response(new ReadableStream({ start() {} }),
                    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
            }
            return original(input, init);
        };
    });
    await page.goto(`/conversations/${CONVERSATION_ID}`);
    const main = page.getByRole('main');
    await expect(main.getByText(form.formTitle, { exact: true })).toBeVisible({ timeout: 20_000 });
    await main.getByLabel('Order number').fill('A-10482');
    await main.getByLabel('Email used on the order').fill('dana.reyes@example.com');
    await main.getByLabel('What happened?').click();
    await page.getByRole('option', { name: 'Damaged item' }).click();
    await main.getByLabel('Email used on the order').blur();
    // Escolher a opção rola a página até o campo; a foto é do topo, com o transcript rolado até o formulário.
    await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.querySelector('main')?.scrollTo(0, 0);
    });
    // O transcript rola sozinho (suave) quando chega conteúdo; espera assentar e fixa no fim, sem animação.
    await page.waitForTimeout(800);
    await page.evaluate(() => {
        for (const el of document.querySelectorAll<HTMLElement>('[role="log"], [role="log"] *')) {
            if (el.scrollHeight > el.clientHeight + 1) {
                el.style.scrollBehavior = 'auto';
                el.scrollTop = el.scrollHeight;
            }
        }
    });
    await shot(page, 'conversation');
});

// ── Observabilidade ───────────────────────────────────────────────────────────────────────────────────────

test('observability', async ({ page }) => {
    await prepare(page, superadminUser, [
        get('/admin/observability/overview', {
            totalExecutionsToday: 1284,
            successRate: 0.972,
            avgLatencyMs: 2140,
            p95LatencyMs: 6870,
            errorRate: 0.028,
            activeStreams: 7,
            totalAuditEventsToday: 3416,
            topPersonas: [
                { personaId: 'support-triage', executionCount: 812, successRate: 0.981 },
                { personaId: 'invoice-extract', executionCount: 263, successRate: 0.958 },
                { personaId: 'lead-qualify', executionCount: 141, successRate: 0.965 },
                { personaId: 'docs-qa', executionCount: 68, successRate: 0.941 },
            ],
            latencySparkline: [1820, 1960, 2210, 2050, 1890, 2340, 2610, 2280, 2120, 1980, 2190, 2140],
        }),
        get('/executions', executionList),
    ]);
    await page.goto('/admin/observability');
    await expect(page.getByText('Executions today')).toBeVisible();
    await shot(page, 'observability', 680);
});
