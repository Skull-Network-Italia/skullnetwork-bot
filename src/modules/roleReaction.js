const fs = require('fs');
const { EmbedBuilder } = require('discord.js');

const config = require('../config/env');
const { writeJsonAtomic } = require('../utils/atomicWrite');

const ROLE_LABELS = {
    '🚛': 'ETS2 / ATS',
    '🚜': 'FS22',
    '⚓': 'World of Warships',
    '🚗': 'Assetto Corsa',
    '✈️': 'Microsoft Flight Simulator',
    '🎮': 'Rainbow Six Siege',
    '🛠️': 'Minecraft',
    '💀': 'FiveM',
    '🇧🇬': 'Bulgarian Community',
    '🇩🇪': 'German Community'
};

function buildRoleReactionEmbed(emojis) {
    const lines = emojis.map(emoji => `${emoji} - ${ROLE_LABELS[emoji] || emoji}`).join('\n');
    return new EmbedBuilder()
        .setTitle('🎮 Seleziona i tuoi giochi e le tue community')
        .setDescription(`
Clicca per ricevere o rimuovere il ruolo:
${lines}
        `)
        .setColor(0x2F3136);
}

function buildRoleReactionEmbed() {
    return new EmbedBuilder()
        .setTitle('🎮 Seleziona i tuoi giochi e le tue community')
        .setDescription(`
Clicca per ricevere o rimuovere il ruolo:
🚛 - ETS2 / ATS
🚜 - FS22
⚓ - World of Warships
🚗 - Assetto Corsa
✈️ - Microsoft Flight Simulator
🎮 - Rainbow Six Siege
🛠️ - Minecraft
💀 - FiveM
🇧🇬 - Bulgarian Community
🇩🇪 - German Community
        `)
        .setColor(0x2F3136);
}

async function setupRoleReaction(client) {
    const channelId = config.roleReactionChannelId;
    const configuredRoles = Object.entries(config.roleByEmoji).filter(([, roleId]) => Boolean(roleId));
    let rolesMap = Object.fromEntries(configuredRoles);

    if (config.guildId && configuredRoles.length > 0) {
        const guild = await client.guilds.fetch(config.guildId).catch(() => null);
        const guildRoles = guild ? await guild.roles.fetch().catch(() => null) : null;
        if (guildRoles) {
            rolesMap = Object.fromEntries(configuredRoles.filter(([emoji, roleId]) => {
                if (guildRoles.has(roleId)) return true;
                console.warn(`⚠️ Role reaction: ruolo ${roleId} (${emoji}) non esiste più sul server, ignorato. Aggiorna l'ID nel file .env.`);
                return false;
            }));
        }
    }

    if (!channelId || Object.keys(rolesMap).length === 0) {
        console.warn('⚠️ Role reaction non configurata: canale o ruoli mancanti.');
        return;
    }

    let savedData = {};
    if (fs.existsSync(config.paths.reactionMessageFile)) {
        try {
            savedData = JSON.parse(fs.readFileSync(config.paths.reactionMessageFile, 'utf8'));
        } catch (error) {
            console.warn('⚠️ File del messaggio role reaction non valido, ne verrà creato uno nuovo.', error.message);
        }
    }

    const channel = await client.channels.fetch(channelId).catch(error => {
        console.error(`Errore recupero canale role reaction ${channelId}:`, error);
        return null;
    });
    if (!channel?.isTextBased() || !channel.messages) {
        console.error(`Canale role reaction ${channelId} non trovato o non adatto ai messaggi.`);
        return;
    }

    let message;

    if (savedData.messageId) {
        try {
            message = await channel.messages.fetch(savedData.messageId);
            console.log('✅ Messaggio role reaction recuperato.');
        } catch {
            console.warn('⚠️ Impossibile recuperare il messaggio, ne creo uno nuovo.');
        }
    }

    if (!message) {
        message = await channel.send({ embeds: [buildRoleReactionEmbed(Object.keys(rolesMap))] });
        writeJsonAtomic(config.paths.reactionMessageFile, { messageId: message.id });
        console.log('✅ Nuovo messaggio role reaction creato e salvato.');
    } else {
        await message.edit({ embeds: [buildRoleReactionEmbed(Object.keys(rolesMap))] });
        message = await channel.send({ embeds: [buildRoleReactionEmbed()] });
        fs.writeFileSync(config.paths.reactionMessageFile, JSON.stringify({ messageId: message.id }, null, 2));
        console.log('✅ Nuovo messaggio role reaction creato e salvato.');
    } else {
        await message.edit({ embeds: [buildRoleReactionEmbed()] });
    }

    for (const emoji of Object.keys(rolesMap)) {
        const alreadyPresent = message.reactions.cache.some(reaction => reaction.emoji.name === emoji);
        if (!alreadyPresent) await message.react(emoji);
    }

    async function hydrateReaction(reaction) {
        if (reaction.partial) {
            try {
                await reaction.fetch();
            } catch (error) {
                console.error('Errore fetch reaction partial:', error);
                return false;
            }
        }
        return true;
    }

    client.on('messageReactionAdd', async (reaction, user) => {
        if (!await hydrateReaction(reaction)) return;
        if (reaction.message.id !== message.id || user.bot) return;
        const roleId = rolesMap[reaction.emoji.name];
        if (!roleId) return;
        const member = await reaction.message.guild.members.fetch(user.id).catch(() => null);
        if (!member) return;
        await member.roles.add(roleId).catch(error => console.error(`Errore assegnazione ruolo ${roleId}:`, error.message));
    });

    client.on('messageReactionRemove', async (reaction, user) => {
        if (!await hydrateReaction(reaction)) return;
        if (reaction.message.id !== message.id || user.bot) return;
        const roleId = rolesMap[reaction.emoji.name];
        if (!roleId) return;
        const member = await reaction.message.guild.members.fetch(user.id).catch(() => null);
        if (!member) return;
        await member.roles.remove(roleId).catch(error => console.error(`Errore rimozione ruolo ${roleId}:`, error.message));
    });

    client.on('guildMemberRemove', async member => {
        const trackedReactions = message.reactions.cache.filter(reaction => rolesMap[reaction.emoji.name]);

        for (const reaction of trackedReactions.values()) {
            await reaction.users.remove(member.id).catch(err => {
                console.error(`Errore rimozione reaction ${reaction.emoji.name} per ${member.id}:`, err);
            });
        }
    });
}

module.exports = setupRoleReaction;