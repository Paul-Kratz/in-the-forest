import { isValidObjectId } from "@/lib/isValidObjectId";
import { NextRequest, NextResponse } from "next/server";
import { auth, data } from "@/server/backend";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Unix milliseconds through 9999-12-31T23:59:59.999Z.
const MAX_CREATED_AT = 253_402_300_799_999;

export async function PATCH(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const { participantId, shootId, roundNumber, arrowNumber, score, mutationId, expectedVersion, createdAt } = body ?? {};

    if (!participantId || !shootId) {
      return NextResponse.json(
        { error: "Missing required fields: participantId, shootId" },
        { status: 400 },
      );
    }

    if (
      typeof participantId !== "string" || !isValidObjectId(participantId) ||
      typeof shootId !== "string" || !isValidObjectId(shootId)
    ) {
      return NextResponse.json(
        { error: "Invalid participantId or shootId" },
        { status: 400 },
      );
    }

    if (
      !Number.isInteger(roundNumber) ||
      roundNumber < 1 ||
      (score !== null && !Number.isFinite(score))
    ) {
      return NextResponse.json(
        { error: "Invalid roundNumber or score" },
        { status: 400 },
      );
    }

    if (
      typeof mutationId !== "string" || !UUID_PATTERN.test(mutationId) ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
      !Number.isSafeInteger(createdAt) || createdAt < 0 || createdAt > MAX_CREATED_AT
    ) {
      return NextResponse.json(
        { error: "Invalid mutationId, expectedVersion, or createdAt" },
        { status: 400 },
      );
    }

    const { updateRound } = await data();
    const result = await updateRound({
      participantId,
      shootId,
      userId: session.user.id,
      roundNumber,
      arrowNumber,
      score,
      mutationId,
      expectedVersion,
      createdAt,
    });

    if (!result) {
      return NextResponse.json(
        { error: "Round score not found or forbidden" },
        { status: 404 },
      );
    }

    if (result === "invalid-arrow") {
      return NextResponse.json({ error: "Invalid arrow number or score" }, { status: 400 });
    }

    if (result === "conflict") {
      return NextResponse.json(
        { error: "Shoot changed or is completed" },
        { status: 409 },
      );
    }

    return NextResponse.json(result, { status: 200 });
  } catch {
    console.error("Error updating shoot");
    return NextResponse.json(
      {
        error: "Internal server error",
      },
      { status: 500 },
    );
  }
}
