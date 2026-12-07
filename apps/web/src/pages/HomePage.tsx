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
    <main className="mx-auto flex min-h-svh max-w-3xl flex-col px-6 py-16">
      <p className="text-sm font-medium tracking-[0.18em] text-bronze uppercase">
        Local statement ledger
      </p>
      <h1 className="mt-4 font-serif text-6xl font-medium tracking-tight text-ink">TallyHo</h1>
      <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink/80">
        A local workspace for bank and credit-card statements. Uploads will be categorized once
        with Ollama model llama3.1, then saved in the TallyHo database.
      </p>
      <div className="mt-8 flex gap-4 text-sm">
        {state.status === "signed-in" ? (
          <>
            <Link className="underline" to="/dashboard">
              Dashboard
            </Link>
            <Link className="underline" to="/accounts">
              Your accounts
            </Link>
            <Link className="underline" to="/statements">
              Statements
            </Link>
            <Link className="underline" to="/transactions">
              Transactions
            </Link>
            <Link className="underline" to="/categories">
              Categories
            </Link>
          </>
        ) : (
          <>
            <Link className="underline" to="/login">
              Sign in
            </Link>
            <Link className="underline" to="/register">
              Create an account
            </Link>
          </>
        )}
      </div>

      <section aria-label="API status" className="mt-12 border-t border-line pt-8">
        <h2 className="font-serif text-2xl text-ink">Database connection</h2>
        <HealthPanel state={healthState} />
      </section>
    </main>
  );
}

function HealthPanel({ state }: { state: HealthState }) {
  if (state.status === "loading") {
    return <p className="mt-4 text-ink/70">Checking the API…</p>;
  }

  if (state.status === "error") {
    return (
      <p className="mt-4 text-ink/80" role="status">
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
    <div className="border border-line bg-white/60 px-4 py-3">
      <dt className="text-xs tracking-[0.14em] text-bronze uppercase">{label}</dt>
      <dd className="mt-2 font-serif text-2xl text-ink">{value}</dd>
    </div>
  );
}
