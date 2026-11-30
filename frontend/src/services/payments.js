import { API } from "../config/connections";
import { authHeaders } from "./api";

export async function paymentRequest(path, { method = "GET", body, orderId, qrToken } = {}) {
  const token = qrToken || (orderId && localStorage.getItem("order_token_" + orderId));
  const response = await fetch(API + "/payments" + path, {
    method, cache: "no-store", redirect: "error",
    headers: {
      ...((orderId || qrToken) ? (token ? { Authorization: "Bearer " + token } : {}) : authHeaders()),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) {
    const error = new Error("Payment request failed");
    error.status = response.status;
    throw error;
  }
  return response.json();
}
