import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { MenuProvider } from "@/contexts/MenuContext";
import { ShiftProvider } from "@/contexts/ShiftContext";
import { SettingsProvider } from "@/contexts/SettingsContext";
import { PendingActionsProvider } from "@/contexts/PendingActionsContext";
import { SetupProvider } from "@/contexts/SetupContext";
import { ReloadProvider } from "@/contexts/ReloadContext";
import { SubscriptionProvider } from "@/contexts/SubscriptionProvider";
import { SubscriptionBanner } from "@/components/SubscriptionBanner";
import { SubscriptionGraceDialog } from "@/components/SubscriptionGraceDialog";

// POS Pages
import ShiftPage from "./pages/pos/ShiftPage";
import OrderPage from "./pages/pos/OrderPage";
import PaymentPage from "./pages/pos/PaymentPage";
import CompletePage from "./pages/pos/CompletePage";

// Display Page
import DisplayPage from "./pages/display/DisplayPage";

// Admin Pages
import AdminLogin from "./pages/AdminLogin";
import AdminLayout from "./layouts/AdminLayout";
import { useAuth } from "@/contexts/AuthContext";
import { StaffManagement } from "./components/admin/StaffManagement";
import { MenuItemManagement } from "./components/admin/MenuItemManagement";
import { CategoryManagement } from "./components/admin/CategoryManagement";
import { CustomizationManagement } from "./components/admin/CustomizationManagement";
import { ToppingManagement } from "./components/admin/ToppingManagement";
import { CupSizeManagement } from "./components/admin/CupSizeManagement";
import { OrderHistoryManagement } from "./components/admin/OrderHistoryManagement";
import { StoreManagement } from "./components/admin/StoreManagement";
import { SettingsManagement } from "./components/admin/SettingsManagement";
import NotFound from "./pages/NotFound";

// Staff role cannot view the Staff (user data) page, so default them to Menu Items instead.
function AdminIndexRedirect() {
  const { isAdmin } = useAuth();
  return <Navigate to={isAdmin ? "/admin/staff" : "/admin/menu-items"} replace />;
}

const queryClient = new QueryClient();

const AppShell = ({ children }: { children: ReactNode }) => {
  const { pathname } = useLocation();
  // The customer-facing display must never show staff subscription notices.
  const showSubscriptionNotices = !pathname.startsWith('/display');

  return (
    <div className="flex h-full flex-col">
      {showSubscriptionNotices && <SubscriptionBanner />}
      {showSubscriptionNotices && <SubscriptionGraceDialog />}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <SetupProvider>
      <SettingsProvider>
        <ReloadProvider>
        <SubscriptionProvider>
          <AuthProvider>
            <PendingActionsProvider>
              <TooltipProvider>
                <Toaster />
                <Sonner />
                <BrowserRouter>
                  <AppShell>
                  <MenuProvider>
                    <ShiftProvider>
                      <Routes>
                        {/* Redirect root to POS shift page */}
                        <Route path="/" element={<Navigate to="/pos/shift" replace />} />

                        {/* Setup route - redirects if already initialized (setup gated by SetupProvider) */}
                        <Route path="/setup" element={<Navigate to="/" replace />} />

                        {/* POS Routes */}
                        <Route path="/pos/shift" element={<ShiftPage />} />
                        <Route path="/pos/order" element={<OrderPage />} />
                        <Route path="/pos/payment" element={<PaymentPage />} />
                        <Route path="/pos/complete" element={<CompletePage />} />

                        {/* Customer Display Route (independent, read-only) */}
                        <Route path="/display" element={<DisplayPage />} />

                        {/* Admin Routes */}
                        <Route path="/admin/login" element={<AdminLogin />} />
                        <Route path="/admin" element={<AdminLayout />}>
                          <Route index element={<AdminIndexRedirect />} />
                          <Route path="staff" element={<StaffManagement />} />
                          <Route path="menu-items" element={<MenuItemManagement />} />
                          <Route path="categories" element={<CategoryManagement />} />
                          <Route path="customizations" element={<CustomizationManagement />} />
                          <Route path="toppings" element={<ToppingManagement />} />
                          <Route path="cup-sizes" element={<CupSizeManagement />} />
                          <Route path="order-history" element={<OrderHistoryManagement />} />
                          <Route path="store" element={<StoreManagement />} />
                          <Route path="settings" element={<SettingsManagement />} />
                        </Route>

                        {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                        <Route path="*" element={<NotFound />} />
                      </Routes>
                    </ShiftProvider>
                  </MenuProvider>
                  </AppShell>
                </BrowserRouter>
              </TooltipProvider>
            </PendingActionsProvider>
          </AuthProvider>
        </SubscriptionProvider>
        </ReloadProvider>
      </SettingsProvider>
    </SetupProvider>
  </QueryClientProvider>
);

export default App;
