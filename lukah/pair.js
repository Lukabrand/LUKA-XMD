'use strict';

const fs = require('fs');
const path = require('path');
const pino = require('pino');
const NodeCache = require('node-cache');
const { addCmd } = require('../../luka/handlers/loader');
const {
    makeWASocket,
    useMultiFileAuthState,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    Browsers,
} = require('@whiskeysockets/baileys');

const PAIR_DIR = path.join(process.cwd(), 'sessions', 'paired');
const activePairs = new Map();
const silentLogger = pino({ level: 'silent' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const userDevicesCache = new NodeCache({ stdTTL: 600, useClones: false });

function getStatusCode(error) {
    return error?.output?.statusCode || error?.data?.statusCode || error?.statusCode;
}

addCmd({
    name: 'pair',
    aliases: ['paircode', 'getpair'],
    desc: 'Generate a WhatsApp pairing code for a phone number',
    usage: 'pair <countrycode+number>',
    category: 'whatsapp',
    handler: async (ctx) => {
        const number = String(ctx.args?.[0] || ctx.text || '').replace(/\D/g, '');
        if (!number || number.length < 8 || number.length > 15) {
            return ctx.reply('❌ Usage: `.pair 255768619068`\nEnter the country code without the + sign.');
        }
        if (activePairs.has(number)) {
            return ctx.reply('⏳ Pairing is already running for this number. Please wait.');
        }

        const authDir = path.join(PAIR_DIR, number);
        let stopped = false;
        let codeSent = false;
        let restartCount = 0;
        let sock = null;
        let saveQueue = Promise.resolve();
        let expiryTimer = null;
        activePairs.set(number, true);

        const finish = () => {
            if (stopped) return;
            stopped = true;
            clearTimeout(expiryTimer);
            activePairs.delete(number);
        };

        const connect = async (isRestart = false) => {
            const { state, saveCreds } = await useMultiFileAuthState(authDir);
            if (!isRestart && state.creds.registered) {
                finish();
                await ctx.reply(`ℹ️ This number already has a saved linked session.\nSession: sessions/paired/${number}`);
                return;
            }

            const { version } = await fetchLatestBaileysVersion();
            const currentSock = makeWASocket({
                version,
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, silentLogger),
                },
                logger: silentLogger,
                printQRInTerminal: false,
                browser: Browsers.macOS('Chrome'),
                markOnlineOnConnect: true,
                syncFullHistory: false,
                shouldSyncHistoryMessage: () => false,
                generateHighQualityLinkPreview: false,
                connectTimeoutMs: 30_000,
                defaultQueryTimeoutMs: 30_000,
                keepAliveIntervalMs: 15_000,
                userDevicesCache,
            });
            sock = currentSock;

            currentSock.ev.on('creds.update', () => {
                saveQueue = saveQueue.then(() => saveCreds()).catch(error => {
                    console.error('[PAIR] Credentials save failed:', error.message);
                });
            });

            if (!isRestart && !codeSent) {
                let requested = false;
                let resolveCode;
                let rejectCode;
                const codePromise = new Promise((resolve, reject) => {
                    resolveCode = resolve;
                    rejectCode = reject;
                });
                const codeTimeout = setTimeout(() => rejectCode(new Error('WhatsApp connection timed out before a pairing code could be requested.')), 30_000);

                const onReadyForCode = async (update) => {
                    if (!update.qr || requested || stopped) return;
                    requested = true;
                    try {
                        const code = await currentSock.requestPairingCode(number);
                        codeSent = true;
                        clearTimeout(codeTimeout);
                        resolveCode(code);
                    } catch (error) {
                        clearTimeout(codeTimeout);
                        rejectCode(error);
                    }
                };
                currentSock.ev.on('connection.update', onReadyForCode);

                try {
                    const code = await codePromise;
                    currentSock.ev.off('connection.update', onReadyForCode);
                    const formatted = String(code).match(/.{1,4}/g)?.join('-') || code;
                    await ctx.reply(
                        `🔐 *LUKA-XMD PAIRING CODE*\n\n` +
                        `📱 Number: ${number}\n` +
                        `🔑 Code: *${formatted}*\n\n` +
                        `Open WhatsApp on this phone:\n` +
                        `Settings → Linked Devices → Link a Device → Link with phone number instead.\n` +
                        `Enter the code above and keep this process running until linking finishes.\n\n` +
                        `⚠️ Never share your pairing code with anyone.`
                    );
                    expiryTimer = setTimeout(() => {
                        if (!stopped) {
                            finish();
                            try { currentSock.end(new Error('Pairing timed out')); } catch {}
                            ctx.reply('⌛ Pairing timed out. Run `.pair` again to get a new code.').catch(() => {});
                        }
                    }, 3 * 60 * 1000);
                } catch (error) {
                    currentSock.ev.off('connection.update', onReadyForCode);
                    throw error;
                }
            }

            currentSock.ev.on('connection.update', async ({ connection, lastDisconnect, passkeyRequired }) => {
                if (stopped || sock !== currentSock) return;

                if (passkeyRequired) {
                    finish();
                    await ctx.reply('❌ WhatsApp requested a passkey confirmation that this Baileys pairing flow cannot complete. Try linking with a QR code instead.');
                    try { currentSock.end(); } catch {}
                    return;
                }

                if (connection === 'open') {
                    finish();
                    await saveQueue;
                    await ctx.reply(`✅ *WhatsApp linked successfully!*\n\nNumber: ${number}\nSession saved: sessions/paired/${number}`);
                    return;
                }

                if (connection === 'close') {
                    const statusCode = getStatusCode(lastDisconnect?.error);
                    if (statusCode === DisconnectReason.restartRequired && restartCount < 3) {
                        restartCount++;
                        await saveQueue;
                        await sleep(500);
                        if (!stopped && sock === currentSock) {
                            try { await connect(true); }
                            catch (error) {
                                finish();
                                await ctx.reply(`❌ Could not resume the WhatsApp connection after pairing: ${error.message}`);
                            }
                        }
                        return;
                    }

                    finish();
                    if (statusCode === DisconnectReason.loggedOut) {
                        fs.rmSync(authDir, { recursive: true, force: true });
                        await ctx.reply('❌ WhatsApp rejected or logged out this session. Run `.pair` again to start a fresh pairing.');
                    } else if (codeSent) {
                        await ctx.reply(`❌ WhatsApp connection closed before linking completed (code: ${statusCode || 'unknown'}). Please run \.pair again.`);
                    }
                }
            });
        };

        try {
            fs.mkdirSync(authDir, { recursive: true });
            await connect(false);
        } catch (error) {
            finish();
            if (sock) {
                try { sock.end(); } catch {}
            }
            await ctx.reply(`❌ Pairing failed: ${error.message}`);
        }
    },
});
