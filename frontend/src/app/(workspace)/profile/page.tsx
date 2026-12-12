'use client';

import { useRouter } from 'next/navigation';
import { ProfileView } from '../../../components/ProfileView';
import { useWorkspace } from '../WorkspaceProvider';

export default function ProfilePage() {
  const router = useRouter();
  const { user, dashboard, requestSignOut } = useWorkspace();

  return (
    <ProfileView
      user={user}
      dashboard={dashboard}
      onNavigateSettings={() => router.push('/settings')}
      onNavigateDocuments={() => router.push('/documents')}
      onRequestSignOut={requestSignOut}
    />
  );
}
