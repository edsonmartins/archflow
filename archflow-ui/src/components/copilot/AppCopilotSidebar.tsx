import { useMemo, type ComponentProps } from 'react';
import {
    CopilotChatAssistantMessage,
    CopilotChatInput,
    CopilotModalHeader,
    CopilotSidebar,
    type CopilotChatInputProps,
    type CopilotChatLabels,
    type CopilotModalHeaderProps,
} from '@copilotkit/react-core/v2';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { usePermissions } from '../../lib/permissions';
import { useWorkflowStore } from '../../stores/workflow-store';

/**
 * Todos os textos visíveis do chat do CopilotKit, vindos do i18n (RCHFLW-82). Sem a prop {@code labels}
 * a biblioteca usa os padrões dela, em inglês ("How can I help you today?", "Type a message...", "Open
 * chat"), no meio de uma interface em português.
 *
 * <p>O tipo de retorno é o {@code CopilotChatLabels} completo, não {@code Partial}: se uma versão nova da
 * biblioteca acrescentar um rótulo, o tsc acusa aqui em vez de o texto novo aparecer em inglês.</p>
 */
function copilotChatLabels(t: TFunction): CopilotChatLabels {
    return {
        chatInputPlaceholder: t('copilot.chat.inputPlaceholder'),
        chatInputToolbarStartTranscribeButtonLabel: t('copilot.chat.startTranscribe'),
        chatInputToolbarCancelTranscribeButtonLabel: t('copilot.chat.cancelTranscribe'),
        chatInputToolbarFinishTranscribeButtonLabel: t('copilot.chat.finishTranscribe'),
        chatInputToolbarAddButtonLabel: t('copilot.chat.addAttachments'),
        chatInputToolbarToolsButtonLabel: t('copilot.chat.tools'),
        assistantMessageToolbarCopyCodeLabel: t('copilot.chat.copyCode'),
        assistantMessageToolbarCopyCodeCopiedLabel: t('copilot.chat.copyCodeCopied'),
        assistantMessageToolbarCopyMessageLabel: t('copilot.chat.copyMessage'),
        assistantMessageToolbarThumbsUpLabel: t('copilot.chat.thumbsUp'),
        assistantMessageToolbarThumbsDownLabel: t('copilot.chat.thumbsDown'),
        assistantMessageToolbarReadAloudLabel: t('copilot.chat.readAloud'),
        assistantMessageToolbarRegenerateLabel: t('copilot.chat.regenerate'),
        userMessageToolbarCopyMessageLabel: t('copilot.chat.copyMessage'),
        userMessageToolbarEditMessageLabel: t('copilot.chat.editMessage'),
        chatDisclaimerText: t('copilot.chat.disclaimer'),
        chatToggleOpenLabel: t('copilot.chat.toggleOpen'),
        chatToggleCloseLabel: t('copilot.chat.toggleClose'),
        modalHeaderTitle: t('copilot.chat.headerTitle'),
        welcomeMessageText: t('copilot.chat.welcome'),
    };
}

/**
 * O cabeçalho da própria biblioteca, com os dois botões que ficam fora de {@code labels}: o X de fechar
 * e o abridor de conversas (só no celular) trazem aria-label fixo em inglês ("Close", "Open threads").
 * Os slots {@code closeButton}/{@code drawerLauncher} aceitam props, e a biblioteca espalha essas props
 * depois do aria-label padrão — então traduzir é só passá-lo, sem trocar componente nenhum.
 *
 * <p>Vai como componente (identidade estável no módulo), não como objeto: o CopilotSidebar remonta a
 * barra inteira quando a prop {@code header} muda de identidade, e um objeto refeito a cada troca de
 * idioma reabriria a barra no estado inicial (fechada), perdendo o que o usuário tinha digitado.</p>
 */
function TranslatedHeaderView(props: CopilotModalHeaderProps) {
    const { t } = useTranslation();
    return (
        <CopilotModalHeader
            {...props}
            closeButton={{ 'aria-label': t('copilot.chat.toggleClose') }}
            drawerLauncher={{ 'aria-label': t('copilot.chat.openThreads') }}
        />
    );
}

