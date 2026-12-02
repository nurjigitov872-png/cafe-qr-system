const labels = {
  menu: ["Меню", "Меню", "Menu", "Menü"],
  delivery: ["Жеткирүү", "Доставка", "Delivery", "Teslimat"],
  pickup: ["Алып кетүү", "Самовывоз", "Pickup", "Gel al"],
  reservation: ["Стол брондоо", "Бронь стола", "Book a table", "Masa ayırt"],
  cart: ["Себет", "Корзина", "Cart", "Sepet"],
  orders: ["Заказдар", "Заказы", "Orders", "Siparişler"],
  profile: ["Профиль", "Профиль", "Profile", "Profil"],
  navigation: ["Mini App навигациясы", "Навигация Mini App", "Mini App navigation", "Mini App gezinme"],
  offers: ["Акциялар", "Акции", "Offers", "Kampanyalar"],
  offersLink: ["Акцияларды көрүү", "Смотреть акции", "View offers", "Kampanyaları gör"],
  headline: ["Даам жана жылуулук", "Вкус и тепло", "Taste and warmth", "Lezzet ve sıcaklık"],
  loading: ["Жүктөлүүдө…", "Загрузка…", "Loading…", "Yükleniyor…"],
  emptyOrders: ["Telegram менен берилген заказдарыңыз жок.", "У вас нет заказов через Telegram.", "You have no Telegram orders.", "Telegram üzerinden siparişiniz yok."],
  emptyOffers: ["Учурда акция жок.", "Сейчас нет акций.", "There are no active offers.", "Şu anda kampanya yok."],
  paid: ["Төлөм ырасталды", "Оплата подтверждена", "Payment confirmed", "Ödeme onaylandı"],
  openOrder: ["Заказды көрүү", "Открыть заказ", "View order", "Siparişi gör"],
  consent: ["Акцияларга жазылуу үчүн ботко /subscribe, токтотуу үчүн /unsubscribe жөнөтүңүз.", "Отправьте боту /subscribe для подписки на акции или /unsubscribe для отписки.", "Send the bot /subscribe for offers or /unsubscribe to opt out.", "Kampanyalar için bota /subscribe, abonelikten çıkmak için /unsubscribe gönderin."],
  chooseOrder: ["Заказ алуу жолун тандаңыз", "Выберите способ получения", "Choose how to receive your order", "Sipariş alma yöntemini seçin"],
  reopen: ["Telegram аркылуу Mini App’ты кайра ачыңыз.", "Откройте Mini App заново в Telegram.", "Reopen the Mini App from Telegram.", "Mini App’i Telegram’dan yeniden açın."],
  error: ["Сурамды аткаруу мүмкүн болгон жок.", "Не удалось выполнить запрос.", "The request could not be completed.", "İstek tamamlanamadı."],
};
const localeIndex = { ky: 0, ru: 1, en: 2, tr: 3 };
export const telegramMobileLabel = (language, key) => labels[key][localeIndex[language] ?? 0];
