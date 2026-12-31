import { renderPage } from "@/testFixtures/renderPage";
import { fireEvent, screen, within } from "@testing-library/react";
import { HistoryPage } from "./HistoryPage";
import type { IShoot } from "@/models";
import { createTestShootData, testUser } from "@/testFixtures/shoot";

const mockPush = jest.fn();
let mockShoots: IShoot[] = [];
let mockLoading = false;
let mockError = false;
const mockRefetch = jest.fn();

jest.mock("@/fonts/oswald", () => ({ oswald: { className: "oswald" } }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("@/hooks/queries", () => ({
  useGetParticipatedShoots: () => ({
    data: mockShoots,
    isLoading: mockLoading,
    isError: mockError,
    refetch: mockRefetch,
  }),
  useDeleteAccount: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateUsername: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockLoading = false;
  mockError = false;
  mockShoots = [
    createTestShootData({ id: "shoot-3", createdAt: "2026-01-03T10:00:00Z" }),
    createTestShootData({
      id: "shoot-2",
      createdBy: "user-2",
      createdAt: "2026-01-02T10:00:00Z",
    }),
    createTestShootData(),
  ];
});

const renderHistory = () =>
  renderPage(<HistoryPage currentUserId={testUser.id} />);

it("shows a retry instead of an empty history when retrieval fails", () => {
  mockError = true;
  mockShoots = [];
  renderHistory();
  expect(screen.getByText("Unable to load history")).toBeInTheDocument();
  expect(screen.queryByText("No shoot history yet")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});

it("retains cached history with a refresh warning when the connection fails", () => {
  mockError = true;
  renderHistory();
  expect(screen.getAllByRole("article")).toHaveLength(3);
  expect(screen.getByRole("status")).toHaveTextContent("Showing saved results");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(mockRefetch).toHaveBeenCalledTimes(1);
});
beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = jest.fn();
  global.ResizeObserver = jest.fn().mockImplementation(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn(),
  }));
});

it("shows every shoot once in server order and preserves relationship filters", () => {
  renderHistory();
  expect(screen.getAllByRole("article")).toHaveLength(3);
  expect(screen.getAllByText("Your score")).toHaveLength(3);
  const timeline = screen.getByRole("list", { name: "Shoot timeline" });
  const dates = Array.from(
    timeline.querySelectorAll("time"),
    (time) => time.dateTime,
  );
  expect(
    screen
      .getAllByRole("article")
      .every((article) => !article.querySelector("time")),
  ).toBe(true);
  expect(dates).toEqual([
    "2026-01-03T10:00:00.000Z",
    "2026-01-02T10:00:00.000Z",
    "2026-01-01T10:00:00.000Z",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Shot 1" }));
  expect(screen.getAllByRole("article")).toHaveLength(1);
  fireEvent.click(
    within(screen.getByRole("article")).getByRole("button", {
      name: /^Open shoot/,
    }),
  );
  expect(mockPush).toHaveBeenCalledWith("/shoot/summary/shoot-2");
  fireEvent.click(screen.getByRole("button", { name: "Tracked 2" }));
  expect(screen.getAllByRole("article")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Tracked 2" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

it("opens summary routes and hosts no trends controls", () => {
  renderHistory();
  expect(
    screen.queryByRole("button", { name: "Trends" }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    within(screen.getAllByRole("article")[0]).getByRole("button", {
      name: /^Open shoot/,
    }),
  );
  expect(mockPush).toHaveBeenCalledWith("/shoot/summary/shoot-3");
});

it("shows loading, an empty history and a useful way back to setup", () => {
  mockLoading = true;
  const { rerender } = renderHistory();
  expect(
    screen.getByRole("status", { name: "Loading your shoot history" }),
  ).toBeInTheDocument();
  mockLoading = false;
  mockShoots = [];
  rerender(<HistoryPage currentUserId={testUser.id} />);
  expect(screen.getByText("No shoot history yet")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "New shoot" }));
  expect(mockPush).toHaveBeenCalledWith("/");
});

it("shows an empty filter without discarding the other history entries", () => {
  mockShoots = [createTestShootData({ createdBy: "user-2" })];
  renderHistory();
  fireEvent.click(screen.getByRole("button", { name: "Tracked 0" }));
  expect(screen.getByText("No Tracked Shoots")).toBeInTheDocument();
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "All 1" }));
  expect(screen.getByRole("article")).toBeInTheDocument();
});

it("offers no deletion controls in history", () => {
  renderHistory();
  expect(
    screen.queryByRole("button", { name: /delete/i }),
  ).not.toBeInTheDocument();
});
