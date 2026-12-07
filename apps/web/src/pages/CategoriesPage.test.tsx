import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { CategoriesPage } from "./CategoriesPage.tsx";

describe("CategoriesPage", () => {
  it("shows a seeded category", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: {
            categories: [{ id: "c1000000-0000-4000-8000-000000000001", name: "Groceries", color: "#3f6b4a", isSystem: true }],
          },
          meta: {},
        }),
      })),
    );

    render(
      <MemoryRouter>
        <CategoriesPage />
      </MemoryRouter>,
    );

    expect(await screen.findByDisplayValue("Groceries")).toBeInTheDocument();
    expect(screen.getByText("Seeded")).toBeInTheDocument();
  });
});
