import React, { useEffect, useState } from "react";
import AdminLayout from "../components/AdminLayout";
import { authHeaders } from "../services/api";
import { telegramRequest } from "../services/customerTelegram";

const initial = { photo: "", title: "", text: "", button: "Менюну ачуу", path: "/telegram", startsAt: "", endsAt: "" };
const paths = [["/telegram", "Меню"], ["/pickup", "Алып кетүү"], ["/delivery", "Жеткирүү"], ["/reservation", "Стол брондоо"]];
const date = value => new Date(value).toLocaleString("ky-KG", { timeZone: "Asia/Bishkek" });
function imageUrl(value) {
  try { return new URL(value).protocol === "https:" ? value : undefined; }
  catch { return undefined; }
}

export default function AdminTelegramMarketing() {
  const [form, setForm] = useState(initial);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const update = ({ target }) => setForm(previous => ({ ...previous, [target.name]: target.value }));

  async function refresh() {
    setRows(await telegramRequest("/campaigns", { headers: authHeaders() }));
  }
  useEffect(() => { void refresh().catch(error => setMessage(error.message)); }, []);

  async function submit(path, body, success, reset = false) {
    setBusy(true);
    setMessage("");
    try {
      await telegramRequest(path, { method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify(body) });
      if (reset) setForm(initial);
      await refresh();
      setMessage(success);
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function test(campaign) {
    await submit("/campaigns/" + campaign._id + "/test", {}, "Тесттик билдирүү кезекке коюлду.");
  }

  return <AdminLayout title="Telegram Marketing">
    <form className="admin-telegram-form" onSubmit={event => {
      event.preventDefault();
      void submit("/campaigns", { ...form, startsAt: new Date(form.startsAt + "+06:00").toISOString(),
        endsAt: new Date(form.endsAt + "+06:00").toISOString() }, "Акция сакталды.", true);
    }}>
      <label>Сүрөттүн HTTPS дареги<input name="photo" type="url" required value={form.photo} onChange={update} /></label>
      <label>Аталышы<input name="title" required maxLength={100} value={form.title} onChange={update} /></label>
      <label>Текст<textarea name="text" required maxLength={850} value={form.text} onChange={update} /></label>
      <label>Баскычтын тексти<input name="button" required maxLength={50} value={form.button} onChange={update} /></label>
      <label>Баракча<select name="path" value={form.path} onChange={update}>
        {paths.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
      </select></label>
      <label>Башталат (Бишкек убактысы)<input name="startsAt" type="datetime-local" required value={form.startsAt} onChange={update} /></label>
      <label>Бүтөт (Бишкек убактысы)<input name="endsAt" type="datetime-local" required value={form.endsAt} onChange={update} /></label>
      <div className="admin-telegram-preview">
        <h2>Алдын ала көрүү</h2>
        {imageUrl(form.photo) && <img src={imageUrl(form.photo)} alt="" referrerPolicy="no-referrer" />}
        <strong>{form.title}</strong><p>{form.text}</p><a href={form.path} target="_blank" rel="noreferrer">{form.button}</a>
      </div>
      <button disabled={busy} type="submit">Акцияны сактоо</button>
    </form>
    {message && <p role="status">{message}</p>}
    <h2>Кампаниялар</h2>
    {rows.map(row => <article className="admin-telegram-preview" key={row._id}>
      <h3>{row.title}</h3>
      <p>{date(row.startsAt)} – {date(row.endsAt)}</p>
      <p>{row.published ? "Жөнөтүүгө бекитилди" : "Долбоор"}</p>
      <button disabled={busy} onClick={() => void test(row)}>Тесттик жөнөтүү</button>{" "}
      {!row.published && <button disabled={busy || new Date(row.endsAt) <= new Date()} onClick={() =>
        void submit("/campaigns/" + row._id + "/publish", {}, "Жазылган кардарларга жөнөтүү пландалды.")}>Жөнөтүүнү пландоо</button>}
    </article>)}
  </AdminLayout>;
}
