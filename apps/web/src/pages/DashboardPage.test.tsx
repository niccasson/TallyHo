import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { DashboardPage } from "./DashboardPage.tsx";

const emptyReport = {
  accountName: null,
  statementCount: 0,
  periodStart: null,
  periodEnd: null,
  includedSummary: "Purchases are counted.",
  years: [],
  statements: [],
  summary: {
    netSpending: "0.00",
    averagePerStatement: "0.00",
    largestStatement: null,
    largestCategory: null,
  },
  periods: [],
  periodNote: "",
  categories: [],
  chart: [],
  miscellaneous: [],
  closeCalls: [],
};

describe("DashboardPage", () => {
  it("shows the empty spending state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/analytics/report")) {
          return { ok: true, json: async () => ({ data: { report: emptyReport }, meta: {} }) };
        }
        if (url.includes("/api/accounts")) {
          return { ok: true, json: async () => ({ data: { accounts: [] }, meta: {} }) };
        }
        return { ok: true, json: async () => ({ data: { statements: [] }, meta: {} }) };
      }),
    );

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Import a statement to see spending.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Last 6 months" })).toHaveAttribute("aria-pressed", "true");
  });
});
