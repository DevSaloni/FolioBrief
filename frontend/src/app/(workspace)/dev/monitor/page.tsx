'use client';

import { useRouter } from 'next/navigation';
import { ProcessingMonitor } from '../../../../components/ProcessingMonitor';
import { useWorkspace } from '../../WorkspaceProvider';

export default function DevMonitorPage() {
  const router = useRouter();
  const { loadWorkspaceData, notify } = useWorkspace();

  return (
    <ProcessingMonitor
      onRetryTriggered={loadWorkspaceData}
      onNavigateHome={() => router.push('/dashboard')}
      onNavigateDocuments={() => router.push('/documents')}
      onNotify={notify}
    />
  );
}
