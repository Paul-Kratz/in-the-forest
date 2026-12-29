import { SetupPage } from "@/components/pages/SetupPage";
import { ACTIVE_SHOOT_COOKIE } from "@/constants";
import { getResumableShootId } from "@/functions/getShoot";
import { listUsers } from "@/functions/users";
import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function Home() {
  const cookieStore = await cookies();
  const cookieShootId = cookieStore.get(ACTIVE_SHOOT_COOKIE)?.value;

  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const [usersInfo, activeShootId] = await Promise.all([
    listUsers(session.user.id),
    cookieShootId
      ? getResumableShootId(cookieShootId, session.user.id)
      : undefined,
  ]);

  const { users, companions } = usersInfo;

  return (
    <SetupPage
      activeShootId={activeShootId}
      users={users}
      companions={companions}
      currentUser={{
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
      }}
    />
  );
}
