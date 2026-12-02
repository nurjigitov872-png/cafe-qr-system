const words = {
  title: ["Жандуу жеткирүү картасы", "Карта доставки", "Live delivery map", "Canlı teslimat haritası"],
  restaurant: ["Ресторан", "Ресторан", "Restaurant", "Restoran"],
  destination: ["Жеткирүү чекити", "Точка доставки", "Delivery destination", "Teslimat noktası"],
  courier: ["Курьер", "Курьер", "Courier", "Kurye"],
  loading: ["Карта жүктөлүүдө…", "Карта загружается…", "Loading map…", "Harita yükleniyor…"],
  tileError: ["Карта толук жүктөлгөн жок. Координаталар төмөндө.", "Карта загрузилась не полностью. Координаты ниже.", "The map could not fully load. Coordinates are shown below.", "Harita tam yüklenemedi. Koordinatlar aşağıda."],
  dataError: ["Картанын акыркы маалыматын алуу мүмкүн болгон жок.", "Не удалось обновить данные карты.", "Could not refresh map data.", "Harita verileri güncellenemedi."],
  gpsLive: ["GPS активдүү", "GPS активен", "GPS active", "GPS etkin"],
  gpsStale: ["GPS маалыматы эскирди", "Данные GPS устарели", "GPS data is stale", "GPS verileri güncel değil"],
  gpsMissing: ["GPS жеткиликсиз", "GPS недоступен", "GPS unavailable", "GPS kullanılamıyor"],
  zoomIn: ["Чоңойтуу", "Приблизить", "Zoom in", "Yakınlaştır"],
  zoomOut: ["Кичирейтүү", "Отдалить", "Zoom out", "Uzaklaştır"],
  focus: ["Курьерди картадан табуу", "Показать курьера на карте", "Focus on courier", "Kuryeye odaklan"],
  fullscreen: ["Толук экран", "Полный экран", "Full screen", "Tam ekran"],
  navigate: ["Навигация тиркемесинде ачуу", "Открыть в навигаторе", "Open in navigation app", "Navigasyon uygulamasında aç"],
  road: ["Жол боюнча", "По дорогам", "By road", "Yol üzerinden"],
  straight: ["Түз сызык боюнча болжол", "Оценка по прямой", "Straight-line estimate", "Kuş uçuşu tahmini"],
  denied: ["GPS уруксаты берилген жок. Браузердин сайт жөндөөлөрүн текшериңиз.", "Доступ к GPS запрещён. Проверьте разрешения сайта в браузере.", "GPS permission was denied. Check this site's permissions in your browser.", "GPS izni reddedildi. Tarayıcıda site izinlerini kontrol edin."],
  report: ["Картадагы катаны билдирүү", "Сообщить об ошибке карты", "Report a map issue", "Harita hatası bildir"],
};

export function liveMapLabel(language, key) {
  return words[key]?.[Math.max(0, ["ky", "ru", "en", "tr"].indexOf(language))] ?? key;
}
