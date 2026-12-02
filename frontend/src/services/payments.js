import { getCustomerOrderValue } from "./telegramOrderStorage";
import { API } from "../config/connections";
import { authHeaders } from "./api";

export async function paymentRequest(path, { method = "GET", body, orderId, qrToken, asBlob = false } = {}) {
  const token = qrToken || (orderId && getCustomerOrderValue("order_token_" + orderId));
  const upload = body instanceof Blob;
  const response = await fetch(API + "/payments" + path, {
    method, cache: "no-store", redirect: "error",
    headers: {
      ...((orderId || qrToken) ? (token ? { Authorization: "Bearer " + token } : {}) : authHeaders()),
      ...(body && { "Content-Type": upload ? "application/octet-stream" : "application/json" }),
    },
    body: upload ? body : body && JSON.stringify(body),
  });
  if (!response.ok) {
    const error = new Error("Payment request failed");
    error.status = response.status;
    error.code = (await response.json().catch(() => ({}))).code;
    throw error;
  }
  return asBlob ? response.blob() : response.json();
}
