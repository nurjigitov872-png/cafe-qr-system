# SMART CAFÉ Telegram Mini App 1.0

Бул интеграция `feature/secure-environments-and-booking-prep` бутагындагы staging чөйрөсү үчүн. Өзүнчө кардар боту, HTTPS frontend/backend жана `_staging` менен бүткөн MongoDB базасы колдонулат. Production үчүн кардар Telegram интеграциясы коддо жабык.

## BotFather

1. Telegram’дагы [@BotFather](https://t.me/BotFather) аркылуу `/newbot` жөнөтүңүз. Мисалы, аталышы `SMART CAFÉ Staging`, бош username’и `smart_cafe_stage_bot` болсун. Токенди staging backend’дин secret store’уна жазыңыз.
2. Кардар ботун тандап, `/setmenubutton` аркылуу URL катары `https://<staging-frontend>/telegram`, текст катары «Тамак заказ кылуу» жазыңыз.
3. `/setcommands` аркылуу төмөнкү командаларды каттаңыз.

   ```text
   start - Меню жана заказ
   subscribe - Акцияларга жазылуу
   unsubscribe - Акциялардан чыгуу
   ```

4. Staging backend иштегенден кийин Telegram Bot API’деги `setWebhook` методуна төмөнкү JSON параметрлерин жөнөтүңүз. Сураныч `POST https://api.telegram.org/bot<TOKEN>/setWebhook` дарегине staging токени менен гана жөнөтүлөт. Токен жана webhook сыры secret store’дон алынышы керек.

   ```json
   {
     "url": "https://<staging-backend>/api/customer-telegram/webhook",
     "secret_token": "<CUSTOMER_TELEGRAM_WEBHOOK_SECRET>",
     "allowed_updates": ["message"]
   }
   ```

5. Кардар ботунда `/start` басыңыз. Тесттик чаттын ээси да ботко `/start` жөнөтүшү керек. Андан соң админ панелдеги **Telegram Marketing** аркылуу долбоор түзүп, **Тесттик жөнөтүү** баскычын колдонуңуз.

[BotFather жана Mini Apps меню баскычы](https://core.telegram.org/bots/webapps) · [Webhook параметрлери](https://core.telegram.org/bots/api#setwebhook)

## Environment variables

| Кайда | Өзгөрмө | Маани |
| --- | --- | --- |
| Backend | `APP_ENV` | `staging` |
| Backend | `CUSTOMER_TELEGRAM_ENABLED` | `true`; демейкиде өчүк |
| Backend | `CUSTOMER_TELEGRAM_BOT_TOKEN` | Өзүнчө staging кардар ботунун жашыруун токени |
| Backend | `CUSTOMER_TELEGRAM_WEBHOOK_SECRET` | 32–256 символдук кокус сыр. Тамга, цифра, `_` же `-` |
| Backend | `CUSTOMER_TELEGRAM_APP_URL` | Уруксат берилген staging frontend’дин HTTPS origin’и, мисалы `https://frontend.staging.example` |
| Backend | `CUSTOMER_TELEGRAM_WELCOME_PHOTO` | Telegram жүктөй ала турган коомдук HTTPS сүрөт дареги |
| Backend | `CUSTOMER_TELEGRAM_TEST_CHAT_ID` | Тесттик билдирүүлөр үчүн бир жеке чат ID’си. Сыноо керек болгондо коюлат |
| Backend | `PICKUP_ENABLED`, `DELIVERY_ENABLED`, `RESERVATIONS_ENABLED` | Үч кызмат үчүн `true`. Тиешелүү контакт ачкычтары жана учурдагы модулдардын конфигурациясы керек |
| Frontend | `VITE_APP_ENV`, `VITE_CUSTOMER_TELEGRAM_ENABLED` | Тиешелүүлүгүнө жараша `staging`, `true` |
| Frontend | `VITE_API_URL`, `VITE_BACKEND_ORIGIN`, `VITE_FRONTEND_ORIGIN` | Учурдагы staging HTTPS даректери |
| Frontend | `VITE_PICKUP_ENABLED`, `VITE_DELIVERY_ENABLED`, `VITE_RESERVATIONS_ENABLED` | Үч кызмат үчүн `true` |

Staging үчүн өзүнчө `MONGO_URI`, `MONGO_EXPECTED_HOST`, `MONGO_EXPECTED_DATABASE`, `CLIENT_URL` же `CORS_ORIGIN`, `JWT_SECRET` жана админ эсеп маалыматы талап кылынат. `VITE_*` маанилери браузерге чыгат. Токен жана webhook сыры backend’де гана сакталат.

## Колдонуу

- Telegram заказ таржымалы Mini App’та берилген жана текшерилген Telegram аккаунтуна таандык заказдарды көрсөтөт.
- **Жөнөтүүнү пландоо** басылган кампания башталуу убактысына жеткенде кезекке алынат. Кардар `/subscribe` менен кошулат жана `/unsubscribe` менен чыгат. Кампаниянын мөөнөтү жана макулдук ар бир жөнөтүүдө текшерилет.
- Сыноо билдирүүсү конфигурациядагы жеке чатка кетет. Онлайн demo төлөмдөрүнө кардар ботунан ырастоо чыгарылбайт. Учурдагы касса жана админдин тастыктоо жолдору колдонулат.
- Telegram Bot API сурамды кабыл алып туруп жооп жоголсо, кайра аракет ошол эле билдирүүнү кайталап жибериши мүмкүн.
