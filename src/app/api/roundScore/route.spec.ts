const mockAuth = jest.fn();
const mockUpdateRound = jest.fn();

jest.mock("@/db/client", () => ({}));
jest.mock("@/lib/auth", () => ({ auth: mockAuth }));
jest.mock("@/server/updateRound", () => ({ updateRound: mockUpdateRound }));

import { PATCH } from "./route";

const mutation = {
  participantId: "507f1f77bcf86cd799439012",
  shootId: "507f1f77bcf86cd799439011",
  roundNumber: 1,
  score: 20,
  mutationId: "701711d5-0d52-43ed-a952-d680026ca8a3",
  expectedVersion: 0,
  createdAt: 1_722_514_900_000,
};

function patch(changes: Record<string, unknown> = {}) {
  return PATCH(new Request("http://localhost:3000/api/roundScore", {
    method: "PATCH",
    body: JSON.stringify({ ...mutation, ...changes }),
  }) as never);
}

describe("/api/roundScore", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuth.mockResolvedValue({ user: { id: "session-user" } });
  });

  it("returns 401 when unauthenticated", async () => {
    mockAuth.mockResolvedValue(null);

    const response = await patch();

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(mockUpdateRound).not.toHaveBeenCalled();
  });

  it("returns 404 when the shoot or participant score does not exist or is forbidden", async () => {
    mockUpdateRound.mockResolvedValue(null);

    const response = await patch();

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Round score not found or forbidden" });
    expect(mockUpdateRound).toHaveBeenCalledWith({ ...mutation, userId: "session-user" });
  });

  it("returns 409 when the score update conflicts with the current shoot", async () => {
    mockUpdateRound.mockResolvedValue("conflict");

    const response = await patch();

    expect(response.status).toBe(409);
  });

  it.each([16, null])("returns only the receipt when the creator records score %s", async (score) => {
    const receipt = { mutationId: mutation.mutationId, version: 1 };
    mockUpdateRound.mockResolvedValue(receipt);

    const response = await patch({ roundNumber: 2, score, userId: "spoofed-user" });

    expect(mockUpdateRound).toHaveBeenCalledWith({
      ...mutation,
      roundNumber: 2,
      score,
      userId: "session-user",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(receipt);
  });

  it("passes the arrow number through to the score update", async () => {
    mockUpdateRound.mockResolvedValue("invalid-arrow");
    const response = await patch({ arrowNumber: 3 });
    expect(mockUpdateRound).toHaveBeenCalledWith(expect.objectContaining({ arrowNumber: 3 }));
    expect(response.status).toBe(400);
  });

  it("returns 400 for malformed participant or shoot ids", async () => {
    const response = await patch({ participantId: "bad-id" });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid participantId or shootId" });
    expect(mockUpdateRound).not.toHaveBeenCalled();
  });

  it.each([
    { mutationId: undefined, expectedVersion: undefined, createdAt: undefined },
    { mutationId: "bad-id" },
    { expectedVersion: -1 },
    { expectedVersion: 0.5 },
    { expectedVersion: "0" },
    { createdAt: -1 },
    { createdAt: 12.5 },
    { createdAt: 253_402_300_800_000 },
    { createdAt: "1722514900000" },
  ])("rejects malformed or legacy score writes containing %j", async (changes) => {
    const response = await patch(changes);

    expect(response.status).toBe(400);
    expect(mockUpdateRound).not.toHaveBeenCalled();
  });

  it("rejects a non-finite score", async () => {
    const response = await PATCH(new Request("http://localhost:3000/api/roundScore", {
      method: "PATCH",
      body: JSON.stringify({ ...mutation, score: "out-of-range" }).replace('"out-of-range"', "1e309"),
    }) as never);

    expect(response.status).toBe(400);
    expect(mockUpdateRound).not.toHaveBeenCalled();
  });
});
