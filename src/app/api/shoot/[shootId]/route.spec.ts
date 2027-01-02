const mockAuth = jest.fn();
const mockGetShootWithAccess = jest.fn();

jest.mock("@/db/client", () => ({}));
jest.mock("@/lib/auth", () => ({
  auth: mockAuth,
}));

jest.mock("@/server/getShoot", () => ({
  getShootWithAccess: mockGetShootWithAccess,
}));

import { GET } from "./route";
import { createTestShootData } from "@/testFixtures/shoot";

describe("/api/shoot/[shootId]", () => {
  const validShootId = "507f1f77bcf86cd799439011";
  const userId = "session-user";
  const requestShoot = (shootId = validShootId) => GET(
    new Request(`http://localhost:3000/api/shoot/${shootId}`),
    { params: Promise.resolve({ shootId }) },
  );

  beforeEach(() => {
    jest.resetAllMocks();
    mockAuth.mockResolvedValue({ user: { id: userId } });
  });

  it("returns 401 when unauthenticated", async () => {
    mockAuth.mockResolvedValue(null);

    const response = await requestShoot();

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(mockGetShootWithAccess).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed shoot ids", async () => {
    const response = await requestShoot("bad-id");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid shootId" });
    expect(mockGetShootWithAccess).not.toHaveBeenCalled();
  });

  it.each([
    ["forbidden", 403, "Forbidden"],
    ["not-found", 404, "Shoot not found"],
  ])("returns %s as status %i", async (result, status, error) => {
    mockGetShootWithAccess.mockResolvedValue(result);

    const response = await requestShoot();

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
  });

  it.each([
    ["creator", userId, "1"],
    ["participant", "other-user", null],
  ])("returns a private shoot response for the %s", async (_role, createdBy, scoreSync) => {
    const shoot = createTestShootData({ id: validShootId, createdBy });
    mockGetShootWithAccess.mockResolvedValue(shoot);

    const response = await requestShoot();

    expect(mockGetShootWithAccess).toHaveBeenCalledWith({ shootId: validShootId, userId });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Score-Sync")).toBe(scoreSync);
    expect(await response.json()).toEqual(JSON.parse(JSON.stringify(shoot)));
  });

  it("returns 500 when the shoot read fails", async () => {
    const logError = jest.spyOn(console, "error").mockImplementation(() => {});
    mockGetShootWithAccess.mockRejectedValue(new Error("Read failed"));

    const response = await requestShoot();
    logError.mockRestore();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});
