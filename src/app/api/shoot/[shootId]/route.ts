import { getShootWithAccess } from "@/functions/getShoot";
import { isValidObjectId } from "@/helpers/isValidObjectId";
import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";

// GET SHOOT BY ID
export const GET = async (
  _request: Request,
  { params }: { params: Promise<{ shootId: string }> },
) => {
  const session = await auth();

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { shootId } = await params;

  if (!isValidObjectId(shootId)) {
    return NextResponse.json({ error: "Invalid shootId" }, { status: 400 });
  }

  try {
    const shoot = await getShootWithAccess({
      shootId,
      userId: session.user.id,
    });

    if (shoot === "not-found") {
      return NextResponse.json({ error: "Shoot not found" }, { status: 404 });
    }

    if (shoot === "forbidden") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    return NextResponse.json(shoot, {
      headers: {
        "Cache-Control": "private, no-store",
        ...(shoot.createdBy === session.user.id && { "X-Score-Sync": "1" }),
      },
    });
  } catch {
    console.error("Error fetching shoot");

    return NextResponse.json(
      {
        error: "Internal server error",
      },
      { status: 500 },
    );
  }
};
