"use client";
import type { IShootChartData } from "@/models";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/components/shared/EmptyState";
import { ScorebookHeader } from "@/components/navigation/ScorebookHeader";
import { scorebookStyles } from "@/components/shared/scorebookTheme";
import { Button } from "@radix-ui/themes";
import { oswald } from "@/fonts/oswald";
import { ForestLoader } from "@/components/shared/ForestLoader";

const ShootsLineChart = dynamic(() => import("./ShootsLineChart"), {
  ssr: false,
  loading: () => (
    <div className="flex justify-center p-4">
      <ForestLoader label="Loading statistics" size="lg" />
    </div>
  ),
});

export const TrendsPage = ({ chartData }: { chartData: IShootChartData[] }) => {
  const router = useRouter();

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <ScorebookHeader />
      <main className="mx-auto w-full max-w-2xl px-5 pt-8 pb-12 sm:px-8 sm:pt-12">
        <h1 className={`${oswald.className} mb-6 text-4xl leading-tight font-normal`}>Trends</h1>
        {chartData.length === 0 ? (
          <EmptyState title="No trends yet" description="Complete a few shoots and your score trends will appear here." action={<Button className={scorebookStyles.primaryButton} onClick={() => router.push("/")}>New shoot</Button>} />
        ) : (
          <section aria-label="Your score trends">
            <ShootsLineChart data={chartData} />
          </section>
        )}
      </main>
    </div>
  );
};
