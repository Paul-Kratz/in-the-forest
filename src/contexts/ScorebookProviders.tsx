"use client";
import { scorebookTheme } from "@/components/shared/scorebookTheme";
import { queryClient } from "@/lib/queryClient";
import { Theme } from "@radix-ui/themes";
import { QueryClientProvider } from "@tanstack/react-query";

export const ScorebookProviders = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <Theme accentColor="green" grayColor="olive" radius="small" panelBackground="solid" style={scorebookTheme}>
      {children}
    </Theme>
  </QueryClientProvider>
);
