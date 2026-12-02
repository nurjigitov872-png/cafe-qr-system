import { revokeCurrentPush } from "../notifications/client";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { telegramAdminPath } from "../utils/telegramAdminLinks.mjs";
import { smartTelegramEnabled } from "../config/smartTelegram";
import { fetchMe } from "../services/api";
import { socket } from "../services/socket";

export default function useAdminAuth() {
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        if (!localStorage.getItem("admin_token")) throw new Error("Login required");
        await fetchMe();
        if (active) socket.connect();
      } catch {
        if (active) {
          try { await revokeCurrentPush(localStorage.getItem("admin_token")); } catch {}
          socket.disconnect();
          localStorage.removeItem("admin_token");
          const returnTo = smartTelegramEnabled ? telegramAdminPath(pathname) : undefined;
          navigate("/admin/login", { replace: true, state: returnTo ? { returnTo } : undefined });
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    check();
    return () => { active = false; socket.disconnect(); };
  }, [navigate, pathname]);

  return { loading };
}
