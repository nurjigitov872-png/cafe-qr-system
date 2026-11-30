const words = {
  title: ["Төлөмдөр", "Платежи", "Payments", "Ödemeler"],
  payment: ["Төлөм", "Платёж", "Payment", "Ödeme"],
  cash: ["Накталай төлөм", "Наличные", "Cash", "Nakit"],
  bank_qr: ["Банктык QR", "Банковский QR", "Bank QR", "Banka QR"],
  scanQr: ["DEMO төлөм үчүн QR-код", "QR-код для DEMO-оплаты", "QR code for DEMO payment", "DEMO ödeme QR kodu"],
  openDemo: ["DEMO төлөмгө өтүү", "Перейти к DEMO-оплате", "Continue to DEMO payment", "DEMO ödemeye geç"],
  confirmDemo: ["DEMO төлөмдү ырастоо", "Подтвердить DEMO-оплату", "Confirm DEMO payment", "DEMO ödemeyi onayla"],
  demoConfirmed: ["DEMO төлөм ырасталды.", "DEMO-оплата подтверждена.", "DEMO payment confirmed.", "DEMO ödeme onaylandı."],
  qrUnavailable: ["Бул DEMO шилтемеси жараксыз, колдонулган же мөөнөтү бүткөн.", "Эта DEMO-ссылка недействительна, уже использована или просрочена.", "This DEMO link is invalid, used, or expired.", "Bu DEMO bağlantısı geçersiz, kullanılmış veya süresi dolmuş."],
  refundPending: ["Заказ жокко чыгарылды. Акчанын кайтарылганы каттала элек.", "Заказ отменён. Возврат средств не зарегистрирован.", "The order was cancelled. No refund has been recorded.", "Sipariş iptal edildi. İade kaydedilmedi."],
  notice: ["DEMO: чыныгы акча которулбайт.", "DEMO: деньги не переводятся.", "DEMO: no money is transferred.", "DEMO: para transferi yapılmaz."],
  pending: ["Күтүүдө", "Ожидает", "Pending", "Beklemede"],
  paid: ["Төлөндү", "Оплачен", "Paid", "Ödendi"],
  failed: ["Өткөн жок", "Не прошёл", "Failed", "Başarısız"],
  expired: ["Мөөнөтү бүттү", "Истёк", "Expired", "Süresi doldu"],
  cancelled: ["Жокко чыгарылды", "Отменён", "Cancelled", "İptal edildi"],
  refunded: ["Кайтарылды", "Возвращён", "Refunded", "İade edildi"],
  amount: ["Төлөм суммасы", "Сумма платежа", "Payment amount", "Ödeme tutarı"],
  paymentId: ["Төлөм ID", "ID платежа", "Payment ID", "Ödeme kimliği"],
  status: ["Төлөм статусу", "Статус платежа", "Payment status", "Ödeme durumu"],
  details: ["Төлөмдү көрүү", "Открыть платёж", "View payment", "Ödemeyi görüntüle"],
  refresh: ["Статусту жаңыртуу", "Обновить статус", "Refresh status", "Durumu yenile"],
  order: ["Заказга кайтуу", "Вернуться к заказу", "Back to order", "Siparişe dön"],
  loading: ["Төлөм маалыматы жүктөлүүдө…", "Загружаем платёж…", "Loading payment…", "Ödeme yükleniyor…"],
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
