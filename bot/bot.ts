import crypto from 'node:crypto';
import { Telegraf, Markup, Context } from 'telegraf';
import { dbStore, BotUser, ChannelConfig } from '../server/db.js';

const MIN_VPLINK_SECONDS = 15;

function getDisplayUsername(ctx: Context): string {
  const from = ctx.from;
  if (!from) return 'unknown';
  if (from.username) return `@${from.username}`;
  return [from.first_name, from.last_name].filter(Boolean).join(' ') || `user_${from.id}`;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

async function ensureUserRecord(
  ctx: Context,
  referralId?: string
): Promise<{ user: BotUser; isNew: boolean }> {
  const userId = String(ctx.from!.id);
  const username = getDisplayUsername(ctx);
  let user = await dbStore.getUser(userId);
  if (user) {
    if (user.username !== username) {
      user = (await dbStore.updateUser(userId, { username })) || user;
    }
    return { user, isNew: false };
  }

  let validReferrer: string | null = null;
  if (referralId && referralId !== userId && /^\d+$/.test(referralId)) {
    const refUser = await dbStore.getUser(referralId);
    if (refUser) {
      validReferrer = referralId;
    }
  }

  const newUser: BotUser = {
    telegram_id: userId,
    username,
    points: 0,
    referrals_count: 0,
    referred_by: validReferrer,
    has_verified: false,
    completed_tasks: [],
    last_redeem: 0,
    last_vplink: 0,
    is_banned: false,
    joined_at: Date.now(),
  };
  await dbStore.upsertUser(newUser);
  return { user: newUser, isNew: true };
}

function buildMainMenuKeyboard(vplinkPoints: number) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('💰 Points', 'menu_points'),
      Markup.button.callback(`🔗 VPLink Task (${vplinkPoints} Points)`, 'start_vplink'),
    ],
    [
      Markup.button.callback('📋 Tasks', 'menu_tasks'),
      Markup.button.callback('🎁 Redeem Code', 'menu_redeem'),
    ],
    [
      Markup.button.callback('👥 Refer & Earn', 'menu_refer'),
      Markup.button.callback('❓ Help', 'menu_help'),
    ],
  ]);
}

function buildForceJoinKeyboard(channels: ChannelConfig[]) {
  const rows: (ReturnType<typeof Markup.button.url> | ReturnType<typeof Markup.button.callback>)[][] =
    channels.map((ch, idx) => [
      Markup.button.url(`📢 Join Channel ${idx + 1}`, ch.invite_link),
    ]);
  rows.push([Markup.button.callback('✅ Verify', 'verify_join')]);
  return Markup.inlineKeyboard(rows);
}

async function checkAllChannelsJoined(ctx: Context, channels: ChannelConfig[]): Promise<boolean> {
  if (!channels.length) return true;
  const userId = ctx.from!.id;
  for (const ch of channels) {
    try {
      const member = await ctx.telegram.getChatMember(ch.id, userId);
      const validStatuses = ['creator', 'administrator', 'member', 'restricted'];
      if (!validStatuses.includes(member.status)) {
        return false;
      }
      if (member.status === 'restricted' && 'is_member' in member && member.is_member === false) {
        return false;
      }
    } catch (err) {
      console.warn(`[Bot] getChatMember failed for channel ${ch.id}:`, (err as Error).message);
      return false;
    }
  }
  return true;
}

