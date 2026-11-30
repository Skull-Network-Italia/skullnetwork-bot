const { Client, GatewayIntentBits, ChannelType, PermissionFlagsBits, Partials, MessageFlags } = require('discord.js');
const cron = require('cron');
const fs = require('fs');
const { setTimeout: sleep } = require('node:timers/promises');

const config = require('./config/env');
const { writeJsonAtomic } = require('./utils/atomicWrite');
const updateMemberCount = require('./modules/updateMemberCount');
const welcome = require('./modules/welcome');
const setupRoleReaction = require('./modules/roleReaction');
const { checkLiveStatus } = require('./modules/twitchLiveChecker');
const { registerSlashCommands, createSlashHandler } = require('./commands/slash');
const { bootstrapConvogli, handleConvogliInteraction } = require('./modules/convogli');
const { bootstrapTickets, handleTicketInteraction } = require('./modules/tickets');
const { startReminders } = require('./scheduler/reminders');
const { createLanguageModerator } = require('./modules/languageModeration');

function loadForbiddenPatterns() {
    const rawPatterns = JSON.parse(fs.readFileSync(config.paths.forbiddenLinksFile, 'utf8'));
    if (!Array.isArray(rawPatterns)) return [];

    return rawPatterns.flatMap(pattern => {
        if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > 200) return [];
        try {
            return [new RegExp(pattern, 'i')];
        } catch (error) {
            console.warn(`Pattern link vietato non valido ignorato: "${pattern}"`, error.message);
            return [];
        }
    });
}

const forbiddenPatterns = loadForbiddenPatterns();
const moderateLanguage = createLanguageModerator(config);

let userViolations = {};
let bans = {};
if (fs.existsSync(config.paths.bansFile)) {
    bans = JSON.parse(fs.readFileSync(config.paths.bansFile, 'utf8'));
}

const AUDIT_MEMBER_KICK = 20;
const AUDIT_MEMBER_BAN_ADD = 22;
const AUDIT_MEMBER_MOVE = 26;
const GOOD_MORNING_MESSAGE = 'La Skull Network Italia vi da il buongiorno e vi invita a prendere il vostro teschio dal comodino e ad offrirgli un buon caffè';
const GOOD_NIGHT_MESSAGE = 'La Skull Network Italia vi augura una buona notte riponete i vostri teschi nel comodino';
const privateVoiceChannels = new Map();
const privateVoiceCleanupTimeouts = new Map();

async function sendDailyChannelMessage(client, messageText) {
    const channel = client.channels.cache.get(config.dailyGreetingChannelId)
        || await client.channels.fetch(config.dailyGreetingChannelId).catch(() => null);

    if (!channel || !channel.isTextBased()) {
        console.error(`Canale non trovato o non testuale per messaggio programmato: ${config.dailyGreetingChannelId}`);
        return;
    }

    await channel.send(messageText);
}

function isDailyGreetingMessage(content) {
    return content === GOOD_MORNING_MESSAGE || content === GOOD_NIGHT_MESSAGE;
}

async function clearDailyGreetingMessages(client) {
    if (!config.dailyGreetingChannelId) return;

    const channel = client.channels.cache.get(config.dailyGreetingChannelId)
        || await client.channels.fetch(config.dailyGreetingChannelId).catch(() => null);

    if (!channel || !channel.isTextBased()) {
        console.error(`Canale non trovato o non testuale per pulizia messaggi programmati: ${config.dailyGreetingChannelId}`);
        return;
    }

    let deletedCount = 0;
    let lastMessageId;

    while (true) {
        const options = { limit: 100 };
        if (lastMessageId) options.before = lastMessageId;

        const messages = await channel.messages.fetch(options).catch(() => null);
        if (!messages || messages.size === 0) break;

        for (const message of messages.values()) {
            if (message.author.id !== client.user.id) continue;
            if (!isDailyGreetingMessage(message.content)) continue;

            const deleted = await message.delete().then(() => true).catch(() => false);
            if (deleted) deletedCount += 1;
        }

        lastMessageId = messages.last().id;
    }

    if (deletedCount > 0) {
        console.log(`🧹 Pulizia messaggi giornalieri completata: rimossi ${deletedCount} messaggi.`);
    }
}

