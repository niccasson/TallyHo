import { Route, Routes } from "react-router";
import { AuthProvider } from "./auth/AuthProvider.tsx";
import { AppLayout, RequireAuth } from "./layout/AppLayout.tsx";
import { AccountsPage } from "./pages/AccountsPage.tsx";
import { DashboardPage } from "./pages/DashboardPage.tsx";
import { CategoriesPage } from "./pages/CategoriesPage.tsx";
import { LoginPage, RegisterPage } from "./pages/AuthPages.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { StatementDetailPage } from "./pages/StatementDetailPage.tsx";
import { TransactionDetailPage } from "./pages/TransactionDetailPage.tsx";
import { TransactionsPage } from "./pages/TransactionsPage.tsx";
import { StatementsPage } from "./pages/StatementsPage.tsx";
import { UploadStatementPage } from "./pages/UploadStatementPage.tsx";

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AppLayout />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/categories" element={<CategoriesPage />} />
            <Route path="/statements" element={<StatementsPage />} />
            <Route path="/statements/upload" element={<UploadStatementPage />} />
            <Route path="/statements/:id" element={<StatementDetailPage />} />
            <Route path="/transactions" element={<TransactionsPage />} />
            <Route path="/transactions/:id" element={<TransactionDetailPage />} />
          </Route>
        </Route>
      </Routes>
    </AuthProvider>
  );
}
