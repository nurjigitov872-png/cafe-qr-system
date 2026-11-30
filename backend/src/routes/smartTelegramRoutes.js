const express = require("express");
const { requireAdmin } = require("../middleware/auth");
const telegram = require("../utils/smartTelegram");
const router = express.Router();

router.get("/admin", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!telegram.enabled()) return res.sendStatus(404);
  next();
}, requireAdmin, async (req, res) => {
  const page = Number(req.query.page ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000) return res.sendStatus(400);
  try { res.json(await telegram.list(page, req.query.issues === "true")); }
  catch { res.sendStatus(503); }
});

module.exports = router;