async function clearChannelMessagesHourly(client, channelId) {
    const channel = client.channels.cache.get(channelId)
        || await client.channels.fetch(channelId).catch(() => null);

    if (!channel || !channel.isTextBased()) {
        console.error(`Canale non trovato o non testuale per pulizia oraria: ${channelId}`);
        return;
    }

    let deletedCount = 0;
    let lastMessageId;

    while (true) {
        const options = { limit: 100 };
        if (lastMessageId) options.before = lastMessageId;

        const messages = await channel.messages.fetch(options).catch(() => null);
        if (!messages || messages.size === 0) break;

        const deletableMessages = messages.filter(message => !message.pinned);
        if (deletableMessages.size === 0) {
            lastMessageId = messages.last().id;
            continue;
        }

        const recentMessages = deletableMessages.filter(message => Date.now() - message.createdTimestamp < 14 * 24 * 60 * 60 * 1000);
        const oldMessages = deletableMessages.filter(message => Date.now() - message.createdTimestamp >= 14 * 24 * 60 * 60 * 1000);

        if (recentMessages.size > 0) {
            const bulkDeleted = await channel.bulkDelete(recentMessages, true).catch(() => null);
            if (bulkDeleted) deletedCount += bulkDeleted.size;
        }

        for (const message of oldMessages.values()) {
            const deleted = await message.delete().then(() => true).catch(() => false);
            if (deleted) deletedCount += 1;
        }

        lastMessageId = messages.last().id;
    }

    if (deletedCount > 0) {
        console.log(`🧹 Pulizia oraria canale ${channelId}: rimossi ${deletedCount} messaggi.`);
    }
}

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.GuildVoiceStates
    ],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

async function sendMemberLogEmbed(guild, embed) {
    if (!config.memberLogChannelId) return;

    const logChannel = guild.channels.cache.get(config.memberLogChannelId)
        || await guild.channels.fetch(config.memberLogChannelId).catch(() => null)
        || await client.channels.fetch(config.memberLogChannelId).catch(() => null);

    if (!logChannel || !logChannel.isTextBased()) return;
    await logChannel.send({ embeds: [embed] });
}

function clearPrivateVoiceCleanup(channelId) {
    const timeout = privateVoiceCleanupTimeouts.get(channelId);
    if (timeout) {
        clearTimeout(timeout);
        privateVoiceCleanupTimeouts.delete(channelId);
    }
}

function isManagedPrivateVoiceChannel(channel) {
    return Boolean(
        channel
        && channel.type === ChannelType.GuildVoice
        && channel.parentId === config.privateVoiceCategoryId
    );
}

function inferPrivateVoiceOwnerId(channel) {
    if (!channel || !channel.permissionOverwrites) return null;

    const guildOwnerId = channel.guild.ownerId;
    const ownerOverwrite = channel.permissionOverwrites.cache.find(overwrite => {
        if (overwrite.type !== 1) return false;
        if (overwrite.id === guildOwnerId) return false;
        return overwrite.allow.has(PermissionFlagsBits.ManageChannels) && overwrite.allow.has(PermissionFlagsBits.Connect);
    });

    return ownerOverwrite?.id || null;
}

function getPrivateVoiceOwnerId(channel) {
    const trackedOwnerId = privateVoiceChannels.get(channel.id);
    if (trackedOwnerId) return trackedOwnerId;

    const inferredOwnerId = inferPrivateVoiceOwnerId(channel);
    if (inferredOwnerId) {
        privateVoiceChannels.set(channel.id, inferredOwnerId);
    }

    return inferredOwnerId;
}

