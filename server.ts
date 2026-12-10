import { startApp } from './server/app.js';

startApp().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
