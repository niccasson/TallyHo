import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { StatementsPage } from "./StatementsPage.tsx";

describe("StatementsPage", () => {
  it("shows an empty statement list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/accounts")) {
          return { ok: true, json: async () => ({ data: { accounts: [] }, meta: { count: 0 } }) };
        }
        return { ok: true, json: async () => ({ data: { statements: [] }, meta: { count: 0 } }) };
      }),
    );

    render(
      <MemoryRouter>
        <StatementsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("No statements yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upload a statement" })).toBeInTheDocument();
  });
});
