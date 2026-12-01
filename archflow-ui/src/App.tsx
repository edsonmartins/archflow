import './App.css';
import '@mantine/core/styles.css';
import '@mantine/charts/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/spotlight/styles.css';
import '@xyflow/react/dist/style.css';
import { MantineProvider } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import { useLocalStorage } from '@mantine/hooks';
import { Notifications } from '@mantine/notifications';
import { NOTIFICATION_MAX_HEIGHT } from './lib/longNotification';
import { createBrowserRouter, RouterProvider, Routes, Route, Navigate } from 'react-router-dom';
import RouteErrorPage from './pages/RouteErrorPage';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { theme } from './theme';
import AppLayout from './components/layout/AppLayout';
import ProtectedRoute from './components/ProtectedRoute';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import WorkflowListPage from './pages/WorkflowListPage';
import { WorkflowEditor as WorkflowEditorPage } from './pages/WorkflowEditorPage';
import ExecutionHistoryPage from './pages/ExecutionHistoryPage';
import ConversationsListPage from './pages/ConversationsListPage';
import ConversationPage from './pages/ConversationPage';
import ApprovalQueuePage from './pages/ApprovalQueuePage';
import ApprovalDetailPage from './pages/ApprovalDetailPage';
import ExecutionDetailPage from './pages/ExecutionDetailPage';
import NotFoundPage from './pages/NotFoundPage';
import ScopedApiKeysPage from './pages/admin/tenant/ScopedApiKeysPage';
import McpServersPage from './pages/McpServersPage';
import McpServerDetailPage from './pages/McpServerDetailPage';
import LinktorConfigPage from './pages/LinktorConfigPage';
import LinktorInboxPage from './pages/LinktorInboxPage';
import LinktorConversationPage from './pages/LinktorConversationPage';
import ObservabilityLayout from './pages/admin/observability/ObservabilityLayout';
import ObservabilityOverview from './pages/admin/observability/ObservabilityOverview';
import RunningFlowsPage from './pages/admin/observability/RunningFlowsPage';
import TracesPage from './pages/admin/observability/TracesPage';
import TraceDetailPage from './pages/admin/observability/TraceDetailPage';
import MetricsPage from './pages/admin/observability/MetricsPage';
import AuditLogPage from './pages/admin/observability/AuditLogPage';
import LiveEventsPage from './pages/admin/observability/LiveEventsPage';

// Telas secundárias — lazy loaded (templates, playgrounds e
// configurações não precisam entrar no bundle inicial do app)
const TemplatesPage           = lazy(() => import('./pages/TemplatesPage'));
const TemplateDetailPage      = lazy(() => import('./pages/TemplateDetailPage'));
const VoicePlaygroundPage     = lazy(() => import('./pages/VoicePlaygroundPage'));
const SkillsPage              = lazy(() => import('./pages/SkillsPage'));
const ScheduledTriggersPage   = lazy(() => import('./pages/ScheduledTriggersPage'));
const AgentPlaygroundPage     = lazy(() => import('./pages/AgentPlaygroundPage'));
const DynamicWorkflowPage     = lazy(() => import('./pages/DynamicWorkflowPage'));
const AgUiRunnerPage          = lazy(() => import('./pages/AgUiRunnerPage'));
const CopilotAssistantPage    = lazy(() => import('./pages/CopilotAssistantPage'));
const KnowledgeBasesPage      = lazy(() => import('./pages/KnowledgeBasesPage'));

// Admin pages — lazy loaded
const AdminLayout       = lazy(() => import('./components/admin/AdminLayout'));
const TenantList        = lazy(() => import('./pages/admin/superadmin/TenantList'));
const TenantNew         = lazy(() => import('./pages/admin/superadmin/TenantNew'));
const TenantDetail      = lazy(() => import('./pages/admin/superadmin/TenantDetail'));
const GlobalConfig      = lazy(() => import('./pages/admin/superadmin/GlobalConfig'));
const UsageBilling      = lazy(() => import('./pages/admin/superadmin/UsageBilling'));
const WorkspaceOverview = lazy(() => import('./pages/admin/tenant/WorkspaceOverview'));
const UserManagement    = lazy(() => import('./pages/admin/tenant/UserManagement'));
const AcceptInvitePage  = lazy(() => import('./pages/AcceptInvitePage'));

// Observability pages — lazy loaded
export function useColorScheme() {
    return useLocalStorage<'light' | 'dark'>({
        key: 'archflow-color-scheme',
        defaultValue: 'light',
    });
}

function App() {
    const [colorScheme] = useColorScheme();

    return (
        <MantineProvider theme={theme} forceColorScheme={colorScheme}>
            <ModalsProvider>
            <Notifications position="top-right" notificationMaxHeight={NOTIFICATION_MAX_HEIGHT} />
            <RouterProvider router={router} />
            </ModalsProvider>
        </MantineProvider>
    );
}

/**
 * Router de dados (createBrowserRouter) com as rotas de sempre por baixo: o editor bloqueia a saída com
 * alterações não salvas pelo useBlocker (RCHFLW-124), que só existe num router de dados — com o BrowserRouter
 * a navegação do menu descartava a edição sem aviso. A rota única '*' mantém a árvore de Routes como estava.
 */
const router = createBrowserRouter([{ path: '*', element: <AppRoutes />, errorElement: <RouteErrorPage /> }]);

/** Enquanto a página preguiçosa carrega: o "Loading..." fixo aparecia em inglês com a interface em português (QA8). */
function RouteLoading() {
    const { t } = useTranslation();
    return <div style={{ padding: 40, textAlign: 'center' }}>{t('common.loading')}</div>;
}

