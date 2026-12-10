import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  LayoutDashboard,
  Ticket,
  ListChecks,
  Link2,
  Megaphone,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
  Trash2,
  Plus,
  Check,
  Ban,
  ShieldCheck,
  ExternalLink,
  Pencil,
} from 'lucide-react';
import {
  FirebaseClientBundle,
  initFirebaseClient,
  loginWithEmail,
  loginWithGoogle,
  logoutAdmin,
} from './lib/firebase';
import {
  AdminCodeRecord,
  AdminRedeemHistoryRecord,
  AdminTaskRecord,
  AdminUserRecord,
  AdminVpTokenRecord,
  BotSettings,
  ChannelItem,
  INITIAL_SETTINGS,
  INITIAL_VPLINK,
  VpLinkSettings,
  saveBotSettingsToRtdb,
  saveVpLinkToRtdb,
  subscribeAdminRealtime,
  updateUserInRtdb,
} from './lib/adminStore';
import { ErrorBoundary } from './components/ErrorBoundary';

type SectionId =
  | 'dashboard'
  | 'codes'
  | 'tasks'
  | 'vplink'
  | 'channels'
  | 'users'
  | 'config';

const NAV_ITEMS: { id: SectionId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'codes', label: 'Manage Codes', icon: Ticket },
  { id: 'tasks', label: 'One-Time Tasks', icon: ListChecks },
  { id: 'vplink', label: 'VPLink Settings', icon: Link2 },
  { id: 'channels', label: 'Force Join Channels', icon: Megaphone },
  { id: 'users', label: 'Manage Users', icon: Users },
  { id: 'config', label: 'Bot Config', icon: Settings },
];

