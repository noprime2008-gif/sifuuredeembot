import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  limit,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';

export interface ChannelItem {
  id: string;
  link: string;
}

export interface AdminConfig {
  redeem_cost: number;
  redeem_cooldown_seconds: number;
  vplink_points: number;
  vplink_cooldown_seconds: number;
  vplink_api_key: string;
  vplink_base_url: string;
  website_link: string;
  welcome_message: string;
  channels: ChannelItem[];
  updated_at?: number;
}

export interface AdminUserRecord {
  telegram_id: string;
  username: string;
  points: number;
  referrals_count: number;
  referred_by?: string | null;
  has_verified: boolean;
  completed_tasks: string[];
  last_redeem: number;
  last_vplink: number;
  is_banned: boolean;
  joined_at: number;
}

export interface AdminCodeRecord {
  id: string;
  code: string;
  status: 'unused' | 'used';
  used_by?: string | null;
  used_at?: number | null;
  created_at: number;
}

export interface AdminTaskRecord {
  id: string;
  title: string;
  link: string;
  button_text: string;
  points: number;
  is_active: boolean;
  created_at: number;
}

export interface AdminVpTokenRecord {
  token: string;
  user_id: string;
  created_at: number;
  completed_at?: number | null;
  status: 'pending' | 'completed' | 'used';
  ip?: string | null;
}

export interface AdminRedeemHistoryRecord {
  id: string;
  user_id: string;
  code: string;
  points_used: number;
  timestamp: number;
}

export const INITIAL_CONFIG: AdminConfig = {
  redeem_cost: 4,
  redeem_cooldown_seconds: 3600,
  vplink_points: 4,
  vplink_cooldown_seconds: 86400,
  vplink_api_key: '',
  vplink_base_url: 'https://vplink.in/api',
  website_link: 'https://example.com/redeem',
  welcome_message:
    'Welcome to VaultDrop! Join our channels, complete tasks, and redeem reward codes.',
  channels: [
    { id: '@channel_one', link: 'https://t.me/channel_one' },
    { id: '@channel_two', link: 'https://t.me/channel_two' },
  ],
};

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || `id_${Date.now()}`;
}

export async function fetchAllAdminData() {
  const [configSnap, usersSnap, codesSnap, tasksSnap, tokensSnap, historySnap] =
    await Promise.all([
      getDoc(doc(db, 'config', 'main')).catch((e) =>
        handleFirestoreError(e, OperationType.GET, 'config/main')
      ),
      getDocs(query(collection(db, 'users'), limit(500))).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'users')
      ),
      getDocs(query(collection(db, 'codes'), limit(500))).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'codes')
      ),
      getDocs(query(collection(db, 'tasks'), limit(200))).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'tasks')
      ),
      getDocs(query(collection(db, 'vplink_tokens'), limit(300))).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'vplink_tokens')
      ),
      getDocs(query(collection(db, 'redeem_history'), limit(300))).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'redeem_history')
      ),
    ]);

  let config: AdminConfig = { ...INITIAL_CONFIG };
  if (configSnap.exists()) {
    config = { ...INITIAL_CONFIG, ...(configSnap.data() as AdminConfig) };
  } else {
    try {
      await setDoc(doc(db, 'config', 'main'), {
        ...INITIAL_CONFIG,
        updated_at: Date.now(),
      });
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, 'config/main');
    }
  }

  const users = usersSnap.docs.map((d) => d.data() as AdminUserRecord);
  const codes = codesSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<AdminCodeRecord, 'id'>),
  }));
  const tasks = tasksSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<AdminTaskRecord, 'id'>),
  }));
  const tokens = tokensSnap.docs.map((d) => d.data() as AdminVpTokenRecord);
  const history = historySnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<AdminRedeemHistoryRecord, 'id'>),
  }));

  return { config, users, codes, tasks, tokens, history };
}

