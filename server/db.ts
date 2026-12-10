import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase, Database } from 'firebase-admin/database';
import fs from 'node:fs';
import path from 'node:path';

export interface ChannelConfig {
  key: string;
  id: string;
  invite_link: string;
}

export interface VpLinkConfig {
  api_key: string;
  base_url: string;
  points: number;
  cooldown_seconds: number;
}

export interface BotConfig {
  redeem_cost: number;
  redeem_cooldown_seconds: number;
  website_link: string;
  welcome_message: string;
  vplink: VpLinkConfig;
  channels: ChannelConfig[];
  updated_at?: number;
}

export interface BotUser {
  telegram_id: string;
  username: string;
  points: number;
  referrals_count: number;
  referred_by: string | null;
  has_verified: boolean;
  completed_tasks: string[];
  last_redeem: number;
  last_vplink: number;
  is_banned: boolean;
  joined_at: number;
}

export interface RedeemCode {
  id: string;
  code: string;
  status: 'unused' | 'used';
  used_by: string | null;
  used_at: number | null;
  created_at: number;
}

export interface BotTask {
  id: string;
  title: string;
  link: string;
  button_text: string;
  points: number;
  is_active: boolean;
  created_at: number;
}

export interface VpLinkToken {
  token: string;
  user_id: string;
  created_at: number;
  completed_at: number | null;
  status: 'pending' | 'completed' | 'used';
  ip: string | null;
}

export const DEFAULT_VPLINK: VpLinkConfig = {
  api_key: process.env.VPLINK_API_KEY || '',
  base_url: 'https://vplink.in/api',
  points: 4,
  cooldown_seconds: 86400,
};

export const DEFAULT_BOT_SETTINGS = {
  redeem_cost: 4,
  redeem_cooldown_seconds: 3600,
  website_link: process.env.APP_URL || '',
  welcome_message:
    'Welcome! Complete tasks, invite friends, and redeem reward codes.',
};

