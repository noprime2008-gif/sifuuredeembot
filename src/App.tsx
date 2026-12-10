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
  RefreshCw,
  ExternalLink,
  Pencil,
} from 'lucide-react';
import {
  auth,
  ADMIN_EMAIL,
  loginWithEmail,
  loginWithGoogle,
  logoutAdmin,
} from './lib/firebase';
import {
  AdminCodeRecord,
  AdminConfig,
  AdminRedeemHistoryRecord,
  AdminTaskRecord,
  AdminUserRecord,
  AdminVpTokenRecord,
  INITIAL_CONFIG,
  addBulkCodes,
  fetchAllAdminData,
  removeCode,
  removeTask,
  saveConfigDoc,
  saveTaskDoc,
  updateUserDoc,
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
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState(ADMIN_EMAIL);
  const [passwordInput, setPasswordInput] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [section, setSection] = useState<SectionId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [config, setConfig] = useState<AdminConfig>(INITIAL_CONFIG);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [codes, setCodes] = useState<AdminCodeRecord[]>([]);
  const [tasks, setTasks] = useState<AdminTaskRecord[]>([]);
  const [tokens, setTokens] = useState<AdminVpTokenRecord[]>([]);
  const [history, setHistory] = useState<AdminRedeemHistoryRecord[]>([]);

  // Codes form state
  const [bulkCodesText, setBulkCodesText] = useState('');
  const [codeFilter, setCodeFilter] = useState<'all' | 'unused' | 'used'>('all');
  const [codeSearch, setCodeSearch] = useState('');

  // Task form state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskCreatedAt, setEditingTaskCreatedAt] = useState<number | undefined>(undefined);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskLink, setTaskLink] = useState('');
  const [taskButtonText, setTaskButtonText] = useState('Open Task');
  const [taskPoints, setTaskPoints] = useState('2');
  const [taskActive, setTaskActive] = useState(true);

  // Channel form state
  const [newChannelId, setNewChannelId] = useState('');
  const [newChannelLink, setNewChannelLink] = useState('');

  // Users search & point adjust state
  const [userSearch, setUserSearch] = useState('');
  const [pointAdjustMap, setPointAdjustMap] = useState<Record<string, string>>({});

  // Test VPLink token preview
  const [testTokenResult, setTestTokenResult] = useState<{ token: string; verifyUrl: string } | null>(null);

  function showToast(text: string, type: 'ok' | 'err' = 'ok') {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        const email = (currentUser.email || '').toLowerCase();
        if (email !== ADMIN_EMAIL.toLowerCase()) {
          await logoutAdmin();
          setUser(null);
          setAuthError(`Access restricted. Only ${ADMIN_EMAIL} is authorized.`);
        } else {
          setUser(currentUser);
          setAuthError(null);
        }
      } else {
        setUser(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  async function refreshAll() {
    if (!user) return;
    setLoading(true);
    try {
      const data = await fetchAllAdminData();
      setConfig(data.config);
      setUsers(data.users);
      setCodes(data.codes);
      setTasks(data.tasks);
      setTokens(data.tokens);
      setHistory(data.history);
    } catch (err) {
      showToast((err as Error).message || 'Failed to load data', 'err');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (authReady && user) {
      refreshAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user?.uid]);

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (emailInput.trim().toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
      setAuthError(`Only ${ADMIN_EMAIL} can sign in to this admin panel.`);
      return;
    }
    setSigningIn(true);
    try {
      await loginWithEmail(emailInput.trim(), passwordInput);
    } catch (err) {
      setAuthError((err as Error).message || 'Email sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleGoogleLogin() {
    setAuthError(null);
    setSigningIn(true);
    try {
      await loginWithGoogle();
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
      (t) => (t.status === 'completed' || t.status === 'used') && (t.completed_at || t.created_at) >= dayMs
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

  async function handleAddBulkCodes(e: React.FormEvent) {
    e.preventDefault();
    const lines = bulkCodesText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) {
      showToast('Paste at least one redeem code first.', 'err');
      return;
    }
    try {
      const created = await addBulkCodes(lines);
      setCodes((prev) => [...created, ...prev]);
      setBulkCodesText('');
      showToast(`Added ${created.length} codes to stock.`);
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleDeleteCode(codeId: string) {
    try {
      await removeCode(codeId);
      setCodes((prev) => prev.filter((c) => c.id !== codeId));
      showToast('Code deleted.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleSaveTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskTitle.trim() || !taskLink.trim()) {
      showToast('Task title and link are required.', 'err');
      return;
    }
    try {
      const saved = await saveTaskDoc(
        {
          title: taskTitle.trim(),
          link: taskLink.trim(),
          button_text: taskButtonText.trim() || 'Open Task',
          points: Math.max(0, Number(taskPoints) || 1),
          is_active: taskActive,
        },
        editingTaskId || undefined,
        editingTaskCreatedAt
      );
      setTasks((prev) => {
        const exists = prev.some((t) => t.id === saved.id);
        return exists ? prev.map((t) => (t.id === saved.id ? saved : t)) : [saved, ...prev];
      });
      setEditingTaskId(null);
      setEditingTaskCreatedAt(undefined);
      setTaskTitle('');
      setTaskLink('');
      setTaskButtonText('Open Task');
      setTaskPoints('2');
      setTaskActive(true);
      showToast('Task saved.');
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
    try {
      const updated = await saveTaskDoc(
        {
          title: t.title,
          link: t.link,
          button_text: t.button_text,
          points: t.points,
          is_active: !t.is_active,
        },
        t.id,
        t.created_at
      );
      setTasks((prev) => prev.map((item) => (item.id === t.id ? updated : item)));
      showToast(`Task ${updated.is_active ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleDeleteTask(taskId: string) {
    try {
      await removeTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      showToast('Task deleted.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleSaveConfig(e?: React.FormEvent) {
    if (e) e.preventDefault();
    try {
      const saved = await saveConfigDoc(config);
      setConfig(saved);
      showToast('Configuration saved.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleAddChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!newChannelId.trim() || !newChannelLink.trim()) {
      showToast('Channel ID and Invite Link are required.', 'err');
      return;
    }
    const nextChannels = [
      ...config.channels,
      { id: newChannelId.trim(), link: newChannelLink.trim() },
    ];
    try {
      const saved = await saveConfigDoc({ ...config, channels: nextChannels });
      setConfig(saved);
      setNewChannelId('');
      setNewChannelLink('');
      showToast('Channel added.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleRemoveChannel(index: number) {
    const nextChannels = config.channels.filter((_, i) => i !== index);
    try {
      const saved = await saveConfigDoc({ ...config, channels: nextChannels });
      setConfig(saved);
      showToast('Channel removed.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleToggleBan(targetUser: AdminUserRecord) {
    try {
      const updated = await updateUserDoc({
        ...targetUser,
        is_banned: !targetUser.is_banned,
      });
      setUsers((prev) => prev.map((u) => (u.telegram_id === updated.telegram_id ? updated : u)));
      showToast(updated.is_banned ? 'User banned.' : 'User unbanned.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  async function handleAdjustPoints(targetUser: AdminUserRecord, delta: number) {
    const nextPoints = Math.max(0, (targetUser.points || 0) + delta);
    try {
      const updated = await updateUserDoc({ ...targetUser, points: nextPoints });
      setUsers((prev) => prev.map((u) => (u.telegram_id === updated.telegram_id ? updated : u)));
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
      showToast('Generated single-use VPLink test token.');
    } catch (err) {
      showToast((err as Error).message, 'err');
    }
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
        <div className="text-sm text-slate-400">Loading authentication...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-xl p-8 space-y-6">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-100">
              VaultDrop Admin
            </h1>
            <p className="text-sm text-slate-400">
              Sign in with the authorized administrator account ({ADMIN_EMAIL}).
            </p>
          </div>

          {authError && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-300">
              {authError}
            </div>
          )}

          <form onSubmit={handleEmailLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">
                Admin Email
              </label>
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
              <label className="block text-xs font-medium text-slate-300">
                Password
              </label>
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
      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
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
              onClick={logoutAdmin}
              className="py-2 px-3 text-xs font-medium bg-slate-800 hover:bg-red-500/20 hover:text-red-300 text-slate-300 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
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
              <span className="font-semibold text-slate-100 truncate">
                {activeNav?.label}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={refreshAll}
            disabled={loading}
            className="px-3.5 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Data
          </button>
        </header>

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
          {/* DASHBOARD */}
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

              {/* Anti-Bypass Verification Diagnostic */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-slate-100">
                      VPLink Anti-Bypass Verification Endpoint
                    </h2>
                    <p className="text-sm text-slate-400">
                      Generates a single-use token bound to a Telegram ID and tests the Express{' '}
                      <code className="text-slate-200">/verify.html</code> verification flow.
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

              {/* Quick Summary Table of Recent Redemptions */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-100">
                    Recent Code Redemptions
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('codes')}
                    className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                  >
                    Manage Inventory
                  </button>
                </div>

                {codes.filter((c) => c.status === 'used').length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <p className="text-sm text-slate-400">No codes have been redeemed yet.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-950/60 text-xs text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="px-6 py-3 font-medium">Code</th>
                          <th className="px-6 py-3 font-medium">Used By</th>
                          <th className="px-6 py-3 font-medium text-right">Redeemed At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {codes
                          .filter((c) => c.status === 'used')
                          .slice(0, 8)
                          .map((c) => (
                            <tr key={c.id} className="hover:bg-slate-800/30">
                              <td className="px-6 py-3 font-mono text-slate-200">{c.code}</td>
                              <td className="px-6 py-3 font-mono text-slate-400">
                                {c.used_by || '-'}
                              </td>
                              <td className="px-6 py-3 font-mono text-slate-400 text-right tabular-nums">
                                {formatTimestamp(c.used_at)}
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

          {/* MANAGE CODES */}
          {section === 'codes' && (
            <div className="space-y-6">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      Add Bulk Redeem Codes
                    </h2>
                    <p className="text-sm text-slate-400">
                      Paste one code per line. Each code is stored as unused stock.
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
                    placeholder={'GIFT-2026-ALPHA\nGIFT-2026-BRAVO\nGIFT-2026-CHARLIE'}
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

          {/* ONE-TIME TASKS */}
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
                    No one-time tasks created yet. Add one above.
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

          {/* VPLINK SETTINGS */}
          {section === 'vplink' && (
            <form
              onSubmit={handleSaveConfig}
              className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5 max-w-2xl"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-100">VPLink Configuration</h2>
                <p className="text-sm text-slate-400">
                  Every click generates a unique single-use token routed through{' '}
                  <code className="text-slate-200">/verify.html?token=...</code> with 15s minimum
                  dwell time and max 3 completions/IP/day.
                </p>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    VPLink API Key
                  </label>
                  <input
                    type="password"
                    value={config.vplink_api_key}
                    onChange={(e) => setConfig({ ...config, vplink_api_key: e.target.value })}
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
                    value={config.vplink_base_url}
                    onChange={(e) => setConfig({ ...config, vplink_base_url: e.target.value })}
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
                      value={config.vplink_points}
                      onChange={(e) =>
                        setConfig({ ...config, vplink_points: Number(e.target.value) || 0 })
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
                      value={Math.round(config.vplink_cooldown_seconds / 3600)}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          vplink_cooldown_seconds: Math.max(0, Number(e.target.value) || 0) * 3600,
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

          {/* FORCE JOIN CHANNELS */}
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
                    Bot must be an Administrator in each channel to check membership via
                    getChatMember.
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
                    Required Channels ({config.channels.length})
                  </h3>
                </div>
                {config.channels.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-400">
                    No force-join channels configured. Users will verify immediately.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {config.channels.map((ch, idx) => (
                      <div
                        key={`${ch.id}-${idx}`}
                        className="p-5 flex items-center justify-between gap-4"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="font-mono text-sm text-slate-100">{ch.id}</div>
                          <div className="text-xs text-slate-400 truncate">{ch.link}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveChannel(idx)}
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

          {/* MANAGE USERS */}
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
                  No bot users recorded yet. Users appear here after running /start in Telegram.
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

          {/* BOT CONFIG */}
          {section === 'config' && (
            <form
              onSubmit={handleSaveConfig}
              className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5 max-w-2xl"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-100">
                  Redeem & Bot Settings
                </h2>
                <p className="text-sm text-slate-400">
                  Configure redemption costs, cooldown windows, destination website URL, and
                  welcome copy.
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
                    value={config.redeem_cost}
                    onChange={(e) =>
                      setConfig({ ...config, redeem_cost: Number(e.target.value) || 1 })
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
                    value={Math.round(config.redeem_cooldown_seconds / 60)}
                    onChange={(e) =>
                      setConfig({
                        ...config,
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
                  value={config.website_link}
                  onChange={(e) => setConfig({ ...config, website_link: e.target.value })}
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
                  value={config.welcome_message}
                  onChange={(e) => setConfig({ ...config, welcome_message: e.target.value })}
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
