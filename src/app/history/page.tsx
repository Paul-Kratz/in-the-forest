import { HistoryPage } from "@/components/history/HistoryPage";
import { auth } from "@/server/backend";

export default async function History() {
  const session = await auth();

  if (!session?.user?.id) {
    return <div className="p-4">Please log in to view your shoot history.</div>;
  }

  return <HistoryPage currentUserId={session.user.id} />;
}