function extractFirebaseConfigString(rawInput: string): Record<string, string> {
  const trimmed = rawInput.trim();
  if (!trimmed) return {};

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, string>;
    }
  } catch {
    // Fall through to JS object snippet extraction
  }

  const objMatch =
    trimmed.match(/\{[^{}]*(?:apiKey|databaseURL|projectId)[^{}]*\}/) ||
    trimmed.match(/\{[^{}]*\}/);
  if (objMatch) {
    const normalized = objMatch[0]
      .replace(/\/\/.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"')
      .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
      .replace(/,\s*([}\]])/g, '$1');
    try {
      const parsed = JSON.parse(normalized);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, string>;
      }
    } catch {
      // Fall through to key-by-key extraction
    }
  }

  const keys = [
    'apiKey',
    'authDomain',
    'databaseURL',
    'projectId',
    'storageBucket',
    'messagingSenderId',
    'appId',
    'measurementId',
  ];
  const result: Record<string, string> = {};
  for (const key of keys) {
    const m = trimmed.match(new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`));
    if (m && m[1]) {
      result[key] = m[1].trim();
    }
  }
  return result;
}

export function parseEnvFirebaseConfig(): Record<string, string> {
  let envCfg: Record<string, string> = {};
  if (process.env.FIREBASE_CONFIG) {
    envCfg = extractFirebaseConfigString(process.env.FIREBASE_CONFIG);
  }

  let fileCfg: Record<string, string> = {};
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch {
      fileCfg = {};
    }
  }

  const merged = { ...fileCfg, ...envCfg };
  const databaseURL =
    process.env.FIREBASE_DATABASE_URL ||
    process.env.FIREBASE_DATABASE ||
    merged.databaseURL ||
    '';

  if (databaseURL) {
    merged.databaseURL = databaseURL.trim();
  }
  return merged;
}

function normalizeChannels(rawChannels: unknown): ChannelConfig[] {
  if (!rawChannels) return [];
  if (Array.isArray(rawChannels)) {
    return rawChannels
      .filter((ch) => ch && (ch.id || ch.invite_link || ch.link))
      .map((ch, idx) => ({
        key: String(ch.key || ch.id || idx),
        id: String(ch.id || '').trim(),
        invite_link: String(ch.invite_link || ch.link || '').trim(),
      }));
  }
  if (typeof rawChannels === 'object') {
    return Object.entries(rawChannels as Record<string, Record<string, unknown>>)
      .filter(([, val]) => val && (val.id || val.invite_link || val.link))
      .map(([key, val]) => ({
        key,
        id: String(val.id || key).trim(),
        invite_link: String(val.invite_link || val.link || '').trim(),
      }));
  }
  return [];
}

function sanitizeRtdbKey(raw: string): string {
  return raw.trim().replace(/[.$#\[\]\/]/g, '_').slice(0, 120) || `item_${Date.now()}`;
}

class FirebaseRealtimeStore {
  private rtdb: Database | null = null;
  private initError: string | null = null;
  private hasServiceKey = false;
  private hasDbUrl = false;

  constructor() {
    this.init();
  }

  private init() {
    const cfg = parseEnvFirebaseConfig();
    const databaseURL = cfg.databaseURL || '';
    this.hasDbUrl = Boolean(databaseURL);

    let serviceAccount: Record<string, unknown> | null = null;
    const rawSa = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
    if (rawSa) {
      try {
        serviceAccount = JSON.parse(rawSa);
        if (serviceAccount && typeof serviceAccount.private_key === 'string') {
          serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
        }
        this.hasServiceKey = Boolean(serviceAccount?.private_key && serviceAccount?.client_email);
      } catch (err) {
        this.initError = `Invalid FIREBASE_SERVICE_ACCOUNT JSON: ${(err as Error).message}`;
        console.error('[RTDB]', this.initError);
      }
    }

    const projectId =
      (serviceAccount?.project_id as string | undefined) ||
      cfg.projectId ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      '';

    if (!databaseURL) {
      this.initError =
        this.initError ||
        'FIREBASE_DATABASE_URL is not configured. Set FIREBASE_DATABASE_URL or FIREBASE_CONFIG.databaseURL.';
      console.error('[RTDB]', this.initError);
      // Still initialize Firebase Admin App with projectId if available so verifyIdToken works
      if (projectId && !getApps().length) {
        try {
          initializeApp({ projectId });
        } catch {
          // ignore
        }
      }
      return;
    }

    try {
      const app = getApps().length
        ? getApp()
        : serviceAccount
          ? initializeApp({
              credential: cert(serviceAccount as Parameters<typeof cert>[0]),
              databaseURL,
              ...(projectId ? { projectId } : {}),
            })
          : initializeApp({
              databaseURL,
              ...(projectId ? { projectId } : {}),
            });

      this.rtdb = getDatabase(app);
      this.initError = null;
      console.log(`[RTDB] Initialized for ${databaseURL} (service_key=${this.hasServiceKey})`);
    } catch (err) {
      this.initError = (err as Error).message;
      console.error('[RTDB] Initialization failed:', this.initError);
      this.rtdb = null;
    }
  }

  private requireDb(): Database {
    if (!this.rtdb) {
      throw new Error(this.initError || 'Firebase Realtime Database is not connected.');
    }
    return this.rtdb;
  }

  isConfigured(): boolean {
    return Boolean(this.rtdb);
  }

  getInitError(): string | null {
    return this.initError;
  }

  // Instant non-blocking health check (no await on Firebase)
  getHealthInstant() {
    return {
      ok: true,
      firebase_connected: Boolean(this.rtdb),
      has_service_key: this.hasServiceKey,
      has_db_url: this.hasDbUrl,
      ...(this.initError ? { init_error: this.initError } : {}),
      time: new Date().toISOString(),
    };
  }

  async verifyAdminToken(idToken: string): Promise<{ uid: string; email: string } | null> {
    try {
      if (!getApps().length) return null;
      const decoded = await getAuth(getApp()).verifyIdToken(idToken);
      const allowedEmail = (process.env.ADMIN_EMAIL || 'noprime2008@gmail.com').toLowerCase();
      if (decoded.email && decoded.email.toLowerCase() === allowedEmail) {
        return { uid: decoded.uid, email: decoded.email };
      }
      return null;
    } catch {
      return null;
    }
  }

  async getChannels(): Promise<ChannelConfig[]> {
    const db = this.requireDb();
    const snap = await db.ref('config/channels').once('value');
    return normalizeChannels(snap.val());
  }

  async addChannel(channelId: string, inviteLink: string): Promise<ChannelConfig> {
    const db = this.requireDb();
    const cleanId = channelId.trim();
    const cleanLink = inviteLink.trim();
    const key = sanitizeRtdbKey(cleanId);
    await db.ref(`config/channels/${key}`).set({
      id: cleanId,
      invite_link: cleanLink,
    });
    return { key, id: cleanId, invite_link: cleanLink };
  }

  async removeChannel(key: string): Promise<void> {
    const db = this.requireDb();
    await db.ref(`config/channels/${sanitizeRtdbKey(key)}`).remove();
  }

  async getVpLinkConfig(): Promise<VpLinkConfig> {
    const db = this.requireDb();
    const [vpSnap, cfgSnap] = await Promise.all([
      db.ref('config/vplink').once('value'),
      db.ref('config').once('value'),
    ]);
    const vpVal = vpSnap.val() || {};
    const cfgVal = cfgSnap.val() || {};
    return {
      api_key: String(
        vpVal.api_key ?? vpVal.vplink_api_key ?? cfgVal.vplink_api_key ?? DEFAULT_VPLINK.api_key
      ),
      base_url: String(
        vpVal.base_url ?? vpVal.vplink_base_url ?? cfgVal.vplink_base_url ?? DEFAULT_VPLINK.base_url
      ),
      points: Number(
        vpVal.points ?? vpVal.vplink_points ?? cfgVal.vplink_points ?? DEFAULT_VPLINK.points
      ),
      cooldown_seconds: Number(
        vpVal.cooldown_seconds ??
          vpVal.vplink_cooldown_seconds ??
          cfgVal.vplink_cooldown_seconds ??
          DEFAULT_VPLINK.cooldown_seconds
      ),
    };
  }

  async getConfig(): Promise<BotConfig> {
    const db = this.requireDb();
    const snap = await db.ref('config').once('value');
    const val = snap.val() || {};
    const channels = normalizeChannels(val.channels);
    const vp = val.vplink || {};

    return {
      redeem_cost: Number(val.redeem_cost ?? DEFAULT_BOT_SETTINGS.redeem_cost),
      redeem_cooldown_seconds: Number(
        val.redeem_cooldown_seconds ?? DEFAULT_BOT_SETTINGS.redeem_cooldown_seconds
      ),
      website_link: String(val.website_link ?? DEFAULT_BOT_SETTINGS.website_link),
      welcome_message: String(val.welcome_message ?? DEFAULT_BOT_SETTINGS.welcome_message),
      vplink: {
        api_key: String(
          vp.api_key ?? vp.vplink_api_key ?? val.vplink_api_key ?? DEFAULT_VPLINK.api_key
        ),
        base_url: String(
          vp.base_url ?? vp.vplink_base_url ?? val.vplink_base_url ?? DEFAULT_VPLINK.base_url
        ),
        points: Number(
          vp.points ?? vp.vplink_points ?? val.vplink_points ?? DEFAULT_VPLINK.points
        ),
        cooldown_seconds: Number(
          vp.cooldown_seconds ??
            vp.vplink_cooldown_seconds ??
            val.vplink_cooldown_seconds ??
            DEFAULT_VPLINK.cooldown_seconds
        ),
      },
      channels,
      updated_at: val.updated_at,
    };
  }

  async getUser(telegramId: string): Promise<BotUser | null> {
    const db = this.requireDb();
    const snap = await db.ref(`users/${telegramId}`).once('value');
    const val = snap.val();
    if (!val) return null;
    return {
      ...val,
      telegram_id: telegramId,
      completed_tasks: Array.isArray(val.completed_tasks) ? val.completed_tasks : [],
    };
  }

  async upsertUser(user: BotUser): Promise<BotUser> {
    const db = this.requireDb();
    await db.ref(`users/${user.telegram_id}`).set(user);
    return user;
  }

  async updateUser(telegramId: string, patch: Partial<BotUser>): Promise<BotUser | null> {
    const db = this.requireDb();
    const existing = await this.getUser(telegramId);
    if (!existing) return null;
    await db.ref(`users/${telegramId}`).update(patch);
    return { ...existing, ...patch };
  }

  async listTasks(): Promise<BotTask[]> {
    const db = this.requireDb();
    const snap = await db.ref('tasks').once('value');
    const val = snap.val() || {};
    return Object.entries(val).map(([id, data]) => ({
      ...(data as Omit<BotTask, 'id'>),
      id,
    }));
  }

  async getTask(taskId: string): Promise<BotTask | null> {
    const db = this.requireDb();
    const snap = await db.ref(`tasks/${taskId}`).once('value');
    const val = snap.val();
    return val ? { ...val, id: taskId } : null;
  }

  async saveTask(task: Omit<BotTask, 'id'>, existingId?: string): Promise<BotTask> {
    const db = this.requireDb();
    if (existingId) {
      await db.ref(`tasks/${existingId}`).update(task);
      return { ...task, id: existingId };
    }
    const taskRef = db.ref('tasks').push();
    await taskRef.set(task);
    return { ...task, id: taskRef.key as string };
  }

  async removeTask(taskId: string): Promise<void> {
    const db = this.requireDb();
    await db.ref(`tasks/${taskId}`).remove();
  }

  async listCodes(): Promise<RedeemCode[]> {
    const db = this.requireDb();
    const snap = await db.ref('codes').once('value');
    const val = snap.val() || {};
    return Object.entries(val).map(([id, data]) => ({
      ...(data as Omit<RedeemCode, 'id'>),
      id,
    }));
  }

  async addCodes(codes: string[]): Promise<RedeemCode[]> {
    const db = this.requireDb();
    const now = Date.now();
    const created: RedeemCode[] = [];
    for (const raw of codes) {
      const clean = raw.trim();
      if (!clean) continue;
      const codeRef = db.ref('codes').push();
      const item: Omit<RedeemCode, 'id'> = {
        code: clean,
        status: 'unused',
        used_by: null,
        used_at: null,
        created_at: now,
      };
      await codeRef.set(item);
      created.push({ id: codeRef.key as string, ...item });
    }
    return created;
  }

  async removeCode(codeId: string): Promise<void> {
    const db = this.requireDb();
    await db.ref(`codes/${codeId}`).remove();
  }

  async claimNextUnusedCode(userId: string, pointsUsed: number): Promise<RedeemCode | null> {
    const db = this.requireDb();
    const codes = await this.listCodes();
    const unusedCodes = codes.filter((c) => c.status === 'unused');
    const now = Date.now();

    for (const target of unusedCodes) {
      const txResult = await db
        .ref(`codes/${target.id}`)
        .transaction((current: RedeemCode | null) => {
          if (!current || current.status !== 'unused') {
            return undefined;
          }
          return {
            ...current,
            status: 'used',
            used_by: userId,
            used_at: now,
          };
        });

      if (txResult.committed) {
        const histRef = db.ref(`redeem_history/${userId}`).push();
        await histRef.set({
          code: target.code,
          points_used: pointsUsed,
          timestamp: now,
        });
        return { ...target, status: 'used', used_by: userId, used_at: now };
      }
    }

    return null;
  }

  async createVpLinkToken(tokenRecord: VpLinkToken): Promise<VpLinkToken> {
    const db = this.requireDb();
    await db.ref(`vplink_tokens/${tokenRecord.token}`).set(tokenRecord);
    return tokenRecord;
  }

  async getVpLinkToken(token: string): Promise<VpLinkToken | null> {
    const db = this.requireDb();
    const snap = await db.ref(`vplink_tokens/${token}`).once('value');
    return snap.val() || null;
  }

  async updateVpLinkToken(token: string, patch: Partial<VpLinkToken>): Promise<VpLinkToken | null> {
    const db = this.requireDb();
    const existing = await this.getVpLinkToken(token);
    if (!existing) return null;
    await db.ref(`vplink_tokens/${token}`).update(patch);
    return { ...existing, ...patch };
  }

  async getLatestVpLinkTokenForUser(userId: string): Promise<VpLinkToken | null> {
    const db = this.requireDb();
    const snap = await db
      .ref('vplink_tokens')
      .orderByChild('user_id')
      .equalTo(userId)
      .once('value');
    const val = snap.val() || {};
    const list = Object.values(val) as VpLinkToken[];
    if (!list.length) return null;
    return list.sort((a, b) => b.created_at - a.created_at)[0];
  }

  async countCompletedTokensByIpToday(ip: string): Promise<number> {
    const db = this.requireDb();
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);
    const dayStartMs = startOfUtcDay.getTime();

    const snap = await db
      .ref('vplink_tokens')
      .orderByChild('ip')
      .equalTo(ip)
      .once('value');
    const val = snap.val() || {};
    const list = Object.values(val) as VpLinkToken[];
    return list.filter(
      (t) =>
        (t.status === 'completed' || t.status === 'used') &&
        (t.completed_at || t.created_at) >= dayStartMs
    ).length;
  }
}

export const dbStore = new FirebaseRealtimeStore();
