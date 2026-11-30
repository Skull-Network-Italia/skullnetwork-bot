const fs = require('fs');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const EMBED_COLORS = {
    brand: 0x5865f2,
    calendar: 0x00b894
};

function ensureConvogliStore(config) {
    const file = config.paths.convogliFile;
    if (!fs.existsSync(file)) {
        fs.writeFileSync(file, JSON.stringify({ events: [], requests: [], meta: { inviteMessageId: '', calendarMessageId: '' } }, null, 2));
    }
}

function loadConvogli(config) {
    ensureConvogliStore(config);
    const raw = JSON.parse(fs.readFileSync(config.paths.convogliFile, 'utf8'));

    if (!Array.isArray(raw.events)) raw.events = [];
    if (!Array.isArray(raw.requests)) raw.requests = [];
    if (!raw.meta || typeof raw.meta !== 'object') raw.meta = { inviteMessageId: '', calendarMessageIds: [] };
    if (typeof raw.meta.inviteMessageId !== 'string') raw.meta.inviteMessageId = '';

    // Backward-compat: support old single calendarMessageId string
    if (Array.isArray(raw.meta.calendarMessageIds)) {
        // ok
    } else if (typeof raw.meta.calendarMessageId === 'string' && raw.meta.calendarMessageId) {
        raw.meta.calendarMessageIds = [raw.meta.calendarMessageId];
    } else {
        raw.meta.calendarMessageIds = [];
    }

    return raw;
}

function saveConvogli(config, store) {
    writeJsonAtomic(config.paths.convogliFile, store);
}

function prunePastEvents(store, graceMs = 2 * 60 * 60 * 1000) {
    const now = Date.now();
    const before = store.events.length;
    store.events = store.events.filter(event => Number(event.data_utc) >= now - graceMs);
    return before - store.events.length;
}

function pruneOldRequests(store, maxAgeMs = 30 * 24 * 60 * 60 * 1000) {
    const now = Date.now();
    const before = store.requests.length;
    store.requests = store.requests.filter(request => request.status === 'pending' || now - Number(request.reviewedAt || request.createdAt || now) < maxAgeMs);
    return before - store.requests.length;
}

function removeEventByTruckersmpId(store, truckersmpId) {
    const before = store.events.length;
    store.events = store.events.filter(event => Number(event.truckersmp_id) !== Number(truckersmpId));
    return before - store.events.length;
}

function getWeekKey(dateMs) {
    const date = new Date(dateMs);
    const tmp = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
    return `${tmp.getUTCFullYear()}-W${week}`;
}

function getMonthKey(dateMs) {
    const date = new Date(dateMs);
    return `${date.getUTCFullYear()}-${date.getUTCMonth() + 1}`;
}

function formatLocalDate(dateMs, locale = 'it-IT', timeZone = 'Europe/Rome') {
    return new Intl.DateTimeFormat(locale, {
        timeZone,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    }).format(new Date(dateMs));
}

function getUpcomingApprovedEvents(store) {
    const now = Date.now();
    return store.events
        .filter(event => {
            if (event.status !== 'approved') return false;
            const dataUtc = Number(event.data_utc);
            if (!Number.isFinite(dataUtc)) return false;
            return dataUtc >= now - 6 * 60 * 60 * 1000;
        })
        .map(event => ({
            ...event,
            data_utc: Number(event.data_utc),
            data_locale: formatLocalDate(Number(event.data_utc))
        }))
        .sort((a, b) => a.data_utc - b.data_utc);
}

function getCountersForDate(store, dateMs) {
    const weekKey = getWeekKey(dateMs);
    const monthKey = getMonthKey(dateMs);

    const approved = store.events.filter(event => event.status === 'approved');
    const weekCount = approved.filter(event => getWeekKey(event.data_utc) === weekKey).length;
    const monthCount = approved.filter(event => getMonthKey(event.data_utc) === monthKey).length;

    return { weekCount, monthCount, weekKey, monthKey };
}

