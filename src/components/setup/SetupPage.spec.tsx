import { renderPage } from "@/testFixtures/renderPage";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import Cookies from "js-cookie";
import { useScoreSync } from "@/offline/useScoreSync";
import { SetupPage } from "./SetupPage";

const mockPush = jest.fn();
let mockPendingShoot: { id: string; local?: { currentStation: number; syncVersion?: 1 } } | null = null;

jest.mock("dexie-react-hooks", () => ({ useLiveQuery: () => mockPendingShoot }));
jest.mock("@/offline/storage", () => ({ localDb: { pendingScores: { where: () => ({ equals: () => ({ count: async () => mockPendingShoot ? 1 : 0 }) }) } } }));
jest.mock("@/offline/scoreQueue", () => ({ getLocalShoot: jest.fn(async () => undefined) }));
jest.mock("@/components/shared/ScoreRecovery", () => ({ ScoreRecovery: ({ shootId }: { shootId: string }) => <button>Recover {shootId}</button> }));
jest.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "user-1" }, expires: "2099-01-01" } }) }));
jest.mock("@/offline/useScoringAccess", () => ({ useScoringAccess: () => true }));
jest.mock("@/offline/useScoreSync", () => ({ useScoreSync: jest.fn(() => ({})) }));

jest.mock("@/fonts/oswald", () => ({
  oswald: { className: "font-oswald" },
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

jest.mock("js-cookie", () => ({
  set: jest.fn(),
}));

jest.mock("./AddUsernameDialog", () => ({
  AddUsernameDialog: () => <div data-testid="add-username-dialog" />,
}));

const mockCurrentUser = {
  id: "user-1",
  name: "Alice",
  email: "alice@example.com",
};

const mockUsers = [
  mockCurrentUser,
  {
    id: "user-2",
    name: "Bob",
    email: "bob@example.com",
  },
];

// Radix scrolls the selected item and observes its popup in a real browser.
beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = jest.fn();
  global.ResizeObserver = jest.fn().mockImplementation(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn(),
  }));
});

const chooseOption = (label: string, option: string) => {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), {
    key: "ArrowDown",
  });
  fireEvent.click(screen.getByRole("option", { name: option }));
};

