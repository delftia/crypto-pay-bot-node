require('dotenv').config();
const { Bot, InlineKeyboard } = require('grammy');
const express = require('express');
const { CryptoPay, Assets, PaidButtonNames } = require('@foile/crypto-pay-api');
const { customAlphabet } = require('nanoid');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const pino = require('pino');

const log = pino({ level: 'info', transport: { target: 'pino-pretty', options: { colorize: true } } });

const {
  BOT_TOKEN,
  CRYPTO_PAY_TOKEN,
  CRYPTO_PAY_TESTNET,
  WEBHOOK_SECRET,
  PORT = 3000,
  PRICE_TON = '0.2',
  PRICE_USDT = '5',
  ADMIN_CHAT_ID
} = process.env;

if (!BOT_TOKEN) throw new Error('BOT_TOKEN is not set');
if (!CRYPTO_PAY_TOKEN) throw new Error('CRYPTO_PAY_TOKEN is not set');
if (!WEBHOOK_SECRET) throw new Error('WEBHOOK_SECRET is not set');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
function ensureDbFile() {
  if (!fs.existsSync(DB_PATH)) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify({ users: [], orders: [] }, null, 2));
  }
}
ensureDbFile();

async function readDb() {
  const raw = await fsp.readFile(DB_PATH, 'utf8');
  return JSON.parse(raw);
}
async function writeDb(db) {
  await fsp.writeFile(DB_PATH, JSON.stringify(db, null, 2));
}
async function upsertUser(user) {
  const db = await readDb();
  const idx = db.users.findIndex(u => u.id === user.id);
  if (idx >= 0) db.users[idx] = { ...db.users[idx], ...user };
  else db.users.push(user);
  await writeDb(db);
}
async function createOrder(order) {
  const db = await readDb();
  db.orders.push(order);
  await writeDb(db);
}
async function updateOrderByInvoiceId(invoice_id, patch) {
  const db = await readDb();
  const idx = db.orders.findIndex(o => o.invoice_id === invoice_id);
  if (idx >= 0) {
    db.orders[idx] = { ...db.orders[idx], ...patch };
    await writeDb(db);
    return db.orders[idx];
  }
  return null;
}
async function findLastOrderByUser(user_id) {
  const db = await readDb();
  const orders = db.orders.filter(o => o.user_id === user_id);
  return orders.sort((a, b) => b.created_at - a.created_at)[0] || null;
}

const cryptoPay = new CryptoPay(CRYPTO_PAY_TOKEN, {
  hostname: CRYPTO_PAY_TESTNET ? 'testnet-pay.crypt.bot' : 'pay.crypt.bot',
  protocol: 'https',
});

const bot = new Bot(BOT_TOKEN);

bot.command('start', async (ctx) => {
  await upsertUser({ id: ctx.from.id, username: ctx.from.username, first_name: ctx.from.first_name });
  const kb = new InlineKeyboard()
    .text('💎 Купить', 'buy')
    .row()
    .url('Открыть @CryptoBot', 'https://t.me/CryptoBot');
  await ctx.reply('Привет! Я бот для приёма оплаты в TON/USDT. Нажми «Купить», чтобы создать счёт.', { reply_markup: kb });
});

bot.callbackQuery('buy', async (ctx) => {
  const kb = new InlineKeyboard()
    .text('TON', 'asset:TON').text('USDT', 'asset:USDT');
  await ctx.answerCallbackQuery();
  await ctx.reply('Выбери валюту:', { reply_markup: kb });
});

bot.callbackQuery(/asset:(TON|USDT)/, async (ctx) => {
  const asset = ctx.match[1];
  const amount = asset === 'TON' ? String(PRICE_TON) : String(PRICE_USDT);

  const payload = JSON.stringify({ tg_user_id: ctx.from.id, ts: Date.now() });
  try {
    const inv = await cryptoPay.createInvoice(asset, amount, {
      description: `Оплата доступа для @${ctx.from.username || ctx.from.id}`,
      paid_btn_name: PaidButtonNames.CALLBACK,
      paid_btn_url: 'https://t.me/' + ctx.me.username,
      payload,
      allow_comments: false,
      allow_anonymous: false,
      expires_in: 3600,
    });

    await createOrder({
      id: customAlphabet('1234567890abcdef', 16)(),
      user_id: ctx.from.id,
      asset,
      amount: inv.amount,
      invoice_id: inv.invoice_id,
      status: inv.status,
      pay_url: inv.pay_url,
      created_at: Date.now(),
    });

    const kb = new InlineKeyboard().url('Оплатить', inv.pay_url);
    await ctx.reply(`Счёт создан:
Сумма: *${inv.amount} ${inv.asset}*
Валидность: 1 час.

После оплаты я пришлю уведомление.`, {
      reply_markup: kb, parse_mode: 'Markdown'
    });
  } catch (e) {
    log.error(e, 'createInvoice error');
    await ctx.reply('Не удалось создать счёт. Попробуй ещё раз позже.');
  }
});

bot.command('status', async (ctx) => {
  const last = await findLastOrderByUser(ctx.from.id);
  if (!last) return ctx.reply('У тебя пока нет счетов. Нажми /buy');
  await ctx.reply(`Последний счёт:
• ${last.amount} ${last.asset}
• Статус: ${last.status}
• Ссылка: ${last.pay_url || '—'}`);
});

bot.catch((err) => log.error(err, 'Bot error'));

bot.start().then(() => log.info('Bot started')).catch(err => log.error(err));

const app = express();
app.use(express.json());

app.get('/', (_req, res) => res.send('OK'));
app.get('/health', (_req, res) => res.json({ ok: true }));
app.post(`/crypto/${WEBHOOK_SECRET}`, async (req, res) => {
  try {
    const update = req.body;
    if (!update || !update.update_type) {
      log.warn({ body: req.body }, 'Unknown webhook shape');
      return res.status(400).json({ ok: false });
    }

    if (update.update_type === 'invoice_paid') {
      const invoice = update.payload;
      const invId = invoice.invoice_id;
      const userPayload = (() => {
        try { return JSON.parse(invoice.payload || '{}'); } catch { return {}; }
      })();
      const tgUserId = userPayload.tg_user_id;

      const saved = await updateOrderByInvoiceId(invId, {
        status: 'paid',
        paid_at: Date.now(),
        tx_hash: invoice.hash || null,
      });

      log.info({ invoice_id: invId, tgUserId }, 'Invoice paid');

      if (tgUserId) {
        await bot.api.sendMessage(tgUserId, `✅ Оплата получена: *${invoice.amount} ${invoice.asset}*. Доступ активирован.`, { parse_mode: 'Markdown' });
      }
      if (ADMIN_CHAT_ID) {
        await bot.api.sendMessage(ADMIN_CHAT_ID, `💸 Платёж: ${invoice.amount} ${invoice.asset}
Invoice ID: ${invId}
User: ${tgUserId || 'unknown'}`);
      }
    }

    res.json({ ok: true });
  } catch (e) {
    log.error(e, 'Webhook error');
    res.status(500).json({ ok: false });
  }
});

app.listen(PORT, () => {
  log.info(`Webhook server listening on http://0.0.0.0:${PORT}`);
  log.info(`Crypto webhook: POST /crypto/${WEBHOOK_SECRET}`);
});
