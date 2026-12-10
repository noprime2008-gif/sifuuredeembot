import 'dotenv/config';
import { createTelegramBot } from './bot.js';

const botToken = process.env.BOT_TOKEN;
if (!botToken) {
  console.error('❌ BOT_TOKEN is missing in environment variables.');
  process.exit(1);
}

const appUrl = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
const bot = createTelegramBot(botToken, appUrl);

bot.launch().then(() => {
  console.log('🤖 VaultDrop Telegram Bot is running (polling mode)...');
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
