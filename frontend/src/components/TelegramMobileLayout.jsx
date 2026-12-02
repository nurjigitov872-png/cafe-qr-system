import React, { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { BookOpen, CalendarDays, Menu as MenuIcon, ShoppingBag, Truck, UserRound } from "lucide-react";
import { CafeBrand, CafePreferences } from "./CustomerUI";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { telegramMobileLabel } from "../i18n/telegramMobile";
import { TelegramCartContext } from "./telegramCartContext";
import { deliveryEnabled } from "../config/delivery";
import { pickupEnabled } from "../config/pickup";
import { reservationsEnabled } from "../config/reservations";
import "./telegramMobile.css";

const checkoutPage = pathname => ["/", "/telegram", "/delivery", "/pickup"].includes(pathname) || /^\/table\/\d+$/.test(pathname);
const customerPage = pathname => checkoutPage(pathname) ||
  /^\/(telegram|delivery\/order|my-order|payment)\//.test(pathname) ||
  ["/reservation", "/success", "/payment-success"].includes(pathname);

export function TelegramMobileLayout({ active: miniApp, children }) {
  const location = useLocation();
  const pathname = location.pathname.replace(/\/+$/, "").toLowerCase() || "/";
  const { search } = location;
  const { language, theme } = useCustomerPreferences();
  const [items, setItems] = useState([]);
  if (!miniApp || !customerPage(pathname)) return children;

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
    ["cart", { pathname: checkoutPage(pathname) ? location.pathname : "/telegram", search: "?" + cartParams }, ShoppingBag],
    ["orders", "/telegram/orders", BookOpen],
    ["profile", "/telegram/profile", UserRound],
  ];

  return <TelegramCartContext.Provider value={{ items, setItems, cartOpen }}>
    <div className="cafe-customer telegram-mobile" lang={language} data-theme={theme}>
      <header className="telegram-mobile-header">
        <Link to="/telegram" aria-label="SMART CAFÉ"><CafeBrand /></Link>
        <CafePreferences />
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
  </TelegramCartContext.Provider>;
}

export function TelegramCheckoutLinks() {
  const { language } = useCustomerPreferences();
  const label = key => telegramMobileLabel(language, key);
  return <div className="telegram-mobile-shortcuts">
    {pickupEnabled && <Link className="cafe-button cafe-button-outline" to="/pickup?cart=1">{label("pickup")}</Link>}
    {deliveryEnabled && <Link className="cafe-button cafe-button-outline" to="/delivery?cart=1">{label("delivery")}</Link>}
  </div>;
}

export function TelegramServiceCards() {
  const { language } = useCustomerPreferences();
  const cards = [
    ["delivery", "/delivery", Truck, deliveryEnabled],
    ["reservation", "/reservation", CalendarDays, reservationsEnabled],
    ["pickup", "/pickup", ShoppingBag, pickupEnabled],
  ];
  return <div className="telegram-mobile-services">
    {cards.filter(([, , , enabled]) => enabled).map(([key, path, Icon]) =>
      <Link key={key} to={path}><Icon size={19} aria-hidden="true" /><span>{telegramMobileLabel(language, key)}</span></Link>)}
  </div>;
}

export function TelegramOffersBanner() {
  const { language } = useCustomerPreferences();
  const headline = telegramMobileLabel(language, "headline");
  return <Link className="telegram-mobile-promo" to="/telegram/offers"
    aria-label={headline + " · " + telegramMobileLabel(language, "offers")}>
    <h1>{headline}</h1>
  </Link>;
}

export function TelegramProfile() {
  const { language } = useCustomerPreferences();
  return <main className="cafe-telegram-content telegram-mobile-profile">
    <h1>{telegramMobileLabel(language, "profile")}</h1>
    <TelegramServiceCards />
  </main>;
}
