"use client";

import { DeleteAccountDialog } from "@/components/shared/navDrawer/DeleteAccountDialog";
import { AccountSection } from "@/components/shared/navDrawer/AccountSection";
import { ForestLoader } from "@/components/shared/ForestLoader";
import { scorebookTheme } from "@/components/shared/scorebookTheme";
import { ACTIVE_SHOOT_COOKIE } from "@/constants";
import { QueryProvider } from "@/contexts/QueryContext";
import { lockScorecards } from "@/hooks/useScoringAccess";
import { useDeleteAccount } from "@/hooks/queries";
import { oswald } from "@/fonts/oswald";
import { Dialog, IconButton, VisuallyHidden } from "@radix-ui/themes";
import Cookies from "js-cookie";
import { BarChart3, History, LogOut, Menu, Trash2, X } from "lucide-react";
import { signOut, useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { localDb } from "@/db/localDb";
import { ScoreQueueError, withOwnerLock } from "@/functions/localDb";

const drawerItemClasses =
  "flex w-full min-h-11 items-center gap-3 px-5 text-base text-foreground hover:bg-background focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground";

// The header (and therefore the drawer) renders on every page, including any
// outside the app-level providers, so the drawer brings its own query provider.
export const NavDrawer = () => (
  <QueryProvider>
    <NavDrawerContent />
  </QueryProvider>
);

const NavDrawerContent = () => {
  const router = useRouter();
  const { data: session } = useSession();
  const pendingCount = useLiveQuery(async () => {
    try {
      if (!session?.user?.id) return 0;
      return await localDb.pendingScores.where("userId").equals(session.user.id).count();
    } catch {
      return 0;
    }
  }, [session?.user?.id], 0);
  const [open, setOpen] = useState(false);
  const [deleteUserId, setDeleteUserId] = useState<string>();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { mutateAsync: deleteAccount, isPending: isDeleting } =
    useDeleteAccount();

  const navigate = (path: string) => {
    setOpen(false);
    router.push(path);
  };

  const handleLogout = async () => {
    if (isSigningOut) return;
    let warning = "";
    try {
      if (!session?.user?.id) throw new Error("Signed-in user is unavailable.");
      const count = await localDb.pendingScores.where("userId").equals(session.user.id).count();
      if (count > 0) warning = `You have ${count} unsynced score${count === 1 ? "" : "s"} saved on this device.`;
    } catch {
      warning = "Saved scores could not be checked on this device.";
    }
    if ((warning || pendingCount > 0) && !window.confirm(`${warning || `You have ${pendingCount} unsynced scores saved on this device.`} Sign out anyway?`)) return;
    setIsSigningOut(true);
    Cookies.remove(ACTIVE_SHOOT_COOKIE);
    try {
      lockScorecards();
      await signOut({ redirectTo: "/login" });
    } catch {
      setIsSigningOut(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteError(null);
    try {
      const userId = deleteUserId;
      if (!userId || userId !== session?.user?.id) throw new ScoreQueueError("Your account could not be verified. Sign in again before deleting it.");
      await withOwnerLock(userId, async () => {
        let count: number;
        try {
          count = await localDb.pendingScores.where("userId").equals(userId).count();
        } catch {
          throw new ScoreQueueError("Saved scores could not be checked. Try again when storage is available.");
        }
        if (count > 0) throw new ScoreQueueError("Sync or recover your saved scores before deleting your account.");
        await deleteAccount(userId);
      });
      Cookies.remove(ACTIVE_SHOOT_COOKIE);
      lockScorecards();
      await signOut({ redirectTo: "/login" });
    } catch (error) {
      setDeleteError(error instanceof ScoreQueueError ? error.message : "Your account could not be deleted. Please try again.");
    }
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger>
          <IconButton
            variant="ghost"
            aria-label="Open menu"
            className="min-h-11! min-w-11! text-primary-foreground!"
          >
            <Menu aria-hidden="true" className="h-5.5 w-5.5" />
          </IconButton>
        </Dialog.Trigger>
        <Dialog.Content
          style={scorebookTheme}
          aria-describedby={undefined}
          className="nav-drawer fixed! top-0! right-0! bottom-0! left-auto! m-0! flex! h-dvh! max-h-dvh! w-80! max-w-[85vw]! translate-x-0! translate-y-0! flex-col! rounded-none! border-l! border-border! bg-card! p-0! text-foreground! shadow-lg!"
        >
          <VisuallyHidden>
            <Dialog.Title>Menu</Dialog.Title>
          </VisuallyHidden>
          <div className="flex items-center justify-between py-3 pr-4 pl-5">
            <span
              className={`${oswald.className} text-[0.8125rem] tracking-widest text-muted-foreground uppercase`}
            >
              Account
            </span>
            <Dialog.Close>
              <IconButton
                variant="ghost"
                aria-label="Close menu"
                className="h-11! w-11! text-muted-foreground! hover:bg-background! hover:text-foreground!"
              >
                <X aria-hidden="true" className="h-5 w-5" />
              </IconButton>
            </Dialog.Close>
          </div>

          <AccountSection />

          <hr className="m-0 border-0 border-t border-border" />

          <nav aria-label="Pages" className="py-2">
            <button
              type="button"
              className={drawerItemClasses}
              onClick={() => navigate("/history")}
            >
              <History
                aria-hidden="true"
                className="h-4.5 w-4.5 text-muted-foreground"
              />
              History
            </button>
            <button
              type="button"
              className={drawerItemClasses}
              onClick={() => navigate("/trends")}
            >
              <BarChart3
                aria-hidden="true"
                className="h-4.5 w-4.5 text-muted-foreground"
              />
              Trends
            </button>
          </nav>

          <div className="mt-auto pb-2">
            <hr className="m-0 border-0 border-t border-border" />
            <nav aria-label="Account actions" className="py-2">
              <button
                type="button"
                disabled={isSigningOut}
                className={drawerItemClasses}
                onClick={() => void handleLogout()}
              >
                {isSigningOut ? (
                  <ForestLoader label="Signing out" size="sm" />
                ) : (
                  <>
                    <LogOut
                      aria-hidden="true"
                      className="h-4.5 w-4.5 text-muted-foreground"
                    />
                    Log out
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={pendingCount > 0}
                className={`${drawerItemClasses} text-red-800! hover:bg-red-50!`}
                onClick={() => setDeleteUserId(session?.user?.id)}
              >
                <Trash2 aria-hidden="true" className="h-4.5 w-4.5" />
                Delete account
              </button>
              {pendingCount > 0 && <p role="status" className="px-5 py-2 text-sm text-amber-800">Sync or recover your saved scores before deleting your account.</p>}
            </nav>
          </div>
        </Dialog.Content>
      </Dialog.Root>

      <DeleteAccountDialog
        key={session?.user?.id}
        open={!!deleteUserId && session?.user?.id === deleteUserId}
        userName={session?.user?.name ?? null}
        isDeleting={isDeleting}
        error={deleteError}
        onConfirm={handleDeleteAccount}
        onOpenChange={next => { if (!next) setDeleteUserId(undefined); }}
      />
    </>
  );
};
