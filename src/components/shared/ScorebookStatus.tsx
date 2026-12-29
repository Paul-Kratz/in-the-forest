"use client";

import type { ReactNode } from "react";
import { oswald } from "@/fonts/oswald";
import { ForestLoader } from "./ForestLoader";
import { ScorebookHeader } from "@/components/navigation/ScorebookHeader";

export function ScorebookStatus({ title, description, loadingLabel, children }: {
  title: string;
  description?: string;
  loadingLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <ScorebookHeader showMenu={false} />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-5 pb-16 text-center sm:px-8">
        {loadingLabel && <ForestLoader label={loadingLabel} size="md" className="mb-5" />}
        <h1 className={`${oswald.className} text-3xl leading-tight font-normal`}>{title}</h1>
        {description && <p className="mt-3 max-w-sm text-sm leading-relaxed text-muted-foreground">{description}</p>}
        {children && <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{children}</div>}
      </main>
    </div>
  );
}
