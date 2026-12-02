import { emitOrderStatus } from "../notifications/events.js";
import { telegramCustomerHeaders } from "./customerTelegram";
import { getCustomerOrderValue, setCustomerOrderValue } from "./telegramOrderStorage";
import { API as API_URL } from "../config/connections.js";

const request = (url, options = {}) => fetch(url, { ...options, redirect: "error" });

const parseResponse = async (res) => {
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const error = new Error(data.message || "Server error");
    error.code = data.code;
    throw error;
  }

  return data;
};

const buildQuery = (params = {}) => {
  const query = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      query.append(key, value);
    }
  });

  const queryString = query.toString();
  return queryString ? `?${queryString}` : "";
};

export const getToken = () => localStorage.getItem("admin_token");

export const authHeaders = () => {
  const token = getToken();

  return token
    ? {
        Authorization: `Bearer ${token}`,
      }
    : {};
};

export const fetchProducts = async (params = {}) => {
  const res = await request(`${API_URL}/products${buildQuery(params)}`);
  return parseResponse(res);
};

const rememberOrder = (data) => {
  if (data.order?._id && data.orderToken) {
    setCustomerOrderValue("order_token_" + data.order._id, data.orderToken);
  }
  return data;
};

const orderHeaders = (id) => {
  const token = getCustomerOrderValue("order_token_" + id) || getToken();
  return token ? { Authorization: "Bearer " + token } : {};
};

export const createOrder = async (orderData, requestId) => {
  const res = await request(`${API_URL}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(await telegramCustomerHeaders()),
      ...(requestId && { "Idempotency-Key": requestId }),
    },
    body: JSON.stringify(orderData),
  });

  return rememberOrder(await parseResponse(res));
};

export const submitOrder = async (order) => {
  const res = await request(`${API_URL}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(order),
  });

  return rememberOrder(await parseResponse(res));
};

export const getOrderById = async (id) => {
  const res = await request(`${API_URL}/orders/${id}`, { headers: orderHeaders(id) });
  return parseResponse(res);
};

export const cancelOrder = async (id) => {
  const res = await request(`${API_URL}/orders/${id}/cancel`, {
    method: "PATCH",
    headers: orderHeaders(id),
  });

  return emitOrderStatus(await parseResponse(res));
};

export const loginAdmin = async (username, password) => {
  const res = await request(`${API_URL}/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });

  return parseResponse(res);
};

export const fetchMe = async () => {
  const res = await request(`${API_URL}/auth/me`, {
    headers: {
      ...authHeaders(),
    },
  });

  return parseResponse(res);
};

export const fetchOrders = async (params = {}) => {
  const res = await request(`${API_URL}/orders${buildQuery(params)}`, {
    headers: {
      ...authHeaders(),
    },
  });

  return parseResponse(res);
};

export async function updatePreparationTime(id, minutes) {
  const response = await request(API_URL + "/orders/" + id + "/preparation-time", {
    method: "PATCH",
    headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ minutes }),
  });
  return parseResponse(response);
}

export const updateOrderStatus = async (id, status) => {
  const res = await request(`${API_URL}/orders/${id}/status`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
    },
    body: JSON.stringify({ status }),
  });

  return emitOrderStatus(await parseResponse(res));
};

export const fetchDashboard = async () => {
  const res = await request(`${API_URL}/orders/dashboard/stats`, {
    headers: {
      ...authHeaders(),
    },
  });

  return parseResponse(res);
};

export const fetchWaiterCalls = async () => {
  const res = await request(`${API_URL}/waiter-calls`, {
    headers: {
      ...authHeaders(),
    },
  });

  return parseResponse(res);
};

export const createWaiterCall = async (tableNumber) => {
  const res = await request(`${API_URL}/waiter-calls`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ tableNumber }),
  });

  return parseResponse(res);
};

export const completeWaiterCall = async (id) => {
  const res = await request(`${API_URL}/waiter-calls/${id}/done`, {
    method: "PATCH",
    headers: {
      ...authHeaders(),
    },
  });

  return parseResponse(res);
};

export const createProduct = async (payload) => {
  const res = await request(`${API_URL}/products`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
    },
    body: JSON.stringify(payload),
  });

  return parseResponse(res);
};

export const updateProduct = async (id, payload) => {
  const res = await request(`${API_URL}/products/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
    },
    body: JSON.stringify(payload),
  });

  return parseResponse(res);
};

export const deleteProduct = async (id) => {
  const res = await request(`${API_URL}/products/${id}`, {
    method: "DELETE",
    headers: {
      ...authHeaders(),
    },
  });

  return parseResponse(res);
};

export const createPaymentSession = async (orderId) => {
  const res = await request(`${API_URL}/payments/create-session`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ orderId }),
  });

  return parseResponse(res);
};
export const updateProductTranslations = async (id, translations) => {
  const res = await request(`${API_URL}/products/${id}/translations`, {
    method: "PATCH", headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(translations),
  });
  return parseResponse(res);
};
