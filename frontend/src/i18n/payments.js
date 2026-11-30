const words = {
  title: ["Төлөмдөр", "Платежи", "Payments", "Ödemeler"],
  payment: ["Төлөм", "Платёж", "Payment", "Ödeme"],
  cash: ["Накталай", "Наличные", "Cash", "Nakit"],
  bank_qr: ["Банктык QR", "Банковский QR", "Bank QR", "Banka QR"],
  refundPending: ["Заказ жокко чыгарылды. Акчанын кайтарылганы каттала элек.", "Заказ отменён. Возврат средств не зарегистрирован.", "The order was cancelled. No refund has been recorded.", "Sipariş iptal edildi. İade kaydedilmedi."],
  notice: ["DEMO: чыныгы акча которулбайт.", "DEMO: деньги не переводятся.", "DEMO: no money is transferred.", "DEMO: para transferi yapılmaz."],
  pending: ["Күтүүдө", "Ожидает", "Pending", "Beklemede"],
  paid: ["Төлөндү", "Оплачен", "Paid", "Ödendi"],
  failed: ["Өткөн жок", "Не прошёл", "Failed", "Başarısız"],
  expired: ["Мөөнөтү бүттү", "Истёк", "Expired", "Süresi doldu"],
  cancelled: ["Жокко чыгарылды", "Отменён", "Cancelled", "İptal edildi"],
  refunded: ["Кайтарылды", "Возвращён", "Refunded", "İade edildi"],
  choose: ["Ыкманы тандоо", "Выбрать способ", "Choose a method", "Yöntem seç"],
  save: ["Сактоо", "Сохранить", "Save", "Kaydet"],
  confirm: ["Накталай төлөмдү ырастоо", "Подтвердить наличную оплату", "Confirm cash received", "Nakit alındığını onayla"],
  statistics: ["Статистика", "Статистика", "Statistics", "İstatistikler"],
  history: ["Тарых", "История", "History", "Geçmiş"],
  previous: ["Мурунку", "Назад", "Previous", "Önceki"],
  next: ["Кийинки", "Далее", "Next", "Sonraki"],
  empty: ["Төлөмдөр жок.", "Платежей нет.", "No payments yet.", "Henüz ödeme yok."],
  error: ["Төлөм маалыматын жаңыртуу мүмкүн болгон жок.", "Не удалось обновить платёжные данные.", "Could not update payment information.", "Ödeme bilgileri güncellenemedi."],
};

export function paymentLabel(language, key) {
  if (key === "mbank") return "MBANK";
  if (key === "o_dengi") return "О!Деньги";
  return words[key]?.[Math.max(0, ["ky", "ru", "en", "tr"].indexOf(language))] ?? key;
}
