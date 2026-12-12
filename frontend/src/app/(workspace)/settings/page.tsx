'use client';

import { useRouter } from 'next/navigation';
import { SettingsView } from '../../../components/SettingsView';
import { useWorkspace } from '../WorkspaceProvider';

export default function SettingsPage() {
  const router = useRouter();
  const { user, dashboard, setUser, notify } = useWorkspace();

  return (
    <SettingsView
      user={user}
      dashboard={dashboard}
      onUserUpdated={setUser}
      onNotify={notify}
      onNavigateToDocuments={() => router.push('/documents')}
    />
  );
}
