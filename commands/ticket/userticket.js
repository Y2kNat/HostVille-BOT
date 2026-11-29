const { SlashCommandBuilder } = require('discord.js');
const TicketManager = require('../../managers/TicketManager');
const { podeGerenciarTicket } = require('../../utils/ticketPermissions');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('userticket')
        .setDescription('🎫 Abrir um ticket para um usuário no tipo escolhido')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuário para quem o ticket será aberto')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('tipo')
                .setDescription('Tipo do ticket')
                .setRequired(true)
                .addChoices(
                    { name: 'Suporte', value: 'suporte' },
                    { name: 'Dúvidas', value: 'duvidas' },
                    { name: 'Denúncias', value: 'denuncias' },
                    { name: 'Atendimento', value: 'atendimento' }
                ))
        .addStringOption(option =>
            option.setName('motivo')
                .setDescription('Motivo do atendimento (opcional)')
                .setRequired(false)),

    async execute(interaction) {
        if (!podeGerenciarTicket(interaction.member)) {
            return interaction.reply({
                content: '❌ Sem permissão: é preciso ser Administrador ou ter o cargo de tickets.',
                flags: 64
            });
        }

        const usuario = interaction.options.getUser('usuario');
        const tipo = interaction.options.getString('tipo');
        const motivo = interaction.options.getString('motivo') || 'Aberto via /userticket';

        await interaction.deferReply({ flags: 64 });
        try {
            await TicketManager.criarTicketPara(interaction, tipo, { usuario, motivo });
        } catch (error) {
            console.error('Erro no /userticket:', error.message);
            return interaction.editReply({ content: '❌ Erro ao criar ticket para o usuário.' });
        }
    }
};
