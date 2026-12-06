import { telegramAdminPath } from "./utils/telegramAdminLinks.mjs";
import PushTestPage from "./pages/PushTestPage";
import NotificationCenter from "./components/NotificationCenter";
import React, { useEffect, useState } from "react";
import { customerTelegramEnabled, loadTelegram, telegramPresentation } from "./services/customerTelegram";
import { TelegramCustomer } from "./pages/TelegramCustomer";
import { TelegramMobileLayout, TelegramProfile } from "./components/TelegramMobileLayout";
import AdminTelegramMarketing from "./pages/AdminTelegramMarketing";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";

import MenuPage from "./pages/MenuPage";
import SuccessPage from "./pages/SuccessPage";
import MyOrderPage from "./pages/MyOrderPage";
import PaymentSuccessPage from "./pages/PaymentSuccessPage";

import AdminLogin from "./pages/AdminLogin";
import AdminDashboard from "./pages/AdminDashboard";
import AdminOrders from "./pages/AdminOrders";
import AdminProducts from "./pages/AdminProducts";
import AdminKitchen from "./pages/AdminKitchen";
import AdminWaiter from "./pages/AdminWaiter";
import AdminTables from "./pages/AdminTables";
import { reservationsEnabled } from "./config/reservations";
import ReservationPage from "./pages/ReservationPage";
import AdminReservations from "./pages/AdminReservations";
import AdminDelivery from "./pages/AdminDelivery";
import AdminPayments from "./pages/AdminPayments";
import AdminPaymentIntegrations from "./pages/AdminPaymentIntegrations";
import AdminSmartTelegram from "./pages/AdminSmartTelegram";
import { smartTelegramEnabled } from "./config/smartTelegram";
import { demoPaymentSlugs, paymentsEnabled } from "./config/payments";
import DemoPaymentPage from "./pages/DemoPaymentPage";
import DemoQrPaymentPage from "./pages/DemoQrPaymentPage";
import CourierPage from "./pages/CourierPage";
import DeliveryOrder from "./pages/DeliveryOrder";
import { deliveryEnabled } from "./config/delivery";
import { pickupEnabled } from "./config/pickup";

function RequireAdmin({ children }) {
  const { pathname } = useLocation();
  const token = localStorage.getItem("admin_token");
  const returnTo = smartTelegramEnabled ? telegramAdminPath(pathname) : undefined;
  if (!token) return <Navigate to="/admin/login" state={returnTo ? { returnTo } : undefined} replace />;
  return children;
}

function TableMenu() {
  const { tableId } = useParams();
  return /^[1-9]\d*$/.test(tableId) && Number.isSafeInteger(Number(tableId))
    ? <MenuPage key="table-menu" /> : <Navigate to="/" replace />;
}

export default function App() {
  const [telegramReady, setTelegramReady] = useState(false);
  useEffect(() => {
    let mounted = true;
    void loadTelegram().then(app => {
      if (!mounted || !app || !telegramPresentation()) return;
      setTelegramReady(true);
      document.documentElement.classList.add("telegram-mini-app");
      app.ready();
      app.expand();
    });
    return () => {
      mounted = false;
      document.documentElement.classList.remove("telegram-mini-app");
    };
  }, []);
  const miniApp = telegramReady || telegramPresentation();
  return (
    <><NotificationCenter /><TelegramMobileLayout active={miniApp}><Routes>
      <Route path="/" element={<MenuPage key="restaurant-menu" browse />} />
      <Route path="/table/:tableId" element={<TableMenu />} />
      {customerTelegramEnabled && <>
        <Route path="/telegram" element={<MenuPage key="telegram-menu" browse />} />
        <Route path="/telegram/orders" element={<TelegramCustomer />} />
        <Route path="/telegram/offers" element={<TelegramCustomer offers />} />
        <Route path="/telegram/profile" element={miniApp ? <TelegramProfile /> : <Navigate to="/telegram" replace />} />
        <Route path="/admin/telegram-marketing" element={<RequireAdmin><AdminTelegramMarketing /></RequireAdmin>} />
      </>}
      {deliveryEnabled && <Route path="/delivery" element={<MenuPage key="delivery-menu" delivery />} />}
      {deliveryEnabled && <Route path="/delivery/order/:orderId" element={<DeliveryOrder />} />}
      {deliveryEnabled && <Route path="/courier" element={<CourierPage />} />}
      {smartTelegramEnabled && <Route path="/admin/telegram" element={<RequireAdmin><AdminSmartTelegram /></RequireAdmin>} />}
      {paymentsEnabled && <Route path="/admin/payments" element={<RequireAdmin><AdminPayments /></RequireAdmin>} />}
      {paymentsEnabled && <Route path="/admin/payment-integrations" element={<RequireAdmin><AdminPaymentIntegrations /></RequireAdmin>} />}
      {deliveryEnabled && <Route path="/admin/logistics" element={<RequireAdmin><AdminDelivery /></RequireAdmin>} />}
      {pickupEnabled && <Route path="/pickup" element={<MenuPage key="pickup-menu" pickup />} />}
      {reservationsEnabled && <Route path="/reservation" element={<ReservationPage />} />}
      {reservationsEnabled && <Route path="/admin/reservations" element={<RequireAdmin><AdminReservations /></RequireAdmin>} />}
      <Route path="/success" element={<SuccessPage />} />
      {paymentsEnabled && <Route path="/payment/demo" element={<DemoQrPaymentPage />} />}
      {paymentsEnabled && Object.entries(demoPaymentSlugs).map(([provider, slug]) => <Route key={slug} path={"/payment/" + slug + "/:orderId"} element={<DemoPaymentPage key={slug} provider={provider} />} />)}
      <Route path="/payment-success" element={<PaymentSuccessPage />} />
      <Route path="/my-order/:orderId" element={<MyOrderPage />} />

      <Route path="/admin/push-test" element={<RequireAdmin><PushTestPage /></RequireAdmin>} />
      <Route path="/admin/login" element={<AdminLogin />} />

      <Route
        path="/admin/dashboard"
        element={
          <RequireAdmin>
            <AdminDashboard />
          </RequireAdmin>
        }
      />

      <Route
        path="/admin/orders"
        element={
          <RequireAdmin>
            <AdminOrders />
          </RequireAdmin>
        }
      />

      <Route
        path="/admin/products"
        element={
          <RequireAdmin>
            <AdminProducts />
          </RequireAdmin>
        }
      />

      <Route
        path="/admin/kitchen"
        element={
          <RequireAdmin>
            <AdminKitchen />
          </RequireAdmin>
        }
      />

      <Route
        path="/admin/waiter"
        element={
          <RequireAdmin>
            <AdminWaiter />
          </RequireAdmin>
        }
      />

      <Route
        path="/admin/tables"
        element={
          <RequireAdmin>
            <AdminTables />
          </RequireAdmin>
        }
      />
    </Routes></TelegramMobileLayout></>
  );
}
