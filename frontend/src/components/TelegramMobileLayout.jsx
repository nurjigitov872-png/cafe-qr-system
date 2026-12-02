import React, { createContext, useContext, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { BookOpen, Menu as MenuIcon, ShoppingBag, Truck, UserRound } from "lucide-react";
import { CafeBrand, CafePreferences } from "./CustomerUI";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { telegramMobileLabel } from "../i18n/telegramMobile";
import { telegramLaunch } from "../services/customerTelegram";
import { deliveryEnabled } from "../config/delivery";
import { pickupEnabled } from "../config/pickup";
import { reservationsEnabled } from "../config/reservations";
import "./telegramMobile.css";

const CartContext = createContext(null);
export const useTelegramCart = () => useContext(CartContext);
const checkoutPage = pathname => ["/", "/telegram", "/delivery", "/pickup"].includes(pathname) || /^\/table\/\d+$/.test(pathname);
const customerPage = pathname => checkoutPage(pathname) ||
  /^\/(telegram|delivery\/order|my-order|payment)\//.test(pathname) ||
  ["/reservation", "/success", "/payment-success"].includes(pathname);

export function TelegramMobileLayout({ children }) {
  const { pathname, search } = useLocation();
  const { language, theme } = useCustomerPreferences();
  const [items, setItems] = useState([]);
  if (!telegramLaunch() || !customerPage(pathname)) return children;

  const count = items.reduce((sum, item) => sum + item.qty, 0);
  const cartOpen = checkoutPage(pathname) && new URLSearchParams(search).get("cart") === "1";
  const cartParams = new URLSearchParams(checkoutPage(pathname) ? search : "");
  cartParams.set("cart", "1");
  const active = cartOpen ? "cart" : pathname.startsWith("/delivery") ? "delivery"
    : pathname === "/telegram/orders" || pathname.startsWith("/my-order/") ? "orders"
      : pathname === "/telegram/profile" ? "profile" : "menu";
  const links = [
    ["menu", "/telegram", MenuIcon],
    ["delivery", "/delivery", Truck],
    ["cart", { pathname: checkoutPage(pathname) ? pathname : "/telegram", search: "?" + cartParams }, ShoppingBag],
    ["orders", "/telegram/orders", BookOpen],
    ["profile", "/telegram/profile", UserRound],
  ];

  return <CartContext.Provider value={{ items, setItems, cartOpen }}>
    <div className="cafe-customer telegram-mobile" lang={language} data-theme={theme}>
      <header className="telegram-mobile-header">
        <Link to="/telegram" aria-label="SMART CAFÉ"><CafeBrand /></Link>
        <Link className="telegram-mobile-offers-link" to="/telegram/offers">{telegramMobileLabel(language, "offers")}</Link>
      </header>
      <div className="telegram-mobile-view">{children}</div>
      <nav className="telegram-mobile-nav" aria-label={telegramMobileLabel(language, "navigation")}>
        {links.map(([key, to, Icon]) => {
          const content = <><Icon size={20} aria-hidden="true" /><span>{telegramMobileLabel(language, key)}</span>
            {key === "cart" && count > 0 && <sup>{count}</sup>}</>;
          return key === "delivery" && !deliveryEnabled
            ? <span className="telegram-mobile-nav-disabled" key={key} aria-disabled="true">{content}</span>
            : <Link key={key} to={to} aria-current={active === key ? "page" : undefined}>{content}</Link>;
        })}
      </nav>
    </div>
  </CartContext.Provider>;
}

export function TelegramCheckoutLinks({ cart = false }) {
  const { language } = useCustomerPreferences();
  const label = key => telegramMobileLabel(language, key);
  const query = cart ? "?cart=1" : "";
  return <div className="telegram-mobile-shortcuts">
    {pickupEnabled && <Link className="cafe-button cafe-button-outline" to={"/pickup" + query}>{label("pickup")}</Link>}
    {deliveryEnabled && <Link className="cafe-button cafe-button-outline" to={"/delivery" + query}>{label("delivery")}</Link>}
    {!cart && reservationsEnabled && <Link className="cafe-button cafe-button-outline" to="/reservation">{label("reservation")}</Link>}
  </div>;
}

export function TelegramOffersBanner() {
  const { language } = useCustomerPreferences();
  return <section className="telegram-mobile-promo">
    <h1>{telegramMobileLabel(language, "headline")}</h1>
    <Link to="/telegram/offers">{telegramMobileLabel(language, "offersLink")} <span aria-hidden="true">→</span></Link>
  </section>;
}

export function TelegramProfile() {
  const { language } = useCustomerPreferences();
  return <main className="cafe-telegram-content telegram-mobile-profile">
    <h1>{telegramMobileLabel(language, "profile")}</h1>
    <CafePreferences />
    <TelegramCheckoutLinks />
  </main>;
}