// O slot tipa o componente como typeof CopilotModalHeader, com os subcomponentes estáticos; leva os da
// própria biblioteca, como ela mesma faz com a vista da barra (Object.assign no CopilotSidebar).
const TranslatedHeader = Object.assign(TranslatedHeaderView, {
    displayName: 'TranslatedCopilotModalHeader',
    Title: CopilotModalHeader.Title,
    CloseButton: CopilotModalHeader.CloseButton,
    DrawerLauncher: CopilotModalHeader.DrawerLauncher,
});

/**
 * Por quanto tempo a lista de fluxos lida vale no envio de uma mensagem sem ser relida (RCHFLW-307). Um limite e não
 * um GET por mensagem: numa conversa seguida a lista do contexto já é a de segundos atrás, e um fluxo criado nesse
 * intervalo ainda é achado pelo runWorkflow, que relê a lista antes de recusar um nome que não conhece.
 */
const WORKFLOWS_FRESH_MS = 15_000;

/**
 * Relê a lista de fluxos se a leitura que está no contexto do Copilot não é recente (RCHFLW-307). Sem `force`: uma
 * leitura já em voo serve (é de agora), e duas mensagens seguidas esperam a mesma — não dois GETs, nem uma mensagem
 * passando a outra. De fundo (`background`): o chat está em toda página, e a releitura não pode ligar o carregando nem
 * mexer no erro da tela aberta. A falha não segura a mensagem: ela sai com a lista que já havia, que continua "loaded".
 */
async function refreshStaleWorkflows(): Promise<void> {
    const { workflowsFetchedAt, fetchWorkflows } = useWorkflowStore.getState();
    if (workflowsFetchedAt !== null && Date.now() - workflowsFetchedAt < WORKFLOWS_FRESH_MS) return;
    try {
        await fetchWorkflows({ background: true });
    } catch {
        /* a mensagem sai com a lista que já havia */
    }
}

/**
 * A caixa de mensagem do chat, que não envia enquanto a lista de fluxos carrega (RCHFLW-284, QA10 CP-01). O agente lê
 * a lista (e o total) do contexto que o CopilotAppOperator registra; carregando, o contexto diz "not loaded" e manda
 * não afirmar número nenhum — e, 1 vez em 3, o modelo respondia "Você tem 0 fluxos" mesmo assim. A regra no contexto
 * não trava nada; aqui o envio fica desligado (sem onSubmitMessage o botão desabilita e o Enter não envia, e o texto
 * digitado fica na caixa) até a lista chegar, e a mensagem só sai com o contexto já com o total.
 *
 * <p>Só "loading": "failed" libera (o contexto segue dizendo "not loaded" e nada vai carregar sozinho), e uma releitura
 * de lista já carregada não volta a "loading" (workflow-store). Vai como componente de identidade estável no módulo,
 * pelo motivo do cabeçalho acima.</p>
 *
 * <p>Com o agente rodando, a caixa fica como sempre (revisão do RCHFLW-284): na biblioteca, Enter sem onSubmitMessage
 * durante uma execução chama onStop, e a execução — o copiloto montando um fluxo — era abortada; com ele, a mensagem
 * espera a execução terminar. Um onSubmitMessage que não envia não serve: depois dele a biblioteca esvazia a caixa.</p>
 *
 * <p>Com a lista carregada, o envio a relê antes, se ela não é recente (RCHFLW-307): ela só era relida quando uma tela
 * pedia (Fluxos, Início, Execuções, F5), e com o chat aberto um fluxo criado depois — em outra aba, por outra pessoa,
 * pela API — não estava no contexto. O modelo dizia que ele não existia, ou rodava outro de nome parecido.</p>
 */