async function bootstrapPrivateVoiceChannels(client) {
    for (const guild of client.guilds.cache.values()) {
        const channels = guild.channels.cache.size > 0
            ? guild.channels.cache
            : await guild.channels.fetch().catch(() => null);

        if (!channels) continue;

        for (const channel of channels.values()) {
            if (!isManagedPrivateVoiceChannel(channel)) continue;

            getPrivateVoiceOwnerId(channel);

            if (channel.members.size === 0) {
                schedulePrivateVoiceCleanup(channel);
            }
        }
    }
}

function schedulePrivateVoiceCleanup(channel) {
    clearPrivateVoiceCleanup(channel.id);

    const timeout = setTimeout(async () => {
        const freshChannel = channel.guild.channels.cache.get(channel.id)
            || await channel.guild.channels.fetch(channel.id).catch(() => null);

        if (!freshChannel || freshChannel.type !== ChannelType.GuildVoice) {
            privateVoiceChannels.delete(channel.id);
            clearPrivateVoiceCleanup(channel.id);
            return;
        }

        if (freshChannel.members.size > 0) return;

        await freshChannel.delete('Canale vocale privato inattivo.').catch(() => null);
        privateVoiceChannels.delete(channel.id);
        clearPrivateVoiceCleanup(channel.id);
    }, config.privateVoiceInactivityMs);

    privateVoiceCleanupTimeouts.set(channel.id, timeout);
}

async function createPrivateVoiceChannel(message) {
    const ownerId = message.author.id;
    const guildOwnerId = message.guild.ownerId;

    const existingChannelId = [...privateVoiceChannels.entries()].find(([, channelOwnerId]) => channelOwnerId === ownerId)?.[0];
    if (existingChannelId) {
        const existingChannel = message.guild.channels.cache.get(existingChannelId)
            || await message.guild.channels.fetch(existingChannelId).catch(() => null);

        if (existingChannel) {
            return message.reply(`Hai già un canale vocale privato: ${existingChannel}.`);
        }

        privateVoiceChannels.delete(existingChannelId);
    }

    const category = message.guild.channels.cache.get(config.privateVoiceCategoryId)
        || await message.guild.channels.fetch(config.privateVoiceCategoryId).catch(() => null);

    if (!category || category.type !== ChannelType.GuildCategory) {
        return message.reply('❌ Categoria dei vocali privati non trovata. Contatta un admin.');
    }

    const channel = await message.guild.channels.create({
        name: `🔒 Privato di ${message.member.displayName}`,
        type: ChannelType.GuildVoice,
        parent: config.privateVoiceCategoryId,
        permissionOverwrites: [
            { id: message.guild.roles.everyone, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.Connect] },
            {
                id: ownerId,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.Connect,
                    PermissionFlagsBits.Speak,
                    PermissionFlagsBits.Stream,
                    PermissionFlagsBits.MoveMembers,
                    PermissionFlagsBits.ManageChannels
                ]
            },
            {
                id: guildOwnerId,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.Connect,
                    PermissionFlagsBits.Speak,
                    PermissionFlagsBits.Stream,
                    PermissionFlagsBits.MoveMembers,
                    PermissionFlagsBits.ManageChannels
                ]
            }
        ]
    });

    privateVoiceChannels.set(channel.id, ownerId);
    schedulePrivateVoiceCleanup(channel);
    await message.reply(`✅ Ho creato ${channel}. È visibile a tutti ma può entrarci solo il creatore. Puoi spostare utenti nel canale e, una volta dentro, otterranno accesso a voce e condivisione schermo.` );
}

async function isRecentModerationAction(guild, eventType, userId) {
    const auditLogs = await guild.fetchAuditLogs({ type: eventType, limit: 1 }).catch(() => null);
    const entry = auditLogs?.entries.first();
    if (!entry || entry.target?.id !== userId) return false;
    return Date.now() - entry.createdTimestamp < 5000;
}

