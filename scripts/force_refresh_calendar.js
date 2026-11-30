const { Client, GatewayIntentBits } = require('discord.js');
const config = require('../src/config/env');
const { refreshCalendarMessage } = require('../src/modules/convogli/calendar');

if (!config.discordToken) {
    console.error('DISCORD_TOKEN non trovato in ambiente. Aggiungi il token a .env');
    process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages] });

client.once('ready', async () => {
    console.log('Discord client ready. Chiamo refreshCalendarMessage...');
    try {
        const channel = await client.channels.fetch(config.channels.calendario).catch(() => null);
        if (channel && channel.isTextBased()) {
            const before = await channel.messages.fetch({ limit: 100 }).catch(() => null);
            console.log('Messaggi bot prima:', before ? before.filter(m => m.author?.id === client.user.id).size : 0);
        }

        await refreshCalendarMessage(client, config);

        if (channel && channel.isTextBased()) {
            const after = await channel.messages.fetch({ limit: 100 }).catch(() => null);
            console.log('Messaggi bot dopo:', after ? after.filter(m => m.author?.id === client.user.id).size : 0);
        }

        console.log('Refresh completato.');
    } catch (err) {
        console.error('Errore durante refreshCalendarMessage:', err);
    } finally {
        client.destroy();
        process.exit(0);
    }
});

client.login(config.discordToken).catch(err => {
    console.error('Login fallito:', err);
    process.exit(1);
});
