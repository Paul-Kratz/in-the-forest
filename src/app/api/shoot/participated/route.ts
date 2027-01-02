import { auth, data } from "@/server/backend";
import { NextResponse } from "next/server";

// GET PARTICIPATED SHOOTS
export const GET = async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { getParticipatedShoots } = await data();
    const shoots = await getParticipatedShoots(session.user.id);
    return NextResponse.json(shoots, { status: 200 });
  } catch {
    console.error("Error fetching participated shoots");
    return NextResponse.json(
      {
        error: "Internal server error",
      },
      { status: 500 },
    );
  }
};
