"use client";

import Link from "next/link";
import { ShootPage } from "@/components/shoot/ShootPage";
import { ScorebookStatus } from "@/components/shared/ScorebookStatus";
import { useOfflineGrant } from "@/offline/useScoringAccess";

// This page is identical for everyone. Only the browser can open the saved card.
export default function OfflinePage() {
  const saved = useOfflineGrant();
  const requested = saved && new URLSearchParams(location.search).get("shootId");
  const grant = requested && requested !== saved?.shootId ? null : saved;

  return (
    <div id="offline-score-shell">
      {grant === undefined ? (
        <ScorebookStatus title="Opening your shoot" loadingLabel="Loading shoot" />
      ) : grant ? (
        <ShootPage
          currentUser={{ id: grant.userId }}
          shootId={grant.shootId}
          currentStation={1}
          sessionExpires={grant.expires}
          resume
        />
      ) : (
        <ScorebookStatus title="No offline shoot available" description="Open your shoot while connected, then try again.">
          <Link className="underline" href="/" prefetch={false}>Back to setup</Link>
        </ScorebookStatus>
      )}
    </div>
  );
}
