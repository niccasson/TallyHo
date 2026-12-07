import {
  ArrowLeftRight,
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  FileText,
  LayoutDashboard,
  LogOut,
  Tags,
  WalletCards,
} from "lucide-react";
import { Link, NavLink, Navigate, Outlet, useLocation } from "react-router";
import { api } from "../api/client.ts";
import { useAuth } from "../auth/AuthProvider.tsx";

const navigation = [
  { label: "Dashboard", to: "/dashboard", icon: LayoutDashboard },
  { label: "Accounts", to: "/accounts", icon: WalletCards },
  { label: "Statements", to: "/statements", icon: FileText },
  { label: "Transactions", to: "/transactions", icon: ArrowLeftRight },
  { label: "Categories", to: "/categories", icon: Tags },
] as const;

export function RequireAuth() {
  const { state } = useAuth();
  if (state.status === "loading") {
    return <p className="px-6 py-16 text-muted-foreground">Checking your session…</p>;
  }
  if (state.status === "anonymous") {
    return <Navigate to="/login" replace />;
  }
  return <Outlet />;
}

export function AppLayout() {
  const { state, setUser } = useAuth();
  const { pathname } = useLocation();
  const email = state.status === "signed-in" ? state.user.email : "";
  const initial = email.slice(0, 1).toUpperCase() || "T";
  const section = navigation.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`))?.label ?? "Dashboard";

  async function signOut() {
    await api("/api/auth/logout", { method: "POST" });
    setUser(null);
  }

  return (
    <div className="min-h-screen bg-background md:flex">
      <aside className="flex w-full flex-col border-b border-border bg-card md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <Link className="flex items-center gap-2.5 px-6 py-7" to="/dashboard">
          <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <ChartNoAxesColumnIncreasing size={19} />
          </span>
          <span className="text-[20px] font-bold tracking-tight">
            TallyHo<span className="text-primary">.</span>
          </span>
        </Link>
        <div className="px-6 pb-3 text-xs font-medium text-muted-foreground">Your workspace</div>
        <nav aria-label="Main navigation" className="flex gap-1 overflow-x-auto px-3 pb-4 md:flex-col">
          {navigation.map(({ label, to, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex shrink-0 items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium ${
                  isActive ? "bg-[#edf3ed] text-[#285b43]" : "text-[#717a72] hover:bg-muted hover:text-foreground"
                }`
              }
            >
              <Icon size={18} strokeWidth={1.8} />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto hidden px-5 pb-6 md:block">
          <div className="mb-5 rounded-md border border-border bg-[#fafbf9] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">A little more clarity.</span>
              <span className="size-2 rounded-full bg-[#7aa582]" />
            </div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">Your spending, all in one place.</p>
          </div>
          <div className="flex items-center gap-3 border-t border-border pt-5">
            <div className="flex size-9 items-center justify-center rounded-full bg-[#e8eee7] text-xs font-bold text-primary">
              {initial}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold">{email}</p>
            </div>
            <button aria-label="Sign out" title="Sign out" type="button" onClick={() => void signOut()} className="text-muted-foreground hover:text-foreground">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="flex h-14 items-center justify-between border-b border-border bg-card px-5 md:px-10">
          <div className="text-xs text-muted-foreground">
            Workspace <span className="px-2 text-[#c1c9c1]">/</span>{" "}
            <span className="font-medium text-foreground">{section}</span>
          </div>
          <div className="flex items-center gap-2 text-xs font-medium">
            <span className="flex size-7 items-center justify-center rounded-full bg-[#e8eee7] text-primary">{initial}</span>
            <span className="max-w-40 truncate">{email}</span>
            <ChevronDown size={14} className="text-muted-foreground" />
            <button className="text-button md:hidden" type="button" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </div>
        <div className="mx-auto max-w-[1600px] px-5 py-8 md:px-10 md:py-9">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
