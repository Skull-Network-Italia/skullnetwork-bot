const { buildCalendarEmbeds } = require('../src/modules/convogli/calendar');
const store = require('../data/convogli.json');

const embeds = buildCalendarEmbeds(store);
console.log('Total embeds pages:', embeds.length);

for (let i = 0; i < Math.min(5, embeds.length); i++) {
    const embed = embeds[i];
    let desc = '';
    try {
        desc = embed.data?.description || embed.toJSON().description || '';
    } catch (e) {
        desc = embed.description || '';
    }
    console.log(`--- Page ${i + 1} ---`);
    console.log(desc.split('\n').slice(0, 10).join('\n'));
    console.log('');
}
