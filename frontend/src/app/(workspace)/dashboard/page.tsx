'use client';

import { useRouter } from 'next/navigation';
import { OverviewDashboard } from '../../../components/OverviewDashboard';
import { useWorkspace } from '../WorkspaceProvider';

export default function DashboardPage() {
  const router = useRouter();
  const {
    user,
    dashboard,
    documents,
    conversations,
    docsLoading,
    setVaultInitialSearch,
    setActiveConversationId,
    handleAskQuestionAboutDoc,
  } = useWorkspace();

  return (
    <OverviewDashboard
      user={user}
      dashboard={dashboard}
      documents={documents}
      conversations={conversations}
      loading={docsLoading}
      onNavigateToDocuments={(q) => {
        setVaultInitialSearch(q ?? '');
        router.push('/documents');
      }}
      onNavigateToDocumentDetail={(docId) =>
        router.push(`/documents/${encodeURIComponent(docId)}`)
      }
      onNavigateToChat={(convId) => {
        if (convId) setActiveConversationId(convId);
        router.push('/chat');
      }}
      onNavigateToProfile={() => router.push('/profile')}
      onAskQuestionAboutDoc={(docId, q) => void handleAskQuestionAboutDoc(docId, q)}
    />
  );
}