async function wasMovedByAllowedUser(guild, movedUserId, allowedUserIds) {
    const auditLogs = await guild.fetchAuditLogs({ type: AUDIT_MEMBER_MOVE, limit: 6 }).catch(() => null);
    // null = non verificabile (permessi mancanti o audit log non disponibile)
    if (!auditLogs) return null;

    const now = Date.now();
    for (const entry of auditLogs.entries.values()) {
        const isRecent = now - entry.createdTimestamp < 8000;
        if (!isRecent) continue;
        if (entry.target?.id !== movedUserId) continue;
        if (!allowedUserIds.has(entry.executor?.id)) continue;
        return true;
    }

    return false;
}

client.once('clientReady', async () => {
    console.log(`✅ SkullBot online come ${client.user.tag}`);

    await updateMemberCount(client).catch(error => console.error('Errore aggiornamento conteggio membri:', error));
    const memberJob = new cron.CronJob('*/5 * * * *', () => updateMemberCount(client).catch(error => console.error('Errore aggiornamento conteggio membri:', error)));
    memberJob.start();

    setInterval(() => {
        Promise.resolve(checkLiveStatus(client)).catch(error => console.error('Errore controllo live Twitch:', error));
    }, 60000);

    if (!config.dailyGreetingChannelId) {
        console.error('DAILY_GREETING_CHANNEL_ID mancante nel file .env: messaggi programmati disattivati.');
    } else {
        const goodMorningJob = new cron.CronJob(
        '30 7 * * *',
        () => sendDailyChannelMessage(client, GOOD_MORNING_MESSAGE).catch(error => console.error('Errore invio buongiorno programmato:', error)),
        null,
        true,
        'Europe/Rome'
    );
        goodMorningJob.start();

        const goodNightJob = new cron.CronJob(
        '0 23 * * *',
        () => sendDailyChannelMessage(client, GOOD_NIGHT_MESSAGE).catch(error => console.error('Errore invio buonanotte programmata:', error)),
        null,
        true,
        'Europe/Rome'
    );
        goodNightJob.start();

        const clearGreetingsJob = new cron.CronJob(
            '0 */12 * * *',
            () => clearDailyGreetingMessages(client).catch(error => console.error('Errore pulizia messaggi buongiorno/buonanotte:', error)),
            null,
            true,
            'Europe/Rome'
        );
        clearGreetingsJob.start();

    }

    await registerSlashCommands(client, config).catch(error => console.error('Errore registrazione slash command:', error));
    await setupRoleReaction(client);
    await bootstrapPrivateVoiceChannels(client);
    await bootstrapTickets(client, config);

    const hasConvogliChannels = Boolean(config.channels.inviti && config.channels.calendario);
    const hasConvogliModeration = Boolean(config.ownerId || config.staffRoleId);

    if (!hasConvogliChannels || !hasConvogliModeration) {
        console.warn('Configurazione convogli incompleta: imposta CHANNEL_INVITI_ID, CHANNEL_CALENDARIO_ID e almeno uno tra OWNER_ID o STAFF_ROLE_ID.');
    } else {
        await bootstrapConvogli(client, config).catch(error => console.error('Errore bootstrap convogli:', error));
        startReminders(client, config);
    }

    if (!config.hourlyCleanupChannelId) {
        console.error('HOURLY_CLEANUP_CHANNEL_ID mancante nel file .env: pulizia oraria disattivata.');
    } else {
        const hourlyCleanupJob = new cron.CronJob(
            '0 * * * *',
            () => clearChannelMessagesHourly(client, config.hourlyCleanupChannelId).catch(error => console.error('Errore pulizia oraria canale:', error)),
            null,
            true,
            'Europe/Rome'
        );
        hourlyCleanupJob.start();
    }
});

client.on('guildMemberAdd', welcome);

