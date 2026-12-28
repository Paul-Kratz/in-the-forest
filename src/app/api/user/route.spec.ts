/** @jest-environment node */

import { users } from "@/db/schema";
import { closeDb, db, resetDb } from "@/db/testDb";
import * as account from "@/functions/deleteUserAccount";
import { auth } from "@/lib/auth";
import { eq } from "drizzle-orm";
import { DELETE, GET, POST } from "./route";

jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/db", () => jest.requireActual("@/db/testDb"));

const mockAuth = auth as unknown as jest.Mock;
const userId = "507f1f77bcf86cd799439012";
const email = "archer@example.com";
const session = { user: { id: userId, email } };
const postRequest = (body: unknown) =>
  new Request("http://localhost/api/user", {
    method: "POST",
    body: JSON.stringify(body),
  });

const deleteRequest = (id?: string) =>
  new Request("http://localhost/api/user", {
    method: "DELETE",
    body: id ? JSON.stringify({ userId: id }) : undefined,
  });

beforeEach(async () => {
  await resetDb();
  mockAuth.mockResolvedValue(session);
});
afterAll(closeDb);

describe("/api/user", () => {
  it.each([
    ["GET", GET],
    ["POST", () => POST(postRequest({ name: "Archer" }))],
    ["DELETE", () => DELETE(deleteRequest())],
  ])("returns 401 for unauthenticated %s requests", async (_method, handler) => {
    for (const invalidSession of [null, { user: null }, { user: {} }]) {
      mockAuth.mockResolvedValue(invalidSession);
      const response = await handler();
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
    }
  });

  it("returns only directory fields for each authenticated GET", async () => {
    const [teammate] = await db.insert(users)
      .values([
        { name: "Teammate", email: "private@example.com", userNumber: 12 },
        { id: userId, email },
      ])
      .returning();

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expect.arrayContaining([
      { id: userId, name: null },
      { id: teammate.id, name: "Teammate" },
    ]));
  });

  it("returns an empty directory when there are no users", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it("updates the authenticated user's name while ignoring other fields", async () => {
    await db.insert(users).values([
      { id: userId, email, name: "Before", updatedAt: new Date("2020-01-01") },
      { email: "teammate@example.com", name: "Teammate" },
    ]);

    const response = await POST(postRequest({
      name: "  O'Connor-Smith Jr.  ",
      id: "another-user",
      email: "other@example.com",
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: userId, name: "O'Connor-Smith Jr." });
    const [updatedUser] = await db.select().from(users).where(eq(users.id, userId));
    expect(updatedUser).toMatchObject({ email, name: "O'Connor-Smith Jr." });
    expect(updatedUser.updatedAt?.getTime()).toBeGreaterThan(new Date("2020-01-01").getTime());
  });

  it.each([undefined, null, "", "   ", 42])("rejects an empty or invalid name %j", async (name) => {
    const response = await POST(postRequest({ name }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Name is required" });
  });

  it("rejects names longer than the length limit", async () => {
    const response = await POST(postRequest({ name: "x".repeat(51) }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Name must be 50 characters or fewer" });
  });

  it.each([undefined, "different-account"])("refuses a stale or missing account confirmation %s", async id => {
    const remove = jest.spyOn(account, "deleteUserAccount");
    try {
      const response = await DELETE(deleteRequest(id));
      expect(response.status).toBe(409);
      expect(remove).not.toHaveBeenCalled();
    } finally {
      remove.mockRestore();
    }
  });

  it("deletes only the signed-in user's account", async () => {
    const [, teammate] = await db.insert(users)
      .values([{ id: userId, email }, { name: "Teammate" }])
      .returning();

    const response = await DELETE(deleteRequest(userId));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deletedShoots: 0, anonymizedShoots: 0 });
    expect(await db.select({ id: users.id }).from(users)).toEqual([{ id: teammate.id }]);
  });

  it("reports deletion errors without database details", async () => {
    const logger = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await DELETE(deleteRequest(userId));

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "Internal server error" });
      expect(logger).toHaveBeenCalledWith("Error deleting account");
    } finally {
      logger.mockRestore();
    }
  });
});
