import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NavDrawer } from "./NavDrawer";
import { Theme } from "@radix-ui/themes";

const mockPush = jest.fn();
const mockRefresh = jest.fn();
const mockSignOut = jest.fn();
const mockSessionUpdate = jest.fn();
const mockDeleteAccount = jest.fn();
const mockUpdateUsername = jest.fn();
const mockCookiesRemove = jest.fn();
let mockSessionName: string | null = "Paul";
let mockSessionUserNumber: number | null | undefined;
let mockPendingCount = 0;
let mockPendingRead: () => Promise<number> = async () => mockPendingCount;

jest.mock("@/fonts/oswald", () => ({ oswald: { className: "oswald" } }));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));
jest.mock("next-auth/react", () => ({
  useSession: () => ({
    data: {
      user: {
        id: "user-1",
        name: mockSessionName,
        ...(mockSessionUserNumber === undefined
          ? {}
          : { userNumber: mockSessionUserNumber }),
      },
    },
    update: mockSessionUpdate,
  }),
  signOut: (...args: unknown[]) => mockSignOut(...args),
}));
jest.mock("js-cookie", () => ({
  __esModule: true,
  default: { remove: (...args: unknown[]) => mockCookiesRemove(...args) },
}));
jest.mock("@/hooks/queries", () => ({
  useDeleteAccount: jest.requireActual("@/hooks/queries").useDeleteAccount,
  useUpdateUsername: () => ({
    mutateAsync: mockUpdateUsername,
    isPending: false,
  }),
}));
jest.mock("dexie-react-hooks", () => ({ useLiveQuery: () => mockPendingCount }));
jest.mock("@/offline/storage", () => ({ localDb: { pendingScores: { where: () => ({ equals: () => ({ count: () => mockPendingRead() }) }) } } }));
jest.mock("@/offline/scoreQueue", () => ({
  ScoreQueueError: class ScoreQueueError extends Error {},
  hasPendingScores: async () => (await mockPendingRead()) > 0,
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockSessionName = "Paul";
  mockSessionUserNumber = undefined;
  mockPendingCount = 0;
  mockPendingRead = async () => mockPendingCount;
  mockSignOut.mockResolvedValue(undefined);
  queryClient.clear();
  global.fetch = mockDeleteAccount.mockResolvedValue(new Response("{}"));
});

const renderDrawer = () =>
  render(
    <QueryClientProvider client={queryClient}><Theme><NavDrawer /></Theme></QueryClientProvider>,
  );

const openDrawer = () => {
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
};

it("opens the drawer showing account, navigation and account actions", () => {
  renderDrawer();
  expect(screen.queryByText("History")).not.toBeInTheDocument();
  openDrawer();
  expect(screen.getByText("Paul")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Edit name" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "History" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Trends" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Log out" })).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Delete account" }),
  ).toBeInTheDocument();
});

it.each([
  [1, "User number 001"],
  [23, "User number 023"],
  [1000, "User number 1000"],
])("shows user number %i with at least three digits", (number, label) => {
  mockSessionUserNumber = number;
  renderDrawer();
  openDrawer();

  expect(screen.getByText(label)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
  expect(screen.queryByText(label)).not.toBeInTheDocument();
});

it.each([undefined, null])("hides user number when unavailable (%s)", (number) => {
  mockSessionUserNumber = number;
  renderDrawer();
  openDrawer();

  expect(screen.queryByText(/User number/)).not.toBeInTheDocument();
});

it("navigates to history and trends and closes the drawer", () => {
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  expect(mockPush).toHaveBeenCalledWith("/history");
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Trends" }));
  expect(mockPush).toHaveBeenCalledWith("/trends");
});

it("edits the username inline and refreshes the session", async () => {
  mockUpdateUsername.mockResolvedValue(undefined);
  mockSessionUpdate.mockResolvedValue(undefined);
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
  const input = screen.getByRole("textbox", { name: "Name" });
  fireEvent.change(input, { target: { value: "Robin" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(mockUpdateUsername).toHaveBeenCalledWith({ name: "Robin" }),
  );
  await waitFor(() => expect(mockSessionUpdate).toHaveBeenCalled());
  expect(mockRefresh).toHaveBeenCalled();
});

it("logs out clearing the active shoot cookie", async () => {
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  await waitFor(() =>
    expect(mockSignOut).toHaveBeenCalledWith({ redirectTo: "/login" }),
  );
  expect(mockCookiesRemove).toHaveBeenCalledWith("active_shoot");
});

it("warns before signing out while local scores are pending", async () => {
  mockPendingCount = 2;
  const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining("2 unsynced scores")));
  expect(mockSignOut).not.toHaveBeenCalled();
  confirm.mockRestore();
});

it("rechecks before sign-out and warns when the queue cannot be read", async () => {
  mockPendingRead = async () => { throw new Error("storage unavailable"); };
  const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining("could not be checked")));
  expect(mockSignOut).not.toHaveBeenCalled();
  confirm.mockRestore();
});

