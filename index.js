let makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    downloadMediaMessage,
    getContentType,
    jidNormalizedUser,
    areJidsSameUser,
    fetchLatestBaileysVersion,
    Browsers;

const qrcodeTerminal = require('qrcode-terminal');
const pino = require('pino');
const readline = require('readline');
const fs = require('fs');
const path = require('path');

// =========================================================
// BAILEYS 7.0.0-rc14 <status> STANZA SELF-PATCHER (#2858 / #2903)
// =========================================================
let baileysStatusPatched = false;

function ensureBaileysStatusPatch() {
    try {
        const msgRecvPath = path.join(__dirname, 'node_modules', '@whiskeysockets', 'baileys', 'lib', 'Socket', 'messages-recv.js');
        if (!fs.existsSync(msgRecvPath)) return false;

        let src = fs.readFileSync(msgRecvPath, 'utf-8');
        if (src.includes('SILENT_STATUS_PATCH_V2')) {
            baileysStatusPatched = true;
            return true;
        }

        const handleStatusSnippet =
            `// SILENT_STATUS_PATCH_V2\n` +
            `const handleStatus = async (node) => {\n` +
            `    try {\n` +
            `        const from = node.attrs?.from;\n` +
            `        const hasEnc = Array.isArray(node.content) && node.content.some(c => c?.tag === 'enc');\n` +
            `        if ((from === 'status@broadcast' || (typeof from === 'string' && from.endsWith('@g.us'))) && hasEnc) {\n` +
            `            if (node.attrs?.participant_pn && !node.attrs?.participant_pn.endsWith('@lid')) {\n` +
            `                node.attrs.sender_pn = node.attrs.sender_pn || node.attrs.participant_pn;\n` +
            `            }\n` +
            `            await handleMessage(node);\n` +
            `        } else {\n` +
            `            await sendMessageAck(node);\n` +
            `        }\n` +
            `    } catch (error) {\n` +
            `        console.error('[STATUS DECRYPT ERROR]', node?.attrs?.id, node?.attrs?.participant, error?.message || error);\n` +
            `        onUnexpectedError(error, 'handling status stanza');\n` +
            `        try { await sendMessageAck(node); } catch {}\n` +
            `    }\n` +
            `};\n`;

        if (src.includes('CB:status')) {
            const oldHandleStatusRegex = /const handleStatus = async \(node\) => \{[\s\S]*?\n\};\n/;
            if (oldHandleStatusRegex.test(src)) {
                src = src.replace(oldHandleStatusRegex, handleStatusSnippet);
                fs.writeFileSync(msgRecvPath, src, 'utf-8');
                baileysStatusPatched = true;
                console.log('[BAILEYS PATCH] Upgraded CB:status handler to V2.');
                return true;
            }
            baileysStatusPatched = true;
            return true;
        }

        const mapRegex = /(const\s+offlineNodeProcessor\s*=\s*makeOfflineNodeProcessor\s*\(\s*new\s+Map\s*\(\s*\[[\s\S]*?\[['"]notification['"]\s*,\s*handleNotification\])/;
        const wsRegex = /(ws\.on\(['"]CB:notification['"][\s\S]*?\}\);)/;

        if (!mapRegex.test(src) || !wsRegex.test(src)) {
            console.warn('[BAILEYS PATCH] Could not locate messages-recv.js anchors; using fallback CB:status ack.');
            return false;
        }

        src = src.replace(mapRegex, `${handleStatusSnippet}$1,\n        ['status', handleStatus]`);
        src = src.replace(
            wsRegex,
            `$1\n    ws.on('CB:status', async (node) => {\n        await processNode('status', node, 'handling status stanza', handleStatus).catch(error => onUnexpectedError(error, 'acking status stanza'));\n    });`
        );

        fs.writeFileSync(msgRecvPath, src, 'utf-8');
        baileysStatusPatched = true;
        console.log('[BAILEYS PATCH] Applied CB:status & status-receipt handler (V2) to messages-recv.js.');
        return true;
    } catch (err) {
        console.warn('[BAILEYS PATCH] Failed to patch messages-recv.js:', err?.message || err);
        return false;
    }
}

// =========================================================
// UNIVERSAL NOISE & CRYPTO ERROR INTERCEPTOR (DISK + MEMORY AUTO-REPAIR)
// =========================================================
const authDir = path.join(__dirname, 'auth_info');
let activeKeysStore = null;

function autoRepairBadMacSession(identifier) {
    if (!identifier) return;
    const cleanId = String(identifier).split('@')[0].split('.')[0].split('_')[0].replace(/[^0-9]/g, '');
    if (!cleanId || cleanId.length < 5) return;

    const sessionPurgeMap = { [`${cleanId}.0`]: null };

    try {
        if (fs.existsSync(authDir)) {
            const files = fs.readdirSync(authDir);
            for (const file of files) {
                if (file.startsWith(`session-${cleanId}`)) {
                    fs.unlinkSync(path.join(authDir, file));
                    const keyId = file.replace(/^session-/, '').replace(/\.json$/, '');
                    if (keyId) sessionPurgeMap[keyId] = null;
                    console.log(`[AUTO-REPAIR] Purged corrupted session (disk + RAM): ${file}`);
                }
            }
        }
    } catch (e) {}

    if (activeKeysStore && typeof activeKeysStore.set === 'function') {
        Promise.resolve(activeKeysStore.set({ session: sessionPurgeMap })).catch(() => {});
    }
}

const badMacLogger = pino({ level: 'warn' }, {
    write(chunk) {
        try {
            const str = String(chunk);
            if (str.includes('Bad MAC') || str.includes('Failed to decrypt')) {
                const obj = JSON.parse(str);
                const jid = obj?.jid || obj?.participant || obj?.key?.participant || obj?.key?.remoteJid;
                if (jid) autoRepairBadMacSession(jid);
                const match = str.match(/([0-9]{5,})[._]/);
                if (match && match[1]) autoRepairBadMacSession(match[1]);
            }
        } catch (e) {}
    }
});

const isNoise = (args) => {
    const str = args.map(a => {
        if (typeof a === 'object') {
            try { return JSON.stringify(a); } catch (e) { return String(a); }
        }
        return String(a);
    }).join(' ');

    if (str.includes('Bad MAC')) {
        const match = str.match(/([0-9]{5,})[._]0/);
        if (match && match[1]) {
            autoRepairBadMacSession(match[1]);
        }
    }

    return (
        str.includes('MessageCounterError') ||
        str.includes('Failed to decrypt') ||
        str.includes('SessionEntry') ||
        errorIsSessionObject(args) ||
        str.includes('Closing session') ||
        str.includes('Closing open session') ||
        str.includes('Bad MAC') ||
        str.includes('Session error') ||
        str.includes('registrationId') ||
        str.includes('_chains') ||
        str.includes('currentRatchet')
    );
};

function errorIsSessionObject(args) {
    return args.some(arg => arg && typeof arg === 'object' && (arg.registrationId || arg.currentRatchet || arg._chains));
}

['log', 'error', 'info', 'warn'].forEach((method) => {
    const orig = console[method];
    console[method] = function (...args) {
        if (isNoise(args)) return;
        orig.apply(console, args);
    };
});

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});
const question = (text) => new Promise((resolve) => rl.question(text, resolve));

// =========================================================
// PERSISTENT CONFIGURATION
// =========================================================
const configPath = path.join(__dirname, 'config.json');
const viewedPath = path.join(__dirname, 'viewed_statuses.json');
const statusCachePath = path.join(__dirname, 'status_cache.json');

function getConfig() {
    let defaultConfig = {
        AUTO_STATUS_VIEW: 'no-dl', // 'no-dl' or 'off'
        ANTI_DELETE: 'p',          // 'p', 'g', or 'off'
        NOTIFIED_STARTUP: false
    };

    if (fs.existsSync(configPath)) {
        try {
            const savedData = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
            return { ...defaultConfig, ...savedData };
        } catch (e) {
            return defaultConfig;
        }
    } else {
        try {
            fs.writeFileSync(configPath, JSON.stringify(defaultConfig, null, 2));
        } catch (e) {}
        return defaultConfig;
    }
}

function updateConfig(newSettings) {
    const current = getConfig();
    const updated = { ...current, ...newSettings };
    try {
        fs.writeFileSync(configPath, JSON.stringify(updated, null, 2));
    } catch (e) {
        console.error('Failed to write config.json:', e);
    }
    return updated;
}

let viewedStatusSet = new Set();
if (fs.existsSync(viewedPath)) {
    try {
        const saved = JSON.parse(fs.readFileSync(viewedPath, 'utf-8'));
        viewedStatusSet = new Set(saved);
    } catch (e) {}
}

let viewedSaveTimer = null;
function flushViewedStatusesSync() {
    try {
        fs.writeFileSync(viewedPath, JSON.stringify(Array.from(viewedStatusSet)));
    } catch (e) {}
}

function persistViewedStatusesToDisk() {
    if (viewedSaveTimer) return;
    viewedSaveTimer = setTimeout(() => {
        viewedSaveTimer = null;
        flushViewedStatusesSync();
    }, 500);
}

function markStatusAsViewedOnDisk(id) {
    if (!id) return;
    viewedStatusSet.add(id);

    if (viewedStatusSet.size > 5000) {
        const first = viewedStatusSet.values().next().value;
        viewedStatusSet.delete(first);
    }

    persistViewedStatusesToDisk();
}

const messageStore = new Map();
const recentStatusStore = new Map();

if (fs.existsSync(statusCachePath)) {
    try {
        const savedStatuses = JSON.parse(fs.readFileSync(statusCachePath, 'utf-8'));
        savedStatuses.forEach(item => {
            if (item?.key?.id) {
                recentStatusStore.set(item.key.id, item);
            }
        });
    } catch (e) {}
}

let statusCacheTimer = null;
function flushStatusCacheSync() {
    try {
        const list = Array.from(recentStatusStore.values()).slice(-500);
        fs.writeFileSync(statusCachePath, JSON.stringify(list));
    } catch (e) {}
}

function saveStatusCacheToDisk() {
    if (statusCacheTimer) return;
    statusCacheTimer = setTimeout(() => {
        statusCacheTimer = null;
        flushStatusCacheSync();
    }, 1000);
}

['SIGINT', 'SIGTERM'].forEach((sig) => {
    process.on(sig, () => {
        flushViewedStatusesSync();
        flushStatusCacheSync();
        process.exit(0);
    });
});

const startTime = Date.now();
let activeSock = null;
let initialActiveLogged = false;
let sweeperInterval = null;
let targetVaultGroupJid = null;

function unwrapMessage(msg) {
    if (!msg) return null;
    let m = msg;
    for (let i = 0; i < 10 && m; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        if (m.associatedChildMessage?.message) { m = m.associatedChildMessage.message; continue; }
        if (m.editedMessage?.message?.protocolMessage?.editedMessage) { m = m.editedMessage.message.protocolMessage.editedMessage; continue; }
        break;
    }
    return m;
}

function toByteBuffer(val) {
    if (!val) return val;
    if (Buffer.isBuffer(val) || val instanceof Uint8Array) return Buffer.from(val);
    if (val?.type === 'Buffer' && Array.isArray(val.data)) return Buffer.from(val.data);
    if (typeof val === 'object') {
        const keys = Object.keys(val);
        if (keys.length > 0 && keys.every(k => /^\d+$/.test(k))) {
            return Buffer.from(keys.sort((a, b) => Number(a) - Number(b)).map(k => val[k]));
        }
    }
    return val;
}

function normalizeMediaMessageBytes(unwrappedMsg) {
    if (!unwrappedMsg || typeof unwrappedMsg !== 'object') return unwrappedMsg;
    const mediaType = getContentType ? getContentType(unwrappedMsg) : null;
    const mediaNode = mediaType ? unwrappedMsg[mediaType] : null;
    if (mediaNode && typeof mediaNode === 'object') {
        if (mediaNode.mediaKey) mediaNode.mediaKey = toByteBuffer(mediaNode.mediaKey);
        if (mediaNode.fileSha256) mediaNode.fileSha256 = toByteBuffer(mediaNode.fileSha256);
        if (mediaNode.fileEncSha256) mediaNode.fileEncSha256 = toByteBuffer(mediaNode.fileEncSha256);
    }
    return unwrappedMsg;
}

async function safeDownloadMedia(sock, targetMsgObj) {
    normalizeMediaMessageBytes(targetMsgObj?.message);
    const ctx = { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage };

    try {
        return await downloadMediaMessage(targetMsgObj, 'buffer', {}, ctx);
    } catch (err) {
        const status = err?.output?.statusCode ?? err?.status;
        const msgStr = String(err?.message || '');
        if (
            [403, 404, 410].includes(status) ||
            msgStr.includes('Failed to fetch stream') ||
            msgStr.includes('No valid media URL or directPath')
        ) {
            try {
                console.log(`[MEDIA REUPLOAD] ${status || 'Missing/expired URL'}, requesting media re-upload...`);
                const refreshed = await Promise.race([
                    sock.updateMediaMessage(targetMsgObj),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('Media reupload timed out (15s)')), 15000))
                ]);
                if (refreshed) {
                    normalizeMediaMessageBytes(refreshed?.message);
                    return await downloadMediaMessage(refreshed, 'buffer', {}, ctx);
                }
            } catch (reuploadErr) {
                console.error('[MEDIA REUPLOAD FAILED]:', reuploadErr?.message || reuploadErr);
                throw reuploadErr;
            }
        }
        throw err;
    }
}

function trackStatusKey(msg) {
    if (!msg || !msg.key || !msg.key.id) return;
    const existing = recentStatusStore.get(msg.key.id);
    if (existing && existing.message && !msg.message) return;

    recentStatusStore.set(msg.key.id, msg);

    if (recentStatusStore.size > 1000) {
        const firstKey = recentStatusStore.keys().next().value;
        recentStatusStore.delete(firstKey);
    }
    saveStatusCacheToDisk();
}

function cacheOutgoingMessage(sentMsg) {
    if (sentMsg?.key?.id && sentMsg?.message) {
        messageStore.set(sentMsg.key.id, {
            key: sentMsg.key,
            message: sentMsg.message,
            participant: sentMsg.key.remoteJid,
            remoteJid: sentMsg.key.remoteJid,
            timestamp: sentMsg.messageTimestamp || Math.floor(Date.now() / 1000)
        });
    }
}

async function sendSafeReply(sock, toJid, content, originalMsg) {
    const isSelf = toJid.includes('@s.whatsapp.net') && originalMsg?.key?.fromMe;
    const options = isSelf ? {} : { quoted: originalMsg };
    const sent = await sock.sendMessage(toJid, content, options);
    cacheOutgoingMessage(sent);
    return sent;
}

// Paced Delivery Queue for SUDO Messages
const sudoSendQueue = [];
let isSendingToSudo = false;

function queueMessageToSudo(sock, targetJid, payload) {
    return new Promise((resolve) => {
        sudoSendQueue.push({ sock, targetJid, payload, resolve });
        processSudoSendQueue();
    });
}

async function processSudoSendQueue() {
    if (isSendingToSudo) return;
    isSendingToSudo = true;

    while (sudoSendQueue.length > 0) {
        const item = sudoSendQueue.shift();
        if (!item || !item.sock) continue;

        try {
            const res = await item.sock.sendMessage(item.targetJid, item.payload);
            if (res?.key?.id) {
                cacheOutgoingMessage(res);
            }
            item.resolve(res);
        } catch (err) {
            item.resolve(null);
        }

        await new Promise(res => setTimeout(res, 900));
    }

    isSendingToSudo = false;
}

async function sendToVaultOrSudo(sock, vaultGroupJid, sudoJid, payload, logLabel) {
    if (vaultGroupJid) {
        try {
            const res = await sock.sendMessage(vaultGroupJid, payload);
            if (res?.key?.id) {
                cacheOutgoingMessage(res);
                console.log(`[${logLabel}] Delivered to Silent-status group (ID: ${res.key.id})`);
                return res;
            }
        } catch (err) {
            console.error(`[${logLabel}] Vault group send failed, falling back to SUDO DM:`, err?.message || err);
        }
    }

    if (sudoJid) {
        const res = await queueMessageToSudo(sock, sudoJid, payload);
        if (res?.key?.id) {
            console.log(`[${logLabel}] Delivered to SUDO DM (ID: ${res.key.id})`);
        }
        return res;
    }

    return null;
}

// =========================================================
// DEBOUNCED STORY AGGREGATOR (1.5s INFLUX + ATOMIC DOUBLE RECEIPT)
// =========================================================
const pendingStatusMap = new Map();
let isProcessingBatch = false;
let batchScheduleTimer = null;

function queueStatusForBatch(msg, force = false) {
    if (!msg || !msg.key || !msg.key.id) return;
    const statusId = msg.key.id;

    if (!force && viewedStatusSet.has(statusId)) return;

    const participant = msg.key.participant || msg.participant;
    if (!participant || participant === 'status@broadcast') return;

    if (!pendingStatusMap.has(participant)) {
        pendingStatusMap.set(participant, []);
    }

    const list = pendingStatusMap.get(participant);
    if (!list.some(item => item.id === statusId)) {
        list.push({ msg, id: statusId, key: msg.key });
    }
}

function scheduleBatchStatusQueue(sock) {
    if (batchScheduleTimer) clearTimeout(batchScheduleTimer);
    batchScheduleTimer = setTimeout(() => {
        batchScheduleTimer = null;
        processBatchStatusQueue(sock);
    }, 1500);
}

async function resolveStatusReadParticipant(sock, key) {
    if (key?.participantAlt && key.participantAlt.endsWith('@s.whatsapp.net')) {
        return jidNormalizedUser(key.participantAlt);
    }
    const raw = key?.participant;
    if (raw && raw.endsWith('@lid')) {
        try {
            const pn = await sock?.signalRepository?.lidMapping?.getPNForLID(raw);
            if (pn && pn.endsWith('@s.whatsapp.net')) return jidNormalizedUser(pn);
        } catch (e) {}
    }
    return raw ? jidNormalizedUser(raw) : raw;
}

async function processBatchStatusQueue(sock) {
    const activeConfig = getConfig();
    if (activeConfig.AUTO_STATUS_VIEW === 'off') {
        pendingStatusMap.clear();
        return;
    }

    if (isProcessingBatch) return;
    isProcessingBatch = true;

    try {
        while (pendingStatusMap.size > 0) {
            const currentCfg = getConfig();
            if (currentCfg.AUTO_STATUS_VIEW === 'off') {
                pendingStatusMap.clear();
                break;
            }

            const [authorJid, items] = pendingStatusMap.entries().next().value;
            pendingStatusMap.delete(authorJid);

            if (!items || items.length === 0) continue;

            const resolvedAuthor = await resolveStatusReadParticipant(sock, items[0].key);
            if (resolvedAuthor && resolvedAuthor.endsWith('@lid')) {
                console.warn(`[STATUS WARN] No phone JID mapping yet for ${authorJid}; receipt may be rejected by server.`);
            }

            const allAuthorKeys = items
                .map(item => item.key ? { ...item.key, participant: resolvedAuthor || item.key.participant } : null)
                .filter(Boolean);
            const allIds = items.map(item => item.id).filter(Boolean);

            try {
                if (typeof sock.sendReceipts === 'function') {
                    await sock.sendReceipts(allAuthorKeys, 'read');
                    await sock.sendReceipts(allAuthorKeys, 'read-self');
                } else {
                    await sock.readMessages(allAuthorKeys);
                }

                allIds.forEach(id => markStatusAsViewedOnDisk(id));
                console.log(`[STORY-BATCH SYNCED 100%] Author: ${authorJid}${resolvedAuthor && resolvedAuthor !== authorJid ? ` -> ${resolvedAuthor}` : ''} | Slides: ${allIds.length} | Receipts: read + read-self`);
            } catch (err) {
                console.error(`[STORY-BATCH ERROR] Author: ${authorJid}:`, err?.message || err);
            }

            await new Promise(res => setTimeout(res, 200));
        }
    } finally {
        isProcessingBatch = false;
        if (pendingStatusMap.size > 0) {
            scheduleBatchStatusQueue(sock);
        }
    }
}

async function sweepAndReadStatuses(sock) {
    const activeConfig = getConfig();
    if (activeConfig.AUTO_STATUS_VIEW === 'off') return 0;

    let count = 0;
    for (const [id, msg] of recentStatusStore.entries()) {
        if (!viewedStatusSet.has(id)) {
            queueStatusForBatch(msg, false);
            count++;
        }
    }
    if (count > 0) {
        scheduleBatchStatusQueue(sock);
    }
    return count;
}

async function forceSweepAndReadStatuses(sock) {
    const activeConfig = getConfig();
    if (activeConfig.AUTO_STATUS_VIEW === 'off') return 0;

    let count = 0;
    for (const [id, msg] of recentStatusStore.entries()) {
        viewedStatusSet.delete(id);
        queueStatusForBatch(msg, true);
        count++;
    }
    if (count > 0) {
        scheduleBatchStatusQueue(sock);
    }
    return count;
}

// =========================================================
// APPLICATION ENTRY & SOCKET INITIALIZATION
// =========================================================
async function startBot() {
    if (!makeWASocket) {
        ensureBaileysStatusPatch();
        const baileys = await import('@whiskeysockets/baileys');
        makeWASocket = baileys.makeWASocket || baileys.default;
        ({
            useMultiFileAuthState,
            makeCacheableSignalKeyStore,
            DisconnectReason,
            downloadMediaMessage,
            getContentType,
            jidNormalizedUser,
            areJidsSameUser,
            fetchLatestBaileysVersion,
            Browsers
        } = baileys);
    }

    const credsPath = path.join(__dirname, 'auth_info', 'creds.json');
    const isRegisteredOnDisk = fs.existsSync(credsPath);
    const { state, saveCreds } = await useMultiFileAuthState('auth_info');
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
    
    let usePairingCode = false;
    let userPhoneNumber = '';
    const isInteractive = process.stdin.isTTY;

    if (!isRegisteredOnDisk && !state.creds.registered) {
        if (isInteractive) {
            console.log(`\n============================================`);
            console.log(`📱 CHOOSE WHATSAPP LINKING METHOD:`);
            console.log(`1) Scan QR Code (Terminal QR)`);
            console.log(`2) Use WhatsApp Pairing Code (8-digit code)`);
            console.log(`============================================\n`);

            const choice = await question('Select [1] for QR Code or [2] for Pairing Code:\n> ');

            if (choice.trim() === '2') {
                usePairingCode = true;
                const phoneNumber = await question('\n📱 Enter your WhatsApp phone number with country code (e.g. 254712345678):\n> ');
                userPhoneNumber = phoneNumber.replace(/[^0-9]/g, '');
            } else {
                console.log('\n⌛ Waiting for QR Code generation...');
            }
        } else {
            console.log('\n⚠️ No session credentials found in auth_info! Run "npm start" in terminal once to link your account.');
        }
    }

    const cacheableKeys = makeCacheableSignalKeyStore(state.keys, badMacLogger);
    activeKeysStore = cacheableKeys;

    const sock = makeWASocket({
        ...(version ? { version } : {}),
        browser: Browsers.android('13'),
        auth: {
            creds: state.creds,
            keys: cacheableKeys
        },
        logger: badMacLogger,
        generateHighQualityLinkPreview: false,
        keepAliveIntervalMs: 30000,
        connectTimeoutMs: 60000,
        retryRequestDelayMs: 2000,
        markOnlineOnConnect: false,
        getMessage: async (key) => {
            if (key?.id) {
                if (messageStore.has(key.id)) {
                    return messageStore.get(key.id).message;
                }
                if (recentStatusStore.has(key.id)) {
                    return recentStatusStore.get(key.id).message;
                }
            }
            return undefined;
        }
    });

    // Monitor ALL receipt <ack> rejections (e.g., 479 smax-invalid) & retry failed status IDs
    if (sock.ws) {
        sock.ws.on('CB:ack', (node) => {
            if (node.attrs?.error && (node.attrs?.class === 'receipt' || node.attrs?.from === 'status@broadcast' || node.attrs?.to === 'status@broadcast' || recentStatusStore.has(node.attrs?.id))) {
                console.error('[STATUS RECEIPT REJECTED]', JSON.stringify(node.attrs));
                if (node.attrs?.id && viewedStatusSet.has(node.attrs.id)) {
                    viewedStatusSet.delete(node.attrs.id);
                    persistViewedStatusesToDisk();
                }
            }
        });
    }

    // Fallback <status> ACK handler if Baileys file patch wasn't applied
    if (!baileysStatusPatched && sock.ws) {
        sock.ws.on('CB:status', async (node) => {
            try {
                const attrs = {
                    id: node.attrs?.id,
                    to: node.attrs?.from,
                    class: 'status',
                    ...(node.attrs?.type ? { type: node.attrs.type } : {}),
                    ...(node.attrs?.participant ? { participant: node.attrs.participant } : {}),
                    ...(node.attrs?.recipient ? { recipient: node.attrs.recipient } : {})
                };
                await sock.sendNode({ tag: 'ack', attrs });
            } catch (e) {}
        });
    }

    if (usePairingCode && !sock.authState.creds.registered) {
        setTimeout(async () => {
            try {
                const code = await sock.requestPairingCode(userPhoneNumber);
                const formattedCode = code?.match(/.{1,4}/g)?.join('-') || code;
                console.log(`\n============================================`);
                console.log(`🔑 YOUR WHATSAPP PAIRING CODE:`);
                console.log(`\n       👉   ${formattedCode}   👈\n`);
                console.log(`1. Open WhatsApp on your phone.`);
                console.log(`2. Tap Settings -> Linked Devices -> Link a Device.`);
                console.log(`3. Tap 'Link with phone number instead' & enter the code above.`);
                console.log(`============================================\n`);
            } catch (err) {
                console.error('Failed to request pairing code:', err);
            }
        }, 3000);
    }

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && !usePairingCode && isInteractive) {
            qrcodeTerminal.generate(qr, { small: true });
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const isLoggedOut = statusCode === DisconnectReason.loggedOut;

            if (activeSock) {
                try {
                    activeSock.ev.removeAllListeners();
                    if (activeSock.ws) activeSock.ws.close();
                } catch (e) {}
                activeSock = null;
            }

            if (!isLoggedOut) {
                setTimeout(() => startBot(), 2000);
            } else {
                console.log('⚠️ Session logged out. Run "npm start" to re-link account.');
            }
        } else if (connection === 'open') {
            activeSock = sock;

            if (!initialActiveLogged) {
                initialActiveLogged = true;
                console.log(`✅ Silent Status Bot Active v2.0.3! Designed by Josva.`);
            }

            // Auto-detect private vault group if present
            try {
                const groups = await sock.groupFetchAllParticipating();
                for (const jid in groups) {
                    if (groups[jid].subject && groups[jid].subject.trim().toLowerCase().replace(/[\s_-]+/g, '-') === 'silent-status') {
                        targetVaultGroupJid = jid;
                        console.log(`🎯 VAULT GROUP ACTIVE: "${groups[jid].subject}" (${targetVaultGroupJid})`);
                        break;
                    }
                }
            } catch (e) {}

            if (getConfig().AUTO_STATUS_VIEW !== 'off') {
                sweepAndReadStatuses(sock);
            }

            if (!getConfig().NOTIFIED_STARTUP) {
                updateConfig({ NOTIFIED_STARTUP: true });

                setTimeout(async () => {
                    try {
                        const sudoJid = sock.user ? jidNormalizedUser(sock.user.id) : null;
                        if (sudoJid) {
                            const currentCfg = getConfig();
                            const notifyText = `🚀 *SILENT STATUS BOT IS ONLINE (v2.0.3)*\n` +
                                               `_Designed by Josva_\n\n` +
                                               `⚙️ *ACTIVE SETTINGS:*\n` +
                                               `• Status View: *${currentCfg.AUTO_STATUS_VIEW}*\n` +
                                               `• Anti-Delete: *${currentCfg.ANTI_DELETE}*\n\n` +
                                               `💬 *IN-CHAT COMMANDS:*\n` +
                                               `• *.alive* - Check bot uptime status\n` +
                                               `• *.react <emoji>* | *.r* - Reply to message to react with emoji\n` +
                                               `• *.forceview* - Force re-view & resync all status updates\n` +
                                               `• *.sticker* | *.s* - Reply to photo/video to make sticker\n` +
                                               `• *.status no-dl* | *.status off* - Toggle Status Auto-View\n` +
                                               `• *.delete p* | *.delete g* | *.delete off* - Toggle Anti-Delete\n` +
                                               `• *.viewall* - Manually sweep & re-view status updates\n` +
                                               `• *.vv* - Reply to View-Once media to unlock to Silent-status / SUDO DM\n` +
                                               `• *.save* | *.wow* - Reply to any message/media to save silently\n` +
                                               `• *.settings* - View live dashboard & RAM usage`;

                            await sendSafeReply(sock, sudoJid, { text: notifyText });
                        }
                    } catch (e) {}
                }, 3000);
            }
        }
    });

    if (sweeperInterval) {
        clearInterval(sweeperInterval);
        sweeperInterval = null;
    }

    sweeperInterval = setInterval(() => {
        const currentCfg = getConfig();
        if (currentCfg.AUTO_STATUS_VIEW !== 'off' && activeSock) {
            sweepAndReadStatuses(activeSock);
        }
    }, 5 * 60 * 1000);

    // =========================================================
    // INCOMING MESSAGE & PROTOCOL DISPATCHER
    // =========================================================
    sock.ev.on('messages.upsert', async (m) => {
        const botUserJid = sock.user ? jidNormalizedUser(sock.user.id) : null;
        const botLid = sock.user?.lid ? jidNormalizedUser(sock.user.lid) : null;
        const currentCfg = getConfig();

        // 1. ATOMIC STATUS BATCH GATHERING
        const statusUpdates = [];
        for (const msg of m.messages) {
            if (msg.key && msg.key.remoteJid === 'status@broadcast' && !msg.key.fromMe) {
                const rawPart = msg.key.participant || msg.participant;
                const isOwnStatus = rawPart && (
                    (botUserJid && areJidsSameUser(rawPart, botUserJid)) ||
                    (botLid && areJidsSameUser(rawPart, botLid))
                );
                if (isOwnStatus) continue;

                console.log(`[STATUS RECEIVED] id=${msg.key.id} participant=${msg.key.participant} alt=${msg.key.participantAlt || 'none'} hasMsg=${!!msg.message}`);
                trackStatusKey(msg);
                if (currentCfg.AUTO_STATUS_VIEW !== 'off') {
                    statusUpdates.push(msg);
                }
            }
        }

        if (statusUpdates.length > 0) {
            statusUpdates.forEach(msg => queueStatusForBatch(msg, false));
            scheduleBatchStatusQueue(sock);
        }

        // 2. CHAT MESSAGES & COMMANDS
        for (const msg of m.messages) {
            if (!msg.message || msg.key.remoteJid === 'status@broadcast') continue;

            const fromJid = msg.key.remoteJid;
            const isGroup = fromJid.endsWith('@g.us');
            const type = getContentType(msg.message);

            const senderJid = msg.key.participant ? jidNormalizedUser(msg.key.participant) : jidNormalizedUser(fromJid);
            const isFromSudo = msg.key.fromMe || 
                               (botUserJid && areJidsSameUser(senderJid, botUserJid)) || 
                               (botLid && areJidsSameUser(senderJid, botLid));

            // Cache incoming chat messages
            if (msg.key.id) {
                messageStore.set(msg.key.id, {
                    key: msg.key,
                    message: msg.message,
                    participant: msg.key.participant || fromJid,
                    remoteJid: fromJid,
                    timestamp: msg.messageTimestamp
                });

                if (messageStore.size > 2000) {
                    const firstKey = messageStore.keys().next().value;
                    messageStore.delete(firstKey);
                }
            }

            // Anti-Delete Protocol Listener (Routes to Silent-status group or falls back to botUserJid)
            const activeAntiDelete = currentCfg.ANTI_DELETE;
            if (type === 'protocolMessage' && msg.message.protocolMessage?.type === 0 && activeAntiDelete !== 'off') {
                const deletedKey = msg.message.protocolMessage.key;
                const deletedMsg = messageStore.get(deletedKey.id);

                if (deletedMsg && (targetVaultGroupJid || botUserJid)) {
                    try {
                        const senderNumber = (deletedMsg.participant || fromJid).split('@')[0];
                        const header = `🗑️ *Anti-Delete Alert*\n👤 *Sender:* @${senderNumber}\n💬 *Chat:* ${isGroup ? 'Group' : 'Private'}\n\n`;

                        const unwrapped = unwrapMessage(deletedMsg.message);
                        const innerType = unwrapped ? getContentType(unwrapped) : null;

                        let mediaPayload = null;
                        if (innerType && ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'].includes(innerType)) {
                            const mediaBuffer = await safeDownloadMedia(sock, { key: deletedMsg.key, message: unwrapped }).catch(() => null);

                            if (mediaBuffer) {
                                const payload = { caption: `${header}*Deleted Media*`, mentions: [deletedMsg.participant] };
                                if (innerType === 'imageMessage') {
                                    payload.image = mediaBuffer;
                                    payload.mimetype = unwrapped.imageMessage?.mimetype || 'image/jpeg';
                                } else if (innerType === 'videoMessage') {
                                    payload.video = mediaBuffer;
                                    payload.mimetype = unwrapped.videoMessage?.mimetype || 'video/mp4';
                                } else if (innerType === 'audioMessage') {
                                    payload.audio = mediaBuffer;
                                    payload.mimetype = unwrapped.audioMessage?.mimetype || 'audio/mp4';
                                    payload.ptt = !!unwrapped.audioMessage?.ptt;
                                } else if (innerType === 'stickerMessage') {
                                    payload.sticker = mediaBuffer;
                                } else {
                                    payload.document = mediaBuffer;
                                    payload.mimetype = unwrapped.documentMessage?.mimetype || 'application/octet-stream';
                                }
                                mediaPayload = payload;
                            }
                        } else {
                            const deletedText = unwrapped?.conversation || 
                                                unwrapped?.extendedTextMessage?.text || 
                                                'Message content unavailable';
                            mediaPayload = { 
                                text: `${header}*Deleted Message:* ${deletedText}`, 
                                mentions: [deletedMsg.participant] 
                            };
                        }

                        if (mediaPayload) {
                            if (activeAntiDelete === 'g') {
                                const res = await sock.sendMessage(fromJid, mediaPayload);
                                if (res?.key?.id) cacheOutgoingMessage(res);
                            } else {
                                await sendToVaultOrSudo(sock, targetVaultGroupJid, botUserJid, mediaPayload, 'ANTI-DELETE TRIGGERED');
                            }
                        }
                    } catch (err) {
                        console.error('[ANTI-DELETE ERROR]:', err?.message || err);
                    }
                }
            }

            // Command Parser
            const rawUnwrapped = unwrapMessage(msg.message);
            const textContent = rawUnwrapped?.conversation || rawUnwrapped?.extendedTextMessage?.text || '';
            if (!textContent.startsWith('.')) continue;

            const args = textContent.trim().split(/\s+/);
            const command = args[0].toLowerCase();
            const param = args[1] ? args[1].toLowerCase() : '';
            const contextInfo = rawUnwrapped?.extendedTextMessage?.contextInfo || msg.message?.extendedTextMessage?.contextInfo;
            const quotedMsg = contextInfo?.quotedMessage;

            // COMMAND: .alive / .ping
            if (['.alive', '.ping'].includes(command)) {
                const uptimeSec = Math.floor((Date.now() - startTime) / 1000);
                const hours = Math.floor(uptimeSec / 3600);
                const minutes = Math.floor((uptimeSec % 3600) / 60);
                const seconds = uptimeSec % 60;

                const aliveMsg = `I'm here and ready! 🚀\nUptime : ${hours} hours ${minutes} minutes ${seconds} seconds`;
                await sendSafeReply(sock, fromJid, { text: aliveMsg }, msg);
                continue;
            }

            // COMMAND: .react / .r
            if (command.startsWith('.react') || command.startsWith('.r') || command.startsWith('.reaction')) {
                let reactionEmoji = textContent.replace(/^\.(react|reaction|r)/i, '').trim();
                if (!reactionEmoji) reactionEmoji = '❤️';

                if (contextInfo && contextInfo.stanzaId) {
                    try {
                        const targetKey = {
                            remoteJid: fromJid,
                            id: contextInfo.stanzaId,
                            participant: contextInfo.participant,
                            fromMe: areJidsSameUser(contextInfo.participant, botUserJid)
                        };

                        await sock.sendMessage(fromJid, {
                            react: {
                                text: reactionEmoji,
                                key: targetKey
                            }
                        });
                        console.log(`[.react COMMAND] Reacted with ${reactionEmoji}`);
                    } catch (err) {}
                } else {
                    await sendSafeReply(sock, fromJid, { text: '⚠️ Please reply to a message with `.react <emoji>`' }, msg);
                }
                continue;
            }

            // COMMAND: .sticker / .s (STRICTLY PICTURES & VIDEOS ONLY)
            if (['.sticker', '.s', '.stk'].includes(command)) {
                const targetMedia = quotedMsg || msg.message;
                const unwrappedMedia = unwrapMessage(targetMedia);
                const mediaType = unwrappedMedia ? getContentType(unwrappedMedia) : null;

                if (['imageMessage', 'videoMessage'].includes(mediaType)) {
                    try {
                        const targetMsgObj = quotedMsg ? {
                            key: {
                                remoteJid: contextInfo?.remoteJid || fromJid,
                                id: contextInfo?.stanzaId,
                                participant: contextInfo?.participant
                            },
                            message: unwrappedMedia
                        } : msg;

                        const mediaBuffer = await safeDownloadMedia(sock, targetMsgObj).catch(() => null);

                        if (mediaBuffer) {
                            const { Sticker, StickerTypes } = require('wa-sticker-formatter');
                            const sticker = new Sticker(mediaBuffer, {
                                pack: 'Silent Status Bot',
                                author: 'Josva',
                                type: StickerTypes.FULL,
                                quality: 70
                            });

                            const stickerBuffer = await sticker.toBuffer();
                            const sent = await sock.sendMessage(fromJid, { sticker: stickerBuffer }, { quoted: msg });
                            cacheOutgoingMessage(sent);
                            console.log(`[.sticker COMMAND] Sticker created successfully`);
                        }
                    } catch (err) {
                        console.error('.sticker command error:', err);
                    }
                } else {
                    await sendSafeReply(sock, fromJid, { text: '⚠️ Only pictures and videos can be converted to stickers.' }, msg);
                }
                continue;
            }

            // DYNAMIC IN-CHAT COMMANDS (SUDO / OWNER ONLY)
            if (!isFromSudo) continue;

            if (['.forceview', '.resync', '.review'].includes(command)) {
                const count = await forceSweepAndReadStatuses(sock);
                await sendSafeReply(sock, fromJid, { text: `Done! Force-reviewed and resynced ${count} status updates. 🚀` }, msg);
                continue;
            }

            if (command === '.viewall' || command === '.readstatus') {
                const count = await sweepAndReadStatuses(sock);
                await sendSafeReply(sock, fromJid, { text: `Done! Swept and re-viewed ${count} status updates. ✅` }, msg);
                continue;
            }

            if (command === '.status') {
                if (['no-dl', 'on', 'true'].includes(param)) {
                    updateConfig({ AUTO_STATUS_VIEW: 'no-dl' });
                    await sendSafeReply(sock, fromJid, { text: 'Done! Status View: [no-dl] ✅' }, msg);
                } else if (['off', 'false'].includes(param)) {
                    updateConfig({ AUTO_STATUS_VIEW: 'off' });
                    pendingStatusMap.clear();
                    await sendSafeReply(sock, fromJid, { text: 'Done! Status View: [off] 🛑 (Permanently Disabled)' }, msg);
                } else {
                    const currentCfg = getConfig();
                    await sendSafeReply(sock, fromJid, { text: `Current Setting: Status View = [${currentCfg.AUTO_STATUS_VIEW}]\nUsage: .status no-dl | .status off` }, msg);
                }
                continue;
            }

            if (command === '.delete') {
                if (param === 'p') {
                    updateConfig({ ANTI_DELETE: 'p' });
                    await sendSafeReply(sock, fromJid, { text: 'Done! Anti-Delete: [p] (Send to Silent-status / SUDO DM) 🗑️' }, msg);
                } else if (param === 'g') {
                    updateConfig({ ANTI_DELETE: 'g' });
                    await sendSafeReply(sock, fromJid, { text: 'Done! Anti-Delete: [g] (Send to Same Group) 🗑️' }, msg);
                } else if (['off', 'false'].includes(param)) {
                    updateConfig({ ANTI_DELETE: 'off' });
                    await sendSafeReply(sock, fromJid, { text: 'Done! Anti-Delete: [off] 🛑' }, msg);
                } else {
                    const currentCfg = getConfig();
                    await sendSafeReply(sock, fromJid, { text: `Current Setting: Anti-Delete = [${currentCfg.ANTI_DELETE}]\nUsage: .delete p | .delete g | .delete off` }, msg);
                }
                continue;
            }

            if (['.menu', '.settings', '.vars', '.help'].includes(command)) {
                const currentCfg = getConfig();
                const uptimeSec = Math.floor((Date.now() - startTime) / 1000);
                const hours = Math.floor(uptimeSec / 3600);
                const minutes = Math.floor((uptimeSec % 3600) / 60);
                const ramUsage = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);

                const menuText = `⚙️ *BOT SETTINGS & STATUS (v2.0.3)*\n\n` +
                                 `🛡️ *SUDO:* +${botUserJid ? botUserJid.split('@')[0] : 'Owner'}\n` +
                                 `👀 *AUTO STATUS VIEW:* ${currentCfg.AUTO_STATUS_VIEW !== 'off' ? '✅ (' + currentCfg.AUTO_STATUS_VIEW + ')' : '❎ (off)'}\n` +
                                 `🗑️ *ANTI DELETE MSG:* ${currentCfg.ANTI_DELETE !== 'off' ? '✅ (' + currentCfg.ANTI_DELETE + ')' : '❎ (off)'}\n` +
                                 `💾 *RAM USAGE:* ${ramUsage} MB\n` +
                                 `⏱️ *UPTIME:* ${hours}h ${minutes}m\n\n` +
                                 `*Commands:* .alive, .react, .forceview, .sticker, .viewall, .status, .delete, .vv, .save, .wow`.trim();

                await sendSafeReply(sock, fromJid, { text: menuText }, msg);
                continue;
            }

            // =========================================================
            // 4. VIEW-ONCE UNLOCKER (.vv) -> STRICTLY TO Silent-status / SUDO DM
            // =========================================================
            if (command === '.vv') {
                if (!quotedMsg || (!targetVaultGroupJid && !botUserJid)) continue;

                const stanzaId = contextInfo?.stanzaId;
                const cachedMsg = stanzaId ? (recentStatusStore.get(stanzaId) || messageStore.get(stanzaId)) : null;
                const unwrappedVO = unwrapMessage(cachedMsg?.message || quotedMsg);
                const voType = unwrappedVO ? getContentType(unwrappedVO) : null;

                if (['imageMessage', 'videoMessage', 'audioMessage'].includes(voType)) {
                    const mediaNode = unwrappedVO[voType];
                    if (!mediaNode?.mediaKey || (typeof mediaNode.mediaKey === 'object' && Object.keys(mediaNode.mediaKey).length === 0)) {
                        console.log('[.vv COMMAND] Blocked: Empty mediaKey (re-pair with Android browser if on old web session).');
                        continue;
                    }

                    try {
                        const fallbackFromMe = contextInfo?.participant
                            ? (areJidsSameUser(contextInfo.participant, botUserJid) || (botLid && areJidsSameUser(contextInfo.participant, botLid)))
                            : false;

                        const targetMsgObj = {
                            key: cachedMsg?.key || {
                                remoteJid: contextInfo?.remoteJid || fromJid,
                                id: stanzaId,
                                participant: contextInfo?.participant,
                                fromMe: fallbackFromMe
                            },
                            message: unwrappedVO
                        };

                        const buffer = await safeDownloadMedia(sock, targetMsgObj);

                        if (buffer) {
                            const originParticipant = contextInfo?.participant || cachedMsg?.key?.participant || fromJid;
                            const senderName = originParticipant.split('@')[0];
                            const payload = {
                                caption: `🔓 *Unlocked View-Once Media*\n👤 *From:* @${senderName}\n💬 *Origin:* ${isGroup ? 'Group' : 'Private'}`,
                                mentions: [originParticipant]
                            };

                            if (voType === 'imageMessage') {
                                payload.image = buffer;
                                payload.mimetype = mediaNode?.mimetype || 'image/jpeg';
                            } else if (voType === 'videoMessage') {
                                payload.video = buffer;
                                payload.mimetype = mediaNode?.mimetype || 'video/mp4';
                            } else if (voType === 'audioMessage') {
                                payload.audio = buffer;
                                payload.mimetype = mediaNode?.mimetype || 'audio/mp4';
                                payload.ptt = !!mediaNode?.ptt;
                            }

                            await sendToVaultOrSudo(sock, targetVaultGroupJid, botUserJid, payload, '.vv COMMAND');
                        }
                    } catch (err) {
                        console.error('[.vv COMMAND ERROR]:', err?.message || err);
                    }
                } else {
                    console.log('[.vv COMMAND] Quoted message is not valid View-Once media.');
                }
            }

            // =========================================================
            // 5. CONTENT SAVER (.save / .wow) -> STRICTLY TO Silent-status / SUDO DM
            // =========================================================
            if (command === '.save' || command === '.wow') {
                if (!quotedMsg || (!targetVaultGroupJid && !botUserJid)) continue;

                const cmdLabel = `${command} COMMAND`;
                try {
                    const stanzaId = contextInfo?.stanzaId;
                    const cachedMsg = stanzaId ? (recentStatusStore.get(stanzaId) || messageStore.get(stanzaId)) : null;
                    const unwrappedSave = unwrapMessage(cachedMsg?.message || quotedMsg);
                    const saveType = unwrappedSave ? getContentType(unwrappedSave) : null;

                    if (['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'].includes(saveType)) {
                        const fallbackFromMe = contextInfo?.participant
                            ? (areJidsSameUser(contextInfo.participant, botUserJid) || (botLid && areJidsSameUser(contextInfo.participant, botLid)))
                            : false;

                        const targetMsgObj = {
                            key: cachedMsg?.key || {
                                remoteJid: contextInfo?.remoteJid || fromJid,
                                id: stanzaId,
                                participant: contextInfo?.participant,
                                fromMe: fallbackFromMe
                            },
                            message: unwrappedSave
                        };

                        const buffer = await safeDownloadMedia(sock, targetMsgObj);

                        if (buffer) {
                            const payload = {};
                            if (saveType === 'imageMessage') {
                                payload.image = buffer;
                                payload.mimetype = unwrappedSave.imageMessage?.mimetype || 'image/jpeg';
                                if (unwrappedSave.imageMessage?.caption) payload.caption = unwrappedSave.imageMessage.caption;
                            } else if (saveType === 'videoMessage') {
                                payload.video = buffer;
                                payload.mimetype = unwrappedSave.videoMessage?.mimetype || 'video/mp4';
                                if (unwrappedSave.videoMessage?.caption) payload.caption = unwrappedSave.videoMessage.caption;
                            } else if (saveType === 'audioMessage') {
                                payload.audio = buffer;
                                payload.mimetype = unwrappedSave.audioMessage?.mimetype || 'audio/mp4';
                                payload.ptt = !!unwrappedSave.audioMessage?.ptt;
                            } else if (saveType === 'stickerMessage') {
                                payload.sticker = buffer;
                            } else {
                                payload.document = buffer;
                                payload.mimetype = unwrappedSave.documentMessage?.mimetype || 'application/octet-stream';
                                payload.fileName = unwrappedSave.documentMessage?.fileName || 'document';
                            }

                            await sendToVaultOrSudo(sock, targetVaultGroupJid, botUserJid, payload, cmdLabel);
                        }
                    } else {
                        const saveText = unwrappedSave?.conversation || unwrappedSave?.extendedTextMessage?.text || 'Text content';
                        await sendToVaultOrSudo(sock, targetVaultGroupJid, botUserJid, { text: saveText }, cmdLabel);
                    }
                } catch (err) {
                    console.error(`[${cmdLabel} ERROR]:`, err?.message || err);
                }
            }
        }
    });
}

startBot();
