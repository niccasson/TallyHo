import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App.tsx";

describe("App", () => {
  it("shows the TallyHo database after the health check", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/auth/me")) {
          return {
            ok: false,
            status: 401,
            json: async () => ({ error: { message: "Sign in required." } }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            data: {
              status: "ok",
              service: "api",
              database: "TallyHo",
              schema: "public",
            },
          }),
        };
      }),
    );

    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "TallyHo" })).toBeInTheDocument();
    expect(await screen.findByText("public")).toBeInTheDocument();
    expect(screen.getByText("ok")).toBeInTheDocument();
    expect(screen.getByText("TallyHo", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
});
