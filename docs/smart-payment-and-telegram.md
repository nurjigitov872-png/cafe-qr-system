# SMART PAYMENT жана TELEGRAM SMART BOT

## Staging конфигурациясы

Жаңы функциялар `APP_ENV=staging` жана `VITE_APP_ENV=staging` болгон чөйрөлөрдө гана иштейт. Флагдар берилбесе, функциялар өчүк.

| Кайда | Өзгөрмө | Мааниси |
| --- | --- | --- |
| Backend | `SMART_PAYMENT_ENABLED` | SMART PAYMENT үчүн `true` |
| Backend | `SMART_PAYMENT_DEMO_WEBHOOK_SECRET` | Staging үчүн өз алдынча түзүлгөн 32 байттык сыр, 64 hex белгиси |
| Frontend | `VITE_SMART_PAYMENT_ENABLED` | Кардардын төлөм бөлүгү жана `/admin/payments` үчүн `true` |
| Backend | `SMART_TELEGRAM_ENABLED` | SMART BOT үчүн `true` |
| Backend | `SMART_TELEGRAM_BOT_TOKEN` | Staging үчүн өзүнчө BotFather тастыктоочу токени |
| Backend | `SMART_TELEGRAM_CHAT_ID` | Бот билдирүү жөнөтө алган жеке staging группасынын терс сан түрүндөгү ID’си |
| Backend | `SMART_TELEGRAM_PRODUCTION_BOT_ID` | Production боттун сандык ID’си. Staging аны четке кагат. |
| Backend | `SMART_TELEGRAM_PRODUCTION_CHAT_ID` | Production чаттын сандык ID’си. Staging аны четке кагат. |
| Frontend | `VITE_SMART_TELEGRAM_ENABLED` | `/admin/telegram` үчүн `true` |

