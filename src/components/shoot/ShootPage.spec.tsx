import { formats } from "@/lib/scoringFormats";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ShootPage } from "./ShootPage";
import ShootSession from "@/app/shoot/[shootId]/[roundNumber]/page";
import type { LocalShoot } from "@/offline/storage";
import type { IShoot, IUser, ShootParticipant } from "@/models";

const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockRefetch = jest.fn();
const mockSaveLocalScore = jest.fn();
const mockSavePosition = jest.fn();
let mockLoading = false;
let mockFetchedAfterMount = true;
let mockError = false;
let mockLocalShoot: LocalShoot | null = null;
let mockPendingCount = 0;
let mockObservedCommit: number | undefined;
const mockSync = jest.fn();
let mockSyncReady = true;
let mockReadFailed = false;

jest.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { id: "user-1" } },
    status: "authenticated",
  }),
}));

jest.mock("@/lib/auth", () => ({
  auth: jest.fn().mockResolvedValue({ user: { id: "user-1", name: "Alice" } }),
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
}));

jest.mock("@/fonts/oswald", () => ({ oswald: { className: "font-oswald" } }));

jest.mock("@radix-ui/themes", () => ({
  Button: ({
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  ScrollArea: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

jest.mock("@/hooks/queries", () => ({
  useGetShoot: () => ({
    data: { shoot: mockShootData, local: mockLocalShoot },
    isFetchedAfterMount: mockFetchedAfterMount,
    isFetching: !mockFetchedAfterMount,
    isLoading: mockLoading,
    isError: mockError,
    refetch: mockRefetch,
  }),
  useDeleteAccount: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateUsername: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

jest.mock("dexie-react-hooks", () => ({
  useLiveQuery: (_read: unknown, [, , commit]: unknown[]) =>
    mockReadFailed
      ? null
      : mockLocalShoot && {
          local: mockLocalShoot,
          pending: mockPendingCount > 0,
          commit: mockObservedCommit ?? commit,
        },
}));

jest.mock("@/offline/useScoreSync", () => ({
  useScoreSync: (id?: string) =>
    id && mockSyncReady ? { syncNow: mockSync } : {},
}));

jest.mock("@/offline/scoreQueue", () => ({
  ScoreQueueError: class extends Error {},
  savePosition: (...args: unknown[]) => mockSavePosition(...args),
  saveLocalScore: (...args: unknown[]) => mockSaveLocalScore(...args),
}));

jest.mock("./OptionsDropdown", () => ({
  OptionsDropdown: ({ disableExit }: { disableExit?: boolean }) => (
    <button type="button" disabled={disableExit}>
      Options
    </button>
  ),
}));

jest.mock("@/components/navigation/NavDrawer", () => ({
  NavDrawer: () => <button type="button">Open menu</button>,
}));

jest.mock("./ParticipantSelector", () => ({
  ParticipantSelector: ({
    selectedParticipantId,
    participants,
    onSelect,
    disabled,
  }: {
    selectedParticipantId: string;
    participants: ShootParticipant[];
    onSelect: (id: string) => void;
    disabled?: boolean;
  }) => (
    <div>
      <span data-testid="selected-participant">{selectedParticipantId}</span>
      {participants.map((participant) => (
        <button
          key={participant.id}
          disabled={disabled}
          onClick={() => onSelect(participant.id)}
        >
          Select {participant.displayName}
        </button>
      ))}
    </div>
  ),
}));

jest.mock("./StationNavigationCard", () => ({
  StationNavigationCard: ({
    onStationChange,
    disabled,
  }: {
    onStationChange: (station: number) => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={() => onStationChange(2)}>
      Next station
    </button>
  ),
}));

jest.mock("./ExitDialog", () => ({
  ExitDialog: ({ triggerComponent }: { triggerComponent: React.ReactNode }) =>
    triggerComponent,
}));

const user: IUser = {
  id: "user-1",
  name: "Alice",
  email: "alice@example.com",
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
};

const mockShoot: IShoot = {
  id: "shoot-1",
  __v: 0,
  schemaVersion: 1,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
  firstScoredAt: null,
  completedAt: null,
  createdBy: "user-1" as never,
  clubId: "carrowmore",
  totalStations: 10,
  completed: false,
  notes: null,
  participantCount: 1,
  scoredCount: 0,
  totalScoreSlots: 10,
  participants: [
    {
      id: "participant-1",
      user: { id: "user-1", name: "Alice" },
      guestName: null,
      guestNameNormalized: null,
      pegColor: "red",
      joinedAt: new Date("2026-01-01"),
      scores: [{ roundNumber: 1, score: null, scoredAt: null }],
      totalScore: 0,
      scoredCount: 0,
    },
  ],
};

let mockShootData = mockShoot;

const localFor = (
  shoot = mockShootData,
  selectedParticipantId: string | null = "participant-1",
  currentStation = 1,
): LocalShoot => ({
  id: shoot.id,
  userId: user.id,
  shoot,
  currentStation,
  selectedParticipantId,
  syncVersion: 1,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockLoading = false;
  mockSyncReady = true;
  mockReadFailed = false;
  mockFetchedAfterMount = true;
  mockError = false;
  mockShootData = mockShoot;
  mockLocalShoot = localFor();
  mockPendingCount = 0;
  mockObservedCommit = undefined;
  mockSaveLocalScore.mockResolvedValue(undefined);
  mockSavePosition.mockImplementation(
    async (_id, _user, currentStation, selectedParticipantId) => {
      mockLocalShoot = localFor(
        mockShootData,
        selectedParticipantId,
        currentStation,
      );
    },
  );
});

const createGroupShoot = (): IShoot => ({
  ...mockShoot,
  participantCount: 3,
  participants: ["Alice", "Bob", "Carol"].map((name, index) => ({
    ...mockShoot.participants[0],
    id: `participant-${index + 1}`,
    user: { id: `user-${index + 1}`, name },
    scores: [
      { roundNumber: 1, score: index === 1 ? 0 : null, scoredAt: null },
      { roundNumber: 2, score: null, scoredAt: null },
    ],
  })),
});

it("keeps loading and failed retrieval inside the scorebook and offers retry/navigation", () => {
  mockLoading = true;
  const props = { currentUser: user, shootId: "shoot-1", currentStation: 1 };
  const { rerender } = render(<ShootPage {...props} />);
  expect(
    screen.getByRole("status", { name: "Loading shoot" }),
  ).toBeInTheDocument();
  mockLoading = false;
  mockSyncReady = true;
  mockError = true;
  rerender(<ShootPage {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(mockRefetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Back to setup" }));
  expect(mockPush).toHaveBeenCalledWith("/");
});

describe("ShootPage local-first scoring", () => {
  it("does not display cached scores while access is being checked", () => {
    mockFetchedAfterMount = false;
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    expect(
      screen.getByRole("status", { name: "Loading shoot" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "20 Kill" }),
    ).not.toBeInTheDocument();
  });

  it("opens a linked station and resets the previous station’s archer", async () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData, "participant-2", 1);
    render(
      <ShootPage currentStation={2} currentUser={user} shootId="shoot-1" />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "20 Kill" })).toBeEnabled(),
    );
    expect(mockSavePosition).toHaveBeenCalledWith("shoot-1", user.id, 2, null);
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-1",
    );
  });

  it("uses the saved rules on resume even when the club default differs", async () => {
    const scoringFormat = formats.find(f => f.id === "ifaf_sbg");
    mockLocalShoot = localFor({ ...mockShoot, scoringFormat });
    mockPendingCount = 1;
    render(<ShootPage currentStation={1} currentUser={user} shootId="shoot-1" resume />);
    fireEvent.click(screen.getByRole("button", { name: "24 Inner Kill" }));
    await waitFor(() => expect(mockSync).toHaveBeenCalled());
    expect(mockSaveLocalScore).toHaveBeenCalledWith(expect.objectContaining({ score: 24 }));
  });

  it("resumes at the saved station and archer without writing a new position", () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData, "participant-2", 2);
    render(
      <ShootPage
        currentStation={1}
        currentUser={user}
        shootId="shoot-1"
        resume
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Station 2" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-2",
    );
    expect(mockSavePosition).not.toHaveBeenCalled();
  });

  it("advances only after the local score commit completes, including a miss", async () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData);
    let commit!: () => void;
    mockSaveLocalScore.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        commit = resolve;
      }),
    );
    const page = render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "0 Miss" }));
    expect(screen.queryByText("Saving score…")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "20 Kill" }));
    expect(mockSaveLocalScore).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-1",
    );
    expect(screen.getByRole("button", { name: "Select Bob" })).toBeDisabled();
    expect(mockSaveLocalScore).toHaveBeenCalledWith(
      expect.objectContaining({
        shootId: "shoot-1",
        userId: "user-1",
        participantId: "participant-1",
        roundNumber: 1,
        score: 0,
      }),
    );

    mockObservedCommit = 0;
    commit();
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1));
    // The write committed, but Dexie is still displaying the previous archer.
    fireEvent.click(screen.getByRole("button", { name: "20 Kill" }));
    expect(mockSaveLocalScore).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Options" })).toBeDisabled();

    mockLocalShoot = localFor(mockShootData, "participant-3");
    mockObservedCommit = undefined;
    mockPendingCount = 1;
    page.rerender(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-3",
    );
    expect(screen.getByRole("button", { name: "20 Kill" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Options" })).toBeDisabled();
  });

  it("does not advance on clear and keeps the selected archer while editing", async () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData, "participant-2");
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear score" }));
    await waitFor(() =>
      expect(mockSaveLocalScore).toHaveBeenCalledWith(
        expect.objectContaining({
          participantId: "participant-2",
          score: null,
        }),
      ),
    );
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-2",
    );
  });

  it("restores the same archer and station after a local save failure", async () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData, "participant-2");
    mockSaveLocalScore.mockRejectedValueOnce(new Error("Disk unavailable"));
    const page = render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "20 Kill" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't save on this phone. Please try again.",
      ),
    );
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-2",
    );
    expect(mockReplace).not.toHaveBeenCalled();

    page.rerender(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-2",
    );
  });

  it("locks selection while saving and restores selection after a keyed route remount", async () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData, "participant-2");
    let commit!: () => void;
    mockSaveLocalScore.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        commit = resolve;
      }),
    );
    const props = { currentStation: 1, currentUser: user, shootId: "shoot-1" };
    const page = render(<ShootPage {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "20 Kill" }));
    fireEvent.click(screen.getByRole("button", { name: "Select Alice" }));
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-2",
    );
    expect(screen.getByRole("button", { name: "Next station" })).toBeDisabled();
    mockLocalShoot = localFor(mockShootData, "participant-3");
    commit();
    await waitFor(() =>
      expect(screen.getByTestId("selected-participant")).toHaveTextContent(
        "participant-3",
      ),
    );

    mockLocalShoot = localFor(mockShootData, "participant-2", 2);
    page.rerender(<ShootPage {...props} currentStation={2} />);
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-2",
    );
  });

  it("reports a failed score after manual archer selection at the same station", async () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData);
    mockSaveLocalScore.mockRejectedValueOnce(new Error("Disk unavailable"));
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Select Bob" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "20 Kill" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "20 Kill" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't save on this phone. Please try again.",
      ),
    );
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-2",
    );
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("makes scoring read-only when no local scorecard is available", () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = null;
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Select Bob" }));
    expect(screen.getByRole("heading", { name: "Bob" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "20 Kill" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear score" })).toBeDisabled();
    expect(mockSaveLocalScore).not.toHaveBeenCalled();
  });

  it("shows pending scores read-only after another device finishes", () => {
    mockShootData = { ...mockShoot, completed: true };
    mockLocalShoot = localFor(mockShoot);
    mockPendingCount = 1;
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    expect(screen.getByText(/already finished/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /open setup/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Review scores" })).toBeNull();
    expect(screen.getByRole("button", { name: "20 Kill" })).toBeDisabled();
    expect(screen.queryByText("Sync now")).not.toBeInTheDocument();
  });

  it("keeps routine saves invisible and waits for confirmation before finish", () => {
    mockShootData = { ...mockShoot, totalStations: 1 };
    mockLocalShoot = localFor(mockShootData);
    mockPendingCount = 2;
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    expect(
      screen.queryByText(/pending|sync|offline|Review scores/i),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finish shoot" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Options" })).toBeDisabled();
  });

  it("saves a solo miss as zero without leaving the archer or station", async () => {
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "0 Miss" }));
    await waitFor(() =>
      expect(mockSaveLocalScore).toHaveBeenCalledWith(
        expect.objectContaining({
          participantId: "participant-1",
          roundNumber: 1,
          score: 0,
        }),
      ),
    );
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-1",
    );
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("does not redirect after an unmounted local save fails", async () => {
    let rejectSave!: (error: Error) => void;
    mockSaveLocalScore.mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectSave = reject;
      }),
    );
    const page = render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "20 Kill" }));
    page.unmount();
    rejectSave(new Error("Disk unavailable"));
    await waitFor(() => expect(mockReplace).not.toHaveBeenCalled());
  });

  it.each(["15", "99", "wat", "0", "01", "1.5", "9007199254740993"])(
    "redirects invalid station %s",
    async (roundNumber) => {
      mockShootData = { ...mockShoot, totalStations: 14 };
      mockLocalShoot = localFor(mockShootData);
      render(
        await ShootSession({
          params: Promise.resolve({ shootId: "shoot-1", roundNumber }),
        }),
      );
      await waitFor(() =>
        expect(mockReplace).toHaveBeenCalledWith("/shoot/shoot-1/1"),
      );
      expect(
        screen.queryByRole("button", { name: "20 Kill" }),
      ).not.toBeInTheDocument();

      expect(mockSaveLocalScore).not.toHaveBeenCalled();
    },
  );

  it("keeps the first and final stations available", async () => {
    mockShootData = { ...mockShoot, totalStations: 14 };
    mockLocalShoot = localFor(mockShootData);
    const first = render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    expect(
      screen.getByRole("button", { name: "20 Kill" }),
    ).toBeInTheDocument();
    first.unmount();
    render(
      <ShootPage currentStation={14} currentUser={user} shootId="shoot-1" />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "20 Kill" })).toBeEnabled(),
    );
  });

  it("keeps the saved archer in control when a local read fails and recovers", async () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData);
    const props = { currentStation: 1, currentUser: user, shootId: "shoot-1" };
    const page = render(<ShootPage {...props} />);
    mockReadFailed = true;
    page.rerender(<ShootPage {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Select Bob" }));
    expect(screen.getByRole("button", { name: "Select Bob" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next station" })).toBeDisabled();
    expect(mockSavePosition).not.toHaveBeenCalled();

    mockReadFailed = false;
    page.rerender(<ShootPage {...props} />);
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-1",
    );
    mockSaveLocalScore.mockImplementationOnce(async () => {
      mockLocalShoot = localFor(mockShootData, "participant-3");
    });
    fireEvent.click(screen.getByRole("button", { name: "20 Kill" }));
    await waitFor(() =>
      expect(screen.getByTestId("selected-participant")).toHaveTextContent(
        "participant-3",
      ),
    );
    expect(mockSaveLocalScore).toHaveBeenCalledWith(
      expect.objectContaining({ participantId: "participant-1" }),
    );
  });

  it("disables navigation until the score sync is ready", async () => {
    mockSyncReady = false;
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData);
    const props = { currentStation: 1, currentUser: user, shootId: "shoot-1" };
    window.history.replaceState(null, "", "/shoot/shoot-1/1");
    const page = render(<ShootPage {...props} />);
    const next = screen.getByRole("button", { name: "Next station" });
    expect(next).toBeDisabled();
    expect(screen.getByRole("button", { name: "Select Bob" })).toBeDisabled();
    fireEvent.click(next);
    expect(mockSavePosition).not.toHaveBeenCalled();

    mockLocalShoot = localFor(mockShootData, "participant-3");
    mockSyncReady = true;
    page.rerender(<ShootPage {...props} />);
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-3",
    );
    expect(window.location.pathname).toBe("/shoot/shoot-1/1");
    expect(next).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "20 Kill" }));
    await waitFor(() => expect(mockSync).toHaveBeenCalled());
    expect(mockSaveLocalScore).toHaveBeenCalledWith(
      expect.objectContaining({
        participantId: "participant-3",
        roundNumber: 1,
      }),
    );
  });

  it("does not rewrite another page's URL after a delayed station change", async () => {
    let finish!: () => void;
    mockSavePosition.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const page = render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next station" }));
    expect(mockSavePosition).toHaveBeenCalled();
    page.unmount();
    window.history.replaceState(null, "", "/history");
    await act(async () => finish());
    expect(window.location.pathname).toBe("/history");
  });

  it("keeps the previous station, archer and URL if a position write fails", async () => {
    mockShootData = createGroupShoot();
    mockLocalShoot = localFor(mockShootData, "participant-2");
    mockSavePosition.mockRejectedValueOnce(new Error("Disk unavailable"));
    const path = window.location.pathname;
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next station" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t remember your position",
    );
    expect(screen.getByRole("heading", { name: "Station 1" })).toBeVisible();
    expect(screen.getByTestId("selected-participant")).toHaveTextContent(
      "participant-2",
    );
    expect(screen.getByRole("button", { name: "20 Kill" })).toBeEnabled();
    expect(window.location.pathname).toBe(path);
  });

  it("allows manually changing station when no save is in progress", async () => {
    render(
      <ShootPage currentStation={1} currentUser={user} shootId="shoot-1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next station" }));
    expect(mockReplace).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(window.location.pathname).toBe("/shoot/shoot-1/2"),
    );
    expect(screen.getByRole("heading", { name: "Station 2" })).toBeVisible();
    expect(mockSavePosition).toHaveBeenCalledWith("shoot-1", user.id, 2, null);
  });
});
