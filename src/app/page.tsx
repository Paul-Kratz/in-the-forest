import { SetupPage } from "@/components/pages/SetupPage";
import { ACTIVE_SHOOT_COOKIE } from "@/constants";
import { getResumableShootId } from "@/functions/getShoot";
import { listUsers } from "@/functions/users";
import { auth } from "@/lib/auth";
import { IUser } from "@/models";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function Home() {
  const cookieStore = await cookies();
  const cookieShootId = cookieStore.get(ACTIVE_SHOOT_COOKIE)?.value;

  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const [users, activeShootId] = await Promise.all([
    listUsers(),
    cookieShootId ? getResumableShootId(cookieShootId, session.user.id) : undefined,
  ]);

  return (
    <SetupPage
      activeShootId={activeShootId}
      users={users as IUser[]}
      currentUser={session.user as IUser}
    />
  );
}
