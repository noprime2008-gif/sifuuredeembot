import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase, Database } from 'firebase-admin/database';
import fs from 'node:fs';
import path from 'node:path';

export interface ChannelConfig {
  id: string;
  link: string;
}

export interface BotConfig {
  redeem_cost: number;
  redeem_cooldown_seconds: number;
  vplink_points: number;
  vplink_cooldown_seconds: number;
  vplink_api_key: string;
  vplink_base_url: string;
  website_link: string;
  welcome_message: string;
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

export interface RedeemHistoryItem {
  id: string;
  user_id: string;
  code: string;
  points_used: number;
  timestamp: number;
}

export const DEFAULT_CONFIG: BotConfig = {
  redeem_cost: 4,
  redeem_cooldown_seconds: 3600,
  vplink_points: 4,
  vplink_cooldown_seconds: 86400,
  vplink_api_key: process.env.VPLINK_API_KEY || '',
  vplink_base_url: 'https://vplink.in/api',
  website_link: process.env.APP_URL || 'https://example.com',
  welcome_message:
    'Welcome to VaultDrop! Complete simple tasks, refer friends, and redeem exclusive reward codes.',
  channels: [
    { id: '@channel_one', link: 'https://t.me/channel_one' },
    { id: '@channel_two', link: 'https://t.me/channel_two' },
  ],
};

function loadFirebaseAppletConfig(): Record<string, string> {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch {
      return {};
    }
  }
  return {};
}

class FirebaseBackendStore {
  private rtdb: Database | null = null;
  private mode: 'rtdb' | 'memory' = 'memory';

  // Runtime fallback store used only when FIREBASE_DATABASE_URL is not yet configured
  private memUsers = new Map<string, BotUser>();
  private memCodes = new Map<string, RedeemCode>();
  private memTasks = new Map<string, BotTask>();
  private memTokens = new Map<string, VpLinkToken>();
  private memHistory: RedeemHistoryItem[] = [];
  private memConfig: BotConfig = { ...DEFAULT_CONFIG };

  constructor() {
    this.init();
  }

  private init() {
    const appletCfg = loadFirebaseAppletConfig();
    let parsedEnvConfig: Record<string, string> = {};
    if (process.env.FIREBASE_CONFIG) {
      try {
        parsedEnvConfig = JSON.parse(process.env.FIREBASE_CONFIG);
      } catch {
        // Ignore malformed optional FIREBASE_CONFIG string
      }
    }

    const databaseURL =
      process.env.FIREBASE_DATABASE_URL ||
      parsedEnvConfig.databaseURL ||
      appletCfg.databaseURL ||
      '';

    const projectId =
      parsedEnvConfig.projectId || appletCfg.projectId || process.env.GOOGLE_CLOUD_PROJECT || '';

    try {
      const app = getApps().length
        ? getApp()
        : process.env.FIREBASE_SERVICE_ACCOUNT
          ? initializeApp({
              credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)),
              ...(databaseURL ? { databaseURL } : {}),
              ...(projectId ? { projectId } : {}),
            })
          : databaseURL || projectId
            ? initializeApp({
                ...(databaseURL ? { databaseURL } : {}),
                ...(projectId ? { projectId } : {}),
              })
            : null;

