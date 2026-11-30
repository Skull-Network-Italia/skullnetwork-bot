const { EmbedBuilder } = require('discord.js');
const { loadConvogli, saveConvogli, refreshCalendarMessage } = require('./calendar');
const { disableComponents } = require('./modal');
const { buildInitialReminderFlags } = require('../../scheduler/reminders');

async function notifyRequester(client, userId, content) {
    if (!userId) return;
    const user = await client.users.fetch(userId).catch(() => null);
    if (user) await user.send(content).catch(() => null);
}

function canModerateConvogli(member, config) {
    if (!member) return false;
    if (member.id === config.ownerId) return true;
    return Boolean(config.staffRoleId) && member.roles?.cache?.has(config.staffRoleId);
}

async function approveRequest({ interaction, requestId, config, client }) {
    const store = loadConvogli(config);
    const request = store.requests.find(item => item.id === requestId);

    if (!request) throw new Error('Richiesta non trovata.');
    if (request.status !== 'pending') throw new Error('Richiesta già gestita.');

    if (store.events.some(item => Number(item.truckersmp_id) === Number(request.event.truckersmp_id))) {
        throw new Error('Evento già presente nel calendario.');
    }
    if (Number(request.event.data_utc) <= Date.now()) {
        throw new Error("L'evento è già iniziato o è nel passato: non può essere approvato.");
    }

    const event = {
        ...request.event,
        settimana: request.counters.weekCount,
        mese: request.counters.monthCount,
        organizzatore: request.vtcName,
        partner: request.partner,
        discord_code: request.discordCode,
        status: 'approved',
        reminders: buildInitialReminderFlags(request.event.data_utc)
    };

    store.events.push(event);
    request.status = 'approved';
    request.reviewedBy = interaction.user.id;
    request.reviewedAt = Date.now();
    saveConvogli(config, store);

    const approvedEmbed = EmbedBuilder.from(interaction.message.embeds[0])
        .setColor(0x2ecc71)
        .setFooter({ text: `APPROVATO da ${interaction.user.tag}` });

    await interaction.update({ embeds: [approvedEmbed], components: disableComponents(interaction.message.components) });
    await refreshCalendarMessage(client, config);
    await notifyRequester(client, request.userId, `✅ Il tuo convoglio del ${request.event.data_locale} (${request.event.partenza} → ${request.event.destinazione}) è stato **approvato** ed è nel calendario.`);
}

async function rejectRequest({ interaction, requestId, reason, config, client }) {
    const store = loadConvogli(config);
    const request = store.requests.find(item => item.id === requestId);

    if (!request) throw new Error('Richiesta non trovata.');
    if (request.status !== 'pending') throw new Error('Richiesta già gestita.');

    request.status = 'rejected';
    request.rejectionReason = reason;
    request.reviewedBy = interaction.user.id;
    request.reviewedAt = Date.now();

    saveConvogli(config, store);

    const inviteChannel = await client.channels.fetch(config.channels.inviti).catch(() => null);
    const sourceMessage = request.messageId && inviteChannel?.isTextBased()
        ? await inviteChannel.messages.fetch(request.messageId).catch(() => null)
        : null;

    if (sourceMessage?.embeds?.[0]) {
        const rejectedEmbed = EmbedBuilder.from(sourceMessage.embeds[0])
            .setColor(0xe74c3c)
            .addFields({ name: 'Esito', value: `RIFIUTATO - Motivo: ${reason}` })
            .setFooter({ text: `RIFIUTATO da ${interaction.user.tag}` });

        await sourceMessage.edit({ embeds: [rejectedEmbed], components: disableComponents(sourceMessage.components) });
    }

    await refreshCalendarMessage(client, config);
    await notifyRequester(client, request.userId, `❌ Il tuo convoglio del ${request.event.data_locale} è stato **rifiutato**.
Motivo: ${reason}`);

    if (config.channels.log) {
        const logChannel = await client.channels.fetch(config.channels.log).catch(() => null);
        if (logChannel?.isTextBased()) {
            await logChannel.send(`❌ Convoglio rifiutato (${request.vtcName}) da <@${interaction.user.id}>. Motivo: ${reason}`);
        }
    }
}

module.exports = {
    canModerateConvogli,
    approveRequest,
    rejectRequest
};