<div align="center">

### ⚡ SYSTEM TERMINAL & LIVE LOGS ⚡

<table>
<tr>
<td bgcolor="#050801" width="100%">

<pre>
<font color="#00FF66"><b>
   ██████╗ ██╗██╗     ███████╗███╗   ██╗████████╗    ██████╗ ██████╗ ████████╗
   ██╔════╝██║██║     ██╔════╝████╗  ██║╚══██╔══╝    ██╔══██╗██╔══██╗╚══██╔══╝
   ███████╗██║██║     █████╗  ██╔██╗ ██║   ██║       ██████╔╝██║  ██║   ██║   
   ╚════██║██║██║     ██╔══╝  ██║╚██╗██║   ██║       ██╔══██╗██║  ██║   ██║   
   ███████║██║███████╗███████╗██║ ╚████║   ██║       ██████╔╝██████╔╝   ██║   
   ╚══════╝╚═╝╚══════╝╚══════╝╚═╝  ╚═══╝   ╚═╝       ╚═════╝ ╚═════╝    ╚═╝   
</b></font>
<font color="#00FF66">===================================================================================</font>
<font color="#00FF66"><b>[SYSTEM STATUS]</b></font> <font color="#00FF00">● ONLINE (v2.0.2)</font>  |  <font color="#00FF66"><b>[PROCESS]</b></font> <font color="#00FF00">pm2: silent-status</font>
<font color="#00FF66"><b>[ENGINE]</b></font>        <font color="#00FF00">Baileys v7 Android Companion</font>  |  <font color="#00FF66"><b>[ARCH]</b></font> <font color="#00FF00">Ubuntu 22.04/24.04 (x86_64)</font>
<font color="#00FF66"><b>[AUTHOR/SUDO]</b></font>   <font color="#00FF00">root@josva-vps:~#</font>
<font color="#00FF66">===================================================================================</font>

<font color="#008000">14:02:01 [SYS_INIT] Applying CB:status patch & loading Baileys protocol engine (v2.0.2)...</font>
<font color="#00FF00">14:02:03 [NET_CONN] Authentic connection established with WhatsApp Servers [OK]</font>
<font color="#00FF00">14:02:03 [VAULT_OK] Target Vault Group "Silent-status" active (SUDO DM fallback ready).</font>

<font color="#00FF66"><b>root@josva-vps:~#</b></font> <font color="#00FF00">pm2 logs silent-status</font>

<font color="#33FF33">14:05:12 [STATUS RECEIVED] Burst detected -> Coalescing & normalizing PN receipts...</font>
<font color="#00FF00">14:05:13 [STORY-BATCH SYNCED 100%] Total Slides Viewed: 20 [NO_MEDIA_DOWNLOADED].</font>

<font color="#FF3333">14:12:44 [ANTI-DELETE TRIGGERED] Deleted message restored -> Silent-status / SUDO DM.</font>
<font color="#00FF00">14:14:09 [.vv COMMAND] View-Once unlocked silently -> Silent-status / SUDO DM.</font>
<font color="#00FF00">14:14:35 [.wow COMMAND] Media saved discreetly -> Silent-status / SUDO DM.</font>

<font color="#00FF66"><b>root@josva-vps:~#</b></font> <font color="#00FF00">_</font>
</pre>

</td>
</tr>
</table>

</div>

# Silent Status & Anti-Delete WhatsApp Bot (`v2.0.2`)

A lightweight, high-performance WhatsApp utility bot **designed by Josva**.

Optimized for 24/7 VPS deployment, it automatically views WhatsApp statuses in bursts without downloading status media locally, restores deleted messages, unlocks View-Once media via Android companion mode, discreetly saves status/chat media (`.save` / `.wow`), and routes private extractions silently to your **`Silent-status`** vault group (with automatic **SUDO DM** fallback).

---

## Key Features

