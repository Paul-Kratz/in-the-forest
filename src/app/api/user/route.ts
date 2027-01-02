import { MAX_GUEST_NAME_LENGTH } from "@/lib/participantDisplay";
import { auth, data, deletionUserId } from "@/server/backend";
import { NextResponse } from "next/server";

const unauthorized = () =>
  NextResponse.json({ error: "Unauthorized" }, { status: 401 });

const internalError = () =>
  NextResponse.json({ error: "Internal server error" }, { status: 500 });

export const POST = async (request: Request) => {
  const session = await auth();
  if (!session?.user?.id) return unauthorized();

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";

  if (!name) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }

  if (name.length > MAX_GUEST_NAME_LENGTH) {
    return NextResponse.json(
      { error: `Name must be ${MAX_GUEST_NAME_LENGTH} characters or fewer` },
      { status: 400 },
    );
  }

  try {
    const { updateUserName } = await data();
    return NextResponse.json(await updateUserName(session.user.id, name));
  } catch {
    console.error("Error updating username");
    return internalError();
  }
};

export const DELETE = async (request: Request) => {
  const userId = await deletionUserId();
  if (!userId) return unauthorized();

  const body = await request.json().catch(() => null);
  if (body?.userId !== userId) {
    return NextResponse.json({ error: "Confirm the current account before deleting it" }, { status: 409 });
  }

  try {
    const { deleteUserAccount } = await data();
    const result = await deleteUserAccount(userId);
    return NextResponse.json(result, { status: 200 });
  } catch {
    console.error("Error deleting account");
    return internalError();
  }
};
