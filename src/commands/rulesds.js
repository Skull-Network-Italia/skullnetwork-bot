const { EmbedBuilder } = require('discord.js');

module.exports = async function handleRulesDsCommand(message) {
    if (!message.guild) {
        return;
    }

    if (message.author.id !== message.guild.ownerId) {
        return message.reply('❌ This command can only be used by the server owner.');
    }

    const embed = new EmbedBuilder()
        .setColor(0x0b3b73)
        .setTitle('📜 Discord Rules')
        .setDescription('Mandatory rules for maintaining a safe, respectful, and transparent environment. Access to the community implies full acceptance of these rules.')
        .addFields(
            {
                name: '1) 🔒 General behavior',
                value: [
                    '• **Mutual respect:** insults, threats, discrimination, and harassment are prohibited.',
                    '• **Prohibited content:** NSFW, illegal, extremist, or hate-inciting content is strictly forbidden.',
                    '• **No spam/flooding:** no repetitive messages, unauthorized advertising, or unauthorized bots.'
                ].join('\n')
            },
            {
                name: '2) 📢 Channels, DMs, and user protection',
                value: [
                    '• **Correct channel usage:** use each channel according to its purpose.',
                    '• **Persistent DMs prohibited:** do not privately message users who do not wish to be contacted.',
                    '• **Protection of users aged 16–18:** grooming, coercion, pressure, or inappropriate contact toward minors is strictly forbidden.',
                    '• **Sensitive data:** do not request passwords or personal information from other members.',
                    '• **Ticket access:** you can open reports only after registering and logging into the website.',
                    '• **Important note:** if you receive unwanted messages, do not reply and report them to staff with screenshots, timestamps, and user IDs.'
                ].join('\n')
            },
            {
                name: '3) ⚖️ Reports, moderation, and sanctions',
                value: [
                    '• **Reports:** submit details and evidence directly via the website using the **Ticket** option.',
                    '  ◦ To submit a ticket, you must be registered and logged into the website.',
                    '  ◦ Include username, Discord ID, description, and evidence.',
                    '  ◦ Keep original conversations unchanged.',
                    '• **Possible sanctions:** warning, mute/kick/temporary ban, or permanent ban for severe or repeated violations.',
                    '• **Appeal:** you may request a staff review with explanation and supporting evidence.'
                ].join('\n')
            }
        )
        .setFooter({ text: 'These rules comply with Discord Terms of Service and Community Guidelines and may be updated over time.' })
        .setTimestamp();

    await message.channel.send({ embeds: [embed] });
    return message.reply('✅ Rules successfully sent in embed format.');
};