export async function saveConfigDoc(cfg: AdminConfig) {
  const payload: AdminConfig = {
    redeem_cost: Math.max(1, Number(cfg.redeem_cost) || 4),
    redeem_cooldown_seconds: Math.max(0, Number(cfg.redeem_cooldown_seconds) || 0),
    vplink_points: Math.max(0, Number(cfg.vplink_points) || 0),
    vplink_cooldown_seconds: Math.max(0, Number(cfg.vplink_cooldown_seconds) || 0),
    vplink_api_key: String(cfg.vplink_api_key || '').slice(0, 256),
    vplink_base_url: String(cfg.vplink_base_url || 'https://vplink.in/api').slice(0, 512),
    website_link: String(cfg.website_link || '').slice(0, 512),
    welcome_message: String(cfg.welcome_message || '').slice(0, 2000),
    channels: (cfg.channels || []).slice(0, 20).map((ch) => ({
      id: String(ch.id || '').trim().slice(0, 128),
      link: String(ch.link || '').trim().slice(0, 512),
    })),
    updated_at: Date.now(),
  };

  try {
    await setDoc(doc(db, 'config', 'main'), payload);
    return payload;
  } catch (e) {
    handleFirestoreError(e, OperationType.WRITE, 'config/main');
  }
}

export async function addBulkCodes(lines: string[]) {
  const now = Date.now();
  const created: AdminCodeRecord[] = [];
  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].trim().slice(0, 128);
    if (!clean) continue;
    const id = sanitizeId(`code_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`);
    const payload = {
      code: clean,
      status: 'unused' as const,
      used_by: null,
      used_at: null,
      created_at: now,
    };
    try {
      await setDoc(doc(db, 'codes', id), payload);
      created.push({ id, ...payload });
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, `codes/${id}`);
    }
  }
  return created;
}

export async function removeCode(codeId: string) {
  try {
    await deleteDoc(doc(db, 'codes', codeId));
  } catch (e) {
    handleFirestoreError(e, OperationType.DELETE, `codes/${codeId}`);
  }
}

export async function saveTaskDoc(
  task: Omit<AdminTaskRecord, 'id' | 'created_at'>,
  existingId?: string,
  existingCreatedAt?: number
): Promise<AdminTaskRecord> {
  const id = existingId || sanitizeId(`task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const createdAt = existingCreatedAt || Date.now();
  const payload = {
    title: String(task.title || '').trim().slice(0, 140),
    link: String(task.link || '').trim().slice(0, 512),
    button_text: String(task.button_text || 'Open Task').trim().slice(0, 64),
    points: Math.max(0, Number(task.points) || 0),
    is_active: Boolean(task.is_active),
    created_at: createdAt,
  };
  try {
    if (existingId) {
      await updateDoc(doc(db, 'tasks', id), payload);
    } else {
      await setDoc(doc(db, 'tasks', id), payload);
    }
    return { id, ...payload };
  } catch (e) {
    handleFirestoreError(e, existingId ? OperationType.UPDATE : OperationType.CREATE, `tasks/${id}`);
  }
}

export async function removeTask(taskId: string) {
  try {
    await deleteDoc(doc(db, 'tasks', taskId));
  } catch (e) {
    handleFirestoreError(e, OperationType.DELETE, `tasks/${taskId}`);
  }
}

export async function updateUserDoc(user: AdminUserRecord) {
  const safeId = sanitizeId(user.telegram_id);
  const payload: AdminUserRecord = {
    telegram_id: safeId,
    username: String(user.username || 'unknown').slice(0, 128),
    points: Math.max(0, Math.min(1000000, Number(user.points) || 0)),
    referrals_count: Math.max(0, Number(user.referrals_count) || 0),
    referred_by: user.referred_by || null,
    has_verified: Boolean(user.has_verified),
    completed_tasks: (user.completed_tasks || []).slice(0, 200),
    last_redeem: Number(user.last_redeem) || 0,
    last_vplink: Number(user.last_vplink) || 0,
    is_banned: Boolean(user.is_banned),
    joined_at: Number(user.joined_at) || Date.now(),
  };
  try {
    await setDoc(doc(db, 'users', safeId), payload);
    return payload;
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `users/${safeId}`);
  }
}
