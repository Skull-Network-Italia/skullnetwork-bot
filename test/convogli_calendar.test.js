const assert = require('assert');
const { test } = require('node:test');
const { buildCalendarEmbeds } = require('../src/modules/convogli/calendar');

function makeEvent(i, now) {
    const ms = now + i * 60 * 60 * 1000; // spaced by 1h
    return {
        truckersmp_id: 10000 + i,
        titolo: `Evento ${i}`,
        data_utc: ms,
        data_locale: new Date(ms).toLocaleString('it-IT', { timeZone: 'Europe/Rome' }),
        game: 'ETS2',
        server: 'TBD',
        partenza: 'A',
        destinazione: 'B',
        ritrovo_time: '20:00',
        partenza_time: '21:00',
        settimana: 0,
        mese: 0,
        organizzatore: `Org ${i}`,
        partner: false,
        discord_code: 'code',
        status: 'approved',
        link: 'https://truckersmp.com/events/123'
    };
}

test('buildCalendarEmbeds paginates large lists', () => {
    const now = Date.now();
    const store = { events: [] };
    for (let i = 0; i < 25; i++) store.events.push(makeEvent(i, now));

    const embeds = buildCalendarEmbeds(store);
    assert.ok(Array.isArray(embeds), 'Embeds should be an array');
    // With many events we expect more than one embed page
    assert.ok(embeds.length >= 2, `Expected multiple embeds pages, got ${embeds.length}`);
});
