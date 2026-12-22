import type { importedUserNumbers } from "../src/db/schema";
import { MigrationError, type Snapshot } from "./mongo-snapshot";

type Reservation = typeof importedUserNumbers.$inferSelect;
type SourceUser = Snapshot["users"][number];
const maxNumber = 2147483647;

function createdAt(user: SourceUser) {
  return user.createdAt?.getTime() ?? Number.parseInt(user.id.slice(0, 8), 16) * 1000;
}

// A refresh can add older accounts or remove people. Keep all issued numbers reserved.
export function resolveUserNumbers(
  users: SourceUser[], reservations: Reservation[], next: number, verify: boolean,
) {
  const assigned = new Map(reservations.map(r => [r.userId, r.userNumber]));
  const taken = new Set(assigned.values());
  const additions: Reservation[] = [];
  if (!Number.isSafeInteger(next) || next < 1) throw new MigrationError("Invalid user number sequence");
  for (const number of taken) next = Math.max(next, number + 1);

  function reserve(id: string, number: number) {
    if (taken.has(number)) throw new MigrationError("User number is already reserved");
    assigned.set(id, number);
    taken.add(number);
    additions.push({ userId: id, userNumber: number, backfilled: false });
    next = Math.max(next, number + 1);
  }

  for (const user of users) {
    const existing = assigned.get(user.id);
    if (existing !== undefined) {
      if (user.userNumber !== null && existing !== user.userNumber) {
        throw new MigrationError("Conflicting user number for an imported account");
      }
    } else if (verify) {
      throw new MigrationError("Missing user number reservation");
    } else if (user.userNumber !== null) {
      reserve(user.id, user.userNumber);
    }
  }

  const missing = users.filter(user => !assigned.has(user.id));
  missing.sort((a, b) => createdAt(a) - createdAt(b) || a.id.localeCompare(b.id, "en"));
  for (const user of missing) reserve(user.id, next);
  if (next > maxNumber) throw new MigrationError("User number sequence exhausted");

  return {
    users: users.map(user => ({ ...user, userNumber: assigned.get(user.id)! })),
    additions,
    next,
  };
}
