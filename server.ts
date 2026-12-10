import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { dbStore, parseEnvFirebaseConfig } from './server/db.js';
import { createTelegramBot } from './bot/bot.js';

const PORT = Number(process.env.PORT) || 3000;
const APP_URL =
  process.env.APP_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  `http://localhost:${PORT}`;

function getClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
}

async function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Missing Authorization Bearer token' });
    return;
  }
  const adminUser = await dbStore.verifyAdminToken(match[1]);
  if (!adminUser) {
    res.status(403).json({ error: 'Forbidden: Admin email verification required' });
    return;
  }
  (req as express.Request & { adminUser: { uid: string; email: string } }).adminUser = adminUser;
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  let botActive = false;
  if (process.env.BOT_TOKEN && process.env.BOT_TOKEN !== 'MY_BOT_TOKEN') {
    if (!dbStore.isConfigured()) {
      console.warn('⚠️ Bot skipped: Firebase Realtime Database is not configured.');
    } else {
      try {
        const bot = createTelegramBot(process.env.BOT_TOKEN, APP_URL);
        bot
          .launch()
          .then(() => {
            botActive = true;
            console.log('🤖 Telegram Bot launched via Express runtime');
          })
          .catch((err) => {
            console.warn('⚠️ Telegram Bot failed to start:', (err as Error).message);
          });
        process.once('SIGINT', () => bot.stop('SIGINT'));
        process.once('SIGTERM', () => bot.stop('SIGTERM'));
      } catch (err) {
        console.warn('⚠️ Telegram Bot initialization skipped:', (err as Error).message);
      }
    }
  }

  // Expose Firebase client config derived from FIREBASE_CONFIG & FIREBASE_DATABASE_URL env vars
  function sendPublicFirebaseConfig(_req: express.Request, res: express.Response) {
    const raw = parseEnvFirebaseConfig();
    res.json({
      firebaseConfig: {
        apiKey: raw.apiKey || '',
        authDomain: raw.authDomain || '',
        databaseURL: raw.databaseURL || '',
        projectId: raw.projectId || '',
        storageBucket: raw.storageBucket || '',
        messagingSenderId: raw.messagingSenderId || '',
        appId: raw.appId || '',
        ...(raw.measurementId ? { measurementId: raw.measurementId } : {}),
      },
      adminEmail: process.env.ADMIN_EMAIL || 'noprime2008@gmail.com',
      firebaseConfigured: Boolean(raw.databaseURL && raw.apiKey),
    });
  }

  app.get('/api/config', sendPublicFirebaseConfig);

  // Backwards-compatible config endpoint for direct JSON fetches
  app.get('/firebase-applet-config.json', (_req, res) => {
    const raw = parseEnvFirebaseConfig();
    res.json({
      apiKey: raw.apiKey || '',
      authDomain: raw.authDomain || '',
      databaseURL: raw.databaseURL || '',
      projectId: raw.projectId || '',
      storageBucket: raw.storageBucket || '',
      messagingSenderId: raw.messagingSenderId || '',
      appId: raw.appId || '',
      ...(raw.measurementId ? { measurementId: raw.measurementId } : {}),
    });
  });

  // Live RTDB Health & Connection Debug Endpoint
  app.get('/api/health', async (_req, res) => {
    const health = await dbStore.checkHealth();
    res.json({
      ...health,
      bot_active: botActive,
      admin_email: process.env.ADMIN_EMAIL || 'noprime2008@gmail.com',
    });
  });

  // VPLink Anti-Bypass Token Verification Endpoint
  app.post('/api/verify-token', async (req, res) => {
    try {
      const rawToken = req.body?.token;
      if (typeof rawToken !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(rawToken.trim())) {
        res.status(400).json({
          ok: false,
          error: 'Invalid Token',
          detail: 'The verification token format is invalid.',
        });
        return;
      }

      const token = rawToken.trim();
      const record = await dbStore.getVpLinkToken(token);
      if (!record || record.status !== 'pending') {
        res.status(400).json({
          ok: false,
          error: 'Invalid Token',
          detail: 'This token was not found or has already been used.',
        });
        return;
      }

      const user = await dbStore.getUser(record.user_id);
      if (user?.is_banned) {
        res.status(403).json({
          ok: false,
          error: 'Account Banned',
          detail: 'This Telegram account is suspended.',
        });
        return;
      }

      const clientIp = getClientIp(req);
      const completionsToday = await dbStore.countCompletedTokensByIpToday(clientIp);
      if (completionsToday >= 3) {
        if (user) {
          await dbStore.updateUser(record.user_id, { is_banned: true });
        }
        await dbStore.updateVpLinkToken(token, {
          status: 'used',
          ip: clientIp,
          completed_at: Date.now(),
        });
        res.status(403).json({
          ok: false,
          error: 'IP Verification Limit Exceeded',
          detail: 'Max 3 VPLink completions per day from the same IP. Account banned.',
        });
        return;
      }

      await dbStore.updateVpLinkToken(token, {
        status: 'completed',
        completed_at: Date.now(),
        ip: clientIp,
      });

      res.json({
        ok: true,
        message: '✅ Success! Go back to Bot and click Verify',
      });
    } catch (err) {
      console.error('[API /verify-token] Error:', err);
      res.status(500).json({
        ok: false,
        error: 'Verification Error',
        detail: (err as Error).message || 'Verification failed.',
      });
    }
  });

  app.post('/api/admin/test-token', requireAdmin, async (req, res) => {
    try {
      const userId = String(req.body?.userId || '999000111').replace(/[^a-zA-Z0-9_-]/g, '');
      const now = Date.now();
      const token = `${userId}_${crypto.randomBytes(4).toString('hex')}_${now}`;
      await dbStore.createVpLinkToken({
        token,
        user_id: userId,
        created_at: now,
        completed_at: null,
        status: 'pending',
        ip: null,
      });
      res.json({
        ok: true,
        token,
        verifyUrl: `/verify.html?token=${encodeURIComponent(token)}`,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/verify.html', (_req, res) => {
    const prodFile = path.resolve(process.cwd(), 'dist', 'verify.html');
    const devFile = path.resolve(process.cwd(), 'verify.html');
    res.sendFile(fs.existsSync(prodFile) ? prodFile : devFile);
  });

  app.get(['/admin', '/admin/', '/admin/index.html'], (_req, res) => {
    const prodFile = path.resolve(process.cwd(), 'dist', 'admin', 'index.html');
    const devFile = path.resolve(process.cwd(), 'admin', 'index.html');
    res.sendFile(fs.existsSync(prodFile) ? prodFile : devFile);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Server listening on http://0.0.0.0:${PORT} (RTDB configured: ${dbStore.isConfigured()})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