client.on('guildMemberRemove', async member => {
    try {
        await sleep(1500);

        const wasKicked = await isRecentModerationAction(member.guild, AUDIT_MEMBER_KICK, member.id);
        const wasBanned = await isRecentModerationAction(member.guild, AUDIT_MEMBER_BAN_ADD, member.id);
        if (wasBanned) return;

        const embed = {
            color: wasKicked ? 0xffa500 : 0xff0000,
            title: wasKicked ? '👢 Utente espulso dal server' : '🚪 Utente uscito dal server',
            description: `<@${member.id}> (**${member.user?.tag || 'Utente sconosciuto'}**)`,
            fields: [
                { name: 'User ID', value: member.id, inline: true },
                { name: 'Azione', value: wasKicked ? 'Espulsione (Kick)' : 'Uscita volontaria', inline: true }
            ],
            timestamp: new Date().toISOString()
        };

        await sendMemberLogEmbed(member.guild, embed);
    } catch (err) {
        console.error('Errore log uscita/espulsione:', err);
    }
});

client.on('guildBanAdd', async ban => {
    const embed = {
        color: 0x8b0000,
        title: '🔨 Utente bannato',
        description: `<@${ban.user.id}> (**${ban.user.tag}**)`,
        fields: [
            { name: 'User ID', value: ban.user.id, inline: true },
            { name: 'Azione', value: 'Ban', inline: true }
        ],
        timestamp: new Date().toISOString()
    };

    await sendMemberLogEmbed(ban.guild, embed);
});

client.on('voiceStateUpdate', async (oldState, newState) => {
    const oldChannel = oldState.channel;
    const destinationChannel = newState.channel;
    const member = newState.member || oldState.member;

    if (!member || member.user.bot) return;

    if (isManagedPrivateVoiceChannel(oldChannel) && oldState.channelId !== newState.channelId) {
        schedulePrivateVoiceCleanup(oldChannel);

        const previousOwnerId = getPrivateVoiceOwnerId(oldChannel);
        const previousGuildOwnerId = oldChannel.guild.ownerId;
        const shouldCleanupMovedMemberOverwrite = oldState.id !== previousOwnerId && oldState.id !== previousGuildOwnerId;
        if (shouldCleanupMovedMemberOverwrite) {
            await oldChannel.permissionOverwrites.delete(oldState.id).catch(() => null);
        }
    }

    if (!destinationChannel) return;

    if (isManagedPrivateVoiceChannel(destinationChannel)) {
        clearPrivateVoiceCleanup(destinationChannel.id);
    }

    const ownerId = getPrivateVoiceOwnerId(destinationChannel);
    if (!ownerId || oldState.channelId === destinationChannel.id) return;

    const guildOwnerId = destinationChannel.guild.ownerId;
    const isAllowedUser = newState.id === ownerId || newState.id === guildOwnerId;
    if (isAllowedUser) return;

        // Se l'utente viene spostato da un altro canale vocale da chi ha i permessi,
    // aggiungiamo un permesso esplicito per permettere lo spostamento senza disconnessione.
    const wasMovedFromAnotherVoiceChannel = Boolean(oldState.channelId && oldState.channelId !== destinationChannel.id);
    if (wasMovedFromAnotherVoiceChannel) {
        const allowedMovers = new Set([ownerId, guildOwnerId]);
        const movedByAllowedUser = await wasMovedByAllowedUser(destinationChannel.guild, newState.id, allowedMovers);
        const couldNotValidateMove = movedByAllowedUser === null;
        if (movedByAllowedUser === false) {
            await newState.disconnect('Canale vocale privato: puoi entrare solo se vieni spostato dal proprietario del canale o dal proprietario del server.').catch(() => null);
            return;
        }

        // Se non possiamo validare via audit log, non blocchiamo il move per non impedire il lavoro del proprietario.
        if (couldNotValidateMove) {
            console.warn(`Impossibile validare audit log move per ${newState.id} in ${destinationChannel.id}.`);
        }

        await destinationChannel.permissionOverwrites.edit(newState.id, {
            ViewChannel: true,
            Connect: true,
            Speak: true,
            Stream: true
        }).catch(() => null);
        return;
    }

    await newState.disconnect('Canale vocale privato: accesso consentito solo al proprietario del canale e al proprietario del server.').catch(() => null);
});

