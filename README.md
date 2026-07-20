# Telegram Crypto Pay Bot (Node.js, grammY)

Автоматический приём оплаты в крипте (TON/USDT/BTC/ETH через **@CryptoBot → Crypto Pay API**) без ИП/ИНН.
После оплаты — бот **автоматически уведомляет пользователя** (webhook).

## ✨ Что внутри
- **Node.js + grammY** (бот)
- **Crypto Pay API** (@CryptoBot) — создание инвойсов
- **Express webhook** — принимает `invoice_paid` и активирует заказ
- Файловая JSON-БД (`data/db.json`) без внешних сервисов
- Минималистичный логгер (**pino**)
- Готовый к деплою (Nginx reverse-proxy + pm2/systemd)

> Crypto Pay API не требует ИП/ИНН — токен берётся в @CryptoBot. Документация по вебхукам и инвойсам есть в их хелпе. Смотри: Crypto Pay API webhooks и примеры кода. 

## 🚀 Быстрый старт (локально с ngrok)
1) Скопируй проект и установи зависимости
```bash
cp -r telegram-crypto-pay-bot-node my-bot
cd my-bot
npm i
```

2) Создай `.env` по примеру:
```bash
cp .env.example .env
# заполни BOT_TOKEN и CRYPTO_PAY_TOKEN
```

3) Пробрось внешний URL (например, через ngrok):
```bash
# в отдельном терминале
ngrok http http://localhost:3000
# получишь https://<random>.ngrok.io
```

4) В @CryptoBot:
- /pay → My Apps → выбери своё приложение
- **Webhooks** → укажи `https://<ngrok-domain>/crypto/<WEBHOOK_SECRET>` (из `.env`)
- Для песочницы используй @CryptoTestnetBot и переменную `CRYPTO_PAY_TESTNET=true`

5) Запусти бота
```bash
npm run start
```

6) В Telegram напиши боту `/buy` → выбери валюту → получи ссылку на оплату → **после оплаты придёт уведомление**.

## 🧩 Команды
- `/start` — приветствие
- `/buy` — создать счёт (TON/USDT)
- `/status` — последний платёж (демо)

## ⚙️ Важные заметки
- Для валидации вебхуков используем **секретный путь** `/crypto/<WEBHOOK_SECRET>` (рекомендовано Crypto Pay).
- При необходимости можно добавить проверку подписи заголовков — в простом демо это не требуется.
- Для продакшена повесь **HTTPS** и **reverse-proxy** (Nginx: проксируй `/crypto/*` на `http://127.0.0.1:3000`).
- Для тестов используй **@CryptoTestnetBot** и `"CRYPTO_PAY_TESTNET=true"`.

## 🧪 Переключение mainnet/testnet
- Mainnet: токен из @CryptoBot, ничего дополнительно не нужно.
- Testnet: токен из @CryptoTestnetBot + `CRYPTO_PAY_TESTNET=true`.

## 🔒 Безопасность
- Храни секреты только в `.env`
- Дай сложный `WEBHOOK_SECRET`
- Ограничь доступ к вебхуку по IP (например, на уровне Nginx), если нужно

## 📄 Лицензия
MIT Nauvvi1
