"use client";

import { scorebookStyles, scorebookTheme } from "@/components/shared/scorebookTheme";
import { ScoreQueueError } from "@/functions/localDb";
import { resolvePendingScores, reviewPendingScores, type ScoreReview } from "@/functions/scoreRecovery";
import { useScoringAccess } from "@/hooks/useScoringAccess";
import { Button, Dialog } from "@radix-ui/themes";
import { useSession } from "next-auth/react";
import { useEffect, useRef, useState } from "react";

type Props = { shootId: string; userId: string };
type Action = "review" | Parameters<typeof resolvePendingScores>[1];

function downloadScores(shootId: string, data: string) {
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `pending-scores-${shootId}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ScoreRecovery(props: Props) {
  const { data: session } = useSession();
  const hasAccess = useScoringAccess(props.userId, session?.expires);
  return hasAccess ? <RecoveryDialog key={`${props.userId}:${props.shootId}`} {...props} /> : null;
}

function RecoveryDialog({ shootId, userId }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScoreReview | string>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const request = useRef<AbortController | null>(null);
  const review = typeof result === "string" ? undefined : result;
  const error = typeof result === "string" ? result : undefined;
  const latestRows = new Map(review?.rows.map((row) => [`${row.participantId}:${row.station}`, row]));
  const canApply = review?.serverStatus === "active" &&
    review.rows.every((row) => row.serverScore !== undefined);

  useEffect(() => () => request.current?.abort(), []);

  async function run(action: Action) {
    if (request.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setBusy(true);
    if (action === "review") setResult(undefined);
    try {
      if (action === "review") {
        const current = await reviewPendingScores(shootId, userId, signal);
        if (!signal.aborted) setResult(current);
      } else if (review) {
        const data = await resolvePendingScores(review, action, signal);
        if (signal.aborted) return;
        if (action === "export" && data !== undefined) downloadScores(shootId, data);
        if (action !== "export") window.location.reload();
      }
    } catch (error) {
      if (!signal.aborted) {
        setConfirmDiscard(false);
        setResult(error instanceof ScoreQueueError ? error.message : "Check your connection and try again.");
      }
    } finally {
      request.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => {
      if (request.current) return;
      setOpen(next);
      if (next) void run("review");
      else {
        setResult(undefined);
        setConfirmDiscard(false);
      }
    }}>
      <Dialog.Trigger>
        <Button className={scorebookStyles.secondaryButton}>Review scores</Button>
      </Dialog.Trigger>
      <Dialog.Content style={scorebookTheme} className={scorebookStyles.dialog} maxWidth="540px">
        <Dialog.Title className={scorebookStyles.dialogTitle}>Review scores</Dialog.Title>
        <Dialog.Description className={`mt-2 ${scorebookStyles.description}`}>
          Compare your saved edits with the scores online.
        </Dialog.Description>
        {busy && <p role="status" className="mt-4 text-sm">Checking scores…</p>}
        {error && <p role="alert" className="mt-4 text-sm text-red-800">{error}</p>}
        {review && (
          <div className="mt-4 space-y-4">
            {review.serverStatus === "deleted" && <p className="text-sm">This shoot was deleted.</p>}
            {review.serverStatus === "completed" && <p className="text-sm">This shoot is finished.</p>}
            {review.serverStatus === "active" && !canApply &&
              <p className="text-sm">An archer or station is missing online.</p>}
            <div className="max-h-64 overflow-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="sticky top-0 bg-card text-muted-foreground">
                  <tr className="border-b border-border">
                    <th scope="col" className="p-2">Archer</th>
                    <th scope="col" className="p-2">Station</th>
                    <th scope="col" className="p-2">My scores</th>
                    <th scope="col" className="p-2">Server scores</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from(latestRows, ([key, row]) => (
                    <tr key={key} className="border-b border-border">
                      <th scope="row" className="p-2 font-medium wrap-break-word">{row.participant}</th>
                      <td className="p-2">{row.station}</td>
                      <td className="p-2">{row.localScore ?? "Cleared"}</td>
                      <td className="p-2">{row.serverScore === undefined ? "Unavailable" : (row.serverScore ?? "No score")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {confirmDiscard
              ? <p className="text-sm">Permanently discard your unsynced scores from this device?</p>
              : canApply && <p className="text-sm">Your edits will replace these server scores when the shoot syncs.</p>}
          </div>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {error && <Button className={scorebookStyles.secondaryButton} onClick={() => void run("review")}>Review again</Button>}
          {review && (confirmDiscard ? (
            <>
              <Button disabled={busy} className={scorebookStyles.secondaryButton} onClick={() => setConfirmDiscard(false)}>Cancel</Button>
              <Button disabled={busy} className={scorebookStyles.dangerButton} onClick={() => void run("discard")}>Discard my scores</Button>
            </>
          ) : (
            <>
              {canApply && <Button disabled={busy} className={scorebookStyles.primaryButton} onClick={() => void run("replay")}>Use my scores</Button>}
              <Button disabled={busy} className={scorebookStyles.secondaryButton} onClick={() => setConfirmDiscard(true)}>
                {review.serverStatus === "deleted" ? "Discard my scores…" : "Keep server scores"}
              </Button>
              <Button disabled={busy} className={scorebookStyles.secondaryButton} onClick={() => void run("export")}>Export scores</Button>
            </>
          ))}
          {!confirmDiscard && (
            <Dialog.Close>
              <Button disabled={busy} className={scorebookStyles.secondaryButton}>Close</Button>
            </Dialog.Close>
          )}
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}