async function generateShortVpLink(
  destinationUrl: string,
  apiKey: string,
  baseUrl: string,
  token: string
): Promise<string> {
  const cleanBase = (baseUrl || 'https://vplink.in/api').trim();
  if (apiKey) {
    try {
      const endpoint = `${cleanBase}${cleanBase.includes('?') ? '&' : '?'}api=${encodeURIComponent(apiKey)}&url=${encodeURIComponent(destinationUrl)}`;
      const res = await fetch(endpoint, { method: 'GET', signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const data = (await res.json()) as Record<string, string>;
        const shortened = data.shortenedUrl || data.shorturl || data.url || data.link;
        if (shortened && /^https?:\/\//i.test(shortened)) {
          return shortened;
        }
      }
    } catch (err) {
      console.warn('[VPLink] API request failed, using fallback URL:', (err as Error).message);
    }
  }
  if (cleanBase.startsWith('http') && !cleanBase.endsWith('/api')) {
    return `${cleanBase}${cleanBase.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  }
  return destinationUrl;
}

export function createTelegramBot(botToken: string, appBaseUrl: string): Telegraf {
  const bot = new Telegraf(botToken);

  bot.catch((err, ctx) => {
    console.error('[Bot] Unhandled error for update', ctx.updateType, err);
    try {
      if (ctx.chat) {
        ctx.reply('⚠️ Something went wrong. Please try again in a moment.').catch(() => {});
      }
    } catch {
      // swallow secondary errors
    }
  });

  async function requireActiveVerifiedUser(ctx: Context): Promise<BotUser | null> {
    if (!ctx.from) return null;
    const { user } = await ensureUserRecord(ctx);
    if (user.is_banned) {
      await ctx.reply('🚫 Your account is banned due to suspicious activity.');
      return null;
    }
    const channels = await dbStore.getChannels();
    if (!user.has_verified) {
      if (channels.length === 0) {
        await ctx.reply('⚠️ No channels configured.');
        return null;
      }
      await ctx.reply(
        '🔒 Please join our channels first and click ✅ Verify to unlock the bot!',
        buildForceJoinKeyboard(channels)
      );
      return null;
    }
    return user;
  }

  // /start and /start <referral_id> — always reads /config/channels live from Firebase RTDB
  bot.start(async (ctx) => {
    const startPayload = 'startPayload' in ctx ? String(ctx.startPayload || '').trim() : '';
    const { user } = await ensureUserRecord(ctx, startPayload);

    if (user.is_banned) {
      await ctx.reply('🚫 Your account is banned.');
      return;
    }

    const [channels, cfg] = await Promise.all([dbStore.getChannels(), dbStore.getConfig()]);

    if (channels.length === 0) {
      await ctx.reply(
        `⚠️ No channels configured.${user.has_verified ? `\n\n💰 Your Balance: ${user.points} Points` : ''}`,
        user.has_verified ? buildMainMenuKeyboard(cfg.vplink.points) : undefined
      );
      return;
    }

    if (!user.has_verified) {
      await ctx.reply(
        `👋 Welcome ${ctx.from.first_name || 'friend'}!\n\nTo get started and claim your +1 Welcome Point, please join all channels below and tap ✅ Verify.`,
        buildForceJoinKeyboard(channels)
      );
      return;
    }

    await ctx.reply(
      `👋 ${cfg.welcome_message}\n\n💰 Your Balance: ${user.points} Points`,
      buildMainMenuKeyboard(cfg.vplink.points)
    );
  });

  // Force join verification button — always reads /config/channels live
  bot.action('verify_join', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const { user } = await ensureUserRecord(ctx);
    if (user.is_banned) {
      await ctx.reply('🚫 Your account is banned.');
      return;
    }

    const [channels, cfg] = await Promise.all([dbStore.getChannels(), dbStore.getConfig()]);
    if (channels.length === 0) {
      await ctx.reply('⚠️ No channels configured.');
      return;
    }

    const joined = await checkAllChannelsJoined(ctx, channels);
    if (!joined) {
      await ctx.reply(
        "❌ You haven't joined all channels. Please join every channel above and tap ✅ Verify again.",
        buildForceJoinKeyboard(channels)
      );
      return;
    }

    let points = user.points;
    if (!user.has_verified) {
      points += 1;
      await dbStore.updateUser(user.telegram_id, {
        has_verified: true,
        points,
      });

      if (user.referred_by && user.referred_by !== user.telegram_id) {
        const referrer = await dbStore.getUser(user.referred_by);
        if (referrer && !referrer.is_banned) {
          await dbStore.updateUser(referrer.telegram_id, {
            points: referrer.points + 1,
            referrals_count: referrer.referrals_count + 1,
          });
          await ctx.telegram
            .sendMessage(
              referrer.telegram_id,
              `🎉 New verified referral (${user.username})! You earned +1 Point.`
            )
            .catch(() => {});
        }
      }

      await ctx.reply(
        `✅ Verification complete! You received +1 Welcome Point.\n\n💰 Balance: ${points} Points`,
        buildMainMenuKeyboard(cfg.vplink.points)
      );
      return;
    }

    await ctx.reply(
      `✅ You are already verified!\n\n💰 Balance: ${points} Points`,
      buildMainMenuKeyboard(cfg.vplink.points)
    );
  });

  async function sendPointsSummary(ctx: Context, user: BotUser) {
    const cfg = await dbStore.getConfig();
    const now = Date.now();
    const cooldownMs = cfg.redeem_cooldown_seconds * 1000;
    const elapsed = now - (user.last_redeem || 0);
    const nextRedeemText =
      elapsed >= cooldownMs || !user.last_redeem
        ? '✅ Ready now'
        : `⏳ ${formatDuration(cooldownMs - elapsed)}`;

    await ctx.reply(
      `📊 *Your Account Summary*\n\n` +
        `💰 Current Points: *${user.points}*\n` +
        `👥 Total Referrals: *${user.referrals_count}*\n` +
        `✅ Total Tasks Done: *${user.completed_tasks.length}*\n` +
        `⏳ Next Redeem In: *${nextRedeemText}*`,
      {
        parse_mode: 'Markdown',
        ...buildMainMenuKeyboard(cfg.vplink.points),
      }
    );
  }

  bot.command('points', async (ctx) => {
    const user = await requireActiveVerifiedUser(ctx);
    if (user) await sendPointsSummary(ctx, user);
  });

  bot.action('menu_points', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = await requireActiveVerifiedUser(ctx);
    if (user) await sendPointsSummary(ctx, user);
  });

  async function sendReferInfo(ctx: Context, user: BotUser) {
    const botUsername = ctx.botInfo?.username || 'YourBot';
    const referLink = `https://t.me/${botUsername}?start=${user.telegram_id}`;
    await ctx.reply(
      `👥 *Invite Friends & Earn Points!*\n\n` +
        `Earn *+1 Point* for every friend who joins using your link and completes channel verification.\n\n` +
        `🔗 Your Referral Link:\n${referLink}\n\n` +
        `Total Referrals: *${user.referrals_count}*`,
      {
        parse_mode: 'Markdown',
        ...Markup.inlineKeyboard([[Markup.button.callback('⬅️ Back to Menu', 'menu_home')]]),
      }
    );
  }

  bot.command('refer', async (ctx) => {
    const user = await requireActiveVerifiedUser(ctx);
    if (user) await sendReferInfo(ctx, user);
  });

  bot.action('menu_refer', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = await requireActiveVerifiedUser(ctx);
    if (user) await sendReferInfo(ctx, user);
  });

  async function sendTasksList(ctx: Context, user: BotUser) {
    const [vpCfg, allTasks] = await Promise.all([
      dbStore.getVpLinkConfig(),
      dbStore.listTasks(),
    ]);
    const tasks = allTasks.filter((t) => t.is_active);
    const buttons: (ReturnType<typeof Markup.button.callback> | ReturnType<typeof Markup.button.url>)[][] =
      [[Markup.button.callback(`🔗 VPLink Task (${vpCfg.points} Points)`, 'start_vplink')]];

    let text = `📋 *Available Tasks*\n\nComplete tasks below to earn points:\n\n`;
    text += `🔥 *Main Task:* VPLink Ad (+${vpCfg.points} Points)\n`;

    for (const task of tasks) {
      const done = user.completed_tasks.includes(task.id);
      text += `${done ? '✅' : '🎯'} *${task.title}* — +${task.points} Points ${done ? '(Done)' : ''}\n`;
      if (done) {
        buttons.push([Markup.button.callback(`✅ Done: ${task.title}`, `task_done:${task.id}`)]);
      } else {
        buttons.push([
          Markup.button.url(task.button_text || 'Open Task', task.link),
          Markup.button.callback('✅ I Completed', `complete_task:${task.id}`),
        ]);
      }
    }

    buttons.push([Markup.button.callback('⬅️ Back to Menu', 'menu_home')]);

    await ctx.reply(text, {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard(buttons),
    });
  }

  bot.command('tasks', async (ctx) => {
    const user = await requireActiveVerifiedUser(ctx);
    if (user) await sendTasksList(ctx, user);
  });

  bot.action('menu_tasks', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = await requireActiveVerifiedUser(ctx);
    if (user) await sendTasksList(ctx, user);
  });

  bot.action(/^task_done:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery('✅ You already completed this task!', { show_alert: true }).catch(() => {});
  });

  bot.action(/^complete_task:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = await requireActiveVerifiedUser(ctx);
    if (!user) return;

    const taskId = ctx.match[1];
    if (user.completed_tasks.includes(taskId)) {
      await ctx.reply('✅ You have already claimed points for this task.');
      return;
    }

    const task = await dbStore.getTask(taskId);
    if (!task || !task.is_active) {
      await ctx.reply('❌ This task is no longer available.');
      return;
    }

    const updatedTasks = [...user.completed_tasks, taskId];
    const nextPoints = user.points + task.points;
    await dbStore.updateUser(user.telegram_id, {
      completed_tasks: updatedTasks,
      points: nextPoints,
    });

    await ctx.reply(
      `✅ *${task.title}* verified!\n\n🎉 You earned *+${task.points} Points*.\n💰 New Balance: *${nextPoints} Points*`,
      {
        parse_mode: 'Markdown',
        ...Markup.inlineKeyboard([[Markup.button.callback('📋 More Tasks', 'menu_tasks')]]),
      }
    );
  });

  // VPLink Anti-Bypass Flow: reads /config/vplink live
  bot.action('start_vplink', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = await requireActiveVerifiedUser(ctx);
    if (!user) return;

    const vpCfg = await dbStore.getVpLinkConfig();
    const now = Date.now();
    const cooldownMs = vpCfg.cooldown_seconds * 1000;
    if (user.last_vplink && now - user.last_vplink < cooldownMs) {
      const waitText = formatDuration(cooldownMs - (now - user.last_vplink));
      await ctx.reply(`⏳ VPLink cooldown active! You can complete another VPLink task in ${waitText}.`);
      return;
    }

    const rand8 = crypto.randomBytes(4).toString('hex');
    const token = `${user.telegram_id}_${rand8}_${now}`;

    await dbStore.createVpLinkToken({
      token,
      user_id: user.telegram_id,
      created_at: now,
      completed_at: null,
      status: 'pending',
      ip: null,
    });

    const destination = `${appBaseUrl.replace(/\/+$/, '')}/verify.html?token=${encodeURIComponent(token)}`;
    const vpUrl = await generateShortVpLink(destination, vpCfg.api_key, vpCfg.base_url, token);

    await ctx.reply(
      `🔗 *VPLink Task (+${vpCfg.points} Points)*\n\n` +
        `1️⃣ Tap *Open VPLink Ad* below and complete the ad steps.\n` +
        `2️⃣ Wait until you see the *Success!* page.\n` +
        `3️⃣ Come back here and tap *✅ Verify VPLink*.`,
      {
        parse_mode: 'Markdown',
        ...Markup.inlineKeyboard([
          [Markup.button.url('🔗 Open VPLink Ad', vpUrl)],
          [Markup.button.callback('✅ Verify VPLink', 'verify_vplink')],
        ]),
      }
    );
  });

  // VPLink Anti-Bypass Verification
  bot.action('verify_vplink', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = await requireActiveVerifiedUser(ctx);
    if (!user) return;

    const vpCfg = await dbStore.getVpLinkConfig();
    const now = Date.now();
    const cooldownMs = vpCfg.cooldown_seconds * 1000;
    if (user.last_vplink && now - user.last_vplink < cooldownMs) {
      const waitText = formatDuration(cooldownMs - (now - user.last_vplink));
      await ctx.reply(`⏳ VPLink cooldown active! Try again in ${waitText}.`);
      return;
    }

    const latestToken = await dbStore.getLatestVpLinkTokenForUser(user.telegram_id);
    if (!latestToken) {
      await ctx.reply('❌ No VPLink session found. Tap 🔗 VPLink Task to start.');
      return;
    }

    if (latestToken.status === 'used') {
      await ctx.reply('⚠️ Already claimed! Please start a new VPLink task.');
      return;
    }

    if (latestToken.status !== 'completed') {
      await ctx.reply('❌ Ad not completed! Please complete the full Ad first.');
      return;
    }

    if (now - latestToken.created_at < MIN_VPLINK_SECONDS * 1000) {
      await ctx.reply('❌ Too fast! Fake detected. Please complete the ad genuinely.');
      return;
    }

    await dbStore.updateVpLinkToken(latestToken.token, { status: 'used' });
    const nextPoints = user.points + vpCfg.points;
    await dbStore.updateUser(user.telegram_id, {
      points: nextPoints,
      last_vplink: now,
    });

    await ctx.reply(
      `🎉 VPLink Verified! You earned *+${vpCfg.points} Points*!\n💰 New Balance: *${nextPoints} Points*`,
      {
        parse_mode: 'Markdown',
        ...buildMainMenuKeyboard(vpCfg.points),
      }
    );
  });

  // Redeem system
  async function handleRedeem(ctx: Context, user: BotUser) {
    const cfg = await dbStore.getConfig();
    const cost = cfg.redeem_cost || 4;
    if (user.points < cost) {
      await ctx.reply(
        `❌ You need ${cost} points. You have ${user.points} points. Do tasks to earn more!`,
        buildMainMenuKeyboard(cfg.vplink.points)
      );
      return;
    }

    const now = Date.now();
    const cooldownMs = cfg.redeem_cooldown_seconds * 1000;
    if (user.last_redeem && now - user.last_redeem < cooldownMs) {
      const minsLeft = Math.ceil((cooldownMs - (now - user.last_redeem)) / 60000);
      await ctx.reply(`⏳ You can redeem again in ${minsLeft} minutes.`);
      return;
    }

    const claimed = await dbStore.claimNextUnusedCode(user.telegram_id, cost);
    if (!claimed) {
      await ctx.reply('❌ Stock Out! Please try later.');
      return;
    }

    const nextPoints = user.points - cost;
    await dbStore.updateUser(user.telegram_id, {
      points: nextPoints,
      last_redeem: now,
    });

    const siteText = cfg.website_link
      ? `\n\n🌐 Use it on our website: ${cfg.website_link}`
      : '';
    await ctx.reply(
      `🎉 Your Code: \`${claimed.code}\`${siteText}\n\n💰 Remaining Points: ${nextPoints}`,
      { parse_mode: 'Markdown' }
    );
  }

  bot.command('redeem', async (ctx) => {
    const user = await requireActiveVerifiedUser(ctx);
    if (user) await handleRedeem(ctx, user);
  });

  bot.action('menu_redeem', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = await requireActiveVerifiedUser(ctx);
    if (user) await handleRedeem(ctx, user);
  });

  async function sendHelpMessage(ctx: Context) {
    const cfg = await dbStore.getConfig();
    await ctx.reply(
      `❓ *How VaultDrop Works*\n\n` +
        `1️⃣ Join our required channels and verify (+1 Point)\n` +
        `2️⃣ Invite friends with /refer (+1 Point per verified friend)\n` +
        `3️⃣ Complete VPLink & one-time tasks in /tasks\n` +
        `4️⃣ Redeem codes with /redeem (Cost: ${cfg.redeem_cost} Points)\n\n` +
        `Commands: /start /points /tasks /refer /redeem /help`,
      {
        parse_mode: 'Markdown',
        ...buildMainMenuKeyboard(cfg.vplink.points),
      }
    );
  }

  bot.command('help', async (ctx) => {
    await sendHelpMessage(ctx);
  });

  bot.action('menu_help', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await sendHelpMessage(ctx);
  });

  bot.action('menu_home', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = await requireActiveVerifiedUser(ctx);
    if (!user) return;
    const cfg = await dbStore.getConfig();
    await ctx.reply(`🏠 *Main Menu*\n💰 Current Balance: *${user.points} Points*`, {
      parse_mode: 'Markdown',
      ...buildMainMenuKeyboard(cfg.vplink.points),
    });
  });

  return bot;
}