function formatEventLine(event, index) {
    const partnerValue = event.partner ? 'Sì' : 'No';
    const partnerPrefix = event.partner ? '🤝 ' : '';

    return [
        `**${index + 1}. ${partnerPrefix}${event.organizzatore}**`,
        `📅 ${event.data_locale}`,
        `🚚 ${event.partenza} → ${event.destinazione}`,
        `⏱️ Ritrovo ${event.ritrovo_time || 'N/D'} • Partenza ${event.partenza_time || 'N/D'}`,
        `🎮 ${event.game} • 🌐 ${event.server}`,
        `🆔 ID: ${event.truckersmp_id} • 🤝 Partner: **${partnerValue}**`,
        `[TruckersMP](${event.link}) • [Discord](https://discord.gg/${event.discord_code})`
    ].join('\n');
}

function getAvailabilityEmoji({ weekCount, monthCount, hasHardConflict, hasNearEvent }) {
    if (hasHardConflict || weekCount >= 3 || monthCount >= 12) return '🔴';
    if (weekCount >= 2 || monthCount >= 10 || hasNearEvent) return '🟡';
    return '🟢';
}

function createInviteEmbed() {
    return new EmbedBuilder()
        .setColor(EMBED_COLORS.brand)
        .setTitle('🚛 Sistema Convogli')
        .setDescription([
            'Invia qui il tuo invito per invitarci al tuo convoglio.',
            '',
        ].join('\n'))
        .setFooter({ text: 'Skull Network • Convogli ETS2/ATS' })
        .setTimestamp();
}

function createInviteComponents() {
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('convoglio_submit_btn')
                .setLabel('➕ Invia Convoglio')
                .setStyle(ButtonStyle.Primary)
        )
    ];
}

function createCalendarComponents() {
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('convoglio_cleanup_past')
                .setLabel('🧹 Rimuovi passati')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId('convoglio_remove_by_id')
                .setLabel('🗑️ Rimuovi per ID')
                .setStyle(ButtonStyle.Danger)
        )
    ];
}

async function ensureInviteMessage(client, config) {
    const store = loadConvogli(config);
    const channel = await client.channels.fetch(config.channels.inviti).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    let inviteMessage = null;
    if (store.meta.inviteMessageId) {
        inviteMessage = await channel.messages.fetch(store.meta.inviteMessageId).catch(() => null);
    }

    if (!inviteMessage) {
        inviteMessage = await channel.send({ embeds: [createInviteEmbed()], components: createInviteComponents() });
        store.meta.inviteMessageId = inviteMessage.id;
        saveConvogli(config, store);
        return;
    }

    await inviteMessage.edit({ embeds: [createInviteEmbed()], components: createInviteComponents() }).catch(() => null);
}

