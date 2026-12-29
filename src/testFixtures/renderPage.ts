import { ScorebookProviders } from "@/components/shared/ScorebookProviders";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";

export function renderPage(page: ReactElement) {
  return render(page, { wrapper: ScorebookProviders });
}
