import { fireEvent, render, screen, within } from "@testing-library/react";
import { Theme } from "@radix-ui/themes";
import { ScoreQueueError } from "@/offline/scoreQueue";
import { resolvePendingScores, reviewPendingScores, type ScoreReview } from "@/offline/scoreRecovery";
import { useScoringAccess } from "@/offline/useScoringAccess";
import { ScoreRecovery } from "./ScoreRecovery";

jest.mock("@/offline/scoreRecovery", () => ({
  reviewPendingScores: jest.fn(),
  resolvePendingScores: jest.fn(),
}));
jest.mock("@/offline/useScoringAccess", () => ({ useScoringAccess: jest.fn() }));
jest.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }));

const pending = [
  { participantId: "alice", roundNumber: 1, score: 20, createdAt: 123 },
  { participantId: "alice", roundNumber: 1, score: 14, createdAt: 124 },
  { participantId: "alice", roundNumber: 1, score: null, createdAt: 122 },
  { participantId: "alice", roundNumber: 2, score: 0, createdAt: 125 },
  { participantId: "second-alice", roundNumber: 1, score: 8, createdAt: 126 },
].map((edit, index) => ({
  ...edit, id: index + 1, mutationId: `edit-${index + 1}`, userId: "owner", shootId: "shoot-1",
}));

const review: ScoreReview = {
  shootId: "shoot-1",
  userId: "owner",
  serverStatus: "active",
  serverVersion: 3,
  pending,
  rows: pending.map(({ participantId, roundNumber, score, createdAt }) => ({
    participant: "Alice", participantId, station: roundNumber, localScore: score, serverScore: null, enteredAt: createdAt,
  })),
};

const renderRecovery = () => render(<Theme><ScoreRecovery userId={review.userId} shootId={review.shootId} /></Theme>);
const openReview = () => fireEvent.click(screen.getByRole("button", { name: "Review scores" }));

beforeEach(() => {
  jest.mocked(useScoringAccess).mockReset().mockReturnValue(true);
  jest.mocked(reviewPendingScores).mockReset().mockResolvedValue(review);
  jest.mocked(resolvePendingScores).mockReset().mockReturnValue(new Promise(() => {}));
});

it("shows only the last queued edit per archer and station before explicit replay", async () => {
  renderRecovery();
  openReview();
  const rows = await screen.findAllByRole("rowheader", { name: "Alice" });
  const values = rows.map((row) => within(row.closest("tr")!).getAllByRole("cell").map((cell) => cell.textContent));

  expect(values).toEqual([
    ["1", "Cleared", "No score"],
    ["2", "0", "No score"],
    ["1", "8", "No score"],
  ]);
  expect(resolvePendingScores).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Use my scores" }));
  expect(resolvePendingScores).toHaveBeenCalledWith(review, "replay", expect.any(AbortSignal));
});

it.each(["deleted", "completed"] as const)("offers export and confirmed discard for a %s shoot", async (serverStatus) => {
  const lockedReview = { ...review, serverStatus };
  jest.mocked(reviewPendingScores).mockResolvedValueOnce(lockedReview);
  renderRecovery();
  openReview();

  expect(await screen.findByRole("button", { name: "Export scores" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Use my scores" })).toBeNull();
  const choice = serverStatus === "deleted" ? "Discard my scores…" : "Keep server scores";
  fireEvent.click(screen.getByRole("button", { name: choice }));
  expect(screen.getByText(/Permanently discard your unsynced scores/)).toBeVisible();
  expect(resolvePendingScores).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(resolvePendingScores).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: choice }));
  fireEvent.click(screen.getByRole("button", { name: "Discard my scores" }));
  expect(resolvePendingScores).toHaveBeenCalledWith(lockedReview, "discard", expect.any(AbortSignal));
});

it("removes the stale review and requires a new comparison after a replay conflict", async () => {
  jest.mocked(resolvePendingScores).mockRejectedValueOnce(new ScoreQueueError("The shoot changed since your review."));
  renderRecovery();
  openReview();
  fireEvent.click(await screen.findByRole("button", { name: "Use my scores" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("The shoot changed since your review.");
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Review again" }));
  expect(await screen.findByRole("table")).toBeVisible();
  expect(reviewPendingScores).toHaveBeenCalledTimes(2);
});

it("removes the open review on account lock", async () => {
  const { rerender } = renderRecovery();
  openReview();
  expect(await screen.findByRole("table")).toBeVisible();
  jest.mocked(useScoringAccess).mockReturnValue(false);
  rerender(<Theme><ScoreRecovery userId={review.userId} shootId={review.shootId} /></Theme>);
  expect(screen.queryByRole("dialog")).toBeNull();
});
