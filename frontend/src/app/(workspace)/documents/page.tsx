'use client';

import { useRouter } from 'next/navigation';
import { DocumentVault } from '../../../components/DocumentVault';
import { useWorkspace } from '../WorkspaceProvider';

export default function DocumentsPage() {
  const router = useRouter();
  const {
    documents,
    docsLoading,
    vaultInitialSearch,
    loadWorkspaceData,
    handleAskQuestionAboutDoc,
    notify,
  } = useWorkspace();

  return (
    <DocumentVault
      documents={documents}
      loading={docsLoading}
      initialSearch={vaultInitialSearch}
      onDocumentsChanged={loadWorkspaceData}
      onViewDocumentDetail={(docId) =>
        router.push(`/documents/${encodeURIComponent(docId)}`)
      }
      onAskQuestionAboutDoc={(docId, q) => void handleAskQuestionAboutDoc(docId, q)}
      onNotify={notify}
    />
  );
}
