import { shoots, users } from "@/db/schema";
import { db } from "@/db/client";
import { and, asc, count, desc, eq, ne, sql } from "drizzle-orm";
import { hasParticipant } from "./shootData";

const publicUserFields = {
  id: users.id,
  name: users.name,
};

const frequentCompanions = async (userId: string) => {
  const sharedShoots = count();

  return db
    .select({
      ...publicUserFields,
      userNumber: users.userNumber,
      sharedShoots,
    })
    .from(shoots)
    .crossJoin(sql`jsonb_array_elements(${shoots.participants}) as participant`)
    .innerJoin(users, eq(users.id, sql`participant->>'userId'`))
    .where(and(hasParticipant(userId), ne(users.id, userId)))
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
