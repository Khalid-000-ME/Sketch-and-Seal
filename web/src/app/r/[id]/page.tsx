import { App } from "@/components/App";
/** Invite link: /r/<roomId> goes straight to the avatar screen with "Join room!" (PRD §15). */
export default async function InvitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <App inviteRoom={id} />;
}