client.on('channelDelete', channel => {
    if (!privateVoiceChannels.has(channel.id)) return;
    privateVoiceChannels.delete(channel.id);
    clearPrivateVoiceCleanup(channel.id);
});

const handleSlashCommand = createSlashHandler({ client, config, createPrivateVoiceChannel });

client.on('interactionCreate', async interaction => {
    try {
        if (await handleSlashCommand(interaction)) return;

        const ticketHandled = await handleTicketInteraction(interaction, config);
        if (ticketHandled) return;

        const handled = await handleConvogliInteraction(interaction, client, config);
        if (handled) return;
    } catch (error) {
        console.error('Errore gestione interaction convogli:', error);

        if (interaction.isRepliable()) {
            const payload = { content: `Errore: ${error.message || 'operazione non riuscita.'}`, flags: MessageFlags.Ephemeral };
            if (interaction.deferred || interaction.replied) {
                await interaction.followUp(payload).catch(() => null);
            } else {
                await interaction.reply(payload).catch(() => null);
            }
        }
    }
});

// Owner del server, staff e chi puo' gestire i messaggi non sono soggetti al filtro dei link vietati.
function isExemptFromLinkFilter(message) {
    const member = message.member;
    if (!member) return false;
    if (message.author.id === message.guild.ownerId || message.author.id === config.ownerId) return true;
    if (config.staffRoleId && member.roles.cache.has(config.staffRoleId)) return true;
    if (config.ticketStaffRoleId && member.roles.cache.has(config.ticketStaffRoleId)) return true;
    return member.permissions.has(PermissionFlagsBits.ManageMessages);
}

client.on('messageCreate', async message => {
    if (message.author.bot || !message.guild) return;

    try {
        if (await moderateLanguage(message, client)) return;

        if (!isExemptFromLinkFilter(message) && forbiddenPatterns.some(pattern => pattern.test(message.content))) {
            try {
                await message.delete();
                const userId = message.author.id;
                userViolations[userId] = (userViolations[userId] || 0) + 1;

                const logChannel = client.channels.cache.get(config.logChannelId);
                if (logChannel) {
                    logChannel.send({
                        content: `⚠️ Link vietato inviato da <@${userId}> (${message.author.tag}) - Tentativo ${userViolations[userId]}/3\nContenuto: \`${message.content.replace(/`/g, '')}\``.slice(0, 1900),
                        allowedMentions: { parse: [] }
                    });
                }

                await message.channel.send({
                    content: `🚫 <@${userId}>, non è consentito pubblicare link non autorizzati. Tentativo ${userViolations[userId]}/3.`,
                    allowedMentions: { users: [userId] }
                });

                if (userViolations[userId] >= 3 && !bans[userId]) {
                    await message.guild.members.ban(userId, { reason: 'Link non autorizzati (3 violazioni)' });
                    bans[userId] = { tag: message.author.tag, timestamp: new Date().toISOString(), reason: 'Link non autorizzati (3 violazioni)' };
                    writeJsonAtomic(config.paths.bansFile, bans);
                    if (logChannel) logChannel.send(`🔨 <@${userId}> è stato **bannato permanentemente** per spam di link non autorizzati.`);
                    delete userViolations[userId];
                }
            } catch (err) {
                console.error('Errore gestione link vietato:', err);
            }
            return;
        }
    } catch (err) {
        console.error('Errore gestione messageCreate:', err);
    }
});

if (!config.discordToken) {
    throw new Error('DISCORD_TOKEN mancante nel file .env');
}

client.login(config.discordToken);
