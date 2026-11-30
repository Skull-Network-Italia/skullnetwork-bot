const { Client, GatewayIntentBits } = require('discord.js');
const config = require('../src/config/env');

if (!config.discordToken) {
    console.error('DISCORD_TOKEN non trovato in ambiente. Aggiungi il token a .env');
    process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });

client.once('ready', async () => {
    try {
        const channel = await client.channels.fetch(config.channels.calendario).catch(() => null);
        if (!channel || !channel.isTextBased()) {
            console.error('Canale calendario non trovato o non testuale:', config.channels.calendario);
            return process.exit(1);
        }

        const messages = await channel.messages.fetch({ limit: 50 });
        console.log(`Ultimi ${messages.size} messaggi in ${config.channels.calendario}:`);
        let i = 0;
        for (const msg of messages.values()) {
            i++;
            console.log('---');
            console.log(`#${i} id:`, msg.id);
            console.log('author:', msg.author?.id, msg.author?.username);
            console.log('createdAt:', msg.createdAt.toISOString());
            console.log('embeds:', msg.embeds.length);
            if (msg.embeds[0]) console.log('first embed title:', msg.embeds[0].title);
            console.log('content snippet:', (msg.content || '').slice(0, 120));
            if (i >= 20) break;
        }
    } catch (err) {
        console.error('Errore:', err);
    } finally {
        client.destroy();
        process.exit(0);
    }
});

client.login(config.discordToken).catch(err => {
    console.error('Login fallito:', err);
    process.exit(1);
});