describe("SetupPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPendingShoot = null;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "shoot-123" }),
    }) as typeof fetch;
  });

  it("creates a shoot with a registered archer and navigates with the client router", async () => {
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);

    fireEvent.change(screen.getByLabelText("Add archer by name"), {
      target: { value: "Bob" },
    });
    fireEvent.click(screen.getByText("Bob"));
    fireEvent.click(screen.getByText("Start Shoot"));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/shoot",
        expect.objectContaining({
          method: "post",
          body: JSON.stringify({
            clubId: "carrowmore",
            participants: [
              { userId: "user-1", pegColor: "red" },
              { userId: "user-2", pegColor: "red" },
            ],
          }),
        }),
      );
      expect(Cookies.set).toHaveBeenCalledWith("active_shoot", "shoot-123");
      expect(mockPush).toHaveBeenCalledWith("/shoot/shoot-123/1");
    });
  });

  it("adds a frequent companion as a member and restores the shortcut on removal", async () => {
    const companion = { ...mockUsers[1], name: "Bob Lee Taylor" };
    renderPage(
      <SetupPage
        users={[mockCurrentUser, companion]}
        companions={[companion]}
        currentUser={mockCurrentUser}
      />,
    );

    const add = screen.getByRole("button", { name: "Add Bob Lee Taylor" });
    expect(add).toHaveTextContent(/^Bob$/);
    expect(add).toHaveAttribute("title", "Bob Lee Taylor");
    expect(screen.queryByText("Find a member or add a guest.")).toBeNull();
    fireEvent.click(add);
    expect(screen.queryByRole("group", { name: "Frequent companions" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Peg for Bob Lee Taylor" }))
      .toHaveTextContent("Red peg");
    expect(global.fetch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove Bob Lee Taylor" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Bob Lee Taylor" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Shoot" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).participants)
      .toEqual([
        { userId: "user-1", pegColor: "red" },
        { userId: "user-2", pegColor: "red" },
      ]);
  });

  it("keeps search and companion suggestions in sync", () => {
    renderPage(
      <SetupPage users={mockUsers} companions={mockUsers} currentUser={mockCurrentUser} />,
    );

    expect(screen.queryByRole("button", { name: "Add Alice" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add Bob" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Add archer by name"), {
      target: { value: "Bob" },
    });
    expect(screen.queryByRole("button", { name: "Add Bob" })).toBeNull();
    fireEvent.click(screen.getByText("Bob"));
    expect(screen.queryByRole("group", { name: "Frequent companions" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Bob" })).toBeEnabled();
  });

  it.each(["7", "007", "#007"])("adds a registered archer by number %s", (query) => {
    const member = { ...mockUsers[1], userNumber: 7 };
    renderPage(
      <SetupPage users={[mockCurrentUser, member]} currentUser={mockCurrentUser} />,
    );

    const input = screen.getByLabelText("Add archer by name");
    fireEvent.change(input, { target: { value: query } });
    expect(screen.getByText("#007")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add archer" }));
    expect(screen.getByRole("button", { name: "Remove Bob" })).toBeEnabled();
    fireEvent.change(input, { target: { value: query } });
    expect(screen.getByRole("button", { name: "Add archer" })).toBeDisabled();
  });

  it.each([
    ["7", ["#007", "#017", "#027", "#037"]],
    ["#0007", ["#007"]],
  ])("shows the member submitted by %s first and only once", (query, expectedResults) => {
    const members = [17, 27, 37, 47, 7].map((userNumber) => ({
      ...mockUsers[1],
      id: `user-${userNumber}`,
      name: `Archer ${userNumber}`,
      userNumber,
    }));
    renderPage(<SetupPage users={members} currentUser={mockCurrentUser} />);
    const input = screen.getByLabelText("Add archer by name");
    fireEvent.change(input, { target: { value: query } });

    const results = screen.getAllByText(/^#\d+$/).map((result) => result.textContent);
    expect(results).toEqual(expectedResults);
    fireEvent.submit(input.closest("form")!);
    expect(screen.getByRole("button", { name: "Remove Archer 7" })).toBeEnabled();
  });

  it("prefers an exact numeric name unless the member number has a # prefix", () => {
    const members = [
      { ...mockUsers[1], userNumber: 7 },
      { ...mockUsers[1], id: "user-3", name: "007", userNumber: 8 },
    ];
    renderPage(<SetupPage users={members} currentUser={mockCurrentUser} />);
    const input = screen.getByLabelText("Add archer by name");
    fireEvent.change(input, { target: { value: "007" } });
    fireEvent.click(screen.getByRole("button", { name: "Add archer" }));
    expect(screen.getByRole("button", { name: "Remove 007" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove 007" }));
    fireEvent.change(input, { target: { value: "#007" } });
    fireEvent.click(screen.getByRole("button", { name: "Add archer" }));
    expect(screen.getByRole("button", { name: "Remove Bob" })).toBeEnabled();
  });

  it("shows a resume action when there is an active shoot", async () => {
    renderPage(
      <SetupPage
        activeShootId="shoot-123"
        users={mockUsers}
        currentUser={mockCurrentUser}
      />,
    );

    fireEvent.click(screen.getByText("Resume Shoot"));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/shoot/shoot-123/1"));
    expect(global.fetch).not.toHaveBeenCalled();
    expect(Cookies.set).not.toHaveBeenCalled();
  });

  it("shows one normal resume action for pending scores and blocks new shoots", async () => {
    mockPendingShoot = { id: "shoot-pending", local: { currentStation: 3, syncVersion: 1 } };
    renderPage(<SetupPage activeShootId="shoot-active" users={mockUsers} currentUser={mockCurrentUser} />);
    expect(useScoreSync).toHaveBeenCalledWith("shoot-pending", mockCurrentUser.id, "background");
    expect(screen.getAllByRole("button", { name: "Resume Shoot" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Recover/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Shoot" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Resume Shoot" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/shoot/shoot-pending/3"));
  });

  it("includes guest names when creating a shoot", async () => {
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);

    fireEvent.change(screen.getByLabelText("Add archer by name"), {
      target: { value: "  Charlie  " },
    });
    fireEvent.click(screen.getByText('Add guest "Charlie"'));
    fireEvent.click(screen.getByText("Start Shoot"));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/shoot",
        expect.objectContaining({
          method: "post",
          body: JSON.stringify({
            clubId: "carrowmore",
            participants: [
              { userId: "user-1", pegColor: "red" },
              { guestName: "Charlie", pegColor: "red" },
            ],
          }),
        }),
      );
    });
  });

  it("uses a refreshed account name without losing the selected peg", () => {
    const { rerender } = renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);
    chooseOption("Peg for Alice", "Yellow peg");
    const renamed = { ...mockCurrentUser, name: "Alex" };
    rerender(<SetupPage users={[renamed]} currentUser={renamed} />);

    fireEvent.change(screen.getByLabelText("Add archer by name"), { target: { value: "alex" } });
    expect(screen.getByRole("button", { name: "Add archer" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Peg for Alex" })).toHaveTextContent("Yellow peg");
  });

  it("rejects guest names that match selected archers after trimming and ignoring case", () => {
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);

    const input = screen.getByLabelText("Add archer by name");
    const add = screen.getByRole("button", { name: "Add archer" });

    fireEvent.change(input, { target: { value: "Bob" } });
    fireEvent.click(add);
    fireEvent.change(input, { target: { value: "Charlie" } });
    fireEvent.click(add);

    expect(input).toHaveValue("");
    expect(screen.getByRole("button", { name: "Remove Bob" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Remove Charlie" })).toBeEnabled();

    for (const name of ["Alice", "Bob", "Charlie"]) {
      fireEvent.change(input, { target: { value: `  ${name.toUpperCase()}  ` } });
      expect(add).toBeDisabled();
      expect(screen.queryByRole("button", { name: /Add guest/ })).toBeNull();
    }
  });

  it("uses the signed-in archer's fallback name even without a directory entry", () => {
    renderPage(
      <SetupPage users={[]} currentUser={{ ...mockCurrentUser, name: null }} />,
    );

    expect(screen.getByText(mockCurrentUser.email)).toBeInTheDocument();
    expect(screen.getByTestId("add-username-dialog")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Add archer by name"), {
      target: { value: mockCurrentUser.email },
    });
    expect(screen.getByRole("button", { name: "Add archer" })).toBeDisabled();
  });

  it("allows the signed-in archer to start a solo shoot", async () => {
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);

    fireEvent.click(screen.getByText("Start Shoot"));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/shoot",
        expect.objectContaining({
          method: "post",
          body: JSON.stringify({
            clubId: "carrowmore",
            participants: [{ userId: "user-1", pegColor: "red" }],
          }),
        }),
      );
    });
  });

  it("includes the current user's selected peg colour", async () => {
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);

    chooseOption("Peg for Alice", "Yellow peg");
    fireEvent.click(screen.getByText("Start Shoot"));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/shoot",
        expect.objectContaining({
          method: "post",
          body: JSON.stringify({
            clubId: "carrowmore",
            participants: [{ userId: "user-1", pegColor: "yellow" }],
          }),
        }),
      );
    });
  });

  it("keeps peg editing separate from archer identity and removal", () => {
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);

    fireEvent.change(screen.getByLabelText("Add archer by name"), {
      target: { value: "Alexandra Montgomery" },
    });
    fireEvent.click(screen.getByText('Add guest "Alexandra Montgomery"'));

    fireEvent.click(screen.getByText("Alexandra Montgomery"));
    expect(
      screen.getByRole("combobox", { name: "Peg for Alexandra Montgomery" }),
    ).toHaveTextContent("Red peg");
    expect(
      screen.queryByRole("button", { name: "Remove Alice" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Alexandra Montgomery" }),
    );
    expect(
      screen.queryByRole("combobox", { name: "Peg for Alexandra Montgomery" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Peg for Alice" })).toHaveTextContent("Red peg");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("shows club-specific pegs and normalises incompatible selections when changing club", () => {
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);

    chooseOption("Club", "Marble Archers");
    const peg = screen.getByRole("combobox", { name: "Peg for Alice" });
    expect(peg).toHaveTextContent("Yellow peg");
    fireEvent.keyDown(peg, { key: "ArrowDown" });
    expect(screen.getAllByRole("option").map((option) => option.textContent))
      .toEqual(["Yellow peg", "Blue peg", "Black peg"]);
    fireEvent.click(screen.getByRole("option", { name: "Blue peg" }));

    chooseOption("Club", "Carrowmore Archery");
    expect(peg).toHaveTextContent("Red peg");
    fireEvent.keyDown(peg, { key: "ArrowDown" });
    expect(screen.queryByRole("option", { name: "Blue peg" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Red peg" }));
  });

  it("explains the guest name limit and clears the validation when corrected", () => {
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);
    const search = screen.getByLabelText("Add archer by name");
    fireEvent.change(search, { target: { value: "A".repeat(50) } });
    expect(screen.getByRole("button", { name: "Add archer" })).toBeEnabled();
    fireEvent.change(search, { target: { value: "A".repeat(51) } });
    expect(screen.getByRole("button", { name: "Add archer" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("50 characters or fewer");
    expect(search).toHaveAttribute("aria-invalid", "true");
    expect(search).toHaveAttribute("aria-describedby", screen.getByRole("alert").id);
    fireEvent.change(search, { target: { value: "Charlie" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(search).not.toHaveAttribute("aria-describedby");
    expect(search).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByRole("button", { name: "Add archer" })).toBeEnabled();
  });

  it.each(["server", "network"])("retains the draft and allows retry after a %s creation failure", async failure => {
    const fetchMock = global.fetch as jest.Mock;
    if (failure === "server") fetchMock.mockResolvedValueOnce({ ok: false });
    else fetchMock.mockRejectedValueOnce(new Error("Offline"));
    renderPage(<SetupPage users={mockUsers} currentUser={mockCurrentUser} />);
    fireEvent.change(screen.getByLabelText("Add archer by name"), { target: { value: "QA Guest" } });
    fireEvent.click(screen.getByRole("button", { name: "Add archer" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Shoot" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be started");
    expect(screen.getByText("QA Guest")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Shoot" })).toBeEnabled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(Cookies.set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start Shoot" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/shoot/shoot-123/1"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).participants).toContainEqual({ guestName: "QA Guest", pegColor: "red" });
  });

  it("disables editing and prevents another start while a shoot is being created", async () => {
    let finishCreate!: (response: unknown) => void;
    (global.fetch as jest.Mock).mockReturnValue(
      new Promise((resolve) => {
        finishCreate = resolve;
      }),
    );
    renderPage(
      <SetupPage users={mockUsers} companions={[mockUsers[1]]} currentUser={mockCurrentUser} />,
    );

    const start = screen.getByRole("button", { name: "Start Shoot" });
    fireEvent.click(start);
    await waitFor(() => expect(start).toBeDisabled());
    expect(screen.getByRole("button", { name: "Add Bob" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Club" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Peg for Alice" })).toBeDisabled();
    expect(screen.getByLabelText("Add archer by name")).toBeDisabled();
    fireEvent.click(start);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    finishCreate({ ok: true, json: async () => ({ id: "shoot-123" }) });
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith("/shoot/shoot-123/1"),
    );
  });
});
