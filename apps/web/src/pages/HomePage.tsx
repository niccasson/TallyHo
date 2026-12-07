import { useEffect, useState } from "react";
import { Link } from "react-router";
import { fetchApiHealth, type ApiHealth } from "../api/health.ts";
import { useAuth } from "../auth/AuthProvider.tsx";

type HealthState =
  | { status: "loading" }
  | { status: "ready"; health: ApiHealth }
  | { status: "error" };

export function HomePage() {
  const { state } = useAuth();
  const [healthState, setHealthState] = useState<HealthState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    fetchApiHealth()
      .then((health) => {
        if (active) {
          setHealthState({ status: "ready", health });
        }
      })
      .catch(() => {
        if (active) {
          setHealthState({ status: "error" });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-5 py-12">
      <div className="w-full max-w-lg">
      <h1 className="text-3xl font-semibold tracking-tight">TallyHo</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        A local workspace for bank and credit-card statements. Uploads are categorized once
        with Ollama model llama3.1, then saved in the TallyHo database.
      </p>
      <div className="mt-6 flex gap-4 text-sm">
        {state.status === "signed-in" ? (
          <>
            <Link className="primary-button" to="/dashboard">
              Dashboard
            </Link>
          </>
        ) : (
          <>
            <Link className="primary-button" to="/login">
              Sign in
            </Link>
            <Link className="text-button" to="/register">
              Create an account
            </Link>
          </>
        )}
      </div>

      <section aria-label="API status" className="card mt-8 p-6">
        <h2 className="text-base font-semibold">Database connection</h2>
        <HealthPanel state={healthState} />
      </section>
      </div>
    </main>
  );
}

function HealthPanel({ state }: { state: HealthState }) {
  if (state.status === "loading") {
    return <p className="mt-4 text-sm text-muted-foreground">Checking the API…</p>;
  }

  if (state.status === "error") {
    return (
      <p className="mt-4 text-sm text-muted-foreground" role="status">
        The API is not reachable. Start it with <code className="font-mono">npm run dev</code> from
        the project root.
      </p>
    );
  }

  return (
    <dl className="mt-6 grid gap-4 sm:grid-cols-3">
      <StatusItem label="API" value={state.health.status} />
      <StatusItem label="Database" value={state.health.database} />
      <StatusItem label="Schema" value={state.health.schema} />
    </dl>
  );
}

function StatusItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-lg font-semibold">{value}</dd>
    </div>
  );
}
