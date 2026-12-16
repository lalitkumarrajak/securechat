# Sanga

Private, end-to-end encrypted messaging with the people you choose: chats, stories, calls, a diary, a calendar and games, made of separate apps that load when you open them. Built to work well on slow, flaky connections.

- **Friends only:** search a username, send a friend request; you can chat once they accept. Block or remove friends any time Tap a friend's photo for their profile card (photo, about, Message / Play / Info).
- **Messages:** text, photos (pick up to 100 at once and review them first: swipe through, remove, add more, a caption on each; they arrive as one album grid; any format the phone takes, including HEIC/HEIF camera photos; swipe through a chat's photos full screen), voice messages (hold the mic), big animated emoji, replies (swipe right), reactions, edit (15 min), forward, copy, pin (up to 3 per chat), select several, delete for me or for everyone (5 min).
- **Chats:** the whole history on the device (older messages load as you scroll up), unread divider, search inside a chat (matches highlighted), drafts, mute (8 h / 1 week / always), archive, sent / delivered / read ticks, typing and "recording audio…".
- **Tabs inside a chat:** keep one subject together, like *🏠 House* or *💰 Expenses* (Chat options → Add a tab; up to 12 per chat, in groups too). Everyone in the chat sees the same tabs; each tab has its own messages and unread count, and they never show in the main chat. Renaming or removing a tab reaches everyone; removing it deletes its messages. Which tab a message belongs to travels inside the encrypted message, so the server can't see it.
- **Presence that's honest:** you show as online only while Sanga is open in front of you; closing the tab switches you to "last seen" immediately.
- **Account security:** Active sessions shows each device (phone model where the browser shares it) and its approximate location and network; a new sign-in alerts your other devices straight away.
- **App lock:** a 4–6 digit PIN (Settings → Privacy, per device), asked whenever Sanga opens or after you've been away; Lock now button in the header. 5 wrong PINs mean a 30 s wait, 10 sign the device out.
- **Privacy screen:** blur names, photos, previews and messages on this device (Settings → Privacy), keeping the newest 0–5 messages readable if you like. Hover or tap one to read it, or the eye button shows everything for 30 s. Optionally the whole app blurs while you're in another app or window. Notifications from the open page then say only "New message".
- **Quick exit:** turn on *Sign out when I close the tab* (Settings → Privacy, per device) and closing the tab ends your sign-in on the server and erases chats saved on that device. Reloading keeps you signed in.
- **Invite links:** share a link anywhere; people sign up from it and send you a friend request. Game links let anyone join a game.
- **Settings:** theme (system / light / dark), 6 accent colours, 5 chat wallpapers, text size, profile photo (choose the part to show: drag and zoom; tap to view it full size), name and about, last-seen and read-receipt privacy, push notifications, sounds, Enter to send, change password, sign out of all devices.
- **Groups:** up to 50 people, end-to-end encrypted (each member's app has its own group key, handed to the others pairwise and replaced when someone leaves or is removed). Everything a chat has, plus @mentions, admins (add/remove people, make admins, edit name/photo/description, only-admins-can-send), invite links, and games (Ludo, UNO) with the group. New members see messages from when they joined.
- **Credit card bills (in the Calendar → Cards):** add a card (a name, optionally the last four digits, never a full number or CVV) with its statement day. On that day you're asked "is your bill ready?": enter the amount, the due date (pre-filled from the card's usual gap) and the minimum due if you like. Reminders then come before the due date (7, 3, 1 days and on the day, your choice per card), at the time you pick, with the amount, plus one if it goes overdue; a bill you haven't entered gets a second nudge two days after the statement. Mark a bill paid to stop them, or send it to Split with one tap (it arrives as your own "Credit card bill" expense, so it counts in My spending). A banner on every Calendar view shows a bill that's due soon, overdue or waiting to be entered. Cards and bills are sealed for your own devices, synced between them, and the reminders reach you even when Sanga is closed.
- **Calendar:** events, birthdays, holidays and reminders that repeat by day, week, month, year, or every lunar month on a tithi. The Hindu calendar is worked out on the device from the sun and moon for your place: tithi (and when it ends), nakshatra, yoga, lunar month (Purnimanta or Amanta, with adhik maas), samvat, sunrise, sunset and moonrise; festivals on their days by the common rules (Diwali at pradosh, Karva Chauth at moonrise, Holika Dahan after Bhadra…); and fasts (every Ekadashi by name with its parana time, Pradosh, Sankashti with moonrise, Purnima, Amavasya, Shivratri). A fast tracker logs how each fast went, with yearly stats and an Ekadashi streak. Reminders reach you even when Sanga is closed: your devices tell the server *when*, with the title sealed so only they can read it.
- **Split:** shared expenses in groups of friends, as a tab of its own, end-to-end encrypted. Make a group (a trip, the flat, the gym, office lunches), add Sanga friends (or just a name for someone who isn't on Sanga), and add expenses with a category (Trip, Flight, Metro, Bus, Cab, Fuel, Food, Groceries, Gym, Rent… 29 ready-made, plus your own per group), the date, who paid, and how to split: equally, by exact amounts, by percentage or by shares. Attach the bill (take a photo or pick a photo or PDF; it is shrunk and sealed on your device and opened on the others' only when they look at it). **Share a receipt to Sanga** (from GPay, PhonePe, Paytm or your bank app: Share → Sanga): tick *Add to Split*, *Send in a chat* or both. Split asks which group it was for and opens the expense with the amount, who you paid and the date filled in from the screenshot, PDF or message, with the receipt attached. Screenshots are read on your phone (Tesseract, served by Sanga, about 7 MB the first time) and never leave it unsealed. Balances, the fewest payments that settle everyone, and recorded payments. **Insights:** spending by day, week or month for today, this week or month, last 30 days, last month, this year, all time or any two dates, with a donut by category, a bar chart over time, a comparison with the previous period, the biggest expenses and who paid; for one group (your share or the whole bill) or for you across all your groups. **Activity:** a history of who added, changed or deleted each expense (and what changed), who joined, left or was removed, who recorded a payment, with an unread count; each expense also says who first added it. The history is sealed like everything else and the app offers no way to edit or delete it (it is a record among the group's members, who all hold the key, not a tamper-proof log). Works offline (changes are sent when you're back), export to CSV. Each group has a random key made on its creator's device and wrapped for each member with the key they share with whoever added them; the server keeps only who is in a group and sealed records. It can't read names, amounts or bills. Someone you remove loses access to the server's copy, but keeps what they already had on their device.
- **Diary and notes:** write about any day, for yourself or about a chat (from its menu). A calendar marks the days you wrote something; filter by chat, search, add a mood. End-to-end encrypted with a key only your own devices have, synced between them, never deleted after the message retention period.
- **Stories:** a photo with a caption or a few words on a colour, for 24 hours. Share with all friends or only the ones you pick, tag friends (they're notified and can add it to their own story). Friends like and comment (only you see the comments); you see who viewed, liked and commented. Add a song: search for one (30-second previews from Apple's iTunes Search, titles and artists shown on the story) or use a file from your phone (its first 20 seconds travel inside the sealed story). It plays when a friend opens the story, loops, and has a mute button. Each story is sealed with its own key, wrapped for each friend it's shared with.
- **Voice and video calls:** with any friend, from the chat header. Ringing on all their devices (the first to answer takes it), mute, camera off, front/back camera, minimise to keep chatting. Sound and video go directly between the phones (WebRTC); the setup is sealed with your conversation key, so the server can't listen in. Calls show in the chat (missed, declined, how long) with a call-back button.
- **Games:** Ludo (Ludo King Classic rules, 2–6 players, 6-arm board for 5–6), UNO (standard 108-card deck, 2–8 players, UNO! calls and catching), Snakes & Ladders (the classic 100-square board, 2–4 players, exact roll to finish, a six rolls again), Connect Four and Tic-Tac-Toe (2 players; a drawn game shares first place). Tap another player to throw a tomato, a rose and more at them (everyone sees it fly). A winner's place and crown show once their last token is home. Invite friends or group-mates, share a link anyone can join, or fill seats with computer players. 30-second turns (the game plays for you when time runs out; 5 missed turns and you're out), emoji, quick phrases, @mentions and chat in the game. The server deals, rolls and checks every move, and each UNO player only ever receives their own cards. Game moves and game chat aren't end-to-end encrypted, and are deleted after the game.
- **Works offline:** messages queue on the device and send when you're back. Installable as an app (PWA), with push notifications when it's closed.

