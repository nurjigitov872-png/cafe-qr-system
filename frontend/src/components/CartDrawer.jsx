import useCustomerPreferences from "../i18n/useCustomerPreferences";
import { localizedField, optionSummary } from "../i18n/customer";
import { checkoutProviders, paymentsEnabled } from "../config/payments";
import { paymentLabel } from "../i18n/payments";
import React, { useEffect, useRef, useState } from "react";
import { CafeEmpty, CafeIcon } from "./CustomerUI";
import PickupFields from "./PickupFields";
import "../utils/customerData";
export default function CartDrawer({
  cartItems,
  note,
  setNote,
  onIncrease,
  onDecrease,
  onRemove,
  totalAmount,
  totalPending = false,
  onSubmit,
  loading,
  orderType,
  setOrderType,
  paymentMethod,
  setPaymentMethod,
  onClose,
  open,
  error,
  pickup,
  onPickupChange,
  deliveryFields,
  isPreview = false,
  mbankProvider = "mbank",
  finikAvailable = false,
  readOnly = false,
  forceDrawer = false,
  checkoutChoices = null
}) {
  const {
    t,
    language,
    theme,
    money
  } = useCustomerPreferences();
  const smartPayments = paymentsEnabled && !isPreview;
  const availableProviders = finikAvailable || paymentMethod === "finik" ? ["finik", ...checkoutProviders] : checkoutProviders;
  const panel = useRef(null);
  const [mobile, setMobile] = useState(() => window.matchMedia("(max-width: 1000px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1000px)");
    const update = () => setMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const drawer = forceDrawer || mobile;
  useEffect(() => {
    if (!open || !drawer) return;
    const previous = document.activeElement,
      overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current.querySelector("button")?.focus();
    const keydown = event => {
      if (panel.current.querySelector("dialog[open]")) return;
      if (event.key === "Escape" && !loading) onClose();
      if (event.key === "Tab") {
        const items = [...panel.current.querySelectorAll("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]")];
        const first = items[0],
          last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", keydown);
      previous?.focus();
    };
  }, [open, drawer, loading, onClose]);
  return <>{open && drawer && <button className="cafe-cart-backdrop" aria-label={t("Себетти жабуу")} onClick={onClose} disabled={loading} tabIndex={-1} />}<aside id="customer-cart" ref={panel} className={"cafe-cart" + (open ? " is-open" : "")} role={drawer && open ? "dialog" : undefined} aria-modal={drawer && open ? true : undefined} aria-labelledby="cart-heading" inert={drawer && !open ? "" : undefined}><div className="cafe-cart-heading"><div><span className="cafe-eyebrow">{t("СИЗ ТАНДАГАН ДААМДАР")}</span><h2 id="cart-heading">{t("Сиздин себет")}</h2></div><button className="cafe-cart-close cafe-icon-button" aria-label={t("Себетти жабуу")} onClick={onClose} disabled={loading}><CafeIcon name="close" /></button></div>{!cartItems.length ? <CafeEmpty title={t("Себетиңиз азырынча бош")} detail={t("Менюдан жаккан даамды тандап, «Кошуу» баскычын басыңыз.")} /> : <><div className="cafe-cart-items">{cartItems.map(item => <article className="cafe-cart-item" key={item._id}><div className="cafe-cart-item-top"><h3>{localizedField(item.productSnapshot || item, "name", language)}</h3><button className="cafe-remove" aria-label={localizedField(item.productSnapshot || item, "name", language) + (": " + t("себеттен алып салуу"))} onClick={() => onRemove(item._id)} disabled={loading}><CafeIcon name="close" size={16} /></button></div>{Object.keys(item.selectedOptions || {}).length > 0 && <p className="cafe-item-options">{optionSummary(item, language)}</p>}<div className="cafe-cart-item-bottom"><div className="cafe-quantity"><button aria-label={localizedField(item.productSnapshot || item, "name", language) + (": " + t("санын азайтуу"))} onClick={() => onDecrease(item._id)} disabled={loading}>−</button><span aria-live="polite">{item.qty}</span><button aria-label={localizedField(item.productSnapshot || item, "name", language) + (": " + t("санын көбөйтүү"))} onClick={() => onIncrease(item._id)} disabled={loading}>+</button></div><strong>{money(item.price * item.qty)}</strong></div></article>)}</div>{!checkoutChoices && <fieldset className="cafe-cart-fields" disabled={loading}><legend>{t("Заказ маалыматы")}</legend>{deliveryFields || (pickup ? <PickupFields value={pickup} onChange={onPickupChange} /> : <><div className="cafe-choice-group"><span>{t("Заказдын түрү")}</span><div>{[["dinein", t("Залда")], ["takeaway", t("Алып кетүү")]].map(([value, label]) => <label key={value}><input type="radio" name="orderType" checked={orderType === value} onChange={() => setOrderType(value)} />{label}</label>)}</div></div>{!smartPayments && <div className="cafe-choice-group"><span>{t("Төлөм ыкмасы")}</span><div>{[["cash", t("Накталай")], ["online", t("Онлайн")]].map(([value, label]) => <label key={value}><input type="radio" name="paymentMethod" checked={paymentMethod === value} onChange={() => setPaymentMethod(value)} />{label}</label>)}</div></div>}</>)}{smartPayments && <div className="cafe-choice-group"><span>{t("Төлөм ыкмасы")}</span><div>{availableProviders.map(value => value === "mbank" ? mbankProvider : value).map(provider => <label key={provider}><input type="radio" name="paymentProvider" value={provider} checked={paymentMethod === provider} onChange={() => setPaymentMethod(provider)} /><span>{paymentLabel(language, provider)}{["mbank", "bank_qr"].includes(provider) && " · DEMO"}</span></label>)}</div></div>}{!deliveryFields && <label className="cafe-option">{t("Комментарий")}<textarea value={note} onChange={event => setNote(event.target.value)} placeholder={t("Каалооңуз же өзгөчө өтүнүчүңүз…")} /></label>}</fieldset>}{error && <div className="cafe-alert" role="alert">{t(error)}</div>}<div className="cafe-cart-total"><span>{t("Жалпы сумма")}</span><strong>{totalPending ? "—" : money(totalAmount)}</strong></div>{checkoutChoices || <button className="cafe-button cafe-button-primary cafe-submit" onClick={onSubmit} disabled={loading || readOnly || totalPending}>{loading ? t("Заказ жөнөтүлүүдө…") : t("Заказды ырастоо")}<CafeIcon name="arrow" size={18} /></button>}{!checkoutChoices && !pickup && !deliveryFields && <p className="cafe-cart-footnote">{t("Жөнөтүүдөн мурда товарларды жана стол номерин текшериңиз.")}</p>}</>}</aside></>;
}
