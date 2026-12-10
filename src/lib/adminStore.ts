import { Database, ref, onValue, set, update, push, remove, Unsubscribe } from 'firebase/database';

export interface ChannelItem {
  key: string;
  id: string;
  invite_link: string;
}

export interface VpLinkSettings {
  api_key: string;
  base_url: string;
  points: number;
  cooldown_seconds: number;
}

export interface BotSettings {
  redeem_cost: number;
  redeem_cooldown_seconds: number;
  website_link: string;
  welcome_message: string;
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

export const INITIAL_VPLINK: VpLinkSettings = {
  api_key: '',
  base_url: 'https://vplink.in/api',
  points: 4,
  cooldown_seconds: 86400,
};

export const INITIAL_SETTINGS: BotSettings = {
  redeem_cost: 4,
  redeem_cooldown_seconds: 3600,
  website_link: '',
  welcome_message: 'Welcome! Complete tasks, invite friends, and redeem reward codes.',
};

export function sanitizeRtdbKey(raw: string): string {
  // RTDB keys cannot contain . $ # [ ] /
  return raw.trim().replace(/[.$#\[\]\/]/g, '_').slice(0, 120) || `item_${Date.now()}`;
}

export function subscribeAdminRealtime(
  rtdb: Database,
  callbacks: {
    onChannels: (channels: ChannelItem[]) => void;
    onVpLink: (vplink: VpLinkSettings) => void;
    onSettings: (settings: BotSettings) => void;
    onCodes: (codes: AdminCodeRecord[]) => void;
    onTasks: (tasks: AdminTaskRecord[]) => void;
    onUsers: (users: AdminUserRecord[]) => void;
    onTokens: (tokens: AdminVpTokenRecord[]) => void;
    onHistory: (history: AdminRedeemHistoryRecord[]) => void;
    onError: (err: Error) => void;
  }
): () => void {
  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onValue(
      ref(rtdb, 'config/channels'),
      (snap) => {
        const val = snap.val();
        if (!val) {
          callbacks.onChannels([]);
          return;
        }
        if (Array.isArray(val)) {
          callbacks.onChannels(
            val
              .filter(Boolean)
              .map((item, idx) => ({
                key: String(item.key || item.id || idx),
                id: String(item.id || ''),
                invite_link: String(item.invite_link || item.link || ''),
              }))
          );
          return;
        }
        const list: ChannelItem[] = Object.entries(val as Record<string, Record<string, unknown>>).map(
          ([key, item]) => ({
            key,
            id: String(item?.id || key),
            invite_link: String(item?.invite_link || item?.link || ''),
          })
        );
        callbacks.onChannels(list);
      },
      callbacks.onError
    )
  );

  unsubs.push(
    onValue(
      ref(rtdb, 'config/vplink'),
      (snap) => {
        const val = snap.val() || {};
        callbacks.onVpLink({
          api_key: String(val.api_key ?? val.vplink_api_key ?? ''),
          base_url: String(val.base_url ?? val.vplink_base_url ?? INITIAL_VPLINK.base_url),
          points: Number(val.points ?? val.vplink_points ?? INITIAL_VPLINK.points),
          cooldown_seconds: Number(
            val.cooldown_seconds ?? val.vplink_cooldown_seconds ?? INITIAL_VPLINK.cooldown_seconds
          ),
        });
      },
      callbacks.onError
    )
  );

  unsubs.push(
    onValue(
      ref(rtdb, 'config'),
      (snap) => {
        const val = snap.val() || {};
        callbacks.onSettings({
          redeem_cost: Number(val.redeem_cost ?? INITIAL_SETTINGS.redeem_cost),
          redeem_cooldown_seconds: Number(
            val.redeem_cooldown_seconds ?? INITIAL_SETTINGS.redeem_cooldown_seconds
          ),
          website_link: String(val.website_link ?? ''),
          welcome_message: String(val.welcome_message ?? INITIAL_SETTINGS.welcome_message),
        });
      },
      callbacks.onError
    )
  );

  unsubs.push(
    onValue(
      ref(rtdb, 'codes'),
      (snap) => {
        const val = snap.val() || {};
        const list = Object.entries(val as Record<string, Omit<AdminCodeRecord, 'id'>>).map(
          ([id, item]) => ({ ...item, id })
        );
        callbacks.onCodes(list);
      },
      callbacks.onError
    )
  );

  unsubs.push(
    onValue(
      ref(rtdb, 'tasks'),
      (snap) => {
        const val = snap.val() || {};
        const list = Object.entries(val as Record<string, Omit<AdminTaskRecord, 'id'>>).map(
          ([id, item]) => ({ ...item, id })
        );
        callbacks.onTasks(list);
      },
      callbacks.onError
    )
  );

  unsubs.push(
    onValue(
      ref(rtdb, 'users'),
      (snap) => {
        const val = snap.val() || {};
        const list = Object.entries(val as Record<string, AdminUserRecord>).map(([id, item]) => ({
          ...item,
          telegram_id: id,
          completed_tasks: Array.isArray(item.completed_tasks) ? item.completed_tasks : [],
        }));
        callbacks.onUsers(list);
      },
      callbacks.onError
    )
  );

  unsubs.push(
    onValue(
      ref(rtdb, 'vplink_tokens'),
      (snap) => {
        const val = snap.val() || {};
        callbacks.onTokens(Object.values(val) as AdminVpTokenRecord[]);
      },
      callbacks.onError
    )
  );

  unsubs.push(
    onValue(
      ref(rtdb, 'redeem_history'),
      (snap) => {
        const val = snap.val() || {};
        const flat: AdminRedeemHistoryRecord[] = [];
        for (const [userId, items] of Object.entries(
          val as Record<string, Record<string, Omit<AdminRedeemHistoryRecord, 'id' | 'user_id'>>>
        )) {
          if (!items || typeof items !== 'object') continue;
          for (const [pushId, entry] of Object.entries(items)) {
            flat.push({
              id: pushId,
              user_id: userId,
              code: String(entry.code || ''),
              points_used: Number(entry.points_used || 0),
              timestamp: Number(entry.timestamp || 0),
            });
          }
        }
        callbacks.onHistory(flat);
      },
      callbacks.onError
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function addChannelToRtdb(rtdb: Database, channelId: string, inviteLink: string) {
  const key = sanitizeRtdbKey(channelId);
  await set(ref(rtdb, `config/channels/${key}`), {
    id: channelId.trim(),
    invite_link: inviteLink.trim(),
  });
}

export async function removeChannelFromRtdb(rtdb: Database, channelKey: string) {
  await remove(ref(rtdb, `config/channels/${channelKey}`));
}

export async function saveVpLinkToRtdb(rtdb: Database, vplink: VpLinkSettings) {
  await set(ref(rtdb, 'config/vplink'), {
    api_key: vplink.api_key.trim(),
    base_url: vplink.base_url.trim() || 'https://vplink.in/api',
    points: Math.max(0, Number(vplink.points) || 0),
    cooldown_seconds: Math.max(0, Number(vplink.cooldown_seconds) || 0),
  });
}

export async function saveBotSettingsToRtdb(rtdb: Database, settings: BotSettings) {
  await update(ref(rtdb, 'config'), {
    redeem_cost: Math.max(1, Number(settings.redeem_cost) || 4),
    redeem_cooldown_seconds: Math.max(0, Number(settings.redeem_cooldown_seconds) || 0),
    website_link: settings.website_link.trim(),
    welcome_message: settings.welcome_message.trim(),
    updated_at: Date.now(),
  });
}

export async function addBulkCodesToRtdb(rtdb: Database, lines: string[]) {
  const now = Date.now();
  let count = 0;
  for (const raw of lines) {
    const clean = raw.trim();
    if (!clean) continue;
    const codeRef = push(ref(rtdb, 'codes'));
    await set(codeRef, {
      code: clean,
      status: 'unused',
      used_by: null,
      used_at: null,
      created_at: now,
    });
    count++;
  }
  return count;
}

export async function removeCodeFromRtdb(rtdb: Database, codeId: string) {
  await remove(ref(rtdb, `codes/${codeId}`));
}

export async function saveTaskToRtdb(
  rtdb: Database,
  task: Omit<AdminTaskRecord, 'id' | 'created_at'>,
  existingId?: string,
  existingCreatedAt?: number
) {
  const payload = {
    title: task.title.trim(),
    link: task.link.trim(),
    button_text: task.button_text.trim() || 'Open Task',
    points: Math.max(0, Number(task.points) || 0),
    is_active: Boolean(task.is_active),
    created_at: existingCreatedAt || Date.now(),
  };
  if (existingId) {
    await update(ref(rtdb, `tasks/${existingId}`), payload);
  } else {
    const taskRef = push(ref(rtdb, 'tasks'));
    await set(taskRef, payload);
  }
}

export async function removeTaskFromRtdb(rtdb: Database, taskId: string) {
  await remove(ref(rtdb, `tasks/${taskId}`));
}

export async function updateUserInRtdb(
  rtdb: Database,
  telegramId: string,
  patch: Partial<AdminUserRecord>
) {
  await update(ref(rtdb, `users/${telegramId}`), patch);
}