function buildCalendarEmbeds(store) {
    const events = getUpcomingApprovedEvents(store);
    const now = Date.now();
    const currentCounters = getCountersForDate(store, now);

    const eventBlocks = events.map((event, idx) => formatEventLine(event, idx));

    const headerEmbed = new EmbedBuilder()
        .setColor(EMBED_COLORS.calendar)
        .setTitle('📅 Calendario Convogli')
        .addFields(
            { name: '📈 Slot Settimana', value: `**${currentCounters.weekCount}/3**`, inline: true },
            { name: '🗓️ Slot Mese', value: `**${currentCounters.monthCount}/12**`, inline: true },
            { name: 'ℹ️ Ordine elenco', value: 'Solo per data evento', inline: true }
        )
        .setFooter({ text: `Aggiornato il ${new Date().toLocaleString('it-IT', { timeZone: 'Europe/Rome' })} • Ordinato per data evento` })
        .setTimestamp();

    if (eventBlocks.length === 0) {
        headerEmbed.setDescription('Nessun convoglio approvato al momento.\nPremi **➕ Invia Convoglio** nel canale inviti.');
        return [headerEmbed];
    }

    const maxDesc = 2500;
    const descriptions = [];
    let current = '';

    for (const block of eventBlocks) {
        const safeBlock = block.length > maxDesc ? `${block.slice(0, maxDesc - 100)}\n…` : block;
        const candidate = current ? `${current}\n\n${safeBlock}` : safeBlock;
        if (candidate.length > maxDesc) {
            if (current) descriptions.push(current);
            current = safeBlock;
        } else {
            current = candidate;
        }
    }
    if (current) descriptions.push(current);

    const embeds = [];
    descriptions.forEach((desc, idx) => {
        const embed = idx === 0 ? EmbedBuilder.from(headerEmbed) : new EmbedBuilder()
            .setColor(EMBED_COLORS.calendar)
            .setTitle(`📅 Calendario Convogli (continua ${idx + 1}/${descriptions.length})`)
            .setFooter({ text: `Pagina ${idx + 1}/${descriptions.length}` })
            .setTimestamp();

        embed.setDescription(desc);
        embeds.push(embed);
    });

    // Return all embeds; caller will chunk into messages (10 embed limit per message)
    return embeds;
}

async function refreshCalendarMessage(client, config) {
    const store = loadConvogli(config);
    const pruned = prunePastEvents(store);
    if (pruned > 0) saveConvogli(config, store);

    const channel = await client.channels.fetch(config.channels.calendario).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    const embeds = buildCalendarEmbeds(store);

    // Chunk embeds into groups respecting Discord limits: max 10 embeds and ~6000 total chars per message
    const chunks = [];
    let currentChunk = [];
    let currentSize = 0;
    for (const embed of embeds) {
        const json = embed.toJSON ? embed.toJSON() : embed;
        const embSize = Buffer.byteLength(JSON.stringify(json), 'utf8');
        const wouldExceed = currentChunk.length >= 10 || (currentSize + embSize) > 5600;
        if (wouldExceed) {
            if (currentChunk.length > 0) chunks.push(currentChunk);
            currentChunk = [embed];
            currentSize = embSize;
        } else {
            currentChunk.push(embed);
            currentSize += embSize;
        }
    }
    if (currentChunk.length > 0) chunks.push(currentChunk);

    const existingIds = Array.isArray(store.meta.calendarMessageIds)
        ? store.meta.calendarMessageIds
        : (store.meta.calendarMessageId ? [store.meta.calendarMessageId] : []);

    // Robust approach: delete all old calendar messages and recreate them in correct order
    for (const id of existingIds) {
        const msg = await channel.messages.fetch(id).catch(() => null);
        if (msg && msg.delete) await msg.delete().catch(() => null);
    }

    const newIds = [];

    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        let sent = null;
        try {
            sent = await channel.send({ embeds: chunk, components: createCalendarComponents() });
        } catch (err) {
            console.error('Errore invio chunk calendario:', err && err.message ? err.message : err);
            sent = null;
        }
        if (sent) newIds.push(sent.id);
    }

    // If no chunks (no embeds), create a single header message
    if (chunks.length === 0) {
        try {
            const sent = await channel.send({ embeds: embeds, components: createCalendarComponents() });
            if (sent) newIds.push(sent.id);
        } catch (err) {
            console.error('Errore invio header calendario:', err && err.message ? err.message : err);
        }
    }

    store.meta.calendarMessageIds = newIds;
    saveConvogli(config, store);
}

module.exports = {
    loadConvogli,
    saveConvogli,
    getCountersForDate,
    getAvailabilityEmoji,
    ensureInviteMessage,
    refreshCalendarMessage,
    prunePastEvents,
    pruneOldRequests,
    removeEventByTruckersmpId,
    getWeekKey,
    getMonthKey,
    // exported for testing
    buildCalendarEmbeds
};
    removeEventByTruckersmpId,
    getWeekKey,
    getMonthKey
};
