import { Link, Navigate, Outlet } from "react-router";
import { api } from "../api/client.ts";
import { useAuth } from "../auth/AuthProvider.tsx";

export function RequireAuth() {
  const { state } = useAuth();
  if (state.status === "loading") {
    return <p className="px-6 py-16 text-ink/70">Checking your session…</p>;
  }
  if (state.status === "anonymous") {
    return <Navigate to="/login" replace />;
  }
  return <Outlet />;
}

export function AppLayout() {
  const { state, setUser } = useAuth();

  async function signOut() {
    await api("/api/auth/logout", { method: "POST" });
    setUser(null);
  }

  return (
    <div className="mx-auto min-h-svh max-w-5xl px-6 py-10">
      <header className="flex items-center justify-between gap-4 border-b border-line pb-4">
        <div className="flex items-center gap-6">
          <Link className="font-serif text-3xl text-ink" to="/accounts">
            TallyHo
          </Link>
          <nav className="flex gap-4 text-sm">
            <Link className="underline" to="/dashboard">
              Dashboard
            </Link>
            <Link className="underline" to="/accounts">
              Accounts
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
          </nav>
        </div>
        <div className="flex items-center gap-4 text-sm">
          {state.status === "signed-in" ? <span>{state.user.email}</span> : null}
          <button className="underline" type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>
      <Outlet />
    </div>
  );
}
