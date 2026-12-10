import { startApp } from '../server/app.js';

startApp().catch((err) => {
  console.error('Fatal bot/server startup error:', err);
  process.exit(1);
});
