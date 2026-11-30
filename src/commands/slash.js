const { SlashCommandBuilder, MessageFlags } = require('discord.js');

const handleSocialCommand = require('./social');
const handleRulesDsCommand = require('./rulesds');
const { handleTicketPanelCommand } = require('../modules/tickets');

const COMMANDS = [
    new SlashCommandBuilder().setName('ciao').setDescription('Saluta il bot'),
    new SlashCommandBuilder().setName('social').setDescription('Pubblica i link social nel canale dedicato'),
    new SlashCommandBuilder().setName('rulesds').setDescription('Pubblica il regolamento Discord (solo owner del server)'),
    new SlashCommandBuilder().setName('creavocale').setDescription('Crea il tuo canale vocale privato'),
    new SlashCommandBuilder().setName('ticketpanel').setDescription('Pubblica il pannello ticket (solo staff)')
];

// Simula l'oggetto message usato dai vecchi comandi !, rispondendo in privato all'utente.
function buildMessageAdapter(interaction) {
    return {
        guild: interaction.guild,
        channel: interaction.channel,
        member: interaction.member,
        author: interaction.user,
        content: '',
        reply(payload) {
            const body = typeof payload === 'string' ? { content: payload } : { ...payload };
            body.flags = MessageFlags.Ephemeral;
            if (interaction.deferred && !interaction.replied) {
                const { flags, ...editBody } = body;
                return interaction.editReply(editBody);
            }
            return interaction.followUp(body);
        }
    };
}

async function registerSlashCommands(client, config) {
    const guild = await client.guilds.fetch(config.guildId).catch(() => null);
    if (!guild) {
        console.error('Slash command non registrati: server (GUILD_ID) non trovato.');
        return;
    }
    await guild.commands.set(COMMANDS.map(command => command.toJSON()));
    console.log(`✅ Slash command registrati: ${COMMANDS.map(command => '/' + command.name).join(', ')}`);
}

function createSlashHandler({ client, config, createPrivateVoiceChannel }) {
    return async function handleSlashCommand(interaction) {
        if (!interaction.isChatInputCommand()) return false;
        if (!interaction.guild) {
            await interaction.reply({ content: '❌ Comando utilizzabile solo nel server.', flags: MessageFlags.Ephemeral });
            return true;
        }

        const handlers = {
            ciao: message => message.reply('Ciao e benvenuto su Skull Network Italia! 💀'),
            social: message => handleSocialCommand(client, message),
            rulesds: message => handleRulesDsCommand(message),
            creavocale: message => createPrivateVoiceChannel(message),
            ticketpanel: message => handleTicketPanelCommand(client, message, config)
        };

        const run = handlers[interaction.commandName];
        if (!run) return false;

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await run(buildMessageAdapter(interaction));
        return true;
    };
}

module.exports = { registerSlashCommands, createSlashHandler };
