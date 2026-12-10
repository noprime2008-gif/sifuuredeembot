# VaultDrop — Telegram Redeem Code Bot + Admin Panel + Anti-Bypass VPLink System

Complete Node.js + Telegraf.js + Express.js + Firebase application with Force-Join channel verification, referral tracking, one-time tasks, single-use anti-bypass VPLink verification, and a dark-theme Admin Web Panel (`admin/index.html`).

---

## Project Structure

- `server.ts` — Express server serving `/verify.html`, `/api/verify-token` (with IP daily rate limiting), `/admin/index.html`, and the React Admin Console (`/`).
- `bot/bot.ts` & `bot/index.ts` — Telegraf.js Telegram Bot (`/start`, `/points`, `/refer`, `/tasks`, `/redeem`, `/help`).
- `verify.html` — Single-use VPLink verification landing page.
- `admin/index.html` — Standalone deployable Admin Web Panel (ready for Netlify).
- `src/` — Full React + Tailwind Admin Console.
- `database.rules.json` & `firestore.rules` — Hardened Firebase security rules restricted to `ADMIN_EMAIL`.

---

## 1. Create a Telegram Bot via BotFather

1. Open Telegram and message **@BotFather**.
2. Send `/newbot` and follow the prompts to set a display name and username (ending in `bot`).
3. Copy the **HTTP API Token** (`BOT_TOKEN`).
4. Add your bot as an **Administrator** in both of your Force-Join channels so `getChatMember` can verify user membership.

---

## 2. Get Your VPLink API Key

1. Register or sign in at **https://vplink.in**.
2. Open **Tools -> Developers API** in the VPLink dashboard.
3. Copy your **API Token** (`VPLINK_API_KEY`).
4. Paste it in `.env` or save it directly inside the Admin Panel under **VPLink Settings**.

---

## 3. Configure Firebase (Auth + Realtime Database)

1. Open the [Firebase Console](https://console.firebase.google.com/) and select your project.
2. Under **Authentication -> Sign-in method**, enable **Email/Password** (and/or Google) and create your admin user matching `ADMIN_EMAIL`.
3. Under **Build -> Realtime Database**, click **Create Database**, copy the Database URL (`https://...-default-rtdb.firebaseio.com`), and deploy `database.rules.json` under the **Rules** tab.
4. Under **Project Settings -> Service accounts**, click **Generate new private key** to obtain the JSON for `FIREBASE_SERVICE_ACCOUNT` when hosting on Render or Railway.

---

## 4. Deploy Bot + Verify Server on Render / Railway

1. Push this repository to your Render or Railway service.
2. Set the **Build Command** to:
   ```bash
   npm install && npm run build
   ```
3. Set the **Start Command** to:
   ```bash
   npm start
   ```
4. Add Environment Variables:
   - `BOT_TOKEN` — From @BotFather
   - `FIREBASE_DATABASE_URL` — Your RTDB URL
   - `FIREBASE_SERVICE_ACCOUNT` — Minified JSON of your Firebase service account
   - `ADMIN_EMAIL` — Your admin login email
   - `VPLINK_API_KEY` — Your VPLink API key
   - `APP_URL` — Your Render/Railway public URL (e.g. `https://vaultdrop.onrender.com`) so VPLink redirects to `https://vaultdrop.onrender.com/verify.html?token=...`

---

## 5. Deploy Standalone Admin Panel (`admin/index.html`) on Netlify

1. Open [Netlify](https://app.netlify.com/) and choose **Add new site -> Deploy manually** (or connect your repo with publish directory `admin/`).
2. Drag and drop the `admin/` folder (containing `admin/index.html`) onto Netlify.
3. On the login screen, open **Custom Firebase RTDB Config** (or host `/firebase-applet-config.json` alongside it), paste your Firebase Web Config JSON (including `databaseURL`), and click **Save Config & Reload**.
4. Sign in with your Firebase `ADMIN_EMAIL` account.
