'use client';

import { useRouter } from 'next/navigation';
import { ChatWorkspace } from '../../../components/ChatWorkspace';
import { useWorkspace } from '../WorkspaceProvider';

export default function ChatPage() {
  const router = useRouter();
  const {
    documents,
    conversations,
    activeConversationId,
    pendingQuestion,
    clearPendingQuestion,
    setActiveConversationId,
    handleCreateConversation,
    handleDeleteConversation,
    handleUpdateConversationScope,
    handleConversationUpdated,
    handleRenameConversation,
  } = useWorkspace();

  return (
    <ChatWorkspace
      documents={documents}
      conversations={conversations}
      activeConversationId={activeConversationId}
      pendingQuestion={pendingQuestion}
      onClearPendingQuestion={clearPendingQuestion}
      onSelectConversation={(id) => setActiveConversationId(id)}
      onCreateConversation={handleCreateConversation}
      onDeleteConversation={handleDeleteConversation}
      onUpdateConversationScope={handleUpdateConversationScope}
      onConversationUpdated={handleConversationUpdated}
      onRenameConversation={handleRenameConversation}
      onGoToVault={() => router.push('/documents')}
    />
  );
}