## Run locally

Requires Node.js 22.13 or newer.

```sh
npm install
npm run build      # build every app (apps/*/dist) with Turborepo
npm start          # http://localhost:3000
```

While developing the UI, `npm run dev` runs the server and the shell with hot reload (open the URL Vite prints). The other apps are served from their last build; to work on one, `npm run dev -w @sanga/notes` runs it on its own with hot reload.

**On your phone, same Wi-Fi:** browsers only allow the encryption APIs on `https://` or `localhost`, so use HTTPS:

```sh
npm run cert
TLS_CERT=certs/cert.pem TLS_KEY=certs/key.pem npm start
# open https://<your-computer-ip>:3000 and accept the self-signed certificate warning
```

## Tests

```sh
npm test               # server integration tests (SQLite)
MONGODB_URI=mongodb://localhost:27017 npm test   # …or against MongoDB / Postgres (DATABASE_URL)
npm run test:unit      # client logic (edits, reactions, pins, delete rules, emoji)
npm run typecheck      # every app and package
npm run build && npm run test:e2e   # Playwright: two phones in Chrome doing everything above
```

## Deploy

**Render (free):** create a free MongoDB Atlas cluster (allow access from `0.0.0.0/0`), then in Render choose **New → Blueprint**, pick this repo and paste the Atlas connection string as `MONGODB_URI`. `render.yaml` builds with `npm ci && npm run build`.

