"use client";
import { useGetParticipatedShoots } from "@/hooks/queries";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/shared/EmptyState";
import { ScorebookHeader } from "@/components/navigation/ScorebookHeader";
import { scorebookStyles } from "@/components/shared/scorebookTheme";
import { Button } from "@radix-ui/themes";
import { oswald } from "@/fonts/oswald";
import { ShootHistoryCard } from "./ShootHistoryCard";
import { ForestLoader } from "@/components/shared/ForestLoader";

const filters = ["All", "Shot", "Tracked"] as const;

export function HistoryPage({ currentUserId }: { currentUserId: string }) {
  const router = useRouter();
  const [historyFilter, setHistoryFilter] = useState<(typeof filters)[number]>("All");
  const { data: shoots = [], isLoading, isError, refetch, isFetching } =
    useGetParticipatedShoots(currentUserId);

  // The participated endpoint returns one row per shoot, newest first.
  const feeds = {
    All: shoots,
    Shot: shoots.filter(shoot => shoot.createdBy !== currentUserId),
    Tracked: shoots.filter(shoot => shoot.createdBy === currentUserId),
  };
  const filteredFeed = feeds[historyFilter];

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <ScorebookHeader />
      <main className="mx-auto w-full max-w-2xl px-5 pt-8 pb-12 sm:px-8 sm:pt-12">
        <h1 className={`${oswald.className} mb-6 text-4xl leading-tight font-normal`}>History</h1>
        {isError && shoots.length > 0 && (
          <div role="status" className="mb-5 border-l-2 border-input pl-3 text-sm text-muted-foreground">
            <p>History couldn’t refresh. Showing saved results.</p>
            <Button variant="ghost" disabled={isFetching} onClick={() => void refetch()} className="mt-1! min-h-11! px-0! font-semibold! text-foreground!">{isFetching ? "Trying again…" : "Try again"}</Button>
          </div>
        )}
        {isLoading ? (
          <div className="flex min-h-64 items-center justify-center"><ForestLoader label="Loading your shoot history" size="lg" /></div>
        ) : isError && shoots.length === 0 ? (
          <EmptyState title="Unable to load history" description="Check your connection and try again." action={<Button disabled={isFetching} className={scorebookStyles.primaryButton} onClick={() => void refetch()}>{isFetching ? "Trying again…" : "Try again"}</Button>} />
        ) : shoots.length === 0 ? (
          <EmptyState title="No shoot history yet" description="Your shoots will appear here once you start tracking." action={<Button className={scorebookStyles.primaryButton} onClick={() => router.push("/")}>New shoot</Button>} />
        ) : (
          <>
            <div role="group" aria-label="Filter shoots" className="mb-4 grid grid-cols-3 gap-2">
              {filters.map((filter) => (
                <button key={filter} type="button" aria-pressed={filter === historyFilter} onClick={() => setHistoryFilter(filter)} className={`min-h-11 rounded-sm border px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground ${filter === historyFilter ? "border-foreground bg-foreground font-semibold text-white" : "border-input bg-card hover:border-foreground"}`}>
                  {filter} <span className="ml-1 tabular-nums">{feeds[filter].length}</span>
                </button>
              ))}
            </div>
            <section aria-label="Shoot history">
              {filteredFeed.length === 0 ? (
                <EmptyState
                  compact
                  title={historyFilter === "Shot" ? "No shoots tracked by others" : "No Tracked Shoots"}
                  description={historyFilter === "Shot"
                    ? "Shoots you participated in but someone else tracked will appear here."
                    : "Shoots you tracked for others will appear here"}
                />
              ) : (
                <ol role="list" aria-label="Shoot timeline" className="ml-1 border-l border-border">
                  {filteredFeed.map(shoot => (
                    <ShootHistoryCard
                      key={shoot.id}
                      shoot={shoot}
                      currentUserId={currentUserId}
                      onOpenSummary={id => router.push(`/shoot/summary/${id}`)}
                    />
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
