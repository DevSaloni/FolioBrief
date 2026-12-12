'use client';

import { useParams, useRouter } from 'next/navigation';
import { DocumentDetailView } from '../../../../components/DocumentDetailView';
import { useWorkspace } from '../../WorkspaceProvider';

export default function DocumentDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const {
    documents,
    docsLoading,
    loadWorkspaceData,
    handleAskQuestionAboutDoc,
    notify,
  } = useWorkspace();

  const rawId = Array.isArray(params?.id) ? params.id[0] : params?.id;
  const documentId = rawId ? decodeURIComponent(rawId) : '';
  const selectedDoc = documents.find((d) => d.id === documentId) ?? null;

  return (
    <DocumentDetailView
      document={selectedDoc}
      loading={docsLoading}
      onBackToDocuments={() => router.push('/documents')}
      onDocumentsChanged={loadWorkspaceData}
      onAskQuestionAboutDoc={(docId, q) => void handleAskQuestionAboutDoc(docId, q)}
      onNotify={notify}
    />
  );
}
