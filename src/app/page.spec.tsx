jest.mock("@/db/client", () => ({}));
jest.mock("@/lib/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "1", name: "Test", email: "test@test.com" },
  }),
}));
jest.mock("@/server/users", () => ({
  listUsers: jest.fn().mockResolvedValue({
    users: [{ id: "2", name: "Teammate" }],
    companions: [{ id: "2", name: "Teammate", sharedShoots: 2 }],
  }),
}));
const mockCookieGet = jest.fn();
jest.mock("@/server/getShoot", () => ({
  getResumableShootId: jest.fn().mockResolvedValue("shoot-123"),
}));

jest.mock("next/headers", () => ({
  cookies: jest.fn().mockResolvedValue({
    get: mockCookieGet,
  }),
}));

const mockSetupPage = jest.fn((props: unknown) => {
  void props;
  return <div data-testid="setup-page" />;
});

jest.mock("@/components/setup/SetupPage", () => ({
  SetupPage: (props: unknown) => mockSetupPage(props),
}));

import Home from "./page";
import { listUsers } from "@/server/users";
import { getResumableShootId } from "@/server/getShoot";

describe("Home Page", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCookieGet.mockReturnValue(undefined);
  });

  it("should export a default async function", () => {
    expect(typeof Home).toBe("function");
  });

  it("should resolve to a valid element", async () => {
    const result = await Home();
    expect(result).toBeTruthy();
  });

  it("passes the active shoot cookie to setup", async () => {
    mockCookieGet.mockReturnValue({ value: "shoot-123" });

    const result = await Home();

    expect(mockCookieGet).toHaveBeenCalledWith("active_shoot");
    expect(getResumableShootId).toHaveBeenCalledWith("shoot-123", "1");
    expect(result.props.activeShootId).toBe("shoot-123");
  });

  it("hides Resume when the cookie refers to a shoot that cannot be resumed", async () => {
    mockCookieGet.mockReturnValue({ value: "deleted" });
    jest.mocked(getResumableShootId).mockResolvedValueOnce(undefined);
    expect((await Home()).props.activeShootId).toBeUndefined();
  });

  it("passes the archer directory and the current user's companions to setup", async () => {
    const result = await Home();

    expect(listUsers).toHaveBeenCalledWith("1");
    expect(result.props.companions).toEqual([
      { id: "2", name: "Teammate", sharedShoots: 2 },
    ]);
    expect(result.props.users).toEqual([{ id: "2", name: "Teammate" }]);
    expect(result.props.currentUser).toEqual({
      id: "1",
      name: "Test",
      email: "test@test.com",
    });
  });
});
