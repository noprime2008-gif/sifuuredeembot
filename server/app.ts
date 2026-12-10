import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { dbStore, parseEnvFirebaseConfig } from './db.js';
import { createTelegramBot } from '../bot/bot.js';

let serverStarted = false;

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

export async function startApp() {
  if (serverStarted) return;
  serverStarted = true;

  const PORT = Number(process.env.PORT) || 3000;
  const APP_URL =
    process.env.APP_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    `http://localhost:${PORT}`;

  const app = express();
  app.set('trust proxy', 1);

  // 1. Parse JSON bodies BEFORE any routes
  app.use(express.json({ limit: '256kb' }));

  // 2. Launch Telegram Bot if BOT_TOKEN & RTDB are configured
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

  // 3. Register ALL API routes BEFORE static file serving
  app.get('/api/health', (_req, res) => {
    const status = dbStore.getHealthInstant();
    res.json({
      ...status,
      bot_active: botActive,
      admin_email: process.env.ADMIN_EMAIL || 'noprime2008@gmail.com',
    });
  });

  app.get('/api/config', (_req, res) => {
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
  });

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

  // Channels API (/config/channels)
  app.get('/api/channels', async (_req, res) => {
    try {
      const channels = await dbStore.getChannels();
      res.json(channels);
    } catch (err) {
      res.json({ channels: [], error: (err as Error).message });
    }
  });

  app.post('/api/channels', requireAdmin, async (req, res) => {
    try {
      const channelId = String(req.body?.id || '').trim();
      const inviteLink = String(req.body?.invite_link || req.body?.link || '').trim();
      if (!channelId || !inviteLink) {
        res.status(400).json({ success: false, error: 'id and invite_link are required' });
        return;
      }
      const channel = await dbStore.addChannel(channelId, inviteLink);
      res.json({ success: true, channel });
    } catch (err) {
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  });

  app.delete('/api/channels/:key', requireAdmin, async (req, res) => {
    try {
      const key = String(req.params.key || '');
      await dbStore.removeChannel(key);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  });

  // Codes API (/codes)
  app.get('/api/codes', requireAdmin, async (_req, res) => {
    try {
      const codes = await dbStore.listCodes();
      res.json(codes);
    } catch (err) {
      res.json({ codes: [], error: (err as Error).message });
    }
  });

  app.post('/api/codes', requireAdmin, async (req, res) => {
    try {
      const inputCodes: string[] = Array.isArray(req.body?.codes)
        ? req.body.codes.map((c: unknown) => String(c))
        : typeof req.body?.code === 'string'
          ? [req.body.code]
          : [];
      const created = await dbStore.addCodes(inputCodes);
      res.json({ success: true, count: created.length, codes: created });
    } catch (err) {
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  });

  app.delete('/api/codes/:id', requireAdmin, async (req, res) => {
    try {
      await dbStore.removeCode(String(req.params.id || ''));
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  });

  // Tasks API (/tasks)
  app.get('/api/tasks', async (_req, res) => {
    try {
      const tasks = await dbStore.listTasks();
      res.json(tasks);
    } catch (err) {
      res.json({ tasks: [], error: (err as Error).message });
    }
  });

  app.post('/api/tasks', requireAdmin, async (req, res) => {
    try {
      const title = String(req.body?.title || '').trim();
      const link = String(req.body?.link || '').trim();
      if (!title || !link) {
        res.status(400).json({ success: false, error: 'title and link are required' });
        return;
      }
      const existingId = req.body?.id ? String(req.body.id) : undefined;
      const task = await dbStore.saveTask(
        {
          title,
          link,
          button_text: String(req.body?.button_text || 'Open Task').trim() || 'Open Task',
          points: Math.max(0, Number(req.body?.points) || 0),
          is_active: req.body?.is_active !== false,
          created_at: Number(req.body?.created_at) || Date.now(),
        },
        existingId
      );
      res.json({ success: true, task });
    } catch (err) {
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  });

  app.delete('/api/tasks/:id', requireAdmin, async (req, res) => {
    try {
      await dbStore.removeTask(String(req.params.id || ''));
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  });

  // VPLink Anti-Bypass Verification Endpoint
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

  // Prevent static middleware from ever serving HTML on unknown /api/* paths
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found' });
  });

  // 4. HTML pages & Static File Serving AFTER all /api/* routes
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

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Server listening on http://0.0.0.0:${PORT} (RTDB connected: ${dbStore.isConfigured()})`);
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`⚠️ Port ${PORT} already in use; HTTP server skipped.`);
    } else {
      throw err;
    }
  });
}