/** A árvore de rotas do app; exportada para os testes montarem as rotas reais num router de memória. */
export function AppRoutes() {
    return (
                <Suspense fallback={<RouteLoading />}>
                    <Routes>
                        <Route path="/login" element={<LoginPage />} />
                        {/* Aceite de convite (RCHFLW-85): público, quem aceita ainda não tem login. */}
                        <Route path="/accept-invite" element={<AcceptInvitePage />} />

                        {/* Main app routes */}
                        <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
                            <Route path="/" element={<DashboardPage />} />
                            <Route path="/workflows" element={<WorkflowListPage />} />
                            <Route path="/editor" element={<WorkflowEditorPage />} />
                            <Route path="/editor/:id" element={<WorkflowEditorPage />} />
                            <Route path="/executions" element={<ExecutionHistoryPage />} />
                            <Route path="/conversations" element={<ConversationsListPage />} />
                            <Route path="/conversations/:id" element={<ConversationPage />} />
                            <Route path="/templates" element={<TemplatesPage />} />
                            <Route path="/templates/:id" element={<TemplateDetailPage />} />
                            <Route path="/knowledge" element={<KnowledgeBasesPage />} />
                            <Route path="/playground/voice" element={<VoicePlaygroundPage />} />
                            <Route path="/approvals" element={<ApprovalQueuePage />} />
                            <Route path="/approvals/:id" element={<ApprovalDetailPage />} />
                            {/* Marketplace (/marketplace) desativado — decisão 0.2 do plano de
                                homologação: "instalar" só registra o manifest em memória, sem
                                carregar código de plugin. Religar quando o backend instalar
                                plugins de verdade (páginas mantidas em src/pages/Marketplace*). */}
                            <Route path="/executions/:id" element={<ExecutionDetailPage />} />
                            <Route path="/playground/agent" element={<AgentPlaygroundPage />} />
                            <Route path="/playground/orchestration" element={<DynamicWorkflowPage />} />
                            <Route path="/playground/ag-ui" element={<AgUiRunnerPage />} />
                            <Route path="/playground/copilot" element={<CopilotAssistantPage />} />
                            {/* Qualquer outro endereço: "não encontrado" com o menu, não uma página em branco
                                (RCHFLW-188). Fica no grupo protegido — sem sessão, o login vem antes. */}
                            <Route path="*" element={<NotFoundPage />} />
                        </Route>

                        {/* Admin routes */}
                        <Route path="/admin" element={<ProtectedRoute requiredRole="tenant_admin"><AdminLayout /></ProtectedRoute>}>
                            <Route index element={<Navigate to="workspace" replace />} />

                            {/* Superadmin */}
                            <Route path="tenants" element={<ProtectedRoute requiredRole="superadmin"><TenantList /></ProtectedRoute>} />
                            <Route path="tenants/new" element={<ProtectedRoute requiredRole="superadmin"><TenantNew /></ProtectedRoute>} />
                            <Route path="tenants/:id" element={<ProtectedRoute requiredRole="superadmin"><TenantDetail /></ProtectedRoute>} />
                            <Route path="global" element={<ProtectedRoute requiredRole="superadmin"><GlobalConfig /></ProtectedRoute>} />
                            <Route path="billing" element={<ProtectedRoute requiredRole="superadmin"><UsageBilling /></ProtectedRoute>} />

                            {/* Tenant admin */}
                            <Route path="workspace" element={<WorkspaceOverview />} />
                            <Route path="workspace/users" element={<UserManagement />} />
                            {/* As chaves do workspace são as do ApiKeyService (RCHFLW-85): a tela antiga
                                guardava chaves em memória que nunca autenticavam. O endereço antigo leva à atual. */}
                            <Route path="workspace/keys" element={<Navigate to="/admin/workspace/api-keys" replace />} />
                            <Route path="workspace/api-keys" element={<ScopedApiKeysPage />} />
                            <Route path="skills" element={<SkillsPage />} />
                            <Route path="mcp" element={<McpServersPage />} />
                            <Route path="mcp/:name" element={<McpServerDetailPage />} />
                            {/* Brain Sentry (/admin/brainsentry) desativado — decisão 0.2 do
                                plano de homologação: a UI gravava config que nenhum código do
                                backend consome (módulo brainsentry fora do classpath). Religar
                                quando o backend integrar o módulo (página mantida em
                                src/pages/BrainSentryConfigPage.tsx). */}
                            <Route path="linktor" element={<LinktorConfigPage />} />
                            <Route path="linktor/inbox" element={<LinktorInboxPage />} />
                            <Route path="linktor/inbox/:id" element={<LinktorConversationPage />} />
                            <Route path="triggers" element={<ScheduledTriggersPage />} />

                            {/* Observability */}
                            <Route path="observability" element={<ObservabilityLayout />}>
                                <Route index element={<ObservabilityOverview />} />
                                <Route path="running" element={<RunningFlowsPage />} />
                                <Route path="traces" element={<TracesPage />} />
                                <Route path="traces/:id" element={<TraceDetailPage />} />
                                <Route path="metrics" element={<MetricsPage />} />
                                <Route path="audit" element={<AuditLogPage />} />
                                <Route path="live" element={<LiveEventsPage />} />
                            </Route>
                            <Route path="*" element={<NotFoundPage homePath="/admin" />} />
                        </Route>
                    </Routes>
                </Suspense>
    );
}

export default App;
