import React, { useEffect, useState } from "react";
import { setCustomerOrderValue } from "../services/telegramOrderStorage";
import { Link, useNavigate } from "react-router-dom";
import { telegramCustomerHeaders, telegramRequest } from "../services/customerTelegram";
import { CafeBrand, CafePreferences } from "../components/CustomerUI";
import useCustomerPreferences from "../i18n/useCustomerPreferences";
import "../customer.css";

const orderStatuses = {
  pending: "Кабыл алынды", preparing: "Даярдалууда", ready: "Даяр", served: "Берилди",
  en_route: "Курьер жолдо", delivered: "Жеткирилди", cancelled: "Жокко чыгарылды",
};

export function TelegramCustomer({ offers = false }) {
  const [result, setResult] = useState({});
  const [accessError, setAccessError] = useState("");
  const navigate = useNavigate();
  const { theme, money } = useCustomerPreferences();
  useEffect(() => {
    let current = true;
    setResult({});
    async function load() {
      try {
        const headers = offers ? {} : await telegramCustomerHeaders(true);
        const items = await telegramRequest(offers ? "/offers" : "/orders", { headers });
        if (current) setResult({ items });
      } catch (error) {
        if (current) setResult({ error: error.message });
      }
    }
    void load();
    return () => { current = false; };
  }, [offers]);

  async function openOrder(order) {
    setAccessError("");
    try {
      const headers = await telegramCustomerHeaders(true);
      const { orderToken } = await telegramRequest("/orders/" + order._id + "/access", { method: "POST", headers });
      setCustomerOrderValue("order_token_" + order._id, orderToken);
      navigate((order.channel === "delivery" ? "/delivery/order/" : "/my-order/") + order._id);
    } catch (error) { setAccessError(error.message); }
  }

  return <div className="cafe-customer" lang="ky" data-theme={theme}>
    <header className="cafe-header"><Link to="/telegram"><CafeBrand /></Link><CafePreferences /></header>
    <main className="cafe-telegram-content">
      <h1>{offers ? "Акциялар" : "Менин заказдарым"}</h1>
      {accessError && <p role="alert">{accessError}</p>}
      {result.error && <p role="alert">{result.error}</p>}
      {!result.error && !result.items && <p role="status">Жүктөлүүдө…</p>}
      {result.items?.length === 0 && <p>{offers ? "Учурда акция жок." : "Telegram менен берилген заказдарыңыз жок."}</p>}
      {result.items?.map(item => offers
        ? <article className="cafe-telegram-card" key={item._id}>
            <img src={item.photo} alt="" loading="lazy" referrerPolicy="no-referrer" />
            <h2>{item.title}</h2><p>{item.text}</p>
            <Link className="cafe-button cafe-button-primary" to={item.path}>{item.button}</Link>
          </article>
        : <article className="cafe-telegram-card" key={item._id}>
            <h2>#{item._id.slice(-6).toUpperCase()}</h2>
            <p>{orderStatuses[item.deliveryState] || orderStatuses[item.status]} · {money(item.totalAmount)}</p>
            {item.paymentConfirmed && <p>Төлөм ырасталды</p>}
            <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString("ky-KG", { timeZone: "Asia/Bishkek" })}</time>
            <button className="cafe-button cafe-button-outline" onClick={() => void openOrder(item)}>Заказды көрүү</button>
          </article>)}
      {offers && <p>Акцияларга жазылуу үчүн ботко /subscribe, токтотуу үчүн /unsubscribe жөнөтүңүз.</p>}
    </main>
  </div>;
}
