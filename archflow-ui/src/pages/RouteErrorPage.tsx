import { Center, Paper } from '@mantine/core';
import { IconPlugConnectedX } from '@tabler/icons-react';
import { useRouteError } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import EmptyState from '../components/EmptyState';

/** O pedaço da tela (chunk do build) não veio: servidor fora do ar, ou build novo publicado com a aba aberta. */
export function isChunkLoadError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error ?? '');
    return /dynamically imported module|Importing a module script failed|Loading chunk|error loading dynamically/i
        .test(message);
}

/**
 * Erro que escapa de uma rota (RCHFLW-241). Sem isto o roteador mostrava a tela crua dele — "Unexpected
 * Application Error! … Hey developer" —, em inglês e sem saída: bastava o servidor estar fora do ar (ou um build
 * novo ter sido publicado) e o usuário abrir uma tela ainda não carregada nesta aba. Recarregar resolve os dois
 * casos, então é a ação oferecida.
 */
export default function RouteErrorPage() {
    const { t } = useTranslation();
    const error = useRouteError();
    const chunk = isChunkLoadError(error);
    return (
        <Center mih="100vh" p="md" data-testid="route-error" data-kind={chunk ? 'chunk' : 'other'}>
            <Paper withBorder maw={560} w="100%">
                <EmptyState
                    icon={<IconPlugConnectedX />}
                    accent="amber"
                    title={t(chunk ? 'common.screenLoadFailedTitle' : 'common.screenCrashedTitle')}
                    description={t(chunk ? 'common.screenLoadFailedHint' : 'common.screenCrashedHint')}
                    actionLabel={t('common.reloadPage')}
                    onAction={() => window.location.reload()}
                />
            </Paper>
        </Center>
    );
}
