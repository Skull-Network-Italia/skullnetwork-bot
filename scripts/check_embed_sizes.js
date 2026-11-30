const { buildCalendarEmbeds } = require('../src/modules/convogli/calendar');
const store = require('../data/convogli.json');

const embeds = buildCalendarEmbeds(store);
console.log('Total embeds pages:', embeds.length);
embeds.forEach((e, idx) => {
    const json = e.toJSON ? e.toJSON() : e;
    const size = Buffer.byteLength(JSON.stringify(json), 'utf8');
    console.log(`#${idx + 1}: size=${size} chars, title=${json.title}`);
    if (size > 6000) {
        console.log('Description length:', (json.description || '').length);
        console.log('Sample description start:', (json.description || '').slice(0, 200));
    }
    // print per-field sizes
    Object.keys(json).forEach(k => {
        try {
            const val = json[k];
            const s = Buffer.byteLength(JSON.stringify(val), 'utf8');
            if (s > 500) console.log(`  field ${k} size=${s}`);
        } catch (err) {}
    });
});
