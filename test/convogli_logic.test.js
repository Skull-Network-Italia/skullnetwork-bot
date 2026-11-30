const assert = require('assert');
const { test } = require('node:test');
const { validateConvoglio } = require('../src/modules/convogli/validator');
const { collectDueReminders, buildInitialReminderFlags } = require('../src/scheduler/reminders');
const { pruneOldRequests } = require('../src/modules/convogli/calendar');

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

function baseEvent(dataUtc, id = 1) {
    return { truckersmp_id: id, data_utc: dataUtc, ritrovo_time: '20:00', partenza_time: '21:00' };
}

function emptyStore() {
    return { events: [], requests: [], meta: {} };
}

test('validator: blocca eventi nel passato', () => {
    const result = validateConvoglio({ store: emptyStore(), parsedEvent: baseEvent(Date.now() - HOUR), vtcName: 'X', isPartner: false });
    assert.strictEqual(result.isValid, false);
});

test('validator: blocca richiesta duplicata in attesa', () => {
    const when = Date.now() + 48 * HOUR;
    const store = emptyStore();
    store.requests.push({ status: 'pending', event: baseEvent(when, 7) });
    const result = validateConvoglio({ store, parsedEvent: baseEvent(when, 7), vtcName: 'X', isPartner: false });
    assert.strictEqual(result.isValid, false);
});

test('validator: accetta evento futuro valido', () => {
    const result = validateConvoglio({ store: emptyStore(), parsedEvent: baseEvent(Date.now() + 48 * HOUR), vtcName: 'X', isPartner: false });
    assert.strictEqual(result.isValid, true);
});

test('flag iniziali: evento tra 1h salta 24h e 2h', () => {
    const flags = buildInitialReminderFlags(Date.now() + HOUR);
    assert.deepStrictEqual([flags.h24, flags.h2, flags.m15], [true, true, false]);
});

test('reminder: parte anche se il bot era fermo (recupero)', () => {
    const now = Date.now();
    const event = { status: 'approved', data_utc: now + 90 * MIN, reminders: { daily: true, h24: true, h2: false, m15: false } };
    const due = collectDueReminders({ events: [event] }, now);
    assert.strictEqual(due.length, 1);
    assert.strictEqual(due[0].label, '2h');
    assert.strictEqual(event.reminders.h2, true);
});

test('reminder: soglie scadute insieme mandano solo la piu vicina', () => {
    const now = Date.now();
    const event = { status: 'approved', data_utc: now + 10 * MIN, reminders: { daily: true, h24: false, h2: false, m15: false } };
    const due = collectDueReminders({ events: [event] }, now);
    assert.deepStrictEqual(due.map(item => item.label), ['15 minuti']);
    assert.deepStrictEqual([event.reminders.h24, event.reminders.h2, event.reminders.m15], [true, true, true]);
});

test('reminder: nessun invio dopo l\'inizio evento e nessun doppio invio', () => {
    const now = Date.now();
    const started = { status: 'approved', data_utc: now - MIN, reminders: { daily: false, h24: false, h2: false, m15: false } };
    assert.strictEqual(collectDueReminders({ events: [started] }, now).length, 0);

    const event = { status: 'approved', data_utc: now + 10 * MIN, reminders: { daily: true, h24: true, h2: true, m15: false } };
    assert.strictEqual(collectDueReminders({ events: [event] }, now).length, 1);
    assert.strictEqual(collectDueReminders({ events: [event] }, now).length, 0);
});

test('pruneOldRequests: tiene le pending, toglie le vecchie gestite', () => {
    const now = Date.now();
    const store = {
        requests: [
            { id: 'a', status: 'pending', createdAt: now - 90 * 24 * HOUR },
            { id: 'b', status: 'approved', reviewedAt: now - 40 * 24 * HOUR },
            { id: 'c', status: 'rejected', reviewedAt: now - 2 * 24 * HOUR }
        ]
    };
    assert.strictEqual(pruneOldRequests(store), 1);
    assert.deepStrictEqual(store.requests.map(r => r.id), ['a', 'c']);
});

const { normalizeTruckersmpLink } = require('../src/modules/convogli/parser');

test('link TruckersMP: accetta solo truckersmp.com/events/<id>', () => {
    assert.strictEqual(normalizeTruckersmpLink('https://truckersmp.com/events/12345-nome'), 'https://truckersmp.com/events/12345');
    assert.strictEqual(normalizeTruckersmpLink('https://www.truckersmp.com/events/9/'), 'https://truckersmp.com/events/9');
    for (const bad of ['http://truckersmp.com/events/1', 'https://evil.com/events/1', 'https://truckersmp.com.evil.com/events/1',
        'https://x@truckersmp.com/events/1', 'http://127.0.0.1/events/1', 'https://truckersmp.com/vtc/5', 'non un link']) {
        assert.strictEqual(normalizeTruckersmpLink(bad), null, bad);
    }
});
