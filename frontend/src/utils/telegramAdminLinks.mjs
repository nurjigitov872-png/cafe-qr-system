const pages = new Set(["/admin/orders", "/admin/payments", "/admin/logistics", "/admin/reservations"]);

export function telegramAdminPath(value) {
  return typeof value === "string" && pages.has(value) ? value : undefined;
}

export function telegramPreviewPath(value, origin) {
  try {
    const url = new URL(value);
    return url.origin === origin && !url.username && !url.password && !url.search && !url.hash
      ? telegramAdminPath(url.pathname) : undefined;
  } catch { return undefined; }
}
