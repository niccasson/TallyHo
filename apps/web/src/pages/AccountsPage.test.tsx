import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccountsPage } from "./AccountsPage.tsx";

describe("AccountsPage", () => {
  it("shows an empty account list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: { accounts: [] }, meta: { count: 0 } }),
      }),
    );

    render(<AccountsPage />);

    expect(await screen.findByText("No accounts yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add account" })).toBeInTheDocument();
  });
});