Frontend үчүн `VITE_API_URL`, `VITE_BACKEND_ORIGIN` жана `VITE_FRONTEND_ORIGIN` өзүнчө staging HTTPS даректерин көрсөтөт. Frontend флагдарынан башка жаңы өзгөрмөлөр backend’ге гана берилет. Мурдагы Telegram транспорту production үчүн сакталды. Staging SMART BOT өзүнчө бот жана топ менен гана иштейт. Production боттун сандык ID’си токендин `:` белгисине чейинки бөлүгү. Staging конфигурациясына production токенинин өзү киргизилбейт. Staging боттун токенин, группасын жана мүчөлөрүн өзүнчө конфигурациялоо керек. Транспорт Telegram Bot API’нин `sendMessage` ыкмасын колдонот. [Telegram Bot API](https://core.telegram.org/bots/api#sendmessage)

Telegram окуялары MongoDB кезегине уникалдуу ачкыч менен жазылат. Telegram `429` менен сурамды четке какканын ырастаса, кызмат `retry_after` мөөнөтүн сактап, жалпысынан төрт жолудан ашык аракет кылбайт. Таймаутта, байланыш үзүлгөндө же жөнөтүү учурунда worker токтоп калганда билдирүү `unknown` болот. Бул учур автоматтык түрдө кайра жөнөтүлбөйт, анткени биринчи сурам жеткен болушу мүмкүн. `/admin/telegram` бөлүмүндө аракет саны, абал жана кийинки аракеттин убактысы көрүнөт. Билдирүү жөнөтүү заказ же төлөм жоопторун күттүрбөйт. Билдирүүлөрдө `[STAGING]`, окуянын аталышы, кыскартылган ID жана тиешелүү стол же статус гана колдонулат. [Telegram Bot API](https://core.telegram.org/bots/api#responseparameters)

## Төлөм жана DEMO webhook

Ар бир жаңы заказдын төлөмү ошол эле MongoDB документинде түзүлөт. ID уникалдуу, сумма сервер эсептеген заказ суммасынан тыйын менен алынат. Заказдын ээси төлөмдү окуй алат жана провайдерди бир жолу тандай алат. Накталай төлөмдү админ гана ырастайт. `/admin/payments` бетиндеги сумма статистикасы провайдер жана статус боюнча бөлүнөт. Мурда түзүлгөн заказдардагы төлөм маалыматы мурдагыдай көрсөтүлөт.

`POST /api/payments/demo/webhook/{provider}` SMART CAFÉ’нин DEMO тест контрагы. Провайдер ачкычтары `mbank`, `o_dengi` жана `bank_qr`. Бул endpoint үчүн сервердик тест жөнөтүүчү төмөнкүлөрдү колдонот.

- `Content-Type: application/json`. JSON талаалары `paymentId`, `eventId` (UUID v4), `status`, `amount` (тыйын) жана `currency` (`KGS`).
- `X-Payment-Timestamp` Unix убактысын секунда менен берет. Сервер беш мүнөттүк аралыктан тышкаркы суроону четке кагат.
- `X-Payment-Signature` hex түрүндөгү HMAC-SHA256. Маалымат катары провайдер ачкычы, чекит, timestamp, чекит жана өзгөртүлбөгөн HTTP body байттары колдонулат. HMAC ачкычы env маанисинен hex аркылуу байтка айландырылат.
- Так кайталанган окуя кайра колдонулбай `204` алат. Провайдер, сумма же статус өтүүсү дал келбесе `409` кайтарылат. Өткөн кол тамга текшерүүсү гана заказды төлөндү деп белгилебейт: транзакциянын идентификатору, валютасы, суммасы жана учурдагы абалы да дал келиши керек.

Накталай эмес DEMO тандоонун мөөнөтү 30 мүнөт. Төлөнө элек заказ жокко чыгарылса, анын төлөмү `cancelled` болуп көрүнөт. Төлөнгөн заказды жокко чыгаруу төлөмдүн `paid` абалын өзгөртпөйт. DEMO ырастоосу заказдагы мурунку `paymentStatus` талаасын `paid` кылып өзгөртпөйт. `refunded` абалы DEMO webhook аркылуу мурда төлөнгөн сумманын кайтарылышын симуляциялайт. Бул баскычтардан же webhook’тан тышкы банктык которуу же кайтаруу башталбайт.

## Кыргызстандагы бизнес интеграциясы

- **MBANK / MKassa.** Расмий туташуу жолу өтүнмө, бизнес формасын көрсөтүү жана банк менен келишим түзүүнү камтыйт. Банк QR кабыл алуу келишиминин кошумча макулдашуусун да жарыялаган. [MKassa туташуу](https://mbank.kg/mkassa), [MBANK бизнес документтери](https://mbank.kg/yuridichecskiye-litsa/documents)
- **О!Деньги / O!Bank.** ИП жана юридикалык жактар үчүн QR же Smart POS боюнча өтүнмө жана эсептешүү эсеби каралган. O!Bank интернет-эквайрингди сунуштайт жана POS интеграциясынын API протоколдорун адистери берерин көрсөтөт. Веб-төлөм API келишимин өзүнчө алуу керек. [О!Деньги бизнеске](https://dengi.kg/news/priem-beznalichnoi-oplati-dlya-biznesa-), [O!Bank эквайринги](https://obank.kg/ru/for-business), [O!Bank POS API](https://obank.kg/ru/for-business/pos-terminals)
- **Банктык QR.** QR төлөмдөрү үчүн КРУБдун эрежелери жана КМС 1348:2019 улуттук стандарты колдонулат. Кафе үчүн acquiring банк же төлөм уюму менен коммерциялык жана техникалык шарттарды макулдашуу зарыл. [КРУБдун QR эрежелери](https://www.nbkr.kg/contout.jsp?lang=RUS&material=108761)

Текшерилген ачык булактардан бул долбоорго жеткиликтүү merchant sandbox, төлөм түзүү жана webhook кол тамгасынын өндүрүш протоколу табылган жок. Реалдуу интеграция үчүн провайдерден merchant келишими жана тесттик уруксат, sandbox URL жана credentials, transaction lookup, webhook кол тамгасынын спецификациясы, retry эрежелери, reconciliation жана refund API, ошондой эле комиссия, эсептешүү жана фискалдаштыруу шарттары алынат. DEMO HMAC форматын банк API’сине колдонууга болбойт.
