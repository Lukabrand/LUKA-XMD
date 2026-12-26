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
} = require('@whiskeysockets/baileys');

const PAIR_DIR = path.join(process.cwd(), 'sessions', 'paired');
const activePairs = new Map();
const silentLogger = pino({ level: 'silent' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

addCmd({
    name: 'pair',
    aliases: ['paircode', 'getpair'],
    desc: 'Generate a WhatsApp pairing code for a phone number',
    usage: 'pair <countrycode+number>',
    category: 'whatsapp',
    handler: async (ctx) => {
        await ctx.react('🤖');
        const number = String(ctx.args?.[0] || ctx.text || '').replace(/\D/g, '');
        if (!number || number.length < 8 || number.length > 15) {
            return ctx.reply('❌ Usage: `.pair 255768619068`\nEnter the country code without the + sign.');
        }
        if (activePairs.has(number)) {
            return ctx.reply('⏳ Pairing is already in progress for this number. Please wait.');
        }

        const authDir = path.join(PAIR_DIR, number);
        let pairSock;
        activePairs.set(number, true);

        try {
            fs.mkdirSync(authDir, { recursive: true });
            const { state, saveCreds } = await useMultiFileAuthState(authDir);
            const { version } = await fetchLatestBaileysVersion();
            pairSock = makeWASocket({
                version,
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, silentLogger),
                },
                logger: silentLogger,
                browser: ['LUKA-XMD', 'Chrome', '121.0.0'],
                printQRInTerminal: false,
                markOnlineOnConnect: false,
                syncFullHistory: false,
                shouldSyncHistoryMessage: () => false,
                connectTimeoutMs: 30_000,
                defaultQueryTimeoutMs: 30_000,
                keepAliveIntervalMs: 15_000,
                userDevicesCache: new NodeCache({ stdTTL: 600, useClones: false }),
            });

            pairSock.ev.on('creds.update', saveCreds);
            pairSock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
                if (connection === 'open') {
                    ctx.reply(`✅ WhatsApp connected successfully: ${number}\nThe session has been saved on the server.`).catch(() => {});
                    activePairs.delete(number);
                }
                if (connection === 'close') {
                    const code = lastDisconnect?.error?.output?.statusCode;
                    if (code === DisconnectReason.loggedOut) {
                        fs.rmSync(authDir, { recursive: true, force: true });
                    }
                    activePairs.delete(number);
                }
            });

            await sleep(1500);
            if (state.creds.registered) {
                await ctx.reply(`ℹ️ Number ${number} already has a linked session.\nSession folder: sessions/paired/${number}`);
                activePairs.delete(number);
                return;
            }

            const code = await pairSock.requestPairingCode(number);
            const formatted = String(code).match(/.{1,4}/g)?.join('-') || code;
            await ctx.reply(
                `🔐 *LUKA-XMD PAIRING CODE*\n\n` +
                `📱 Number: ${number}\n` +
                `🔑 Code: *${formatted}*\n\n` +
                `Open WhatsApp on that phone:\n` +
                `Linked Devices → Link a Device → Link with phone number instead.\n` +
                `Then enter the code shown above.\n\n` +
                `⚠️ Never share your pairing code with anyone.`
            );
        } catch (error) {
            activePairs.delete(number);
            if (pairSock) pairSock.end(undefined);
            await ctx.reply(`❌ Pairing failed: ${error.message}`);
        }
    },
});
