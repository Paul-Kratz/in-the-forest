jest.mock("@/lib/auth", () => ({
  auth: jest.fn().mockResolvedValue({
    user: { id: "user-1", name: "Alice" },
  }),
}));

jest.mock("@/components/pages/ShootPage", () => ({
  ShootPage: ({
    currentStation,
    shootId,
  }: {
    currentStation: number;
    shootId: string;
  }) => (
    <div data-shoot-id={shootId} data-testid="shoot-page">
      {currentStation}
    </div>
  ),
}));

import ShootSession from "./page";

describe("/shoot/[shootId]/[roundNumber]", () => {
  it("renders a shoot using the route shoot id", async () => {
    const result = await ShootSession({
      params: Promise.resolve({ shootId: "shoot-123", roundNumber: "3" }),
    });

    expect(result).toBeTruthy();
    expect(result.props.shootId).toBe("shoot-123");
    expect(result.props.currentStation).toBe(3);
  });

  it.each(["NaN", "wat", "1.5", "-1", "0", "01", "9007199254740993"])(
    "marks non-canonical or unsafe station %s as invalid",
    async (roundNumber) => {
      const result = await ShootSession({
        params: Promise.resolve({ shootId: "shoot-123", roundNumber }),
      });
      expect(result.props.currentStation).toBe(0);
    },
  );
});
