import { users } from "@/db/schema";
import { db } from "@/lib/db";
import { eq } from "drizzle-orm";

const publicUserFields = { id: users.id, name: users.name };

export const listUsers = () => db.select(publicUserFields).from(users);

export async function updateUserName(id: string, name: string) {
  const [user] = await db
    .update(users)
    .set({ name, updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning(publicUserFields);

  return user ?? null;
}
