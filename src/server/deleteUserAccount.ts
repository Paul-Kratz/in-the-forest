import { shoots, users, verificationTokens } from "@/db/schema";
import { normalizeParticipantName } from "@/lib/participantDisplay";
import { db } from "@/db/client";
import { eq, or } from "drizzle-orm";
import { hasParticipant } from "./shootData";

const FALLBACK_GUEST_NAME = "Deleted archer";

export async function deleteUserAccount(userId: string) {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");

    if (!user) throw new Error("User not found");

    const affectedShoots = await tx
      .select()
      .from(shoots)
      .where(or(eq(shoots.createdBy, userId), hasParticipant(userId)))
      .orderBy(shoots.id)
      .for("update");

    let deletedShoots = 0;
    let anonymizedShoots = 0;

    const guestName = user.name?.trim() || FALLBACK_GUEST_NAME;
    for (const shoot of affectedShoots) {
      if (shoot.createdBy === userId && shoot.participants.every(p => p.userId === userId)) {
        await tx.delete(shoots).where(eq(shoots.id, shoot.id));
        deletedShoots++;
        continue;
      }

      const participant = shoot.participants.find(p => p.userId === userId);
      if (!participant) continue;
      participant.userId = null;
      participant.guestName = guestName;
      participant.guestNameNormalized = normalizeParticipantName(guestName);

      await tx.update(shoots)
        .set({
          participants: shoot.participants,
          version: shoot.version + 1,
          lastMutationId: null,
          updatedAt: new Date(),
        })
        .where(eq(shoots.id, shoot.id));
      anonymizedShoots++;
    }

    if (user.email) {
      await tx.delete(verificationTokens).where(eq(verificationTokens.identifier, user.email));
    }
    // Accounts and sessions are removed by their foreign-key cascades.
    await tx.delete(users).where(eq(users.id, userId));

    return { deletedShoots, anonymizedShoots };
  });
}
