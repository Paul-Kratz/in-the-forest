import { getCreatedShoots } from "@/functions/getCreatedShoots";
import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";

// GET CREATED SHOOTS
export const GET = async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const shoots = await getCreatedShoots(session.user.id);
    return NextResponse.json(shoots, { status: 200 });
  } catch {
    console.error("Error fetching created shoots");
    return NextResponse.json(
      {
        error: "Internal server error",
      },
      { status: 500 },
    );
  }
};
