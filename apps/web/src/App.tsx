// SPDX-License-Identifier: GPL-3.0-or-later
import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import type { MeDto } from '@bakery/shared';
import { api, ApiError, setCsrf, setUnauthorizedHandler } from './lib/api.ts';
import { useApp } from './lib/store.ts';
import { t } from './lib/i18n.ts';
import { Layout } from './components/Layout.tsx';
import { Loading } from './components/ui.tsx';
import { Toasts } from './components/Toasts.tsx';
import { LoginPage } from './pages/Login.tsx';
import { useLive } from './lib/live.ts';
import { SetupPage } from './pages/Setup.tsx';
import { OnboardingProvider } from './onboarding/index.ts';

const Dashboard = lazy(() => import('./pages/Dashboard.tsx'));
const TableMap = lazy(() => import('./pages/TableMap.tsx'));
const Pos = lazy(() => import('./pages/Pos.tsx'));
const TableSession = lazy(() => import('./pages/TableSession.tsx'));
const OrderDetail = lazy(() => import('./pages/OrderDetail.tsx'));
const Orders = lazy(() => import('./pages/Orders.tsx'));
const Kitchen = lazy(() => import('./pages/Kitchen.tsx'));
const Serving = lazy(() => import('./pages/Serving.tsx'));
const PickupTv = lazy(() => import('./pages/PickupTv.tsx'));
const Payment = lazy(() => import('./pages/Payment.tsx'));
const Invoice = lazy(() => import('./pages/Invoice.tsx'));
const Shift = lazy(() => import('./pages/Shift.tsx'));
const Reports = lazy(() => import('./pages/Reports.tsx'));
const Audit = lazy(() => import('./pages/Audit.tsx'));
const PrintLabels = lazy(() => import('./pages/PrintLabels.tsx'));
const PrintInvoice = lazy(() => import('./pages/PrintInvoice.tsx'));
const MenuPage = lazy(() => import('./pages/Menu.tsx'));
const Venue = lazy(() => import('./pages/Venue.tsx'));
const Users = lazy(() => import('./pages/Users.tsx'));
const Settings = lazy(() => import('./pages/Settings.tsx'));
const Cakes = lazy(() => import('./pages/Cakes.tsx'));
const CakeForm = lazy(() => import('./pages/CakeForm.tsx'));
const CakeDetail = lazy(() => import('./pages/CakeDetail.tsx'));
const Production = lazy(() => import('./pages/Production.tsx'));
const Ingredients = lazy(() => import('./pages/Ingredients.tsx'));
const Lots = lazy(() => import('./pages/Lots.tsx'));
const PrintCake = lazy(() => import('./pages/PrintCake.tsx'));
const Guide = lazy(() => import('./onboarding/components.tsx'));

type Boot = 'loading' | 'setup' | 'login' | 'ready' | 'offline';

export function App() {
  const [boot, setBoot] = useState<Boot>('loading');
  const [needsToken, setNeedsToken] = useState(false);
  const setMe = useApp((s) => s.setMe);
  const setMode = useApp((s) => s.setMode);
  const setVersion = useApp((s) => s.setVersion);
  const me = useApp((s) => s.me);
  const can = useApp((s) => s.can);

  const load = async () => {
    try {
      const st = await api.get<{ setup: boolean; mode: 'desktop' | 'server'; needsToken: boolean; version: string }>('/setup/status');
      setMode(st.mode);
      setVersion(st.version);
      setNeedsToken(st.needsToken);
      if (!st.setup) return setBoot('setup');
      try {
        const m = await api.get<MeDto>('/auth/me');
        setCsrf(m.csrfToken);
        setMe(m);
        setBoot('ready');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) setBoot('login');
        else throw e;
      }
    } catch {
      setBoot('offline');
    }
  };

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setMe(null);
      setBoot('login');
    });
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (boot === 'loading') return <Loading />;
  if (boot === 'offline')
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <div>
          <div className="text-lg font-semibold">{t('Không kết nối được máy chủ HOLO Bakery')}</div>
          <button className="mt-4 rounded bg-brand-600 px-4 py-2 text-white" onClick={() => void load()}>
            {t('Thử lại')}
          </button>
        </div>
      </div>
    );
  if (boot === 'setup')
    return (
      <>
        <SetupPage needsToken={needsToken} onDone={() => setBoot('login')} />
        <Toasts />
      </>
    );
  if (boot === 'login' || !me)
    return (
      <>
        <LoginPage onLogin={() => void load()} />
        <Toasts />
      </>
    );

  // Vào phần mềm: thu ngân / bán hàng tới POS; thợ bánh tới Sản xuất; giao hàng tới Đơn đặt bánh; còn lại Tổng quan
  const home = can('order.create') ? '/pos' : can('production.update') ? '/production' : can('cake.view') ? '/cakes' : '/dashboard';
  // Trang in (tem, hóa đơn, phiếu đặt bánh) và màn gọi số trên TV: không có khung menu
  if (/^\/(print\/|tv$)/.test(location.pathname))
    return (
      <OnboardingProvider>
        <Suspense fallback={<Loading />}>
          <Live />
          <Routes>
            <Route path="/tv" element={<PickupTv />} />
            <Route path="/print/labels/:orderId" element={<PrintLabels />} />
            <Route path="/print/invoice/:id" element={<PrintInvoice />} />
            <Route path="/print/cake/:id" element={<PrintCake />} />
          </Routes>
        </Suspense>
      </OnboardingProvider>
    );
  // Hướng dẫn / product tour (module độc lập, xem docs/onboarding.md)
  return (
    <OnboardingProvider>
      <Live />
      <Layout>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Navigate to={home} replace />} />
            <Route path="/map" element={<TableMap />} />
            <Route path="/pos" element={<Pos />} />
            <Route path="/session/:id" element={<TableSession />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/orders/:id" element={<OrderDetail />} />
            <Route path="/cakes" element={<Cakes />} />
            <Route path="/cakes/new" element={<CakeForm key="new" />} />
            <Route path="/cakes/:id" element={<CakeDetail />} />
            <Route path="/cakes/:id/edit" element={<CakeForm key="edit" />} />
            <Route path="/production" element={<Production />} />
            <Route path="/ingredients" element={<Ingredients />} />
            <Route path="/lots" element={<Lots />} />
            <Route path="/kitchen" element={<Kitchen />} />
            <Route path="/serving" element={<Serving />} />
            <Route path="/pay" element={<Payment />} />
            <Route path="/invoice/:id" element={<Invoice />} />
            <Route path="/shift" element={<Shift />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="/menu" element={<MenuPage />} />
            <Route path="/venue" element={<Venue />} />
            <Route path="/users" element={<Users />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/guide" element={<Guide />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Layout>
      <Toasts />
    </OnboardingProvider>
  );
}

/** Nhận thông báo dữ liệu đổi từ máy chủ để các màn hình đang mở tự cập nhật. */
function Live() {
  useLive();
  return null;
}
