import { telegramLaunch } from "./customerTelegram";

const sessionOrders = new Map();
export const getCustomerOrderValue = key => telegramLaunch() ? sessionOrders.get(key) ?? null : localStorage.getItem(key);
export function setCustomerOrderValue(key, value) {
  if (telegramLaunch()) sessionOrders.set(key, value);
  else localStorage.setItem(key, value);
}
