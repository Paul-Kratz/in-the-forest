import { isValidObjectId } from "@/lib/isValidObjectId";
import { firebaseEnabled } from "@/lib/runtimeConfig";
import {
  ShootValidationError,
  isShootParticipantInput,
} from "@/server/shootParticipantInput";
import { auth, data } from "@/server/backend";
import { NextRequest, NextResponse } from "next/server";
import { CLUBS, getClubPegColors } from "@/clubs";

// CREATE A SHOOT
export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const currentUserId = session.user.id;
    const body = await request.json();
    const { clubId, participants } = body;
    const club = typeof clubId === "string" ? CLUBS[clubId] : undefined;
    const allowedPegColors = getClubPegColors(club);

    if (!clubId || !Array.isArray(participants)) {
      return NextResponse.json(
        {
          error: "Missing required fields: participants or clubId",
        },
        { status: 400 },
      );
    }

    if (
      !club ||
      !participants.every(participant => isShootParticipantInput(participant, allowedPegColors))
    ) {
      return NextResponse.json(
        {
          error: "Invalid participants or clubId",
        },
        { status: 400 },
      );
    }

    const { createNewShoot } = await data();
    const shoot = await createNewShoot({
      userId: currentUserId,
      participants,
      clubId,
    });

    return NextResponse.json(shoot, { status: 201 });
  } catch (error) {
    if (error instanceof ShootValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Error creating shoot");
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// UPDATE A SHOOT
export async function PATCH(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const { shootId, notes, completed, expectedVersion, expectedScores } = body ?? {};

    if (!shootId) {
      return NextResponse.json(
        { error: "Missing required field: shootId" },
        { status: 400 },
      );
    }

    if (typeof shootId !== "string" || !isValidObjectId(shootId)) {
      return NextResponse.json({ error: "Invalid shootId" }, { status: 400 });
    }

    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return NextResponse.json({ error: "Invalid expectedVersion" }, { status: 400 });
    }

    if (
      (notes !== undefined && notes !== null && typeof notes !== "string") ||
      (completed !== undefined && typeof completed !== "boolean") ||
      (notes === undefined && completed === undefined)
    ) {
      return NextResponse.json({ error: "Invalid notes or completed" }, { status: 400 });
    }

    const requireScoreSnapshot = firebaseEnabled && completed === true;
    if (requireScoreSnapshot && (!expectedScores || typeof expectedScores !== "object" || Array.isArray(expectedScores))) {
      return NextResponse.json({ error: "Invalid expectedScores" }, { status: 400 });
    }

    const { updateShoot } = await data();
    const result = await updateShoot({
      shootId,
      userId: session.user.id,
      notes,
      completed,
      expectedVersion,
      ...(requireScoreSnapshot ? { expectedScores } : {}),
    });

    if (result === "conflict") {
      return NextResponse.json({ error: "Shoot changed" }, { status: 409 });
    }

    if (result === "not-found") {
      return NextResponse.json(
        { error: "Shoot not found or forbidden" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { message: "Shoot updated successfully" },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ShootValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Error updating shoot");
    return NextResponse.json(
      {
        error: "Internal server error",
      },
      { status: 500 },
    );
  }
}

// DELETE A SHOOT
export async function DELETE(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const shootId = searchParams.get("shootId");

    if (!shootId) {
      return NextResponse.json(
        { error: "Missing required query parameter: shootId" },
        { status: 400 },
      );
    }

    if (!isValidObjectId(shootId)) {
      return NextResponse.json({ error: "Invalid shootId" }, { status: 400 });
    }

    const versionParam = searchParams.get("expectedVersion");
    const expectedVersion = Number(versionParam);
    if (!versionParam || !/^\d+$/.test(versionParam) || !Number.isSafeInteger(expectedVersion)) {
      return NextResponse.json({ error: "Invalid expectedVersion" }, { status: 400 });
    }

    const body = firebaseEnabled ? await request.json().catch(() => null) : null;
    const { deleteShoot } = await data();
    const result = await deleteShoot({
      shootId,
      userId: session.user.id,
      expectedVersion,
      ...(firebaseEnabled ? { expectedScores: body?.expectedScores } : {}),
    });

    if (result === "conflict") {
      return NextResponse.json({ error: "Shoot changed" }, { status: 409 });
    }

    if (result === "not-found") {
      return NextResponse.json(
        { error: "Shoot not found or forbidden" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { message: "Shoot deleted successfully" },
      { status: 200 },
    );
  } catch {
    console.error("Error deleting shoot");
    return NextResponse.json(
      {
        error: "Internal server error",
      },
      { status: 500 },
    );
  }
}
