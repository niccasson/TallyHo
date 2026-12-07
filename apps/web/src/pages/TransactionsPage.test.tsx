import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { TransactionsPage } from "./TransactionsPage.tsx";

describe("TransactionsPage", () => {
  it("shows an empty transaction list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: { transactions: [], count: 0, page: 1, pageSize: 25, pageCount: 1, accounts: [], statements: [], categories: [] },
          meta: {},
        }),
      })),
    );

    render(
      <MemoryRouter>
        <TransactionsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("No transactions yet.")).toBeInTheDocument();
  });
});
