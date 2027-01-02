const mockAuth = jest.fn();
const mockCreateNewShoot = jest.fn();
const mockUpdateShoot = jest.fn();
const mockDeleteShoot = jest.fn();
let mockFirebaseEnabled = false;

jest.mock("@/db/client", () => ({}));
jest.mock("@/lib/auth", () => ({
  auth: mockAuth,
}));
jest.mock("@/lib/runtimeConfig", () => ({
  get firebaseEnabled() { return mockFirebaseEnabled; },
}));
jest.mock("@/server/firebase/session", () => ({ auth: mockAuth }));
jest.mock("@/server/firebase/data", () => ({
  updateShoot: mockUpdateShoot,
  deleteShoot: mockDeleteShoot,
}));

jest.mock("@/server/createNewShoot", () => ({
  createNewShoot: mockCreateNewShoot,
}));

jest.mock("@/server/updateShoot", () => ({
  updateShoot: mockUpdateShoot,
}));

jest.mock("@/server/deleteShoot", () => ({
  deleteShoot: mockDeleteShoot,
}));

import { ShootValidationError } from "@/server/shootParticipantInput";
import { DELETE, PATCH, POST } from "./route";

describe("/api/shoot", () => {
  const validShootId = "507f1f77bcf86cd799439011";
  const validParticipant = {
    userId: "507f1f77bcf86cd799439012",
    pegColor: "red",
  };
  const validGuestParticipant = {
    guestName: "Guest",
    pegColor: "red",
  };
  const validParticipantId = "507f1f77bcf86cd799439012";
  const expectedScores = {
    "507f1f77bcf86cd799439013": {
      participantId: validParticipantId, roundNumber: 1, score: null, scoredAt: null,
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockFirebaseEnabled = false;
  });

  describe("POST", () => {
    it("returns 401 when unauthenticated", async () => {
      mockAuth.mockResolvedValue(null);

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participantIds: [validParticipantId],
          clubId: "carrowmore",
        }),
      });

      const response = await POST(request as never);

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
      expect(mockCreateNewShoot).not.toHaveBeenCalled();
    });

    it("uses the authenticated user as the shoot creator", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockCreateNewShoot.mockResolvedValue({ id: "shoot-1" });

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          userId: "spoofed-user",
          participants: [validParticipant],
          clubId: "carrowmore",
        }),
      });

      const response = await POST(request as never);

      expect(mockCreateNewShoot).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "session-user",
          participants: [validParticipant],
          clubId: "carrowmore",
        }),
      );
      expect(response.status).toBe(201);
    });

    it("passes guest names through to shoot creation", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockCreateNewShoot.mockResolvedValue({ id: "shoot-1" });

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participants: [validGuestParticipant, validParticipant],
          clubId: "carrowmore",
        }),
      });

      const response = await POST(request as never);

      expect(mockCreateNewShoot).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "session-user",
          participants: [validGuestParticipant, validParticipant],
          clubId: "carrowmore",
        }),
      );
      expect(response.status).toBe(201);
    });

    it("returns 400 for unknown clubs", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participants: [validParticipant],
          clubId: "unknown-club",
        }),
      });

      const response = await POST(request as never);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "Invalid participants or clubId",
      });
      expect(mockCreateNewShoot).not.toHaveBeenCalled();
    });

    it("returns 400 for participant peg colours not supported by the selected club", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participants: [{ userId: validParticipantId, pegColor: "blue" }],
          clubId: "carrowmore",
        }),
      });

      const response = await POST(request as never);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "Invalid participants or clubId",
      });
      expect(mockCreateNewShoot).not.toHaveBeenCalled();
    });

    it("accepts participant peg colours supported by the selected club", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockCreateNewShoot.mockResolvedValue({ id: "shoot-1" });
      const participants = [{ userId: validParticipantId, pegColor: "blue" }];

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participants,
          clubId: "marbleArchers",
        }),
      });

      const response = await POST(request as never);

      expect(mockCreateNewShoot).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "session-user",
          participants,
          clubId: "marbleArchers",
        }),
      );
      expect(response.status).toBe(201);
    });

    it("accepts participant peg colors without deriving shoot mode", async () => {
      const currentUserId = "507f1f77bcf86cd799439013";
      mockAuth.mockResolvedValue({ user: { id: currentUserId } });
      mockCreateNewShoot.mockResolvedValue({ id: "shoot-1" });

      const participants = [
        { userId: currentUserId, pegColor: "red" },
        { userId: validParticipantId, pegColor: "yellow" },
        { guestName: "Charlie", pegColor: "red" },
      ];

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participants,
          clubId: "carrowmore",
        }),
      });

      const response = await POST(request as never);

      expect(mockCreateNewShoot).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: currentUserId,
          participants,
          clubId: "carrowmore",
        }),
      );
      expect(response.status).toBe(201);
    });

    it("returns 400 for participant peg colors not supported by the selected club", async () => {
      const currentUserId = "507f1f77bcf86cd799439013";
      mockAuth.mockResolvedValue({ user: { id: currentUserId } });

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participants: [{ userId: currentUserId, pegColor: "blue" }],
          clubId: "carrowmore",
        }),
      });

      const response = await POST(request as never);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "Invalid participants or clubId",
      });
      expect(mockCreateNewShoot).not.toHaveBeenCalled();
    });

    it("rejects an empty guest name before creation", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participants: [{ guestName: "" }],
          clubId: "carrowmore",
        }),
      });

      const response = await POST(request as never);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "Invalid participants or clubId",
      });
      expect(mockCreateNewShoot).not.toHaveBeenCalled();
    });

    it("returns the guest validation message from shoot creation", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockCreateNewShoot.mockRejectedValueOnce(
        new ShootValidationError("Guest names must be unique"),
      );
      const request = new Request("http://localhost:3000/api/shoot", {
        method: "POST",
        body: JSON.stringify({
          participants: [validGuestParticipant, validGuestParticipant],
          clubId: "carrowmore",
        }),
      });

      const response = await POST(request as never);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Guest names must be unique" });
    });
  });

  describe("PATCH", () => {
    it("returns 404 when the shoot does not exist or the user is not the creator", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockUpdateShoot.mockResolvedValue("not-found");

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "PATCH",
        body: JSON.stringify({ shootId: validShootId, notes: "note", expectedVersion: 0 }),
      });

      const response = await PATCH(request as never);

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: "Shoot not found or forbidden",
      });
      expect(mockUpdateShoot).toHaveBeenCalledWith({
        shootId: validShootId,
        userId: "session-user",
        notes: "note",
        expectedVersion: 0,
      });
    });

    it("updates the shoot when the user is the creator", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockUpdateShoot.mockResolvedValue("updated");

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "PATCH",
        body: JSON.stringify({
          shootId: validShootId,
          notes: "note",
          completed: true,
          expectedVersion: 3,
        }),
      });

      const response = await PATCH(request as never);

      expect(mockUpdateShoot).toHaveBeenCalledWith({
        shootId: validShootId,
        userId: "session-user",
        notes: "note",
        completed: true,
        expectedVersion: 3,
      });
      expect(response.status).toBe(200);
    });

    it("returns 400 for malformed shoot ids on update", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });

      const request = new Request("http://localhost:3000/api/shoot", {
        method: "PATCH",
        body: JSON.stringify({ shootId: "bad-id", notes: "note" }),
      });

      const response = await PATCH(request as never);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid shootId" });
      expect(mockUpdateShoot).not.toHaveBeenCalled();
    });

    it.each([undefined, null, -1, 0.5, "0"])("rejects a shoot update with version %s", async (expectedVersion) => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });

      const response = await PATCH(new Request("http://localhost:3000/api/shoot", {
        method: "PATCH",
        body: JSON.stringify({ shootId: validShootId, notes: "note", expectedVersion }),
      }) as never);

      expect(response.status).toBe(400);
      expect(mockUpdateShoot).not.toHaveBeenCalled();
    });

    it("returns 409 when the version changed before a shoot update", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockUpdateShoot.mockResolvedValue("conflict");

      const response = await PATCH(new Request("http://localhost:3000/api/shoot", {
        method: "PATCH",
        body: JSON.stringify({ shootId: validShootId, completed: false, expectedVersion: 2 }),
      }) as never);

      expect(response.status).toBe(409);
    });

    it.each([undefined, null, [], "invalid"])(
      "requires a score map to finish a Firebase shoot with expectedScores %j",
      async (scoreSnapshot) => {
        mockFirebaseEnabled = true;
        mockAuth.mockResolvedValue({ user: { id: "session-user" } });

        const response = await PATCH(new Request("http://localhost:3000/api/shoot", {
          method: "PATCH",
          body: JSON.stringify({
            shootId: validShootId, completed: true, expectedVersion: 3, expectedScores: scoreSnapshot,
          }),
        }) as never);

        expect(response.status).toBe(400);
        expect(mockUpdateShoot).not.toHaveBeenCalled();
      },
    );

    it("passes the finish score snapshot to Firebase and reports a conflict", async () => {
      mockFirebaseEnabled = true;
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockUpdateShoot.mockResolvedValue("conflict");

      const response = await PATCH(new Request("http://localhost:3000/api/shoot", {
        method: "PATCH",
        body: JSON.stringify({ shootId: validShootId, completed: true, expectedVersion: 3, expectedScores }),
      }) as never);

      expect(mockUpdateShoot).toHaveBeenCalledWith({
        shootId: validShootId, userId: "session-user", completed: true, expectedVersion: 3, expectedScores,
      });
      expect(response.status).toBe(409);
    });
  });

  describe("DELETE", () => {
    it("returns 404 when the shoot does not exist", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockDeleteShoot.mockResolvedValue("not-found");

      const request = new Request(
        `http://localhost:3000/api/shoot?shootId=${validShootId}&expectedVersion=0`,
        { method: "DELETE" },
      );

      const response = await DELETE(request as never);

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: "Shoot not found or forbidden",
      });
      expect(mockDeleteShoot).toHaveBeenCalledWith({
        shootId: validShootId,
        userId: "session-user",
        expectedVersion: 0,
      });
    });

    it("deletes the shoot when the user is the creator", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockDeleteShoot.mockResolvedValue("deleted");

      const request = new Request(
        `http://localhost:3000/api/shoot?shootId=${validShootId}&expectedVersion=3`,
        { method: "DELETE" },
      );

      const response = await DELETE(request as never);

      expect(mockDeleteShoot).toHaveBeenCalledWith({
        shootId: validShootId,
        userId: "session-user",
        expectedVersion: 3,
      });
      expect(response.status).toBe(200);
    });

    it("returns 400 for malformed shoot ids on delete", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });

      const response = await DELETE(
        new Request("http://localhost:3000/api/shoot?shootId=bad-id", {
          method: "DELETE",
        }) as never,
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid shootId" });
      expect(mockDeleteShoot).not.toHaveBeenCalled();
    });

    it.each(["", "&expectedVersion=", "&expectedVersion=-1", "&expectedVersion=0.5"])(
      "rejects a shoot deletion with version query %s",
      async (versionQuery) => {
        mockAuth.mockResolvedValue({ user: { id: "session-user" } });

        const response = await DELETE(new Request(
          `http://localhost:3000/api/shoot?shootId=${validShootId}${versionQuery}`,
          { method: "DELETE" },
        ) as never);

        expect(response.status).toBe(400);
        expect(mockDeleteShoot).not.toHaveBeenCalled();
      },
    );

    it("returns 409 when the version changed before a shoot deletion", async () => {
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockDeleteShoot.mockResolvedValue("conflict");

      const response = await DELETE(new Request(
        `http://localhost:3000/api/shoot?shootId=${validShootId}&expectedVersion=2`,
        { method: "DELETE" },
      ) as never);

      expect(response.status).toBe(409);
    });

    it("passes the deletion score snapshot to Firebase and reports a conflict", async () => {
      mockFirebaseEnabled = true;
      mockAuth.mockResolvedValue({ user: { id: "session-user" } });
      mockDeleteShoot.mockResolvedValue("conflict");

      const response = await DELETE(new Request(
        `http://localhost:3000/api/shoot?shootId=${validShootId}&expectedVersion=3`,
        { method: "DELETE", body: JSON.stringify({ expectedScores }) },
      ) as never);

      expect(mockDeleteShoot).toHaveBeenCalledWith({
        shootId: validShootId, userId: "session-user", expectedVersion: 3, expectedScores,
      });
      expect(response.status).toBe(409);
    });
  });
});