function formatTimestamp(ts?: number | null): string {
  if (!ts) return 'Never';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function AdminConsole() {
  const [fbBundle, setFbBundle] = useState<FirebaseClientBundle | null>(null);
  const [initError, setInitError] = useState<string | null>(null);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [section, setSection] = useState<SectionId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Real-time Firebase RTDB state
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [vplink, setVplink] = useState<VpLinkSettings>(INITIAL_VPLINK);
  const [settings, setSettings] = useState<BotSettings>(INITIAL_SETTINGS);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [codes, setCodes] = useState<AdminCodeRecord[]>([]);
  const [tasks, setTasks] = useState<AdminTaskRecord[]>([]);
  const [tokens, setTokens] = useState<AdminVpTokenRecord[]>([]);
  const [history, setHistory] = useState<AdminRedeemHistoryRecord[]>([]);

  // Health state
  const [health, setHealth] = useState<{
    ok?: boolean;
    firebase_connected: boolean;
    has_service_key?: boolean;
    has_db_url?: boolean;
    init_error?: string | null;
    bot_active?: boolean;
    time?: string;
    error?: string;
  } | null>(null);

  // Forms
  const [bulkCodesText, setBulkCodesText] = useState('');
  const [codeFilter, setCodeFilter] = useState<'all' | 'unused' | 'used'>('all');
  const [codeSearch, setCodeSearch] = useState('');

  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskCreatedAt, setEditingTaskCreatedAt] = useState<number | undefined>(undefined);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskLink, setTaskLink] = useState('');
  const [taskButtonText, setTaskButtonText] = useState('Open Task');
  const [taskPoints, setTaskPoints] = useState('2');
  const [taskActive, setTaskActive] = useState(true);

  const [newChannelId, setNewChannelId] = useState('');
  const [newChannelLink, setNewChannelLink] = useState('');

  const [userSearch, setUserSearch] = useState('');
  const [pointAdjustMap, setPointAdjustMap] = useState<Record<string, string>>({});
  const [testTokenResult, setTestTokenResult] = useState<{ token: string; verifyUrl: string } | null>(null);

  function showToast(text: string, type: 'ok' | 'err' = 'ok') {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }

  async function refreshHealth() {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const data = await res.json();
      setHealth(data);
    } catch (err) {
      setHealth({
        ok: false,
        firebase_connected: false,
        error: (err as Error).message || 'Health request failed',
      });
    }
  }

  async function syncFromServerApi(currentUser: User) {
    try {
      const idToken = await currentUser.getIdToken();
      const headers = { Authorization: `Bearer ${idToken}` };
      const [chRes, coRes, taRes] = await Promise.all([
        fetch('/api/channels', { cache: 'no-store' }),
        fetch('/api/codes', { headers, cache: 'no-store' }),
        fetch('/api/tasks', { cache: 'no-store' }),
      ]);
      const chData = await chRes.json();
      if (Array.isArray(chData)) setChannels(chData);
      else if (Array.isArray(chData?.channels)) setChannels(chData.channels);

      const coData = await coRes.json();
      if (Array.isArray(coData)) setCodes(coData);
      else if (Array.isArray(coData?.codes)) setCodes(coData.codes);

      const taData = await taRes.json();
      if (Array.isArray(taData)) setTasks(taData);
      else if (Array.isArray(taData?.tasks)) setTasks(taData.tasks);
    } catch {
      // Non-fatal if server RTDB is still connecting
    }
  }

  useEffect(() => {
    let active = true;
    initFirebaseClient()
      .then((bundle) => {
        if (!active) return;
        setFbBundle(bundle);
        setEmailInput(bundle.adminEmail);
      })
      .catch((err) => {
        if (!active) return;
        setInitError((err as Error).message);
      });
    refreshHealth();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!fbBundle) return;
    const unsub = onAuthStateChanged(fbBundle.auth, async (currentUser) => {
      if (currentUser) {
        const email = (currentUser.email || '').toLowerCase();
        if (email !== fbBundle.adminEmail.toLowerCase()) {
          await logoutAdmin(fbBundle.auth);
          setUser(null);
          setAuthError(`Access restricted. Only ${fbBundle.adminEmail} is authorized.`);
        } else {
          setUser(currentUser);
          setAuthError(null);
          syncFromServerApi(currentUser);
        }
      } else {
        setUser(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [fbBundle]);

  // Attach real-time RTDB onValue listeners once admin is signed in
  useEffect(() => {
    if (!authReady || !user || !fbBundle?.rtdb) return;
    const unsub = subscribeAdminRealtime(fbBundle.rtdb, {
      onChannels: setChannels,
      onVpLink: setVplink,
      onSettings: setSettings,
      onCodes: setCodes,
      onTasks: setTasks,
      onUsers: setUsers,
      onTokens: setTokens,
      onHistory: setHistory,
      onError: () => {
        // Fallback silently to server API sync when RTDB client rules restrict direct browser reads
      },
    });
    return unsub;
  }, [authReady, user?.uid, fbBundle]);

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!fbBundle) return;
    setAuthError(null);
    if (emailInput.trim().toLowerCase() !== fbBundle.adminEmail.toLowerCase()) {
      setAuthError(`Only ${fbBundle.adminEmail} can sign in to this admin panel.`);
      return;
    }
    setSigningIn(true);
    try {
      await loginWithEmail(fbBundle.auth, emailInput.trim(), passwordInput);
    } catch (err) {
      setAuthError((err as Error).message || 'Email sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleGoogleLogin() {
    if (!fbBundle) return;
    setAuthError(null);
    setSigningIn(true);
    try {
      await loginWithGoogle(fbBundle.auth);
    } catch (err) {
      setAuthError((err as Error).message || 'Google sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  }

  const stats = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const dayMs = startOfDay.getTime();

    const totalUsers = users.length;
    const totalPointsGiven = users.reduce((acc, u) => acc + (u.points || 0), 0);
    const codesLeft = codes.filter((c) => c.status === 'unused').length;
    const totalRedeems = codes.filter((c) => c.status === 'used').length + history.length;
    const vplinkToday = tokens.filter(
      (t) =>
        (t.status === 'completed' || t.status === 'used') &&
        (t.completed_at || t.created_at) >= dayMs
    ).length;

    return { totalUsers, totalPointsGiven, codesLeft, totalRedeems, vplinkToday };
  }, [users, codes, tokens, history]);

  const filteredCodes = useMemo(() => {
    const q = codeSearch.trim().toLowerCase();
    return codes
      .filter((c) => (codeFilter === 'all' ? true : c.status === codeFilter))
      .filter((c) => (!q ? true : c.code.toLowerCase().includes(q) || (c.used_by || '').includes(q)))
      .sort((a, b) => b.created_at - a.created_at);
  }, [codes, codeFilter, codeSearch]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users
      .filter(
        (u) =>
          !q ||
          u.telegram_id.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q)
      )
      .sort((a, b) => b.joined_at - a.joined_at);
  }, [users, userSearch]);

  function requireRtdb() {
    if (!fbBundle?.rtdb) {
      throw new Error(
        'Firebase Realtime Database URL is missing. Configure FIREBASE_DATABASE_URL in server env.'
      );
    }
    return fbBundle.rtdb;
  }

  async function handleAddBulkCodes(e: React.FormEvent) {
    e.preventDefault();
    const lines = bulkCodesText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length || !user) {
      showToast('Paste at least one redeem code first.', 'err');
      return;
    }
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ codes: lines }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save codes');
      setBulkCodesText('');
      await syncFromServerApi(user);
      showToast(`Added ${data.count} codes to Firebase /codes.`);
      refreshHealth();
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleDeleteCode(codeId: string) {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/codes/${encodeURIComponent(codeId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete code');
      await syncFromServerApi(user);
      showToast('Code deleted.');
      refreshHealth();
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleSaveTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskTitle.trim() || !taskLink.trim() || !user) {
      showToast('Task title and link are required.', 'err');
      return;
    }
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          id: editingTaskId || undefined,
          title: taskTitle.trim(),
          link: taskLink.trim(),
          button_text: taskButtonText.trim() || 'Open Task',
          points: Math.max(0, Number(taskPoints) || 1),
          is_active: taskActive,
          created_at: editingTaskCreatedAt,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save task');
      setEditingTaskId(null);
      setEditingTaskCreatedAt(undefined);
      setTaskTitle('');
      setTaskLink('');
      setTaskButtonText('Open Task');
      setTaskPoints('2');
      setTaskActive(true);
      await syncFromServerApi(user);
      showToast('Task saved to Firebase /tasks.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  function startEditTask(t: AdminTaskRecord) {
    setEditingTaskId(t.id);
    setEditingTaskCreatedAt(t.created_at);
    setTaskTitle(t.title);
    setTaskLink(t.link);
    setTaskButtonText(t.button_text || 'Open Task');
    setTaskPoints(String(t.points));
    setTaskActive(t.is_active);
  }

  async function handleToggleTaskActive(t: AdminTaskRecord) {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          id: t.id,
          title: t.title,
          link: t.link,
          button_text: t.button_text,
          points: t.points,
          is_active: !t.is_active,
          created_at: t.created_at,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update task');
      await syncFromServerApi(user);
      showToast(`Task ${!t.is_active ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleDeleteTask(taskId: string) {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete task');
      await syncFromServerApi(user);
      showToast('Task deleted.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleSaveVpLink(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveVpLinkToRtdb(requireRtdb(), vplink);
      showToast('Saved to Firebase /config/vplink.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveBotSettingsToRtdb(requireRtdb(), settings);
      showToast('Bot configuration saved to Firebase /config.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleAddChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!newChannelId.trim() || !newChannelLink.trim() || !user) {
      showToast('Channel ID and Invite Link are required.', 'err');
      return;
    }
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/channels', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          id: newChannelId.trim(),
          invite_link: newChannelLink.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save channel');
      setNewChannelId('');
      setNewChannelLink('');
      await syncFromServerApi(user);
      showToast('Channel saved to Firebase /config/channels.');
      refreshHealth();
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleRemoveChannel(channelKey: string) {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/channels/${encodeURIComponent(channelKey)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to delete channel');
      await syncFromServerApi(user);
      showToast('Channel removed from Firebase /config/channels.');
      refreshHealth();
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleToggleBan(targetUser: AdminUserRecord) {
    try {
      await updateUserInRtdb(requireRtdb(), targetUser.telegram_id, {
        is_banned: !targetUser.is_banned,
      });
      showToast(!targetUser.is_banned ? 'User banned.' : 'User unbanned.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleAdjustPoints(targetUser: AdminUserRecord, delta: number) {
    const nextPoints = Math.max(0, (targetUser.points || 0) + delta);
    try {
      await updateUserInRtdb(requireRtdb(), targetUser.telegram_id, { points: nextPoints });
      showToast(`Updated ${targetUser.username} to ${nextPoints} points.`);
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleGenerateTestToken() {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/admin/test-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ userId: 'test_admin_preview' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate test token');
      setTestTokenResult({ token: data.token, verifyUrl: data.verifyUrl });
      showToast('Generated single-use VPLink test token in RTDB.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  if (initError) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-slate-900 border border-red-500/40 rounded-xl p-6 space-y-3">
          <h1 className="text-lg font-semibold text-red-400">Firebase Configuration Required</h1>
          <p className="text-sm text-slate-300 leading-relaxed">{initError}</p>
        </div>
      </div>
    );
  }

  if (!fbBundle || !authReady) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
        <div className="text-sm text-slate-400">Connecting to server configuration...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-xl p-8 space-y-6">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-100">VaultDrop Admin</h1>
            <p className="text-sm text-slate-400">
              Sign in with the authorized administrator account ({fbBundle.adminEmail}).
            </p>
          </div>

          {!fbBundle.firebaseConfigured && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">
              FIREBASE_DATABASE_URL is not configured yet in server environment variables.
            </div>
          )}

          {authError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-300">
              {authError}
            </div>
          )}

          <form onSubmit={handleEmailLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Admin Email</label>
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                placeholder="admin@example.com"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Password</label>
              <input
                type="password"
                required
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                placeholder="Enter password"
              />
            </div>

            <button
              type="submit"
              disabled={signingIn}
              className="w-full py-2.5 px-4 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap"
            >
              {signingIn ? 'Signing in...' : 'Sign In with Email'}
            </button>
          </form>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-800" />
            <span className="px-3 text-xs text-slate-500">or</span>
            <div className="flex-grow border-t border-slate-800" />
          </div>

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={signingIn}
            className="w-full py-2.5 px-4 text-sm font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            Continue with Google
          </button>

          <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-xs text-slate-500">
            <a href="/admin/index.html" className="hover:text-slate-300 transition-colors">
              Standalone admin/index.html
            </a>
            <a href="/verify.html" className="hover:text-slate-300 transition-colors">
              VPLink verify.html
            </a>
          </div>
        </div>
      </div>
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === section);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-64 shrink-0 bg-slate-900 border-r border-slate-800 flex flex-col transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-800 flex items-center justify-between">
          <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap">
            VaultDrop Admin
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600/15 text-emerald-400 border border-emerald-500/25'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="text-xs text-slate-400 truncate">{user.email}</div>
          <div className="flex items-center gap-2">
            <a
              href="/admin/index.html"
              target="_blank"
              rel="noreferrer"
              className="flex-1 py-2 px-3 text-xs font-medium text-center bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              Standalone HTML
            </a>
            <button
              type="button"
              onClick={() => logoutAdmin(fbBundle.auth)}
              className="py-2 px-3 text-xs font-medium bg-slate-800 hover:bg-red-500/20 hover:text-red-300 text-slate-300 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 lg:px-8 border-b border-slate-800 bg-slate-950 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-400 hover:text-slate-100"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500">Console</span>
              <span className="text-slate-600">/</span>
              <span className="font-semibold text-slate-100 truncate">{activeNav?.label}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={refreshHealth}
            className={`px-3.5 py-2 text-xs font-medium border rounded-lg whitespace-nowrap shrink-0 ${
              health?.firebase_connected
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/10 border-red-500/30 text-red-300'
            }`}
          >
            {health?.firebase_connected ? 'RTDB Connected' : 'Check RTDB Health'}
          </button>
        </header>

        {!fbBundle.firebaseConfigured && (
          <div className="px-4 lg:px-8 pt-4">
            <div className="px-4 py-3 rounded-lg border bg-red-500/10 border-red-500/30 text-sm text-red-300">
              Firebase Realtime Database URL is missing. Set <code>FIREBASE_DATABASE_URL</code> (or{' '}
              <code>FIREBASE_CONFIG</code> with <code>databaseURL</code>) in environment variables.
            </div>
          </div>
        )}

        {toast && (
          <div className="px-4 lg:px-8 pt-4">
            <div
              className={`px-4 py-2.5 rounded-lg border text-sm ${
                toast.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-300'
              }`}
            >
              {toast.text}
            </div>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-8 max-w-6xl w-full space-y-6">
          {section === 'dashboard' && (
            <div className="space-y-8">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-slate-400">Total Users</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-100">
                    {stats.totalUsers}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-slate-400">Total Points Given</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-100">
                    {stats.totalPointsGiven}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-slate-400">Total Codes Left</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-400">
                    {stats.codesLeft}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-slate-400">Total Redeems</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-100">
                    {stats.totalRedeems}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-slate-400">VPLink Today</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-100">
                    {stats.vplinkToday}
                  </div>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-3">
                <h2 className="text-base font-semibold text-slate-100">
                  Live Firebase Realtime Database Sync
                </h2>
                <div className="text-xs font-mono text-slate-400 space-y-1">
                  <div>Database URL: {fbBundle.databaseURL || 'Not configured'}</div>
                  <div>
                    Server /api/health: {health ? JSON.stringify(health) : 'Loading...'}
                  </div>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-slate-100">
                      VPLink Anti-Bypass Verification Endpoint
                    </h2>
                    <p className="text-sm text-slate-400">
                      Generates a single-use token in Firebase RTDB{' '}
                      <code className="text-slate-200">/vplink_tokens</code> and tests{' '}
                      <code className="text-slate-200">/verify.html</code>.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateTestToken}
                    className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Generate Test Token
                  </button>
                </div>

                {testTokenResult && (
                  <div className="p-4 bg-slate-950 border border-slate-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="text-xs text-slate-400">Single-use Token</div>
                      <div className="text-xs font-mono text-slate-200 truncate">
                        {testTokenResult.token}
                      </div>
                    </div>
                    <a
                      href={testTokenResult.verifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      Open verify.html
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'codes' && (
            <div className="space-y-6">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      Add Bulk Redeem Codes
                    </h2>
                    <p className="text-sm text-slate-400">
                      Writes directly to Firebase RTDB <code className="text-slate-200">/codes</code>.
                    </p>
                  </div>
                  <div className="text-sm font-mono font-semibold text-emerald-400 tabular-nums whitespace-nowrap">
                    Stock Left: {stats.codesLeft}
                  </div>
                </div>

                <form onSubmit={handleAddBulkCodes} className="space-y-3">
                  <textarea
                    rows={5}
                    value={bulkCodesText}
                    onChange={(e) => setBulkCodesText(e.target.value)}
                    placeholder={'GIFT-2026-ALPHA\nGIFT-2026-BRAVO'}
                    className="w-full px-3.5 py-3 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    Save Bulk Codes
                  </button>
                </form>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg w-fit">
                    {(['all', 'unused', 'used'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setCodeFilter(tab)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                          codeFilter === tab
                            ? 'bg-slate-800 text-slate-100'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>
                  <input
                    type="search"
                    value={codeSearch}
                    onChange={(e) => setCodeSearch(e.target.value)}
                    placeholder="Search code or user ID..."
                    className="px-3 py-1.5 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500 sm:w-64"
                  />
                </div>

                {filteredCodes.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-400">
                    No codes match your current filter.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-950/60 text-xs text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="px-5 py-3 font-medium">Code</th>
                          <th className="px-5 py-3 font-medium">Status</th>
                          <th className="px-5 py-3 font-medium">Used By</th>
                          <th className="px-5 py-3 font-medium">Used At</th>
                          <th className="px-5 py-3 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {filteredCodes.map((c) => (
                          <tr key={c.id} className="hover:bg-slate-800/30">
                            <td className="px-5 py-3 font-mono text-slate-100">{c.code}</td>
                            <td
                              className={`px-5 py-3 text-xs font-medium ${
                                c.status === 'unused' ? 'text-emerald-400' : 'text-slate-400'
                              }`}
                            >
                              {c.status === 'unused' ? 'Unused' : 'Used'}
                            </td>
                            <td className="px-5 py-3 font-mono text-slate-300">
                              {c.used_by || '-'}
                            </td>
                            <td className="px-5 py-3 font-mono text-slate-400 tabular-nums">
                              {formatTimestamp(c.used_at)}
                            </td>
                            <td className="px-5 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleDeleteCode(c.id)}
                                className="p-1.5 text-slate-400 hover:text-red-400 transition-colors"
                                aria-label="Delete code"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'tasks' && (
            <div className="space-y-6">
              <form
                onSubmit={handleSaveTask}
                className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-100">
                    {editingTaskId ? 'Edit One-Time Task' : 'Create One-Time Task'}
                  </h2>
                  {editingTaskId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTaskId(null);
                        setTaskTitle('');
                        setTaskLink('');
                        setTaskButtonText('Open Task');
                        setTaskPoints('2');
                        setTaskActive(true);
                      }}
                      className="text-xs text-slate-400 hover:text-slate-200"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">Title</label>
                    <input
                      type="text"
                      required
                      value={taskTitle}
                      onChange={(e) => setTaskTitle(e.target.value)}
                      placeholder="Subscribe to YouTube Channel"
                      className="w-full px-3.5 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Link (YouTube / Telegram / Website)
                    </label>
                    <input
                      type="url"
                      required
                      value={taskLink}
                      onChange={(e) => setTaskLink(e.target.value)}
                      placeholder="https://youtube.com/@yourchannel"
                      className="w-full px-3.5 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">Button Text</label>
                    <input
                      type="text"
                      value={taskButtonText}
                      onChange={(e) => setTaskButtonText(e.target.value)}
                      placeholder="Watch & Subscribe"
                      className="w-full px-3.5 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-300">Points</label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={taskPoints}
                        onChange={(e) => setTaskPoints(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-300">Status</label>
                      <button
                        type="button"
                        onClick={() => setTaskActive((v) => !v)}
                        className={`w-full px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors ${
                          taskActive
                            ? 'bg-emerald-600/15 border-emerald-500/30 text-emerald-400'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        {taskActive ? 'Active On' : 'Active Off'}
                      </button>
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors"
                >
                  {editingTaskId ? 'Update Task' : 'Add Task'}
                </button>
              </form>

              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-800">
                  <h3 className="text-base font-semibold text-slate-100">Configured Tasks</h3>
                </div>
                {tasks.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-400">
                    No one-time tasks created yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {tasks.map((t) => (
                      <div
                        key={t.id}
                        className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-800/20"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="font-medium text-slate-100">{t.title}</div>
                          <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                            <span className="font-mono text-emerald-400">+{t.points} pts</span>
                            <span aria-hidden="true">·</span>
                            <span>{t.button_text}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate max-w-xs">{t.link}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleTaskActive(t)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                              t.is_active
                                ? 'bg-emerald-600/15 border-emerald-500/30 text-emerald-400'
                                : 'bg-slate-950 border-slate-800 text-slate-400'
                            }`}
                          >
                            {t.is_active ? 'Active' : 'Paused'}
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditTask(t)}
                            className="p-2 text-slate-400 hover:text-slate-100"
                            aria-label="Edit task"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteTask(t.id)}
                            className="p-2 text-slate-400 hover:text-red-400"
                            aria-label="Delete task"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'vplink' && (
            <form
              onSubmit={handleSaveVpLink}
              className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5 max-w-2xl"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-100">VPLink Configuration</h2>
                <p className="text-sm text-slate-400">
                  Saves directly to <code className="text-slate-200">/config/vplink</code> in
                  Firebase Realtime Database.
                </p>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    VPLink API Key
                  </label>
                  <input
                    type="password"
                    value={vplink.api_key}
                    onChange={(e) => setVplink({ ...vplink, api_key: e.target.value })}
                    placeholder="Enter VPLink API token"
                    className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    VPLink Base URL
                  </label>
                  <input
                    type="url"
                    required
                    value={vplink.base_url}
                    onChange={(e) => setVplink({ ...vplink, base_url: e.target.value })}
                    placeholder="https://vplink.in/api"
                    className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      VPLink Points
                    </label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={vplink.points}
                      onChange={(e) =>
                        setVplink({ ...vplink, points: Number(e.target.value) || 0 })
                      }
                      className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      VPLink Cooldown (Hours)
                    </label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={Math.round(vplink.cooldown_seconds / 3600)}
                      onChange={(e) =>
                        setVplink({
                          ...vplink,
                          cooldown_seconds: Math.max(0, Number(e.target.value) || 0) * 3600,
                        })
                      }
                      className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors"
              >
                Save VPLink Settings
              </button>
            </form>
          )}

          {section === 'channels' && (
            <div className="space-y-6 max-w-2xl">
              <form
                onSubmit={handleAddChannel}
                className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4"
              >
                <div>
                  <h2 className="text-base font-semibold text-slate-100">
                    Add Force Join Channel
                  </h2>
                  <p className="text-sm text-slate-400">
                    Writes directly to <code className="text-slate-200">/config/channels</code>.
                    Bot must be Administrator in each channel.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Channel ID or @username
                    </label>
                    <input
                      type="text"
                      required
                      value={newChannelId}
                      onChange={(e) => setNewChannelId(e.target.value)}
                      placeholder="@yourchannel or -1001234567890"
                      className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Invite Link
                    </label>
                    <input
                      type="url"
                      required
                      value={newChannelLink}
                      onChange={(e) => setNewChannelLink(e.target.value)}
                      placeholder="https://t.me/yourchannel"
                      className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg inline-flex items-center gap-2 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Add Channel
                </button>
              </form>

              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-800">
                  <h3 className="text-base font-semibold text-slate-100">
                    Required Channels ({channels.length})
                  </h3>
                </div>
                {channels.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-400">
                    No channels configured in Firebase /config/channels.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {channels.map((ch) => (
                      <div key={ch.key} className="p-5 flex items-center justify-between gap-4">
                        <div className="space-y-1 min-w-0">
                          <div className="font-mono text-sm text-slate-100">{ch.id}</div>
                          <div className="text-xs text-slate-400 truncate">{ch.invite_link}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveChannel(ch.key)}
                          className="p-2 text-slate-400 hover:text-red-400 transition-colors"
                          aria-label="Remove channel"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'users' && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-base font-semibold text-slate-100">
                  Telegram Users ({users.length})
                </div>
                <input
                  type="search"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search by Telegram ID or username..."
                  className="px-3 py-1.5 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500 sm:w-72"
                />
              </div>

              {filteredUsers.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">
                  No bot users recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-950/60 text-xs text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-5 py-3 font-medium">Telegram ID</th>
                        <th className="px-5 py-3 font-medium">Username</th>
                        <th className="px-5 py-3 font-medium text-right">Points</th>
                        <th className="px-5 py-3 font-medium text-right">Referrals</th>
                        <th className="px-5 py-3 font-medium">Last Redeem</th>
                        <th className="px-5 py-3 font-medium">Status</th>
                        <th className="px-5 py-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {filteredUsers.map((u) => {
                        const deltaVal = Number(pointAdjustMap[u.telegram_id] || '1');
                        return (
                          <tr key={u.telegram_id} className="hover:bg-slate-800/30">
                            <td className="px-5 py-3 font-mono text-slate-200">{u.telegram_id}</td>
                            <td className="px-5 py-3 text-slate-200">{u.username}</td>
                            <td className="px-5 py-3 font-mono text-right tabular-nums text-emerald-400 font-semibold">
                              {u.points}
                            </td>
                            <td className="px-5 py-3 font-mono text-right tabular-nums text-slate-300">
                              {u.referrals_count}
                            </td>
                            <td className="px-5 py-3 font-mono text-xs text-slate-400 tabular-nums">
                              {formatTimestamp(u.last_redeem)}
                            </td>
                            <td
                              className={`px-5 py-3 text-xs font-medium ${
                                u.is_banned ? 'text-red-400' : 'text-emerald-400'
                              }`}
                            >
                              {u.is_banned ? 'Banned' : 'Active'}
                            </td>
                            <td className="px-5 py-3">
                              <div className="flex items-center justify-end gap-1.5">
                                <input
                                  type="number"
                                  min={1}
                                  value={pointAdjustMap[u.telegram_id] ?? '1'}
                                  onChange={(e) =>
                                    setPointAdjustMap((m) => ({
                                      ...m,
                                      [u.telegram_id]: e.target.value,
                                    }))
                                  }
                                  className="w-14 px-2 py-1 text-xs font-mono bg-slate-950 border border-slate-800 rounded text-slate-100"
                                  aria-label="Points delta"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleAdjustPoints(u, Math.abs(deltaVal || 1))}
                                  className="px-2 py-1 text-xs font-mono bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 rounded"
                                >
                                  +Add
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAdjustPoints(u, -Math.abs(deltaVal || 1))}
                                  className="px-2 py-1 text-xs font-mono bg-slate-800 hover:bg-slate-700 text-slate-300 rounded"
                                >
                                  -Sub
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleBan(u)}
                                  className={`px-2.5 py-1 text-xs font-medium rounded inline-flex items-center gap-1 ${
                                    u.is_banned
                                      ? 'bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30'
                                      : 'bg-red-500/15 text-red-300 hover:bg-red-500/25'
                                  }`}
                                >
                                  {u.is_banned ? (
                                    <>
                                      <ShieldCheck className="w-3.5 h-3.5" />
                                      Unban
                                    </>
                                  ) : (
                                    <>
                                      <Ban className="w-3.5 h-3.5" />
                                      Ban
                                    </>
                                  )}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {section === 'config' && (
            <form
              onSubmit={handleSaveSettings}
              className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5 max-w-2xl"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-100">Redeem & Bot Settings</h2>
                <p className="text-sm text-slate-400">
                  Updates <code className="text-slate-200">/config</code> fields in Firebase RTDB
                  without overwriting channels or VPLink settings.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Redeem Cost (Points)
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={settings.redeem_cost}
                    onChange={(e) =>
                      setSettings({ ...settings, redeem_cost: Number(e.target.value) || 1 })
                    }
                    className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Redeem Cooldown (Minutes)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={Math.round(settings.redeem_cooldown_seconds / 60)}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        redeem_cooldown_seconds: Math.max(0, Number(e.target.value) || 0) * 60,
                      })
                    }
                    className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Website Link for Redeem Code Usage
                </label>
                <input
                  type="url"
                  value={settings.website_link}
                  onChange={(e) => setSettings({ ...settings, website_link: e.target.value })}
                  placeholder="https://yourwebsite.com/redeem"
                  className="w-full px-3.5 py-2 text-sm font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Bot Welcome Message
                </label>
                <textarea
                  rows={4}
                  value={settings.welcome_message}
                  onChange={(e) => setSettings({ ...settings, welcome_message: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg inline-flex items-center gap-2 transition-colors"
              >
                <Check className="w-4 h-4" />
                Save Bot Config
              </button>
            </form>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AdminConsole />
    </ErrorBoundary>
  );
}
