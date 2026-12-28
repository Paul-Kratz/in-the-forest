import { participants, shoots, users, verificationTokens } from "@/db/schema";
import { normalizeParticipantName } from "@/helpers/participantDisplay";
import { db } from "@/lib/db";
import { and, eq, exists, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";

const FALLBACK_GUEST_NAME = "Deleted archer";

export async function deleteUserAccount(userId: string) {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");

    if (!user) throw new Error("User not found");

    const userParticipates = tx
      .select({ id: participants.id })
      .from(participants)
      .where(and(eq(participants.shootId, shoots.id), eq(participants.userId, userId)));

    const affectedShoots = await tx
      .select({ id: shoots.id })
      .from(shoots)
      .where(or(eq(shoots.createdBy, userId), exists(userParticipates)))
      .orderBy(shoots.id)
      .for("update");

    let deletedShoots = 0;
    let anonymizedShoots = 0;

    if (affectedShoots.length) {
      const shootIds = affectedShoots.map(({ id }) => id);
      const otherParticipants = tx
        .select({ id: participants.id })
        .from(participants)
        .where(and(
          eq(participants.shootId, shoots.id),
          or(isNull(participants.userId), ne(participants.userId, userId)),
        ));

      // Only remove shoots the archer owned and where nobody else took part.
      const deleted = await tx
        .delete(shoots)
        .where(and(
          inArray(shoots.id, shootIds),
          eq(shoots.createdBy, userId),
          notExists(otherParticipants),
        ))
        .returning({ id: shoots.id });
      deletedShoots = deleted.length;

      // Keep participant IDs and score rows intact for the rest of the group.
      const guestName = user.name?.trim() || FALLBACK_GUEST_NAME;
      const anonymized = await tx
        .update(participants)
        .set({
          userId: null,
          guestName,
          guestNameNormalized: normalizeParticipantName(guestName),
        })
        .where(and(inArray(participants.shootId, shootIds), eq(participants.userId, userId)))
        .returning({ shootId: participants.shootId });

      const anonymizedIds = [...new Set(anonymized.map(({ shootId }) => shootId))];
      anonymizedShoots = anonymizedIds.length;
      if (anonymizedShoots) {
        await tx
          .update(shoots)
          .set({ updatedAt: new Date(), version: sql`${shoots.version} + 1`, lastMutationId: null })
          .where(inArray(shoots.id, anonymizedIds));
      }
    }

    if (user.email) {
      await tx.delete(verificationTokens).where(eq(verificationTokens.identifier, user.email));
    }
    // Accounts and sessions are removed by their foreign-key cascades.
    await tx.delete(users).where(eq(users.id, userId));

    return { deletedShoots, anonymizedShoots };
  });
}
