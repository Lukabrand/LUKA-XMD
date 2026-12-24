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
        const number = String(ctx.args?.[0] || ctx.text || '').replace(/\D/g, '');
        if (!number || number.length < 8 || number.length > 15) {
            return ctx.reply('❌ Tumia: `.pair 255768619068`\nWeka country code bila +.');
        }
        if (activePairs.has(number)) {
            return ctx.reply('⏳ Pairing ya namba hii inaendelea. Subiri kidogo.');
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
                    ctx.reply(`✅ WhatsApp imeunganishwa kwa mafanikio: ${number}\nSession imehifadhiwa kwenye server.`).catch(() => {});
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
                await ctx.reply(`ℹ️ Namba ${number} tayari ina session iliyounganishwa.\nSession folder: sessions/paired/${number}`);
                activePairs.delete(number);
                return;
            }

            const code = await pairSock.requestPairingCode(number);
            const formatted = String(code).match(/.{1,4}/g)?.join('-') || code;
            await ctx.reply(
                `🔐 *LUKA-XMD PAIRING CODE*\n\n` +
                `📱 Number: ${number}\n` +
                `🔑 Code: *${formatted}*\n\n` +
                `Fungua WhatsApp kwenye simu hiyo:\n` +
                `Linked Devices → Link a Device → Link with phone number instead.\n` +
                `Kisha weka code iliyo juu.\n\n` +
                `⚠️ Usimpe mtu mwingine pairing code yako.`
            );
        } catch (error) {
            activePairs.delete(number);
            if (pairSock) pairSock.end(undefined);
            await ctx.reply(`❌ Pairing imeshindikana: ${error.message}`);
        }
    },
});
