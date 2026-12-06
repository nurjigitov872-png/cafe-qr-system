import { customerMenuConfig, selectCustomerMenu } from "../utils/customerMenu";
import { deliveryEnabled } from "../config/delivery";
import { deliveryLabel } from "../i18n/delivery";
import { deliveryRequest } from "../services/delivery";
import DeliveryFields from "../components/DeliveryFields";
import { pickupEnabled } from "../config/pickup";
import { pickupLabel } from "../i18n/pickup";
import { createPickupOrder } from "../services/pickup";
import { kitchenLabel } from "../i18n/kitchen";
import { reservationsEnabled } from "../config/reservations";
import { reservationLabel } from "../i18n/reservations";
import { connections } from "../config/connections.js";
import PreviewCheckoutResult from "../components/PreviewCheckoutResult";
import { validatePreviewCheckout } from "../utils/previewCheckout";
import menu15Draft from "../data/menu15-draft.json";
import { buildMenu15Preview, isMenu15Preview } from "../utils/menu15Preview";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { localizedField } from "../i18n/customer";
import { customerTelegramEnabled, telegramLaunch } from "../services/customerTelegram";
import { getCustomerOrderValue, setCustomerOrderValue } from "../services/telegramOrderStorage";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useLocation } from "react-router-dom";
import CategoryTabs from "../components/CategoryTabs";
import CartDrawer from "../components/CartDrawer";
import { useTelegramCart } from "../components/telegramCartContext";
import { TelegramCheckoutLinks, TelegramOffersBanner, TelegramServiceCards } from "../components/TelegramMobileLayout";
import ProductCard from "../components/ProductCard";
import { CafeBrand, CafeEmpty, CafeIcon, CafePreferences } from "../components/CustomerUI";
import { demoPaymentPath, manualPaymentsEnabled, paymentsEnabled } from "../config/payments";
import { createOrder, createPaymentSession, createWaiterCall, fetchProducts } from "../services/api";
import { paymentRequest } from "../services/payments";
import { paymentLabel } from "../i18n/payments";
import useDeliveryData from "./useDeliveryData";
import { productPrice, orderPayload } from "../utils/customerData";
export default function MenuPage({ pickup = false, delivery = false, browse = false }) {
  const {
    t,
    language,
    theme,
    money
  } = useCustomerPreferences();
  const {
      tableId
    } = useParams(),
    navigate = useNavigate();
  const telegramCart = useTelegramCart();
  const [products, setProducts] = useState([]),
    [search, setSearch] = useState(""),
    [activeCategory, setActiveCategory] = useState("");
  const [localItems, setLocalItems] = useState([]);
  const cartItems = telegramCart?.items ?? localItems;
  const setCartItems = telegramCart?.setItems ?? setLocalItems;
  const [note, setNote] = useState(""),
    [orderType, setOrderType] = useState("takeaway"),
    [paymentMethod, setPaymentMethod] = useState("cash");
  const [loading, setLoading] = useState(false),
    [localCartOpen, setCartOpen] = useState(false),
    [menuLoading, setMenuLoading] = useState(true),
    [menuError, setMenuError] = useState(""),
    [orderError, setOrderError] = useState(""),
    [notice, setNotice] = useState(""),
    [calling, setCalling] = useState(false);
  const [pickupDetails, setPickupDetails] = useState(() => pickup ? { name: "", phone: "" } : null);
  const pickupKey = useRef(null);
  const qrRequest = useRef(null);
  const [deliveryDetails, setDeliveryDetails] = useState({ name: "", phone: "", address: "", house: "", apartment: "", entrance: "", floor: "", comment: "", point: null });
  const [deliveryZone, setDeliveryZone] = useState(null);
  const [deliveryQuoteResult, setDeliveryQuote] = useState(null);
  const deliveryQuote = deliveryQuoteResult?.point === deliveryDetails.point ? deliveryQuoteResult?.quote : null;
  const [deliveryQuoteError, setDeliveryQuoteError] = useState("");
  const deliveryKey = useRef(null);
  const remoteOrder = pickup || delivery;
  const location = useLocation();
  const cartOpen = telegramCart?.cartOpen ?? localCartOpen;
  const menuPath = browse ? location.pathname : delivery ? "/delivery" : pickup ? "/pickup" : "/table/" + tableId;
  const preview = !browse && !remoteOrder && isMenu15Preview(location.search, import.meta.env.DEV, window.location.hostname);
  const paymentOptionsLoader = useCallback(paymentsEnabled ? () => paymentRequest("/options") : async () => null, []);
  const { data: paymentOptions, load: reloadPaymentOptions } = useDeliveryData(paymentOptionsLoader, paymentsEnabled && !preview && !browse);
  const mbankProvider = manualPaymentsEnabled ? paymentOptions?.mbankProvider ?? "mbank" : "mbank";
  useEffect(() => {
    if (["mbank", "mbank_manual"].includes(paymentMethod) && paymentMethod !== mbankProvider) setPaymentMethod("cash");
  }, [mbankProvider, paymentMethod]);
  const [mockCheckout, setMockCheckout] = useState(null);
  const submitLock = useRef(false);
  const [favorites, setFavorites] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("favorites") || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const loadProducts = useCallback(async () => {
    setMenuLoading(true);
    setMenuError("");
    try {
      const data = await fetchProducts();
      if (!Array.isArray(data)) throw new Error("Invalid menu");
      setProducts(preview
        ? buildMenu15Preview(data, menu15Draft)
        : selectCustomerMenu(data, menu15Draft, customerMenuConfig(connections.appEnv)));
    } catch {
      setMenuError("Менюну жүктөө мүмкүн болгон жок. Интернет байланышын текшерип, кайра аракет кылыңыз.");
    } finally {
      setMenuLoading(false);
    }
  }, [preview]);
  useEffect(() => {
    loadProducts();
  }, [loadProducts]);
  useEffect(() => {
    if (!delivery) return;
    const controller = new AbortController();
    deliveryRequest("/zone", { signal: controller.signal }).then(setDeliveryZone)
      .catch(error => { if (!controller.signal.aborted) setDeliveryQuoteError(error.code || "error"); });
    return () => controller.abort();
  }, [delivery]);
  useEffect(() => {
    if (!delivery || !deliveryDetails.point) return;
    const controller = new AbortController();
    setDeliveryQuote(null);
    setDeliveryQuoteError("");
    const point = deliveryDetails.point;
    deliveryRequest("/quote", { method: "POST", body: { point }, signal: controller.signal })
      .then(quote => { if (!controller.signal.aborted) setDeliveryQuote({ point, quote }); })
      .catch(error => { if (!controller.signal.aborted) setDeliveryQuoteError(error.code || "error"); });
    return () => controller.abort();
  }, [delivery, deliveryDetails.point]);
  const categories = useMemo(() => [...new Set(products.map(item => item.category).filter(Boolean))], [products]);
  const filteredProducts = useMemo(() => products.filter(product => (!activeCategory || product.category === activeCategory) && [product.name, localizedField(product, "name", language)].some(name => name?.toLowerCase().includes(search.toLowerCase()))), [products, activeCategory, search, language]);
  const totalAmount = useMemo(() => cartItems.reduce((sum, item) => sum + item.price * item.qty, 0), [cartItems]);
  const count = cartItems.reduce((sum, item) => sum + item.qty, 0);
  const closeCart = useCallback(() => {
    if (telegramCart) {
      const search = new URLSearchParams(location.search);
      search.delete("cart");
      navigate({ pathname: location.pathname, search: search.toString() }, { replace: true });
    } else setCartOpen(false);
  }, [Boolean(telegramCart), location.pathname, location.search, navigate]);
  const add = (product, selectedOptions = {}) => {
    setCartItems(previous => [...previous, {
      _id: product._id + "-" + Date.now() + "-" + Math.random(),
      productId: product._id,
      name: product.name,
      price: productPrice(product),
      qty: 1,
      selectedOptions: {
        ...selectedOptions
      },
      productSnapshot: product
    }]);
    setNotice({
      key: "{name} себетке кошулду",
      product
    });
    setOrderError("");
  };
  const toggleFavorite = id => setFavorites(previous => {
    const next = previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id];
    localStorage.setItem("favorites", JSON.stringify(next));
    return next;
  });
  const callWaiter = async () => {
    if (preview) return;
    setCalling(true);
    try {
      await createWaiterCall(Number(tableId));
      setNotice("Официант чакырылды. Бир аз күтө туруңуз.");
    } catch {
      setNotice("Официантты чакыруу мүмкүн болгон жок. Кайра аракет кылыңыз.");
    } finally {
      setCalling(false);
    }
  };
  const submit = async () => {
    if (browse) return;
    if (preview) {
      const result = validatePreviewCheckout({ enabled: preview, tableId, items: cartItems, products, totalAmount, orderType, paymentMethod, comment: note });
      if (!result.valid) { setOrderError(result.error); return; }
      setOrderError(""); setCartOpen(false); setMockCheckout(result.checkout);
      return; // Critical: never fall through to createOrder or payment API.
    }
    if (submitLock.current || !cartItems.length) return;
    submitLock.current = true;
    setLoading(true);
    setOrderError("");
    const payment = paymentsEnabled ? { paymentProvider: paymentMethod } : {};
    const checkoutDestination = (id, tracking) => (paymentsEnabled && demoPaymentPath(id, paymentMethod)) || tracking + id;
    try {
      if (delivery) {
        if (!deliveryQuote || !deliveryDetails.name.trim() || !deliveryDetails.phone.trim() ||
            !deliveryDetails.address.trim() || !deliveryDetails.house.trim()) {
          setOrderError(reservationLabel(language, "invalid"));
          return;
        }
        deliveryKey.current ||= sessionStorage.getItem("cafe_delivery_request") || crypto.randomUUID();
        sessionStorage.setItem("cafe_delivery_request", deliveryKey.current);
        const items = cartItems.map(({ productId, qty, selectedOptions }) => ({ productId, qty, selectedOptions }));
        const { order, orderToken } = await deliveryRequest("/orders", {
          method: "POST", requestId: deliveryKey.current, body: { ...deliveryDetails, items, ...payment },
        });
        setCustomerOrderValue("order_token_" + order._id, orderToken);
        setCustomerOrderValue("lastDeliveryOrderId", order._id);
        sessionStorage.removeItem("cafe_delivery_request");
        if (telegramCart) setCartItems([]);
        navigate(checkoutDestination(order._id, "/delivery/order/"));
        return;
      }
      if (pickup) {
        if (!pickupDetails.name.trim() || !pickupDetails.phone.trim()) {
          setOrderError(reservationLabel(language, "invalid"));
          return;
        }
        pickupKey.current ||= sessionStorage.getItem("cafe_pickup_request") || crypto.randomUUID();
        sessionStorage.setItem("cafe_pickup_request", pickupKey.current);
        const items = cartItems.map(({ productId, qty, selectedOptions }) => ({ productId, qty, selectedOptions }));
        const { order, orderToken } = await createPickupOrder({ ...pickupDetails, items, comment: note, ...payment }, pickupKey.current);
        setCustomerOrderValue("order_token_" + order._id, orderToken);
        setCustomerOrderValue("lastPickupOrderId", order._id);
        sessionStorage.removeItem("cafe_pickup_request");
        pickupKey.current = null;
        if (telegramCart) setCartItems([]);
        navigate(checkoutDestination(order._id, "/my-order/"));
        return;
      }
      const payload = { ...orderPayload(tableId, cartItems, note, orderType, paymentMethod), ...payment };
      if (paymentsEnabled) {
        const snapshot = JSON.stringify(payload);
        if (qrRequest.current?.snapshot !== snapshot) qrRequest.current = { snapshot, id: crypto.randomUUID() };
      }
      const response = await createOrder(payload, qrRequest.current?.id);
      const order = response?.order || response;
      if (!order?._id) throw new Error("Missing order");
      qrRequest.current = null;
      setCustomerOrderValue("lastOrderId", order._id);
      setCustomerOrderValue("lastOrderTable", String(Number(tableId)));
      setCartOpen(false);
      if (telegramCart) setCartItems([]);
      if (paymentsEnabled) {
        setCartItems([]);
        setNote("");
        navigate(checkoutDestination(order._id, "/my-order/"));
        return;
      }
      if (paymentMethod === "online") {
        try {
          const payment = await createPaymentSession(order._id);
          if (payment?.paymentUrl) {
            window.location.href = payment.paymentUrl;
            return;
          }
        } catch {/* Order is saved; payment status is shown separately. */}
        navigate("/payment-success?orderId=" + order._id);
        return;
      }
      setCartItems([]);
      setNote("");
      navigate("/success", {
        state: {
          tableId,
          orderId: order._id,
          orderType
        }
      });
    } catch (error) {
      if (manualPaymentsEnabled && error.code === "payment_mode_changed") {
        await reloadPaymentOptions();
        setOrderError(paymentLabel(language, "payment_mode_changed"));
      } else if (error.code === "finik_unavailable") {
        await reloadPaymentOptions();
        setOrderError(paymentLabel(language, "error"));
      } else if (error.code === "restaurant_closed") setOrderError(kitchenLabel(language, "closed"));
      else if (delivery) setOrderError(error.code === "outside_zone" ? deliveryLabel(language, "outside") : deliveryLabel(language, "error"));
      else if (pickup) {
        const message = error.status === 409 ? pickupLabel(language, "conflict") : error.status === 400
          ? reservationLabel(language, "invalid") : pickupLabel(language, "checkoutError");
        setOrderError(message);
      } else setOrderError("Заказ жөнөтүлгөн жок же жообу алынган жок. Кайра жөнөтүүдөн мурда официанттан тактап алыңыз.");
    } finally {
      submitLock.current = false;
      setLoading(false);
    }
  };
  const lastOrder = getCustomerOrderValue(delivery ? "lastDeliveryOrderId" : pickup ? "lastPickupOrderId" : "lastOrderId");
  if (preview && mockCheckout) return <PreviewCheckoutResult checkout={mockCheckout} onBack={() => { setMockCheckout(null); setCartOpen(true); }} />;
  return <div className="cafe-customer" lang={language} data-theme={theme}>{!telegramCart && <header className="cafe-header"><Link to={menuPath} aria-label={t("Кафенин менюсу")}><CafeBrand /></Link><CafePreferences /><div className="cafe-header-actions">{customerTelegramEnabled && (telegramLaunch() || location.pathname === "/telegram") && <><Link className="cafe-button cafe-button-quiet" to="/telegram/orders">Менин заказдарым</Link><Link className="cafe-button cafe-button-quiet" to="/telegram/offers">Акциялар</Link></>}{reservationsEnabled && !preview && <Link className="cafe-button cafe-button-quiet" to="/reservation">{reservationLabel(language, "title")}</Link>}{deliveryEnabled && !remoteOrder && !preview && <Link className="cafe-button cafe-button-quiet" to="/delivery">{deliveryLabel(language, "delivery")}</Link>}{pickupEnabled && !remoteOrder && !preview && <Link className="cafe-button cafe-button-quiet" to="/pickup">{pickupLabel(language, "title")}</Link>}{!browse && !remoteOrder && <><span className="cafe-table-badge">{t("Стол №{number}", {
            number: Number(tableId)
          })}</span><button className="cafe-button cafe-button-quiet" aria-label={t("Официант чакыруу")} onClick={callWaiter} disabled={calling || preview}><CafeIcon name="bell" /><span>{calling ? t("Чакырылууда…") : t("Официант")}</span></button></>}{!browse && !telegramLaunch() && lastOrder && !preview && <Link className="cafe-icon-button" aria-label={t("Менин заказым")} title={t("Менин заказым")} to={(delivery ? "/delivery/order/" : "/my-order/") + lastOrder}><CafeIcon name="bag" /></Link>}</div></header>}{preview && <section className="cafe-preview-notice" role="status"><strong>{t("15 товар · Алдын ала көрүнүш")}</strong><p>{t("Котормолор сунуш катары көрсөтүлөт. Бул режимде заказ жөнөтүү жана официант чакыруу жабык. Калган товарлар өчүрүлгөн жок.")}</p></section>}<main className={browse ? "cafe-menu-layout cafe-menu-browse" : "cafe-menu-layout"}><section className="cafe-menu-main">
      {telegramCart && browse && <><TelegramOffersBanner /><TelegramServiceCards /></>}
      {telegramCart && !browse && !remoteOrder && <div className="telegram-mobile-table">
        <span className="cafe-table-badge">{t("Стол №{number}", { number: Number(tableId) })}</span>
        <button className="cafe-button cafe-button-outline" onClick={callWaiter} disabled={calling || preview}>
          <CafeIcon name="bell" />{calling ? t("Чакырылууда…") : t("Официант чакыруу")}
        </button>
      </div>}
      {(!telegramCart || !browse) && <div className="cafe-welcome"><span className="cafe-eyebrow">{t("КОШ КЕЛИҢИЗ · МЕНЮ")}</span><h1>{t("Жакшы даам.")}<br /><em>{t("Жылуу маанай.")}</em></h1><p>{t("Сүйүктүү даамыңызды тандаңыз.")}<br />{delivery ? deliveryLabel(language, "lead") : pickup ? pickupLabel(language, "lead") : browse ? null : t("Заказды түз эле столуңуздан бериңиз.")}</p><span className="cafe-welcome-line" /></div>}<div className="cafe-menu-controls"><label className="cafe-search"><CafeIcon name="search" /><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t("Бүгүн эмнеден даам татасыз?")} aria-label={t("Менюдан издөө")} /></label><CategoryTabs categories={categories} activeCategory={activeCategory} onSelect={setActiveCategory} labelFor={category => localizedField(products.find(product => product.category === category), "category", language) || category} /></div>{notice && <div className="cafe-notice" role="status"><span>{t(notice)}</span><button aria-label={t("Билдирүүнү жабуу")} onClick={() => setNotice("")}><CafeIcon name="close" size={16} /></button></div>}<div className="cafe-section-title"><h2>{activeCategory ? localizedField(products.find(product => product.category === activeCategory), "category", language) || activeCategory : t("Биздин меню")}</h2>{!menuLoading && !menuError && <span>{t("{count} сунуш", {
              count: filteredProducts.length
            })}</span>}</div>{menuLoading ? <div className="cafe-menu-loading" role="status"><span className="cafe-spinner" />{t("Меню даярдалууда…")}</div> : menuError ? <div className="cafe-error-panel" role="alert"><CafeEmpty title={t("Меню ачылган жок")} detail={t(menuError)} icon="cup" /><button className="cafe-button cafe-button-primary" onClick={loadProducts}>{t("Кайра аракет кылуу")}</button></div> : filteredProducts.length ? <div className="cafe-products">{filteredProducts.map(product => <ProductCard key={(preview ? "preview-" : "menu-") + product._id} preview={preview} defaultOptions={product.previewOptions || product.menuOptions} product={product} onAdd={browse && !telegramCart ? undefined : add} isFavorite={favorites.includes(product._id)} onToggleFavorite={toggleFavorite} />)}</div> : <CafeEmpty title={search || activeCategory ? t("Даам табылган жок") : t("Меню азырынча бош")} detail={search || activeCategory ? t("Башка сөз менен издеп же категорияны алмаштырып көрүңүз.") : t("Сураныч, официанттан меню тууралуу тактап алыңыз.")} icon="plate" />}</section>{(!browse || telegramCart) && <CartDrawer forceDrawer={Boolean(telegramCart)} checkoutChoices={browse ? <TelegramCheckoutLinks /> : null} deliveryFields={delivery ? <DeliveryFields value={deliveryDetails} onChange={setDeliveryDetails}
          zone={deliveryZone} quote={deliveryQuote} quoteError={deliveryQuoteError} subtotal={totalAmount} /> : null} pickup={pickupDetails} onPickupChange={setPickupDetails} cartItems={cartItems} note={note} setNote={setNote} onIncrease={id => setCartItems(items => items.map(item => item._id === id ? {
        ...item,
        qty: item.qty + 1
      } : item))} onDecrease={id => setCartItems(items => items.map(item => item._id === id ? {
        ...item,
        qty: item.qty - 1
      } : item).filter(item => item.qty > 0))} onRemove={id => setCartItems(items => items.filter(item => item._id !== id))} totalAmount={totalAmount + (deliveryQuote?.deliveryFee ?? 0)} totalPending={delivery && !deliveryQuote} onSubmit={submit} loading={loading} orderType={orderType} setOrderType={setOrderType} paymentMethod={paymentMethod} setPaymentMethod={setPaymentMethod} onClose={closeCart} open={cartOpen} isPreview={preview} mbankProvider={mbankProvider} finikAvailable={paymentOptions?.finik === true} readOnly={false} error={t(orderError)} />}</main><footer className="cafe-footer">{t("café. · Жакшы даам менен жагымдуу күн.")}</footer>{!browse && <div className="cafe-mobile-cart"><div><small>{count ? t("{count} товар", {
            count
          }) : t("Сиздин себет")}</small><strong>{money(totalAmount)}</strong></div><button className="cafe-button cafe-button-primary" onClick={() => setCartOpen(true)} aria-expanded={cartOpen} aria-controls="customer-cart"><CafeIcon name="bag" />{t("Себетти ачуу")}{count > 0 && <span>{count}</span>}</button></div>}</div>;
}
