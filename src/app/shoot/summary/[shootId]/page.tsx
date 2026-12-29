import { SummaryPage } from "@/components/pages/SummaryPage";
import { getShootWithAccess } from "@/functions/getShoot";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function Summary({
  params,
}: {
  params: Promise<{ shootId: string }>;
}) {
  const { shootId } = await params;
  const userId = (await auth())?.user?.id;
  if (!shootId || !userId) redirect("/");

  const shoot = await getShootWithAccess({ shootId, userId });
  if (typeof shoot === "string") redirect("/");

  return <SummaryPage currentUserId={userId} shootInfo={shoot} />;
}