function WorkflowsAwareInputView(props: CopilotChatInputProps) {
    const { t } = useTranslation();
    const status = useWorkflowStore((s) => s.workflowsStatus);
    const { onSubmitMessage } = props;
    const submitWithFreshList = useMemo(() => (onSubmitMessage
        ? async (value: string) => {
            await refreshStaleWorkflows();
            return onSubmitMessage(value);
        }
        : undefined), [onSubmitMessage]);
    if (props.isRunning) return <CopilotChatInput {...props} />;
    // "failed"/"idle": a caixa como veio — o contexto diz "not loaded", e não há lista de que reler a idade.
    if (status === 'loaded') return <CopilotChatInput {...props} onSubmitMessage={submitWithFreshList} />;
    if (status !== 'loading') return <CopilotChatInput {...props} />;
    return (
        <CopilotChatInput
            {...props}
            onSubmitMessage={undefined}
            textArea={{ placeholder: t('copilot.chat.waitingWorkflows') }}
        />
    );
}

// O slot tipa o componente como typeof CopilotChatInput, com os subcomponentes estáticos: leva os da biblioteca, como
// o cabeçalho acima.
const WorkflowsAwareInput = Object.assign(WorkflowsAwareInputView, CopilotChatInput);

/**
 * O destino de um link do Markdown que o chat mostra como link. O Streamdown passa os links pelo rehype-harden, sem
 * origem padrão: com esquema ("https:", "mailto:"…), com "/", "./", "../" ou "#" o link fica; o relativo solto
 * ("workflows", "executions/exec-1") ou vazio é trocado pelo texto com "[blocked]" ao lado.
 */
const CHAT_LINK_TARGET = /^(?:[a-z][a-z0-9+.-]*:|\/|\.{1,2}\/|#)/i;
const MARKDOWN_LINK = /(?<!!)\[([^\]\n]*)\]\(\s*<?([^\s)>]*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

/**
 * O Markdown da resposta sem os links que o chat bloquearia (RCHFLW-284): o modelo escrevia "[Fluxos / Workflows]
 * (workflows)" e o usuário lia "…página de Fluxos / Workflows [blocked]…". Esses links viram só o texto; os demais
 * (e o que tem esquema perigoso, que o sanitizador continua marcando) ficam como vieram. Código (bloco ou `inline`)
 * não é mexido.
 */
export function withoutBlockedChatLinks(markdown: string): string {
    return markdown
        .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(MARKDOWN_LINK, (link, text: string, href: string) =>
            (CHAT_LINK_TARGET.test(href) ? link : text))))
        .join('');
}

type ChatMarkdownProps = ComponentProps<typeof CopilotChatAssistantMessage.MarkdownRenderer>;

/** O renderizador de Markdown da própria biblioteca, com o texto já sem os links que ela bloquearia. */
function ChatMarkdown({ content, ...props }: ChatMarkdownProps) {
    return <CopilotChatAssistantMessage.MarkdownRenderer {...props} content={withoutBlockedChatLinks(content ?? '')} />;
}

// Identidade estável, como os outros slots: um objeto novo a cada render refaria a lista de mensagens.
const MESSAGE_VIEW = { assistantMessage: { markdownRenderer: ChatMarkdown } };

/**
 * A barra lateral do copilot montada no layout, com os rótulos no idioma atual da interface.
 *
 * <p>Só para quem tem {@code workflow:execute}: cada mensagem é um {@code POST /ag-ui/agent}, que o servidor
 * recusa (403) sem ela (QA2 RCHFLW-158). Um VIEWER via o chat, digitava e recebia erro a cada envio.</p>
 */
export default function AppCopilotSidebar() {
    // O react-i18next troca a identidade de t quando o idioma muda: trocar pelo seletor refaz os
    // rótulos sem remontar o chat (e sem perder a conversa aberta).
    const { t } = useTranslation();
    const labels = useMemo(() => copilotChatLabels(t), [t]);
    const canRunAgent = usePermissions()('workflow:execute');
    if (!canRunAgent) return null;
    return (
        <CopilotSidebar
            agentId="archflow"
            defaultOpen={false}
            labels={labels}
            header={TranslatedHeader}
            input={WorkflowsAwareInput}
            messageView={MESSAGE_VIEW}
        />
    );
}
