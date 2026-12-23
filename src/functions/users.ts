import { participants, users } from "@/db/schema";
import { db } from "@/lib/db";
import { and, asc, count, desc, eq, inArray, ne } from "drizzle-orm";

const publicUserFields = {
  id: users.id,
  name: users.name,
};

export const listDirectoryUsers = () => db.select(publicUserFields).from(users);

const frequentCompanions = async (userId: string) => {
  const myShoots = db
    .select({ shootId: participants.shootId })
    .from(participants)
    .where(eq(participants.userId, userId));

  const sharedShoots = count();

  return db
    .select({
      ...publicUserFields,
      userNumber: users.userNumber,
      sharedShoots,
    })
    .from(participants)
    .innerJoin(users, eq(users.id, participants.userId))
    .where(and(inArray(participants.shootId, myShoots), ne(users.id, userId)))
    .groupBy(users.id)
    .orderBy(desc(sharedShoots), asc(users.userNumber))
    .limit(5);
};

export const listUsers = async (userId: string) => {
  const [allUsers, topCompanions] = await Promise.all([
    db
      .select({ ...publicUserFields, userNumber: users.userNumber })
      .from(users),
    frequentCompanions(userId),
  ]);

  return {
    users: allUsers,
    companions: topCompanions,
  };
};

export async function updateUserName(id: string, name: string) {
  const [user] = await db
    .update(users)
    .set({ name, updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning(publicUserFields);

  return user ?? null;
}
