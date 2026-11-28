/**
 * StaffLearnerActions — catálogo de ações do canal dev.
 *
 * Regra de ouro: TODA ação mira somente config.STAFFLEARNER_GUILD_ID.
 * Nenhuma ação recebe o guild de origem (servidor de staff). O retorno é
 * sempre { sucesso, detalhe } — nunca texto para o usuário. O texto visto
 * no Discord é escrito pelo modelo (RESPOSTA no StaffLearner).
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const store = require('../utils/staffLearnerStore');
const db = require('../database/db');
const Memory = require('../models/Memory');
const Pending = require('../models/Pending');
const TicketManager = require('./TicketManager');
const Features = require('./FeatureRegistry');
const FilterManager = require('./FilterManager');
const WarningManager = require('./WarningManager');
const StatsManager = require('./StatsManager');
const LogExporter = require('./LogExporter');

const ok = (detalhe = {}) => ({ sucesso: true, detalhe });
const falha = (erro) => ({ sucesso: false, erro: String(erro || 'falha').slice(0, 200) });
const digits = (s) => String(s || '').replace(/\D/g, '');

class StaffLearnerActions {

    /** Pilha em memória de desfazadores das últimas mudanças. */
    static _desfazer = [];

    static CATALOGO = [
        'FECHAR_TICKET', 'CRIAR_TICKET', 'ASSUMIR_TICKET', 'ATIVAR_VOZ', 'DESATIVAR_VOZ',
        'MUTAR', 'DESMUTAR', 'EXPULSAR', 'BANIR', 'TIMEOUT_LIVRE',
        'MUTE_SILENCIOSO', 'DESMUTAR_SILENCIOSO',
        'DAR_AVISO', 'LIMPAR_AVISOS', 'LISTAR_AVISOS',
        'APRENDER', 'ADICIONAR_PENDENCIA', 'AGENDAR_LEMBRETE',
        'RESPONDER_CANAL', 'ENVIAR_EMBED', 'LIMPAR',
        'CRIAR_CANAL', 'DELETAR_CANAL', 'TRANCAR_CANAL', 'DESLIGAR_TRANCA', 'SLOWMODE',
        'CRIAR_CARGO', 'DAR_CARGO', 'REMOVER_CARGO', 'MOVER_PARA_VOZ',
        'ATIVAR_FUNCAO', 'DESLIGAR_FUNCAO', 'LISTAR_FEATURES',
        'BANIR_PALAVRA', 'LIBERAR_PALAVRA',
        'EXPORTAR_LOG', 'VER_WARNINGS', 'LISTAR_CANAIS', 'LISTAR_CARGOS', 'STATUS', 'AJUDA',
        'DESFAZER_ULTIMA', 'CONFIGURAR_AGENTE'
    ];

    /** Barra qualquer alvo que não seja o servidor permitido. */
    static assertAlvoSeguro(ids = {}) {
        const cfg = store.configAtual();
        if (ids.guildId && cfg.bloqueados.includes(String(ids.guildId))) {
            return 'servidor bloqueado';
        }
        if (ids.guildId && String(ids.guildId) !== cfg.guildAlvo) {
            return 'servidor diferente do alvo';
        }
        if (ids.channelId) {
            const ch = global.client?.channels?.cache?.get(String(ids.channelId));
            if (ch) {
                if (cfg.bloqueados.includes(String(ch.guildId))) return 'canal do servidor bloqueado';
                if (String(ch.guildId) !== cfg.guildAlvo) return 'canal fora do servidor alvo';
            }
        }
        if (ids.roleId) {
            const guild = global.client?.guilds?.cache?.get(cfg.guildAlvo);
            if (guild && !guild.roles.cache.has(String(ids.roleId))) return 'cargo fora do servidor alvo';
        }
        return null;
    }

    static registrarDesfazer(fn) {
        this._desfazer.push(fn);
        if (this._desfazer.length > 50) this._desfazer.shift();
    }

    static async executar(acao, ctx) {
        const cfg = store.configAtual();
        const alvoGuild = cfg.guildAlvo;
        const { alvo = '', valor = '', membroAutor = null } = ctx;
        const guild = global.client?.guilds?.cache?.get(alvoGuild);
        const conn = (await db.getConnection(alvoGuild)) || {};
        const bloqueio = this.assertAlvoSeguro({ guildId: alvoGuild });
        if (bloqueio) return falha(bloqueio);

        // Aceita ID, menção ou NOME — o pedido em linguagem natural nem
        // sempre traz snowflake. A busca é SEMPRE no servidor alvo.
        const membroPorId = async (texto) => {
            if (!guild) return null;
            const uid = digits(texto);
            if (uid) return guild.members.fetch(uid).catch(() => null);
            const query = String(texto || '').trim()
                .replace(/^<@!?/, '').replace(/>$/, '').replace(/^(pra|para|pro|do|de)\s+/i, '');
            if (query.length < 3) return null;
            const encontrados = await guild.members.fetch({ query, limit: 10 }).catch(() => null);
            if (!encontrados || !encontrados.size) return null;
            const alvo = query.toLowerCase();
            return encontrados.find(m =>
                m.user.username.toLowerCase().includes(alvo)
                || String(m.nickname || '').toLowerCase().includes(alvo)) || encontrados.first();
        };
        const canalPorId = async (texto) => {
            if (!guild) return null;
            const cid = digits(texto);
            let ch = cid ? await guild.channels.fetch(cid).catch(() => null) : null;
            if (!ch) {
                const nome = String(texto || '').trim().toLowerCase()
                    .replace(/^#/, '').replace(/^(o|a)\s+/, '');
                if (nome) {
                    const limpo = nome.replace(/[^a-z0-9]/g, '-');
                    ch = guild.channels.cache.find(c =>
                        c.name.toLowerCase().includes(nome)
                        || c.name.toLowerCase().replace(/[^a-z0-9]/g, '-').includes(limpo));
                }
            }
            if (!ch) return null;
            return this.assertAlvoSeguro({ channelId: ch.id }) ? null : ch;
        };

        switch (acao) {
            case 'FECHAR_TICKET': {
                const num = parseInt(digits(alvo), 10);
                if (!num) return falha('numero do ticket ausente');
                const tickets = await Memory.find({ category: 'ticket', guildId: alvoGuild, understood: false }).lean();
                for (const t of tickets) {
                    let d; try { d = JSON.parse(t.answer || '{}'); } catch (e) { continue; }
                    if (d.number !== num) continue;
                    const ch = await canalPorId(d.channelId);
                    if (ch) { await TicketManager.closeTicket(ch, membroAutor || ctx.autor, 'Fechado via canal dev'); }
                    else { await db.closeTicket(d.channelId); }
                    return ok({ ticket: num, canal: d.channelId || null });
                }
                return falha('ticket nao encontrado');
            }

            case 'CRIAR_TICKET': {
                const membro = await membroPorId(alvo || ctx.autor?.id);
                if (!membro) return falha('usuario nao encontrado no servidor alvo');
                let captura = null;
                const fake = {
                    guild, user: ctx.autor, deferred: false,
                    reply: async (m) => { captura = (m && m.content) || null; return captura; },
                    editReply: async (m) => { captura = (m && m.content) || null; return captura; }
                };
                await TicketManager.createTicketForUser(fake, membro.user, valor || 'Aberto via canal dev');
                return ok({ usuario: membro.id, resposta: captura });
            }

            case 'ASSUMIR_TICKET': {
                const ch = await canalPorId(alvo);
                if (!ch || !ch.name?.startsWith('🎫')) return falha('canal de ticket nao encontrado');
                if (!membroAutor) return falha('staff sem membro no servidor alvo');
                const feito = await TicketManager.claimTicket(ch, membroAutor);
                return feito ? ok({ canal: ch.id }) : falha('nao foi possivel assumir');
            }

            case 'ATIVAR_VOZ':
            case 'DESLIGAR_VOZ': {
                const gc = await db.getConnection(alvoGuild) || {};
                gc.voiceMode = acao === 'ATIVAR_VOZ';
                await db.saveConnection(alvoGuild, gc);
                return ok({ voz: gc.voiceMode });
            }

            case 'MUTAR':
            case 'TIMEOUT_LIVRE': {
                const membro = await membroPorId(alvo);
                if (!membro) return falha('usuario nao encontrado');
                const minutos = parseInt(digits(valor), 10) || 10;
                const ms = Math.min(2419200000, Math.max(60000, minutos * 60000));
                await membro.timeout(ms, 'Canal dev / StaffLearner');
                return ok({ usuario: membro.id, minutos: ms / 60000 });
            }

            case 'DESMUTAR': {
                const membro = await membroPorId(alvo);
                if (!membro) return falha('usuario nao encontrado');
                await membro.timeout(null);
                return ok({ usuario: membro.id });
            }

            case 'MUTE_SILENCIOSO':
            case 'DESMUTAR_SILENCIOSO': {
                const uid = digits(alvo);
                if (!uid) return falha('id do usuario ausente');
                const gc = await db.getConnection(alvoGuild) || {};
                gc.mutedUsers = Array.isArray(gc.mutedUsers) ? gc.mutedUsers : [];
                const ligar = acao === 'MUTE_SILENCIOSO';
                gc.mutedUsers = ligar
                    ? [...new Set([...gc.mutedUsers, uid])]
                    : gc.mutedUsers.filter(id => id !== uid);
                await db.saveConnection(alvoGuild, gc);
                this.registrarDesfazer(async () => {
                    const atual = await db.getConnection(alvoGuild) || {};
                    atual.mutedUsers = ligar ? (atual.mutedUsers || []).filter(id => id !== uid)
                        : [...new Set([...(atual.mutedUsers || []), uid])];
                    await db.saveConnection(alvoGuild, atual);
                });
                return ok({ usuario: uid, silenciado: ligar });
            }

            case 'EXPULSAR': {
                const membro = await membroPorId(alvo);
                if (!membro) return falha('usuario nao encontrado');
                await membro.kick(valor || 'Canal dev / StaffLearner');
                return ok({ usuario: membro.id });
            }

            case 'BANIR': {
                const membro = await membroPorId(alvo);
                if (!membro) return falha('usuario nao encontrado');
                await membro.ban({ reason: valor || 'Canal dev / StaffLearner' });
                return ok({ usuario: membro.id });
            }

            case 'DAR_AVISO': {
                const membro = await membroPorId(alvo);
                if (!membro) return falha('usuario nao encontrado');
                const warns = await WarningManager.addWarning(membro.id, {
                    reason: valor || 'Aviso via canal dev',
                    moderator: ctx.autor?.id || 'STAFFLEARNER',
                    guildId: alvoGuild, auto: false, timestamp: Date.now()
                });
                return ok({ usuario: membro.id, total: warns.length });
            }

            case 'LIMPAR_AVISOS': {
                const uid = digits(alvo);
                if (!uid) return falha('id do usuario ausente');
                await WarningManager.clearWarnings(uid, alvoGuild);
                return ok({ usuario: uid });
            }

            case 'LISTAR_AVISOS':
            case 'VER_WARNINGS': {
                const uid = digits(alvo);
                if (!uid) return falha('id do usuario ausente');
                const warns = await WarningManager.getWarnings(uid, alvoGuild);
                return ok({ usuario: uid, total: warns.length, motivos: warns.map(w => w.reason).slice(0, 10) });
            }

            case 'APRENDER': {
                const palavras = String(alvo).toLowerCase().split(/[, ]+/).filter(w => w.length > 2);
                if (!palavras.length || !valor) return falha('palavras e resposta necessarias');
                const id = palavras[0].replace(/[^a-z0-9_]/g, '_').substring(0, 30);
                await db.addKnowledge(alvoGuild, id, palavras, valor);
                return ok({ entrada: id, palavras });
            }

            case 'ADICIONAR_PENDENCIA':
            case 'AGENDAR_LEMBRETE': {
                await Pending.create({
                    type: String(alvo || 'acao').toLowerCase().replace(/\s+/g, '_'),
                    data: { descricao: valor, guildId: alvoGuild }
                });
                return ok({ tipo: alvo || 'acao' });
            }

            case 'RESPONDER_CANAL': {
                const ch = await canalPorId(alvo);
                if (!ch) return falha('canal nao encontrado no servidor alvo');
                await ch.send(valor || '');
                return ok({ canal: ch.id });
            }

            case 'ENVIAR_EMBED': {
                const ch = await canalPorId(alvo);
                if (!ch) return falha('canal nao encontrado no servidor alvo');
                const { EmbedBuilder } = require('discord.js');
                const [titulo, ...resto] = String(valor || '').split(/\s*[|;]\s*/);
                await ch.send({ embeds: [new EmbedBuilder().setTitle(titulo.slice(0, 200)).setDescription(resto.join(' | ').slice(0, 4000))] });
                return ok({ canal: ch.id });
            }

            case 'LIMPAR': {
                const ch = await canalPorId(alvo || ctx.canalOrigemId);
                if (!ch) return falha('canal nao encontrado no servidor alvo');
                const qtd = Math.min(100, parseInt(digits(valor), 10) || parseInt(digits(alvo), 10) || 10);
                const msgs = await ch.messages.fetch({ limit: qtd + 1 }).catch(() => null);
                if (!msgs) return falha('nao foi possivel ler mensagens');
                await ch.bulkDelete(msgs, true);
                return ok({ canal: ch.id, quantidade: qtd });
            }

            case 'CRIAR_CANAL': {
                if (!guild) return falha('servidor alvo indisponivel');
                const nome = config ? String(alvo).toLowerCase().normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '-')
                    .replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) : '';
                const ch = await guild.channels.create({
                    name: nome || 'novo-canal', type: ChannelType.GuildText,
                    reason: valor || 'Canal dev / StaffLearner'
                });
                this.registrarDesfazer(async () => { await ch.delete('Desfazer via canal dev'); });
                return ok({ canal: ch.id, nome: ch.name });
            }

            case 'DELETAR_CANAL': {
                const ch = await canalPorId(alvo);
                if (!ch) return falha('canal nao encontrado no servidor alvo');
                const dados = { id: ch.id, nome: ch.name, tipo: ch.type, parent: ch.parentId };
                await ch.delete(valor || 'Canal dev / StaffLearner');
                return ok(dados);
            }

            case 'TRANCAR_CANAL':
            case 'DESLIGAR_TRANCA': {
                const ch = await canalPorId(alvo);
                if (!ch) return falha('canal nao encontrado no servidor alvo');
                const everyone = guild.roles.everyone.id;
                const trancar = acao === 'TRANCAR_CANAL';
                await ch.permissionOverwrites.edit(everyone, { [PermissionFlagsBits.SendMessages]: trancar ? null : false });
                this.registrarDesfazer(async () => {
                    await ch.permissionOverwrites.edit(everyone, { [PermissionFlagsBits.SendMessages]: trancar ? false : null });
                });
                return ok({ canal: ch.id, trancado: trancar });
            }

            case 'SLOWMODE': {
                const ch = await canalPorId(alvo);
                if (!ch) return falha('canal nao encontrado no servidor alvo');
                const segundos = Math.min(21600, Math.max(0, parseInt(digits(valor), 10) || 0));
                const anterior = ch.rateLimitPerUser || 0;
                await ch.setRateLimitPerUser(segundos);
                this.registrarDesfazer(async () => { await ch.setRateLimitPerUser(anterior); });
                return ok({ canal: ch.id, segundos });
            }

            case 'CRIAR_CARGO': {
                if (!guild) return falha('servidor alvo indisponivel');
                const cargo = await guild.roles.create({
                    name: String(alvo || 'novo-cargo').slice(0, 100),
                    reason: valor || 'Canal dev / StaffLearner'
                });
                this.registrarDesfazer(async () => { await cargo.delete('Desfazer via canal dev'); });
                return ok({ cargo: cargo.id, nome: cargo.name });
            }

            case 'DAR_CARGO':
            case 'REMOVER_CARGO': {
                const membro = await membroPorId(alvo);
                if (!membro) return falha('usuario nao encontrado');
                const roleId = digits(valor);
                const bloqueioRole = this.assertAlvoSeguro({ roleId });
                if (bloqueioRole) return falha(bloqueioRole);
                if (!guild.roles.cache.has(roleId)) return falha('cargo nao encontrado no servidor alvo');
                const dar = acao === 'DAR_CARGO';
                if (dar) await membro.roles.add(roleId); else await membro.roles.remove(roleId);
                this.registrarDesfazer(async () => {
                    if (dar) await membro.roles.remove(roleId); else await membro.roles.add(roleId);
                });
                return ok({ usuario: membro.id, cargo: roleId, adicionado: dar });
            }

            case 'MOVER_PARA_VOZ': {
                const membro = await membroPorId(alvo);
                if (!membro) return falha('usuario nao encontrado');
                const ch = await canalPorId(valor);
                if (!ch || ch.type !== ChannelType.GuildVoice) return falha('canal de voz nao encontrado');
                await membro.voice.setChannel(ch);
                return ok({ usuario: membro.id, canal: ch.id });
            }

            case 'ATIVAR_FUNCAO':
            case 'DESLIGAR_FUNCAO': {
                const chave = ctx.resolverChave ? ctx.resolverChave(alvo) : null;
                if (!chave) return falha('funcao nao encontrada');
                if (Features.ehGlobal(chave)) return falha('chave global nao pode ser alterada pelo canal dev');
                const ligar = acao === 'ATIVAR_FUNCAO';
                const anterior = Features.ligadoSync(chave, alvoGuild);
                const r = await Features.set(chave, alvoGuild, ligar, ctx.autor?.tag || 'StaffLearner');
                if (!r.ok) return falha(r.erro || 'falha ao alterar funcao');
                this.registrarDesfazer(async () => {
                    await Features.set(chave, alvoGuild, anterior, 'Desfazer/StaffLearner');
                });
                return ok({ chave, ligada: ligar });
            }

            case 'LISTAR_FEATURES': {
                const estado = await Features.estado(alvoGuild);
                return ok({ chaves: Object.entries(estado).map(([k, v]) => `${k}=${v}`) });
            }

            case 'BANIR_PALAVRA':
            case 'LIBERAR_PALAVRA': {
                const palavra = String(alvo || '').trim();
                if (!palavra) return falha('palavra ausente');
                if (acao === 'BANIR_PALAVRA') await FilterManager.addWord(alvoGuild, palavra);
                else await FilterManager.removeWord(alvoGuild, palavra);
                this.registrarDesfazer(async () => {
                    if (acao === 'BANIR_PALAVRA') await FilterManager.removeWord(alvoGuild, palavra);
                    else await FilterManager.addWord(alvoGuild, palavra);
                });
                return ok({ palavra, banida: acao === 'BANIR_PALAVRA' });
            }

            case 'EXPORTAR_LOG': {
                const resultado = LogExporter.exportLatest();
                return resultado ? ok({ arquivo: resultado.filename, linhas: resultado.stats?.total || 0 })
                    : falha('nenhum log disponivel');
            }

            case 'LISTAR_CANAIS': {
                if (!guild) return falha('servidor alvo indisponivel');
                return ok({ canais: guild.channels.cache.map(c => `${c.name} (${c.id})`).slice(0, 40) });
            }

            case 'LISTAR_CARGOS': {
                if (!guild) return falha('servidor alvo indisponivel');
                return ok({ cargos: guild.roles.cache.map(r => `${r.name} (${r.id})`).slice(0, 40) });
            }

            case 'STATUS': {
                const stats = StatsManager.getStats ? StatsManager.getStats() : {};
                const cfgGuild = await db.getConnection(alvoGuild) || {};
                return ok({
                    stats, voz: !!cfgGuild.voiceMode,
                    moderacao: (await Memory.countDocuments({ guildId: alvoGuild })),
                    acoesRegistradas: store.ultimasAcoes(1).length
                });
            }

            case 'AJUDA':
                return ok({ acoes: this.CATALOGO.slice() });

            case 'DESFAZER_ULTIMA': {
                const fn = this._desfazer.pop();
                if (!fn) return falha('nao ha acao para desfazer');
                await fn();
                return ok({ desfeita: true });
            }

            case 'CONFIGURAR_AGENTE': {
                // ctx.soDono já foi verificado pelo orquestrador.
                const mudanca = {};
                const cfg = store.configAtual();
                const alvoCfg = digits(alvo);
                if (alvoCfg) {
                    if (cfg.bloqueados.includes(alvoCfg)) return falha('alvo bloqueado');
                    mudanca.guildAlvo = alvoCfg;
                }
                const ms = parseInt(digits(valor), 10);
                if (ms > 0) mudanca.cooldownMs = Math.max(0, ms);
                const r = store.salvarConfig(mudanca);
                return r.ok ? ok(mudanca) : falha(r.erro);
            }

            default:
                return falha('acao desconhecida');
        }
    }
}

module.exports = StaffLearnerActions;
