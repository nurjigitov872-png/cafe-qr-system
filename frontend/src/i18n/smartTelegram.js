const words = {
  notificationStatus: ["Билдирүү статусу", "Статус уведомления", "Notification status", "Bildirim durumu"],
  issues: ["Жеткирүү көйгөйлөрү", "Проблемы доставки", "Delivery issues", "Gönderim sorunları"],
  queued: ["Кезекте", "В очереди", "Queued", "Sırada"],
  sending: ["Жөнөтүлүүдө", "Отправляется", "Sending", "Gönderiliyor"],
  retrying: ["Кайра жөнөтүлөт", "Будет повторено", "Retry scheduled", "Yeniden denenecek"],
  sent: ["Жөнөтүлдү", "Отправлено", "Sent", "Gönderildi"],
  failed: ["Жөнөтүлгөн жок", "Не отправлено", "Failed", "Gönderilemedi"],
  unknown: ["Жеткирилгени белгисиз", "Доставка не подтверждена", "Delivery unconfirmed", "Teslimat doğrulanmadı"],
  rate_limited: ["Telegram чектөөсү", "Лимит Telegram", "Telegram rate limit", "Telegram hız sınırı"],
  rejected: ["Telegram четке какты", "Отклонено Telegram", "Rejected by Telegram", "Telegram reddetti"],
  attempts: ["Аракеттер", "Попытки", "Attempts", "Denemeler"],
  nextAttempt: ["Кийинки аракет", "Следующая попытка", "Next attempt", "Sonraki deneme"],
  empty: ["Билдирүүлөр жок.", "Уведомлений нет.", "No notifications.", "Bildirim yok."],
  error: ["Билдирүүлөрдүн абалын жүктөө мүмкүн болгон жок.", "Не удалось загрузить статусы уведомлений.", "Could not load notification delivery status.", "Bildirim gönderim durumu yüklenemedi."],
  "order.new": ["Жаңы заказ", "Новый заказ", "New order", "Yeni sipariş"],
  "order.status": ["Заказдын статусу", "Статус заказа", "Order status", "Sipariş durumu"],
  "reservation.new": ["Жаңы брондоо", "Новое бронирование", "New reservation", "Yeni rezervasyon"],
  "reservation.confirmed": ["Брондоо ырасталды", "Бронь подтверждена", "Reservation confirmed", "Rezervasyon onaylandı"],
  "reservation.cancelled": ["Брондоо жокко чыгарылды", "Бронь отменена", "Reservation cancelled", "Rezervasyon iptal edildi"],
  "waiter.called": ["Официант чакырылды", "Вызван официант", "Waiter called", "Garson çağrıldı"],
  "payment.review": ["Кардар төлөгөнүн билдирди", "Клиент сообщил об оплате", "Customer reported payment", "Müşteri ödeme bildirdi"],
  "payment.rejected": ["Төлөм четке кагылды", "Платёж отклонён", "Payment rejected", "Ödeme reddedildi"],
  "payment.paid": ["Төлөм ырасталды", "Платёж подтверждён", "Payment confirmed", "Ödeme onaylandı"],
  "courier.assigned": ["Курьер дайындалды", "Курьер назначен", "Courier assigned", "Kurye atandı"],
  "courier.en_route": ["Курьер жолдо", "Курьер в пути", "Courier en route", "Kurye yolda"],
  "courier.delivered": ["Заказ жеткирилди", "Заказ доставлен", "Order delivered", "Sipariş teslim edildi"],
};

export function smartTelegramLabel(language, key) {
  return words[key]?.[Math.max(0, ["ky", "ru", "en", "tr"].indexOf(language))] ?? key;
}
