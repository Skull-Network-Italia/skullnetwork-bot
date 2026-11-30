const cron = require('cron');
const { loadConvogli, saveConvogli, prunePastEvents, pruneOldRequests, refreshCalendarMessage } = require('../modules/convogli/calendar');
const { loadConvogli, saveConvogli, prunePastEvents, refreshCalendarMessage } = require('../modules/convogli/calendar');

function getRomeDateParts(dateMs) {
    const dtf = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Rome',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    });

    const parts = dtf.formatToParts(new Date(dateMs));
    const get = type => parts.find(p => p.type === type)?.value;
    return {
        ymd: `${get('year')}-${get('month')}-${get('day')}`,
        hour: Number(get('hour')),
        minute: Number(get('minute'))
    };
}

async function sendReminder(channel, event, label) {
    await channel.send({
        content: `⏰ **Reminder ${label}**\n**${event.organizzatore}** - ${event.data_locale}\n${event.partenza} → ${event.destinazione}\n${event.link}\ndiscord.gg/${event.discord_code}`,
        allowedMentions: { parse: [] }
    });
}

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const TIMED_REMINDERS = [
    { key: 'h24', label: '24h', thresholdMs: 24 * HOUR_MS },
    { key: 'h2', label: '2h', thresholdMs: 2 * HOUR_MS },
    { key: 'm15', label: '15 minuti', thresholdMs: 15 * MINUTE_MS }
];

// Flag da assegnare a un evento appena approvato: i reminder gia' superati non vengono mandati in ritardo.
function buildInitialReminderFlags(dataUtc, now = Date.now()) {
    const delta = Number(dataUtc) - now;
    return {
        daily: false,
        h24: delta <= 24 * HOUR_MS,
        h2: delta <= 2 * HOUR_MS,
        m15: delta <= 15 * MINUTE_MS
    };
}

// Decide quali reminder inviare e aggiorna i flag in memoria. Non fa I/O.
// Un reminder scaduto durante un fermo del bot parte appena possibile (finche' l'evento non e' iniziato);
// se piu' soglie sono scadute insieme, parte solo la piu' vicina e le altre vengono segnate come inviate.
function collectDueReminders(store, now = Date.now()) {
    const due = [];
    const nowRome = getRomeDateParts(now);

    await channel.send(`⏰ **Reminder ${label}**\n**${event.organizzatore}** - ${event.data_locale}\n${event.partenza} → ${event.destinazione}\n${event.link}\ndiscord.gg/${event.discord_code}`);
}

async function runReminders(client, config) {
    const channel = await client.channels.fetch(config.channels.calendario).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    const now = Date.now();
    const nowRome = getRomeDateParts(now);

    const store = loadConvogli(config);
    let changed = false;

    const removedPast = prunePastEvents(store);
    if (removedPast > 0) changed = true;

    for (const event of store.events) {
        if (event.status !== 'approved') continue;
        if (!event.reminders) event.reminders = { daily: false, h24: false, h2: false, m15: false };

        const delta = Number(event.data_utc) - now;
        if (!Number.isFinite(delta) || delta <= 0) continue;

        const eventRome = getRomeDateParts(event.data_utc);
        if (!event.reminders.daily && eventRome.ymd === nowRome.ymd && nowRome.hour >= 9) {
            event.reminders.daily = true;
            due.push({ event, label: 'giornaliero' });
        }

        const reached = TIMED_REMINDERS.filter(item => !event.reminders[item.key] && delta <= item.thresholdMs);
        if (reached.length > 0) {
            for (const item of reached) event.reminders[item.key] = true;
            due.push({ event, label: reached[reached.length - 1].label });
        }
    }

    return due;
}

async function runReminders(client, config) {
    const channel = await client.channels.fetch(config.channels.calendario).catch(() => null);
    if (!channel || !channel.isTextBased()) return;

    const store = loadConvogli(config);
    const removedPast = prunePastEvents(store);
    const removedRequests = pruneOldRequests(store);
    const due = collectDueReminders(store);

    // Salvataggio sincrono subito dopo il load: nessun await in mezzo, quindi non puo' sovrascrivere
    // un'approvazione arrivata mentre i messaggi sono in invio.
    if (due.length > 0 || removedPast > 0 || removedRequests > 0) {
        saveConvogli(config, store);
    }

    for (const { event, label } of due) {
        await sendReminder(channel, event, label).catch(error => console.error(`Errore invio reminder ${label} (evento ${event.truckersmp_id}):`, error));
    }

    if (due.length > 0 || removedPast > 0) {
        if (delta < -2 * 60 * 60 * 1000) continue;

        const eventRome = getRomeDateParts(event.data_utc);
        const isSameDay = eventRome.ymd === nowRome.ymd;

        if (!event.reminders.daily && isSameDay && nowRome.hour >= 9) {
            await sendReminder(channel, event, 'giornaliero');
            event.reminders.daily = true;
            changed = true;
        }

        if (!event.reminders.h24 && delta <= 24 * 60 * 60 * 1000 && delta > 23 * 60 * 60 * 1000) {
            await sendReminder(channel, event, '24h');
            event.reminders.h24 = true;
            changed = true;
        }

        if (!event.reminders.h2 && delta <= 2 * 60 * 60 * 1000 && delta > 115 * 60 * 1000) {
            await sendReminder(channel, event, '2h');
            event.reminders.h2 = true;
            changed = true;
        }

        if (!event.reminders.m15 && delta <= 15 * 60 * 1000 && delta > 10 * 60 * 1000) {
            await sendReminder(channel, event, '15 minuti');
            event.reminders.m15 = true;
            changed = true;
        }
    }

    if (changed) {
        saveConvogli(config, store);
        await refreshCalendarMessage(client, config).catch(() => null);
    }
}

function startReminders(client, config) {
    const job = new cron.CronJob('*/5 * * * *', () => runReminders(client, config).catch(error => {
        console.error('Errore scheduler reminders convogli:', error);
    }), null, true, 'Europe/Rome');

    job.start();
    return job;
}

module.exports = {
    startReminders,
    runReminders,
    collectDueReminders,
    buildInitialReminderFlags
};
    runReminders
};
