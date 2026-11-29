/**
 * Permissão para gerenciar tickets (abrir para outro usuário, adicionar
 * pessoa, etc.): Administrador OU cargo de tickets.
 *
 * Decisão do dono (29/11): cargo 1392306051415539774.
 * A verificação é runtime porque o Discord não consegue expressar "UM OU
 * OUTRO" em setDefaultMemberPermissions — lá o comando fica visível e o
 * execute decidir.
 */
const { PermissionFlagsBits } = require('discord.js');

const CARGO_TICKETS = '1392306051415539774';

function podeGerenciarTicket(member) {
    if (!member) return false;
    try {
        if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
        if (member.roles?.cache?.has?.(CARGO_TICKETS)) return true;
    } catch (e) { /* membro incompleto: nega */ }
    return false;
}

module.exports = { podeGerenciarTicket, CARGO_TICKETS };