* **📱 Flexible Device Linking:** Choose between **[1] Terminal QR Code** scan or **[2] 8-digit Pairing Code** linking on first launch (`Browsers.android('13')` for View-Once support on personal accounts).
* **👀 Silent Auto Status Viewer (`no-dl`):** Auto-patches Baileys `<status>` stanza handling (`CB:status`) and sends normalized view receipts for 100% of contact statuses without flooding your chat with media.
* **⚡ Burst-Safe Story-Batch Sync Engine:** Coalesces rapid multi-slide status bursts (20+ posts/sec), chunks receipts safely, normalizes `@lid` / device-suffixed JIDs to clean phone JIDs, and runs a 5-minute background sweeper.
* **🛡️ Self-Healing Crypto Interceptor:** Automatically clears corrupted `Bad MAC` Signal sessions and filters noisy libsignal logs.
* **🎯 Private `Silent-status` Vault Group + SUDO Fallback:** Create a private WhatsApp group named **`Silent-status`** to receive all unlocked View-Once media, `.save` / `.wow` extractions, and private Anti-Delete captures—with automatic fallback to your SUDO DM if the group is unavailable.
* **🗑️ Anti-Delete (`.delete p` / `.delete g`):** Captures deleted text, images, videos, stickers, and voice notes, forwarding them to `Silent-status`/SUDO DM (`p`) or back to the same group (`g`).
* **🔓 View-Once Unlocker (`.vv`):** Reply `.vv` to any View-Once photo, video, or voice note from your phone to unlock and send it silently to `Silent-status` / SUDO DM (zero leaks in the sender's chat).
* **💾 Discreet Content Saver (`.save` / `.wow`):** Reply `.save` or `.wow` (discreet alias) to any status update, disappearing message, media, or text to save a copy silently to `Silent-status` / SUDO DM with automatic CDN re-upload fallback.
* **🎨 Media & Chat Utilities:** Create WebP stickers from images/videos (`.sticker`) and react to quoted messages (`.react`).
* **⚙️ Smooth npm 12 Installs:** Pre-configured `allowScripts` in `package.json` for `sharp`, `protobufjs`, and `@whiskeysockets/baileys`.

---

## In-Chat Commands

### General Commands
| Command | Usage | Description |
| :--- | :--- | :--- |
| **`.alive`** | `.alive` / `.ping` | Checks bot online status and uptime. |
| **`.react`** | `.react <emoji>` / `.r` | Reply to a message to react with an emoji (defaults to ❤️). |
| **`.sticker`** | `.sticker` / `.s` | Reply to a photo or video to convert it to a WebP sticker. |

### SUDO / Owner-Only Commands
| Command | Usage | Description |
| :--- | :--- | :--- |
| **`.vv`** | Reply `.vv` to View-Once media | Silently unlocks and forwards View-Once media to `Silent-status` / SUDO DM. |
| **`.save`** | Reply `.save` to any status/media/text | Silently saves a copy to `Silent-status` / SUDO DM. |
| **`.wow`** | Reply `.wow` to any status/media/text | Discreet alias for `.save` — looks like a normal reaction in chat while saving silently. |
| **`.forceview`** | `.forceview` / `.resync` | Clears viewed cache for cached statuses and force-resyncs them. |
| **`.viewall`** | `.viewall` / `.readstatus` | Manually sweeps and views any unviewed cached status updates. |
| **`.status`** | `.status no-dl` / `.status off` | Toggles status auto-viewing mode. |
| **`.delete`** | `.delete p` / `.delete g` / `.delete off` | Toggles Anti-Delete mode (Vault/SUDO DM, Same Group, or Off). |
| **`.settings`** | `.settings` / `.menu` / `.vars` | Displays live bot configuration, RAM usage, and uptime. |

---

## Deployment Options & 24/7 Setup

### Option A: VPS Deployment (Recommended for 24/7 Uptime)

Deploying on a Cloud VPS ensures the bot stays online 24/7/365 regardless of your personal computer's state.

#### Step 1: Install Node.js (v20+) & PM2 on VPS
```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pm2
```

#### Step 2: Clone Repository & Install Dependencies
```bash
git clone https://github.com/josva12/silent-status-bot.git
cd silent-status-bot
npm install
```
*(Install scripts for `sharp`, `protobufjs`, and `@whiskeysockets/baileys` are pre-approved in `package.json` for npm 12+.)*

#### Step 3: Link WhatsApp Account (QR Code or Pairing Code)
*(Optional)* Create a private WhatsApp group named **`Silent-status`** (with only you in it) to receive all unlocked View-Once media, `.save`/`.wow` copies, and private Anti-Delete alerts.

Run the bot once in interactive mode to link your personal WhatsApp account:
```bash
npm start
```

1. Select `[1]` for QR Code or `[2]` for 8-digit Pairing Code.
2. Enter your phone number with country code when prompted (e.g. `254712345678`).
3. On your phone, go to **Settings → Linked Devices → Link a Device** and scan the QR code or enter the pairing code.
4. Once you see `✅ Silent Status Bot Active v2.0.2!`, press `Ctrl + C` to stop the interactive session.

*(Note: Android companion mode `Browsers.android('13')` for View-Once `.vv` requires a personal WhatsApp account; WhatsApp Business accounts do not support Android companion linking.)*

#### Step 4: Run 24/7 with PM2
```bash
pm2 start index.js --name silent-status
pm2 save
pm2 startup
```

### Option B: Running on a Local Laptop/PC (Preventing Sleep)

If you run the bot locally on a laptop, OS sleep/hibernation cuts network access and stops the bot:

* **Windows:** Open **Control Panel → Power Options → Choose what closing the lid does** → Set to **"Do nothing"** when plugged in.
* **macOS:** Open **System Settings → Displays → Advanced** → Enable **"Prevent automatic sleeping on power adapter when the display is off"** *(or run via `caffeinate pm2 start index.js`)*.
* **Linux:** Edit `/etc/systemd/logind.conf` and set:
```ini
HandleLidSwitch=ignore
```

#### Step 5: Useful Management Commands

| Action | Command |
| :--- | :--- |
| **View Live Logs** | `pm2 logs silent-status` |
| **Restart Bot** | `pm2 restart silent-status --update-env` |
| **Check Status** | `pm2 status` |
| **Stop Bot** | `pm2 stop silent-status` |

---

## Dependencies Used

* `@whiskeysockets/baileys` — WhatsApp WebSocket Library (`v7.0.0-rc14`)
* `pino` — Fast, low-overhead Node.js Logger
* `qrcode-terminal` — Terminal QR Code Renderer
* `wa-sticker-formatter` — WebP Sticker Builder

---

## Credits & Author

* **Designed & Developed by:** Josva ([josva12](https://github.com/josva12))
* **License:** MIT