      if (databaseURL && app) {
        this.rtdb = getDatabase(app);
        this.mode = 'rtdb';
      }
    } catch (err) {
      console.warn('[DB] Falling back to runtime memory store:', (err as Error).message);
      this.mode = 'memory';
    }
  }

  getMode(): 'rtdb' | 'memory' {
    return this.mode;
  }

  async verifyAdminToken(idToken: string): Promise<{ uid: string; email: string } | null> {
    try {
      if (!getApps().length) return null;
      const decoded = await getAuth(getApp()).verifyIdToken(idToken);
      const allowedEmail = (process.env.ADMIN_EMAIL || 'noprime2008@gmail.com').toLowerCase();
      if (
        decoded.email &&
        decoded.email.toLowerCase() === allowedEmail &&
        decoded.email_verified !== false
      ) {
        return { uid: decoded.uid, email: decoded.email };
      }
      return null;
    } catch {
      return null;
    }
  }

  async getConfig(): Promise<BotConfig> {
    if (this.rtdb) {
      const snap = await this.rtdb.ref('config').once('value');
      const val = snap.val();
      if (!val) {
        await this.rtdb.ref('config').set(DEFAULT_CONFIG);
        return { ...DEFAULT_CONFIG };
      }
      return {
        ...DEFAULT_CONFIG,
        ...val,
        channels: Array.isArray(val.channels) ? val.channels : [],
      };
    }
    return { ...this.memConfig };
  }

  async saveConfig(next: Partial<BotConfig>): Promise<BotConfig> {
    const current = await this.getConfig();
    const merged: BotConfig = {
      ...current,
      ...next,
      updated_at: Date.now(),
    };
    if (this.rtdb) {
      await this.rtdb.ref('config').set(merged);
    } else {
      this.memConfig = merged;
    }
    return merged;
  }

  async getUser(telegramId: string): Promise<BotUser | null> {
    if (this.rtdb) {
      const snap = await this.rtdb.ref(`users/${telegramId}`).once('value');
      const val = snap.val();
      if (!val) return null;
      return {
        ...val,
        telegram_id: telegramId,
        completed_tasks: Array.isArray(val.completed_tasks) ? val.completed_tasks : [],
      };
    }
    return this.memUsers.get(telegramId) || null;
  }

  async upsertUser(user: BotUser): Promise<BotUser> {
    if (this.rtdb) {
      await this.rtdb.ref(`users/${user.telegram_id}`).set(user);
      return user;
    }
    this.memUsers.set(user.telegram_id, user);
    return user;
  }

  async updateUser(telegramId: string, patch: Partial<BotUser>): Promise<BotUser | null> {
    const existing = await this.getUser(telegramId);
    if (!existing) return null;
    const updated: BotUser = { ...existing, ...patch };
    if (this.rtdb) {
      await this.rtdb.ref(`users/${telegramId}`).update(patch);
    } else {
      this.memUsers.set(telegramId, updated);
    }
    return updated;
  }

  async listUsers(): Promise<BotUser[]> {
    if (this.rtdb) {
      const snap = await this.rtdb.ref('users').once('value');
      const val = snap.val() || {};
      return Object.entries(val).map(([id, data]) => ({
        ...(data as BotUser),
        telegram_id: id,
        completed_tasks: Array.isArray((data as BotUser).completed_tasks)
          ? (data as BotUser).completed_tasks
          : [],
      }));
    }
    return Array.from(this.memUsers.values());
  }

  async listTasks(): Promise<BotTask[]> {
    if (this.rtdb) {
      const snap = await this.rtdb.ref('tasks').once('value');
      const val = snap.val() || {};
      return Object.entries(val).map(([id, data]) => ({ ...(data as Omit<BotTask, 'id'>), id }));
    }
    return Array.from(this.memTasks.values());
  }

  async getTask(taskId: string): Promise<BotTask | null> {
    if (this.rtdb) {
      const snap = await this.rtdb.ref(`tasks/${taskId}`).once('value');
      const val = snap.val();
      return val ? { ...val, id: taskId } : null;
    }
    return this.memTasks.get(taskId) || null;
  }

  async saveTask(task: Omit<BotTask, 'id'>, id?: string): Promise<BotTask> {
    if (this.rtdb) {
      const ref = id ? this.rtdb.ref(`tasks/${id}`) : this.rtdb.ref('tasks').push();
      const taskId = ref.key as string;
      await ref.set(task);
      return { ...task, id: taskId };
    }
    const taskId = id || `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const record: BotTask = { ...task, id: taskId };
    this.memTasks.set(taskId, record);
    return record;
  }

  async listCodes(): Promise<RedeemCode[]> {
    if (this.rtdb) {
      const snap = await this.rtdb.ref('codes').once('value');
      const val = snap.val() || {};
      return Object.entries(val).map(([id, data]) => ({ ...(data as Omit<RedeemCode, 'id'>), id }));
    }
    return Array.from(this.memCodes.values());
  }

  async addCodes(codes: string[]): Promise<RedeemCode[]> {
    const created: RedeemCode[] = [];
    const now = Date.now();
    for (const raw of codes) {
      const clean = raw.trim();
      if (!clean) continue;
      const item: Omit<RedeemCode, 'id'> = {
        code: clean,
        status: 'unused',
        used_by: null,
        used_at: null,
        created_at: now,
      };
      if (this.rtdb) {
        const ref = this.rtdb.ref('codes').push();
        await ref.set(item);
        created.push({ ...item, id: ref.key as string });
      } else {
        const id = `code_${now}_${Math.random().toString(36).slice(2, 7)}`;
        const full = { ...item, id };
        this.memCodes.set(id, full);
        created.push(full);
      }
    }
    return created;
  }

  async claimNextUnusedCode(userId: string, pointsUsed: number): Promise<RedeemCode | null> {
    const codes = await this.listCodes();
    const target = codes.find((c) => c.status === 'unused');
    if (!target) return null;

    const now = Date.now();
    if (this.rtdb) {
      // Atomic transaction to prevent race conditions when two users redeem simultaneously
      const txResult = await this.rtdb.ref(`codes/${target.id}`).transaction((current: RedeemCode | null) => {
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
      if (!txResult.committed) {
        return null;
      }
      const histRef = this.rtdb.ref(`redeem_history/${userId}`).push();
      await histRef.set({
        code: target.code,
        points_used: pointsUsed,
        timestamp: now,
      });
      return { ...target, status: 'used', used_by: userId, used_at: now };
    }

    const updated: RedeemCode = {
      ...target,
      status: 'used',
      used_by: userId,
      used_at: now,
    };
    this.memCodes.set(target.id, updated);
    this.memHistory.push({
      id: `hist_${now}_${Math.random().toString(36).slice(2, 6)}`,
      user_id: userId,
      code: target.code,
      points_used: pointsUsed,
      timestamp: now,
    });
    return updated;
  }

  async createVpLinkToken(tokenRecord: VpLinkToken): Promise<VpLinkToken> {
    if (this.rtdb) {
      await this.rtdb.ref(`vplink_tokens/${tokenRecord.token}`).set(tokenRecord);
      return tokenRecord;
    }
    this.memTokens.set(tokenRecord.token, tokenRecord);
    return tokenRecord;
  }

  async getVpLinkToken(token: string): Promise<VpLinkToken | null> {
    if (this.rtdb) {
      const snap = await this.rtdb.ref(`vplink_tokens/${token}`).once('value');
      return snap.val() || null;
    }
    return this.memTokens.get(token) || null;
  }

  async updateVpLinkToken(token: string, patch: Partial<VpLinkToken>): Promise<VpLinkToken | null> {
    const existing = await this.getVpLinkToken(token);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    if (this.rtdb) {
      await this.rtdb.ref(`vplink_tokens/${token}`).update(patch);
    } else {
      this.memTokens.set(token, updated);
    }
    return updated;
  }

  async getLatestVpLinkTokenForUser(userId: string): Promise<VpLinkToken | null> {
    if (this.rtdb) {
      const snap = await this.rtdb
        .ref('vplink_tokens')
        .orderByChild('user_id')
        .equalTo(userId)
        .once('value');
      const val = snap.val() || {};
      const list = Object.values(val) as VpLinkToken[];
      if (!list.length) return null;
      return list.sort((a, b) => b.created_at - a.created_at)[0];
    }
    const list = Array.from(this.memTokens.values()).filter((t) => t.user_id === userId);
    if (!list.length) return null;
    return list.sort((a, b) => b.created_at - a.created_at)[0];
  }

  async countCompletedTokensByIpToday(ip: string): Promise<number> {
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);
    const dayStartMs = startOfUtcDay.getTime();

    if (this.rtdb) {
      const snap = await this.rtdb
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

    return Array.from(this.memTokens.values()).filter(
      (t) =>
        t.ip === ip &&
        (t.status === 'completed' || t.status === 'used') &&
        (t.completed_at || t.created_at) >= dayStartMs
    ).length;
  }
}

export const dbStore = new FirebaseBackendStore();
