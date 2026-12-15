import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import type { Permission } from '@jgo/shared';
import { homeFor, useAuth } from './lib/auth';
import { Spinner } from './components/ui';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AdminLayout } from './layouts/AdminLayout';
import { CustomerLayout } from './layouts/CustomerLayout';
import { DriverLayout } from './layouts/DriverLayout';
import { LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from './pages/auth/AuthPages';
import { ChangePasswordGate } from './pages/auth/ChangePassword';

// Customer
const CustomerDashboard = lazy(() => import('./pages/customer/Dashboard'));
const Shop = lazy(() => import('./pages/customer/Shop'));
const Checkout = lazy(() => import('./pages/customer/Checkout'));
const CustomerOrders = lazy(() => import('./pages/customer/Orders'));
const CustomerOrderDetail = lazy(() => import('./pages/customer/OrderDetail'));
const Addresses = lazy(() => import('./pages/customer/Addresses'));
const Profile = lazy(() => import('./pages/customer/Profile'));
const Notifications = lazy(() => import('./pages/Notifications'));
// Staff
const Overview = lazy(() => import('./pages/admin/Overview'));
const AdminOrders = lazy(() => import('./pages/admin/Orders'));
const NewOrder = lazy(() => import('./pages/admin/NewOrder'));
const AdminOrderDetail = lazy(() => import('./pages/admin/OrderDetail'));
const Dispatch = lazy(() => import('./pages/admin/Dispatch'));
const Groups = lazy(() => import('./pages/admin/Groups'));
const Deliveries = lazy(() => import('./pages/admin/Deliveries'));
const DeliveryDetail = lazy(() => import('./pages/admin/DeliveryDetail'));
const Fleet = lazy(() => import('./pages/admin/Fleet'));
const Drivers = lazy(() => import('./pages/admin/Drivers'));
const Customers = lazy(() => import('./pages/admin/Customers'));
const CustomerDetail = lazy(() => import('./pages/admin/CustomerDetail'));
const Products = lazy(() => import('./pages/admin/Products'));
const Inventory = lazy(() => import('./pages/admin/Inventory'));
const Payments = lazy(() => import('./pages/admin/Payments'));
const Reports = lazy(() => import('./pages/admin/Reports'));
const Users = lazy(() => import('./pages/admin/Users'));
const Settings = lazy(() => import('./pages/admin/Settings'));
const AuditLog = lazy(() => import('./pages/admin/AuditLog'));
// Driver
const DriverTrips = lazy(() => import('./pages/driver/Trips'));
const DriverTrip = lazy(() => import('./pages/driver/Trip'));

function FullPageSpinner() {
  return (
    <div className="grid h-full min-h-[50vh] place-items-center">
      <Spinner className="size-6" />
    </div>
  );
}

function Guard({ kind, children }: { kind: 'customer' | 'staff' | 'driver'; children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  const ok = kind === 'customer' ? user.roleCode === 'CUSTOMER' : kind === 'driver' ? user.roleCode === 'DRIVER' : user.isStaff;
  if (!ok) return <Navigate to={homeFor(user)} replace />;
  if (user.mustChangePassword) return <ChangePasswordGate />;
  return <>{children}</>;
}

/** Hides staff pages the user lacks permission for (the API enforces this too). */
function Need({ perm, children }: { perm: Permission | Permission[]; children: ReactNode }) {
  const { can } = useAuth();
  const perms = Array.isArray(perm) ? perm : [perm];
  if (!perms.some((p) => can(p))) {
    return (
      <div className="grid min-h-[40vh] place-items-center text-center">
        <div>
          <p className="text-sm font-semibold text-ink-800">You do not have access to this page</p>
          <p className="mt-1 text-sm text-ink-500">Ask a Super Administrator if you need this permission.</p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

function Home() {
  const { user, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  return <Navigate to={homeFor(user)} replace />;
}

export function App() {
  const loc = useLocation();
  return (
    <ErrorBoundary resetKey={loc.pathname}>
    <Suspense fallback={<FullPageSpinner />}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />

        <Route path="/app" element={<Guard kind="customer"><CustomerLayout /></Guard>}>
          <Route index element={<CustomerDashboard />} />
          <Route path="shop" element={<Shop />} />
          <Route path="checkout" element={<Checkout />} />
          <Route path="orders" element={<CustomerOrders />} />
          <Route path="orders/:id" element={<CustomerOrderDetail />} />
          <Route path="addresses" element={<Addresses />} />
          <Route path="profile" element={<Profile />} />
          <Route path="notifications" element={<Notifications />} />
        </Route>

        <Route path="/admin" element={<Guard kind="staff"><AdminLayout /></Guard>}>
          <Route index element={<Need perm="reports.view"><Overview /></Need>} />
          <Route path="orders" element={<Need perm="orders.view"><AdminOrders /></Need>} />
          <Route path="orders/new" element={<Need perm="orders.create"><NewOrder /></Need>} />
          <Route path="orders/:id" element={<Need perm="orders.view"><AdminOrderDetail /></Need>} />
          <Route path="dispatch" element={<Need perm="dispatch.view"><Dispatch /></Need>} />
          <Route path="groups" element={<Need perm="dispatch.view"><Groups /></Need>} />
          <Route path="deliveries" element={<Need perm="dispatch.view"><Deliveries /></Need>} />
          <Route path="deliveries/:id" element={<Need perm="dispatch.view"><DeliveryDetail /></Need>} />
          <Route path="fleet" element={<Need perm={['fleet.view', 'dispatch.view']}><Fleet /></Need>} />
          <Route path="drivers" element={<Need perm={['drivers.view', 'dispatch.view']}><Drivers /></Need>} />
          <Route path="customers" element={<Need perm="customers.view"><Customers /></Need>} />
          <Route path="customers/:id" element={<Need perm="customers.view"><CustomerDetail /></Need>} />
          <Route path="products" element={<Need perm="products.manage"><Products /></Need>} />
          <Route path="inventory" element={<Need perm="inventory.view"><Inventory /></Need>} />
          <Route path="payments" element={<Need perm="payments.view"><Payments /></Need>} />
          <Route path="reports" element={<Need perm="reports.view"><Reports /></Need>} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="users" element={<Need perm="users.manage"><Users /></Need>} />
          <Route path="settings" element={<Need perm={['settings.manage', 'branches.manage']}><Settings /></Need>} />
          <Route path="audit" element={<Need perm="audit.view"><AuditLog /></Need>} />
        </Route>

        <Route path="/driver" element={<Guard kind="driver"><DriverLayout /></Guard>}>
          <Route index element={<DriverTrips />} />
          <Route path="trips/:id" element={<DriverTrip />} />
          <Route path="notifications" element={<Notifications />} />
        </Route>

        <Route path="*" element={<Home />} />
      </Routes>
    </Suspense>
    </ErrorBoundary>
  );
}