**Your own server with Docker:** point a domain at it, then:

```sh
DOMAIN=chat.example.com docker compose up -d --build
```

Caddy gets a free HTTPS certificate automatically.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `MONGODB_URI` | – | Store data in MongoDB (e.g. Atlas) |
| `DATABASE_URL` | – | Store data in Postgres |
| `DATA_DIR` | `./data` | Where the SQLite database lives when neither of the above is set |
| `ALLOW_SIGNUP` | open | Set to `0` to close sign-up |
| `RETENTION_DAYS` | `30` | Encrypted messages are deleted from the server after this (they stay on devices) |
| `ACTIVITY_DAYS` | `90` | How long the admin's Activity page keeps sign-ins, sign-outs and app opens |
| `GAME_LOBBY_MS` | `600000` | How long a game waits for players before it's called off |
| `GEOIP_URL` | `https://ipwho.is/{ip}` | Looks up the approximate location of sign-ins for Active sessions; set empty to turn off |
| `KLIPY_API_KEY` | – | Turns on GIF and sticker search ([KLIPY](https://docs.klipy.com)) |
| `CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_API_TOKEN` | – | A TURN relay for calls ([Cloudflare Realtime TURN](https://developers.cloudflare.com/realtime/turn/), free tier). Without one, most calls connect directly, but some mobile networks block that |
| `TURN_URLS` + `TURN_USERNAME`, `TURN_CREDENTIAL` | – | Or any other TURN service (comma-separated `turn:` URLs) |
| `TURN_URLS` + `TURN_SECRET` | – | Or your own coturn with `use-auth-secret` (short-lived credentials per user) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | – | Keep Drive's files in [Cloudflare R2](https://developers.cloudflare.com/r2/) (free up to 10 GB) instead of the database. Files uploaded before move there by themselves. See *Drive's files in R2* below |
| `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET`, `GDRIVE_REFRESH_TOKEN` | – | Keep Drive's files in a Google Drive instead (used first if both are set). See *Drive's files in Google Drive* below. `GDRIVE_FOLDER` names the folder (default `Sanga Drive`; each person's pieces go in a folder named after them inside it) |
| `DRIVE_MAX_BYTES` | 50 GB with Google Drive, 2 GB with R2, else 200 MB | Drive space per person, as stored (in the database base64 takes a third more) |
| `DRIVE_TOTAL_MAX_BYTES` | 1 TB with Google Drive, 9 GB with R2, else 250 MB | Drive space for everyone together, so it can't fill the storage or the database |

### Drive's files in Google Drive

Sanga's Drive can keep everyone's files (encrypted pieces, with random names) in a folder of one Google account's Drive, using that account's storage. It asks only for the *drive.file* permission, so it can see nothing else in that Drive. Don't delete or move the `Sanga Drive` folder or its files.

1. Open [console.cloud.google.com](https://console.cloud.google.com), create a project (e.g. *Sanga*).
2. **APIs & Services → Library**: find **Google Drive API** and **Enable** it.
3. **Google Auth Platform → Branding** (the OAuth consent screen): app name *Sanga*, your email, audience **External**, then create.
4. **Audience → Publish app**, so it says **In production**. Left in *Testing*, Google ends the sign-in after 7 days and Drive stops working.
5. **Clients → Create client**: type **Desktop app**. Copy the **Client ID** and **Client secret**.
6. On your computer, in this repo: `npm run google-drive-login`. Paste the ID and secret; a browser opens. Sign in with the account whose Drive to use. Google may say it *hasn't verified this app*: it's your own, so choose **Advanced → Go to Sanga**, then **Continue**.
7. The terminal prints `GDRIVE_CLIENT_ID`, `GDRIVE_REFRESH_TOKEN` and a link to the new folder. In Render → your service → **Environment**, add those two and `GDRIVE_CLIENT_SECRET`, and save. The log then says `drive: files kept in Google Drive`, and files uploaded before move there by themselves.

### Sanga Songs (story songs)

Story songs come from one shared library, **Sanga Songs**: the folder `Sanga Drive/Sanga Songs` in the Google Drive above (without Google Drive, the server's `data/songs` folder, or `SONGS_DIR`). Everyone picks from it, hears a song, and chooses a 10–30 second part.

1. Put the songs in a folder on your computer (MP3, M4A, WAV, AAC, OGG or FLAC; up to 40 MB each). Name them `Title - Artist.mp3` to show both.
2. In this repo: `npm run songs-upload -- ~/path/to/that/folder`. It asks for the same `GDRIVE_*` values as above (or reads them from the environment), uploads every song, and skips ones already there, so run it again whenever you add more.
3. They show in the app within 5 minutes.

**Royalty-free songs from Jamendo:** `npm run songs-import-jamendo` brings in tracks for each mood from the Jamendo playlists named for it ("birthday", "party", "romantic", "love", "bollywood", "hindi", …), taken in turns from each playlist (birthday 25, celebration 25, romantic 40, Bollywood 20 by default; change with e.g. `-- romantic=60 birthday=10`). It needs a free Jamendo client id (devportal.jamendo.com → sign up → *Create an application*; it asks, or reads `JAMENDO_CLIENT_ID`) and the same `GDRIVE_*` values. Only tracks their artists allow to be downloaded, under a Creative Commons licence that allows sharing and cutting a part (no *NoDerivatives*), are taken. Most are *NonCommercial*: fine while Sanga is free. The credits the licences ask for are written to `jamendo-credits.csv`; Sanga shows each song's artist. Run it again any time: songs already there are skipped.

Songs dropped into the folder on drive.google.com by hand **don't** show: Sanga only has the `drive.file` permission, so it sees only files it uploaded itself. Only add songs you have the right to share.

### Drive's files in R2

1. In the Cloudflare dashboard open **R2 Object Storage** and turn it on (it asks for a card even for the free plan, which includes 10 GB of storage).
2. **Create bucket**, e.g. `sanga-drive`. Leave it private: Sanga signs every request, and the files are encrypted on the device anyway.
3. **Manage API tokens → Create API token**: permission *Object Read & Write*, applied to that bucket only. Copy the **Access Key ID** and **Secret Access Key** (the secret is shown once).
4. Your **Account ID** is on the R2 overview page.
5. In Render → your service → **Environment**, add `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET`, and save (it redeploys). The log then says `drive: files kept in R2`.

## Adding a game

Games plug into a shared platform: invites and share links, lobby, turns and the turn timer, saving and restoring, in-game chat, and results all come for free.

1. **Rules:** `packages/game-rules/<game>.js` exports a definition (`type`, `name`, `min`, `max`, `turnMs`, `begin`, `act`, `auto`, `pass`, `removed`); see `packages/game-rules/core.js` for the contract and `ludo.js` for an example. The server runs it; the app imports it too (`@sanga/game-rules/<game>.js`).
2. **Register:** add it to `packages/game-rules/index.js`.
3. **Board:** a React component in `apps/shell/src/features/games/<game>/`, listed in `apps/shell/src/features/games/registry.ts`. It gets the game state, an `act()` function and chat bubbles.
| `TRUST_PROXY` | – | Set to `1` behind a reverse proxy so rate limits see real client IPs |
| `TLS_CERT`, `TLS_KEY` | – | Serve HTTPS directly |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | generated | Web Push keys; generated once and stored in the database if not set |
| `PUBLIC_URL` | Render's URL | Contact URL sent to push services |

## How the security works

| Threat | Protection |
|---|---|
| The server (or anyone who hacks it) reading messages | Messages, photos, voice notes, replies, reactions, edits and pins are encrypted in the browser with AES-256-GCM. The server only stores ciphertext. |
| The server learning your password | The browser derives two keys from your password (PBKDF2, 600,000 rounds). Only the *auth key* is sent, and the server hashes it again with scrypt. The other key never leaves your device. |
| Signing in on a new device | Your private key is stored on the server encrypted with the key that never leaves your device. Changing your password re-encrypts it, so old chats stay readable. |
| Strangers messaging you | The server only relays messages, typing and presence between accepted friends where nobody has blocked the other. |
| The server swapping a contact's key | Contacts' keys are pinned on first use. If one changes, sending pauses until you compare security codes. |
| Tampered or replayed messages | Each message is authenticated together with its sender, recipient and message id. Edits and reactions only apply from the right person, to messages in the same chat. |
| Password guessing | Login is rate limited per IP and per username. |
| XSS / clickjacking | Strict Content-Security-Policy (scripts only from this site), messages always rendered as text, frames denied. |
| Push notifications leaking content | Notifications contain only the sender's name, never the message. |

**Not end-to-end encrypted:** profile photos, names and "about", friend lists, and who talks to whom and when (like WhatsApp). **Limits compared with WhatsApp:** one long-term key pair per user instead of the Signal protocol's per-message keys, so a stolen device key (or a guessed password plus a copy of the server database) would expose that user's past messages. Use a strong password. No group chats or calls yet.

## Apps (micro-frontends)

Sanga is a **shell** plus separate apps, each built and deployed on its own with Vite and
[Module Federation](https://module-federation.io):

- **The shell** (`apps/shell`) loads first: sign-in, chats and stories, calls, games, settings,
  notifications. It knows the other apps only from `/apps.json`, which the server builds from every
  `apps/<name>/dist/app.json`.
- **An app** (today: the diary, `apps/notes`) is downloaded **only when it's opened**: the first
  time, the shell fetches `/apps.json` and that app's `remoteEntry.js` and code, nothing else. It is
  also a page of its own (`/apps/notes/`), using the sign-in the device already has.
- **Apps never import the shell or each other.** Everything outside them comes from the SDK
  (`@sanga/sdk`): who's signed in and their keys, server requests, live updates, on-device storage,
  friends and groups, photos, confirmations. The shell provides it; a standalone page uses
  `@sanga/sdk/standalone`.
- **Shared once:** React and the SDK (`vite.shared.ts`). Everything else, including the UI kit
  (`@sanga/ui`), each app bundles itself.
- **Same address for all:** apps are served from `/apps/<name>/` on the same domain, so the
  sign-in, encryption keys and saved data on the device are shared, and one deploy ships them all
  (Turborepo rebuilds only what changed).
- **Failures stay contained:** an app that can't download (offline) or crashes shows "Couldn't
  open … Try again" in its place; the rest keeps working.

### Adding an app

1. Copy `apps/notes`: rename it in `package.json`, `vite.config.ts` (`name`, `base: '/apps/<name>/'`)
   and `public/app.json` (`id`, `name`, `icon`).
2. Its `src/App.tsx` default-exports a component taking `{ onClose, params }` (`AppProps`) and uses
   `sdk()` for everything outside the app.
3. In the shell, give it a page with `<AppFrame id="<name>" name="…" onClose={…} tab />` (see
   `features/calendar/CalendarPage.tsx`), a tab in `features/nav/AppTabs.tsx`, and an `@source` line in
   `apps/shell/src/index.css` (inside Sanga the shell's stylesheet covers every app's classes).
4. Its records can use the sealed per-app store (`/api/items?app=<name>`, add it to `ITEM_APPS` in
   `server/items.js`); anything else goes in `server/<name>.js` (routes, plus live messages through `sendTo`).
5. Work to do when Sanga starts (like the calendar keeping reminders current): expose `./background`
   and name it in `app.json`; the app registers with `store.put('app/bg/<name>', '<name>')`.

## Project layout

```
apps/
  shell/             the main app (React + TypeScript + Tailwind, Vite): chats, stories, calls, games, settings
    src/lib/         local database, sync engine, message rules, sdk.ts (the shell's side of the SDK), apps.ts (loads apps)
    public/sw.js     offline cache and push notifications
  notes/             the diary, a separate app (loaded when opened, or on its own at /apps/notes/)
  calendar/          the calendar and panchang, a separate app (/apps/calendar/)
  split/             shared expenses, bills, balances and spending charts, a separate app (/apps/split/)
packages/
  sdk/               the contract between the shell and the apps
  ui/                theme, buttons, dialogs, menus, formatting helpers
  crypto/            end-to-end encryption (WebCrypto), also used by the server tests
  game-rules/        Ludo, UNO, …: rules the server runs and the boards draw
server/              Node HTTP + WebSocket server
  index.js           startup, routing, sockets
  http.js            serves the shell at / and each app at /apps/<name>/
  auth.js            accounts, sessions, password change
  friends.js         friend requests, blocking (enforced for every message)
  messages.js        relay, receipts, delete for me / everyone
  stories.js, calls.js, notes.js, games.js, groups.js, split.js
  hub.js             connected sockets and activity-based presence
  db.js              storage: MongoDB, Postgres or SQLite behind one interface
vite.shared.ts       build settings every app uses (what's shared, compression)
turbo.json           builds and tests only what changed
test/                server tests (node:test)
e2e/                 Playwright end-to-end tests
```
