import { deliveryLabel } from "./delivery";

const words = {
  home: ["Башкы бет", "Главная", "Home", "Ana sayfa"],
  orders: ["Заказдар", "Заказы", "Orders", "Siparişler"],
  profile: ["Профиль", "Профиль", "Profile", "Profil"],
  language: ["Тил", "Язык", "Language", "Dil"],
  theme: ["Көрүнүш", "Тема", "Appearance", "Görünüm"],
  light: ["Жарык", "Светлая", "Light", "Açık"],
  dark: ["Караңгы", "Тёмная", "Dark", "Koyu"],
  today: ["Бүгүн", "Сегодня", "Today", "Bugün"],
  todayDelivered: ["Бүгүн жеткирилди", "Доставлено сегодня", "Delivered today", "Bugün teslim edildi"],
  call: ["Кардарга чалуу", "Позвонить клиенту", "Call customer", "Müşteriyi ara"],
  online: ["Онлайн", "Онлайн", "Online", "Çevrimiçi"],
  items: ["Тамактар", "Блюда", "Items", "Ürünler"],
  timeline: ["Жеткирүү этаптары", "Этапы доставки", "Delivery timeline", "Teslimat aşamaları"],
  waitingKitchen: ["Ресторан заказды даяр деп белгилегенде ала аласыз.", "Заберите заказ, когда ресторан отметит его готовым.", "Collect the order when the restaurant marks it ready.", "Restoran siparişi hazır olarak işaretlediğinde teslim alın."],
  invalid_code: ["Код туура эмес. Кардардан кодду кайра тактаңыз.", "Код неверен. Уточните его у клиента.", "Incorrect code. Confirm it with the customer.", "Kod hatalı. Müşteriyle doğrulayın."],
  code_locked: ["Код киргизүү убактылуу чектелди. 15 мүнөттөн кийин кайталаңыз.", "Ввод кода временно заблокирован. Повторите через 15 минут.", "Code entry is temporarily locked. Try again in 15 minutes.", "Kod girişi geçici olarak kilitlendi. 15 dakika sonra tekrar deneyin."],
  codeHint: ["Кардардан 12 белгиден турган жеткирүү кодун алыңыз.", "Попросите у клиента 12-значный код доставки.", "Ask the customer for the 12-character delivery code.", "Müşteriden 12 karakterli teslimat kodunu isteyin."],
  signInError: ["Логинди жана сырсөздү текшериңиз.", "Проверьте логин и пароль.", "Check your username and password.", "Kullanıcı adınızı ve şifrenizi kontrol edin."],
  sessionEnded: ["Сеанс аяктады же аккаунт жеткиликсиз. Кайра кириңиз.", "Сеанс завершён или аккаунт недоступен. Войдите снова.", "Your session ended or the account is unavailable. Sign in again.", "Oturum sona erdi veya hesap kullanılamıyor. Yeniden giriş yapın."],
  historyStatus: ["Жеткирүү статусу", "Статус доставки", "Delivery status", "Teslimat durumu"],
  loading: ["Маалымат жүктөлүүдө…", "Данные загружаются…", "Loading…", "Yükleniyor…"],
  noActive: ["Дайындалган активдүү заказ жок.", "Нет назначенного активного заказа.", "No active order is assigned.", "Atanmış aktif sipariş yok."],
  shareActive: ["GPS бөлүшүлүүдө", "GPS передаётся", "Sharing GPS", "GPS paylaşılıyor"],
  shareStopped: ["GPS бөлүшүү токтотулган", "Передача GPS остановлена", "GPS sharing stopped", "GPS paylaşımı durdu"],
  trackingOrder: ["GPS заказ жолдо жүргөндө жеткиликтүү.", "GPS доступен для заказа в пути.", "GPS is available for an order en route.", "GPS, sipariş yoldayken kullanılabilir."],
  gpsUploadError: ["GPS маалыматын жөнөтүү мүмкүн болгон жок.", "Не удалось передать GPS-данные.", "Could not send GPS data.", "GPS verileri gönderilemedi."],
};

export function courierLabel(language, key) {
  return words[key]?.[Math.max(0, ["ky", "ru", "en", "tr"].indexOf(language))] ?? deliveryLabel(language, key);
}