it("blocks account deletion when scores arrive after the dialog opens", async () => {
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
  mockPendingCount = 1;
  mockPendingRead = async () => 1;
  fireEvent.change(screen.getByPlaceholderText("Paul"), { target: { value: "Paul" } });
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("unsynced scores on this device");
  expect(mockDeleteAccount).not.toHaveBeenCalled();
});

it("keeps account deletion pending and disables cancellation while checking local scores", async () => {
  let finishPendingCheck!: (count: number) => void;
  mockPendingRead = () => new Promise(resolve => { finishPendingCheck = resolve; });
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
  fireEvent.change(screen.getByPlaceholderText("Paul"), { target: { value: "Paul" } });
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled());
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByText("Delete your account?")).toBeInTheDocument();
  expect(mockDeleteAccount).not.toHaveBeenCalled();
  finishPendingCheck(0);
  await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledWith("/api/user", expect.objectContaining({
    method: "DELETE", body: JSON.stringify({ userId: "user-1" }),
  })));
});

it("prevents account deletion while local scores are pending", () => {
  mockPendingCount = 1;
  renderDrawer();
  openDrawer();
  expect(screen.getByRole("button", { name: "Delete account" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("unsynced scores on this device");
});

it("requires typing the user's name before account deletion", async () => {
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
  const confirmButton = screen.getByRole("button", { name: "Delete account" });
  expect(confirmButton).toBeDisabled();
  const input = screen.getByPlaceholderText("Paul");
  fireEvent.change(input, { target: { value: "wrong" } });
  expect(confirmButton).toBeDisabled();
  fireEvent.change(input, { target: { value: "paul" } });
  expect(confirmButton).toBeEnabled();
  fireEvent.click(confirmButton);
  await waitFor(() => expect(mockDeleteAccount).toHaveBeenCalledWith("/api/user", expect.objectContaining({
    method: "DELETE", body: JSON.stringify({ userId: "user-1" }),
  })));
  await waitFor(() =>
    expect(mockSignOut).toHaveBeenCalledWith({ redirectTo: "/login" }),
  );
});

it("falls back to the DELETE keyword when the user has no name", () => {
  mockSessionName = null;
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
  const confirmButton = screen.getByRole("button", { name: "Delete account" });
  const input = screen.getByPlaceholderText("DELETE");
  fireEvent.change(input, { target: { value: "delete" } });
  expect(confirmButton).toBeDisabled();
  fireEvent.change(input, { target: { value: "DELETE" } });
  expect(confirmButton).toBeEnabled();
});

it("surfaces an error and stays signed in when deletion fails", async () => {
  mockDeleteAccount.mockRejectedValue(new Error("boom"));
  renderDrawer();
  openDrawer();
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
  const input = screen.getByPlaceholderText("Paul");
  fireEvent.change(input, { target: { value: "Paul" } });
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(
      "could not be deleted",
    ),
  );
  expect(mockSignOut).not.toHaveBeenCalled();
});
