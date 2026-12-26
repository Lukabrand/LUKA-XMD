'use strict';

const { addCmd } = require('../../luka/handlers/loader');
const config = require('../../luka/config/settings');

const FEATURES = [
    ['📥', 'Media Downloader', 'Download videos from supported social media platforms.'],
    ['🎵', 'Music Player', 'Search and play your favorite songs.'],
    ['🎬', 'Video Search', 'Search for videos online.'],
    ['👥', 'Group Management', 'Manage group members and settings.'],
    ['📢', 'Tag All Members', 'Mention all group members in one message.'],
    ['🔗', 'Group Link', 'Get and manage the group invite link.'],
    ['🛡️', 'Anti-Delete', 'Save messages that are deleted.'],
    ['👁️', 'Anti-ViewOnce', 'View View Once media received by the bot.'],
    ['✏️', 'Anti-Edit', 'Keep a copy of edited messages.'],
    ['📵', 'Anti-Call', 'Manage and block unwanted WhatsApp calls.'],
    ['📸', 'Auto View Status', 'Automatically view WhatsApp statuses.'],
    ['💚', 'Auto React Status', 'Automatically react to WhatsApp statuses.'],
    ['🤖', 'AI Chat', 'Chat with the bot using AI.'],
    ['🖼️', 'Image Tools', 'Work with and transform images.'],
    ['🔗', 'Media to URL', 'Upload supported media and get a shareable link.'],
    ['🎭', 'Media Effects', 'Apply effects to supported media.'],
    ['📇', 'Contact Tools', 'Create and share contact cards.'],
    ['ℹ️', 'Bot Information', 'View information about the bot.'],
    ['⚙️', 'Custom Settings', 'Customize available bot settings.'],
    ['👑', 'Owner Controls', 'Access owner tools and bot administration.'],
];

addCmd({
    name: 'features',
    aliases: ['feature', 'botfeatures'],
    desc: 'Show the main features of LUKA-XMD',
    category: 'general',
    handler: async (ctx) => {
        await ctx.react('⚡');
        const botName = config.BOT_NAME || 'LUKA-XMD';
        const prefix = config.BOT_PREFIX || '.';

        const lines = FEATURES.map(([icon, name, description], index) =>
            `${String(index + 1).padStart(2, '0')}. ${icon} *${name}*\n    ${description}`
        );

        const message =
            `╭━━〔 *${botName} FEATURES* 〕━━╮\n\n` +
            lines.join('\n\n') +
            `\n\n╰━━━━━━━━━━━━━━━━━━╯\n` +
            `Use *${prefix}menu* to explore commands.\n` +
            `ᴘᴏᴡᴇʀᴇᴅ ʙʏ ʟᴜᴋᴀʙʀᴀɴᴅ`;

        await ctx.reply(message);
    },
});

