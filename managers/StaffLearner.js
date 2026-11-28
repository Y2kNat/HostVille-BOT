/**
 * StaffLearner — agente de operações do canal dev.
 *
 * O canal de staff (1519076713395519510) é SOMENTE a entrada dos pedidos.
 * Toda ação mira STAFFLEARNER_GUILD_ID (HostVille GVRP). O servidor de
 * staff nunca é alvo de nada — nem de consulta, banimento ou toggle.
 *
 * A resposta vista no Discord é SEMPRE um embed escrito pelo modelo:
 * sem emojis, sem texto pré-programado e com cor escolhida pelo modelo.
 */
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const store = require('../utils/staffLearnerStore');
const MessageCache = require('../utils/messageCache');
const kilo = require('./KiloClient');
const db = require('../database/db');
const Memory = require('../models/Memory');
const Features = require('./FeatureRegistry');
const Actions = require('./StaffLearnerActions');

class StaffLearner {

    static LEARN_CHANNEL = '1519076713395519510';
    static GUILD_ALVO = config.STAFFLEARNER_GUILD_ID;
    static BLOQUEADOS = config.STAFFLEARNER_BLOCKED_GUILDS.slice();

    static CONSULTAS = ['STATUS', 'VER_FEATURES', 'VER_WARNINGS', 'LISTAR_CANAIS', 'LISTAR_CARGOS', 'AJUDA'];
    static SO_DONO = ['CONFIGURAR_AGENTE'];
    static EXIGEM_PERMISSAO = Actions.CATALOGO.slice();

    static ALIASES_FUNCAO = {
        'filtro de palavras': 'filtro_palavras', 'filtro': 'filtro_palavras',
        'xingamento': 'filtro_palavras', 'filtro de xingamento': 'filtro_palavras',
        'punicao automatica': 'punicao_auto', 'punicao': 'punicao_auto',
        'escada de punicao': 'punicao_auto',
        'ia de moderacao': 'ia_moderacao', 'moderacao ia': 'ia_moderacao',
        'anti spam': 'anti_spam', 'antispam': 'anti_spam', 'spam': 'anti_spam',
        'anti link': 'anti_link', 'antilink': 'anti_link', 'convites': 'anti_link',
        'anti raid': 'anti_raid', 'antiraid': 'anti_raid',
        'atendente automatico': 'atendente_auto', 'atendente': 'atendente_auto',
        'transcricao': 'transcript', 'resumo por ia': 'transcript_ia',
        'auto kb': 'autokb', 'autokb': 'autokb',
        'voz': 'chat_ia', 'modo voz': 'chat_ia'
    };

    static normalizar(texto) {
        return String(texto || '').toLowerCase().normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    }

    static resolverChave(texto) {
        const alvo = this.normalizar(texto);
        if (!alvo) return null;
        const cru = String(texto || '').toLowerCase().replace(/\s+/g, ' ').trim();
        if (Features.keys().includes(cru)) return cru;
        if (Features.keys().includes(alvo)) return alvo;
        for (const [nome, chave] of Object.entries(this.ALIASES_FUNCAO)) {
            if (this.normalizar(nome) === alvo) return chave;
        }
        return null;
    }

    /** ACAO / ALVO / VALOR / RESPOSTA / COR, em qualquer ordem. */
    static parseAcao(response) {
        if (!response) return null;
        const acaoMatch = response.match(/ACAO\s*:\s*([^\n]+)/i);
        if (!acaoMatch) return null;
        const acao = acaoMatch[1].trim().toUpperCase().replace(/\s+/g, '_');
        const campo = (nome) => {
            const m = response.match(new RegExp(nome + '\\s*:\\s*([^\\n]+)', 'i'));
            return m ? m[1].trim() : '';
        };
        const respostaMatch = response.match(/RESPOSTA\s*:\s*([\s\S]*?)(?=\n\s*COR\s*:|$)/i);
        const corMatch = response.match(/COR\s*:\s*([^\n]+)/i);
        return {
            acao,
            alvo: campo('ALVO'),
            valor: campo('VALOR'),
            resposta: respostaMatch ? respostaMatch[1].trim() : '',
            cor: corMatch ? corMatch[1].trim() : ''
        };
    }

    /** Embed limpo: sem emoji, sem título fixo, cor decidida pelo modelo. */
    static buildEmbed(texto, cor) {
        const limpo = String(texto || '')
            .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu, ' ')
            .replace(/[*_`>#]/g, '')
            .replace(/\s+/g, ' ').trim().slice(0, 4000) || 'Não consegui confirmar o resultado.';
        const hex = /^#?[0-9a-fA-F]{6}$/.test(String(cor || '').trim())
            ? parseInt(String(cor).replace('#', ''), 16)
            : 0x808080;
        return new EmbedBuilder().setColor(hex).setDescription(limpo);
    }

    static async canModerateNoAlvo(message, conn) {
        if (message.author?.id === config.OWNER_ID) return true;
        const guild = global.client?.guilds?.cache?.get(this.GUILD_ALVO);
        if (!guild) return false;
        const membro = await guild.members.fetch(message.author.id).catch(() => null);
        if (!membro) return false;
        if (conn?.staffRoleId && membro.roles.cache.has(conn.staffRoleId)) return true;
        if (Array.isArray(config.ADMIN_ROLES) && config.ADMIN_ROLES.some(r => membro.roles.cache.has(r))) return true;
        return membro.permissions.has(PermissionFlagsBits.Administrator)
            || membro.permissions.has(PermissionFlagsBits.ManageGuild);
    }

    static promptPrincipal(msg, message, ctx) {
        const catalogo = Actions.CATALOGO.join(', ');
        const historico = ctx.historico.length
            ? '\nCONVERSA RECENTE NO CANAL (contexto, não alvo):\n' +
              ctx.historico.map(h => '- ' + String(h.content || '').slice(0, 160)).join('\n') + '\n'
            : '';
        return `Você é o assistente de operações do servidor ${ctx.nomeServidor}.
O pedido do staff ${message.author.username} foi: "${msg}"
${historico}
REGRAS ABSOLUTAS:
- Nunca aja no servidor de staff (${this.BLOQUEADOS.join(', ')}). Toda ação é somente no servidor ${this.GUILD_ALVO}.
- Não invente IDs. Se faltar ID de usuário/canal, diga isso na resposta.
- Nunca use emojis, markdown ou frases prontas. Escreva a resposta de um jeito novo a cada pedido, em no máximo 2 linhas, afirmando apenas o que foi realmente feito.
- Chaves globais (manutencao, guard, autokb, canal_estudo, roast) NÃO podem ser alteradas por aqui.

AÇÕES DISPONÍVEIS:
${catalogo}

COMO MAPEAR O PEDIDO (use SEMPRE uma destas ações, nunca ACAO: NENHUMA quando o pedido pedir algo):
- "desligue / desative / desabilite / pare / tire <função>" -> DESLIGAR_FUNCAO, ALVO = nome da função
- "ligue / ative / habilite / volte com <função>" -> ATIVAR_FUNCAO, ALVO = nome da função
- "bane / expulse / mute / silencie / adicione aviso <usuario>" -> BANIR / EXPULSAR / MUTAR / DAR_AVISO
- "crie um canal / ticket / cargo / tarefa" -> CRIAR_CANAL / CRIAR_TICKET / CRIAR_CARGO / ADICIONAR_PENDENCIA
- "apague / limpe mensagens" -> LIMPAR
- "quero ver / liste / quantos" -> STATUS / LISTAR_CANAIS / LISTAR_CARGOS / VER_WARNINGS / LISTAR_FEATURES
- "desfazer / voltar atrás" -> DESFAZER_ULTIMA

Se o pedido já traz o nome da função (ex.: "punição automática"), USE esse nome no ALVO. NUNCA responda pedindo para especificar: o nome já foi dado.

Responda SEMPRE neste formato:
ACAO: NOME_DA_ACAO ou NENHUMA
ALVO: id, nome ou dados necessarios
VALOR: informacao extra
RESPOSTA: frase curta, natural e diferente, sem emojis
COR: #RRGGBB combinando com o resultado

Se não for uma ação, use ACAO: NENHUMA e escreva a resposta normal em RESPOSTA.`;
    }

    /**
     * Rede de segurança: se a IA marcou NENHUMA mas o pedido claramente pede
     * para ligar/desligar uma função cujo nome aparece, executamos de todo
     * forma. Medido em 28/11: "desligue a punição automática" voltou como
     * NENHUMA com ALVO correto e resposta pedindo especificação.
     */
    static inferirAcao(msg, alvo) {
        const texto = String(msg || '');
        const chave = this.resolverChave(alvo) || this.resolverChave(texto);
        if (!chave) return null;
        if (/deslig|desativ|desabilit|inativ|parar|tirar|remover a fun/i.test(texto)) {
            return { acao: 'DESLIGAR_FUNCAO', alvo: chave };
        }
        if (/ativ|habilit|liga|ligue|volt(ar)? com|acender/i.test(texto)) {
            return { acao: 'ATIVAR_FUNCAO', alvo: chave };
        }
        return null;
    }

    /** Segunda chamada curta para gerar o texto quando a principal não trouxe. */
    static async textoDaIA(msg, parsed, resultado) {
        const prompt = `Escreva UMA frase curta em português brasileiro, sem emojis, sem markdown, sem aspas e sem frases prontas, descrevendo o resultado desta operação. Use uma redação natural e diferente do usual. Máximo 2 linhas.
Pedido original: ${msg}
Ação: ${parsed?.acao || 'NENHUMA'}
Resultado real: ${JSON.stringify(resultado || {})}
Responda exatamente assim:
RESPOSTA: <sua frase>
COR: <#RRGGBB>`;
        try {
            const r = await kilo.chat({ messages: [{ role: 'user', content: prompt }], temperature: 0.6, max_tokens: 160 });
            const m = r && r.match(/RESPOSTA\s*:\s*([^\n]+)/i);
            const c = r && r.match(/COR\s*:\s*([^\n]+)/i);
            return { resposta: m ? m[1].trim() : '', cor: c ? c[1].trim() : '' };
        } catch (e) {
            return { resposta: '', cor: '' };
        }
    }

    static async process(message) {
        if (message.channel.id !== this.LEARN_CHANNEL) return false;
        if (message.author.bot) return false;
        try {
            if (!Features.ligadoSync('canal_estudo')) return false;
        } catch (e) { /* registry indisponível: mantém o fluxo */ }

        const msg = String(message.content || '').trim();
        if (msg.length < 3) return false;
        await message.channel.sendTyping();

        const cfg = store.configAtual();
        const alvoGuild = cfg.guildAlvo;
        if (this.BLOQUEADOS.includes(alvoGuild) || cfg.bloqueados.includes(alvoGuild)) return false;

        try {
            const conn = await db.getConnection(alvoGuild) || {};
            const historico = MessageCache.recentes(message.channel.id, 5, message.id);
            const ctx = { historico, nomeServidor: conn.communityGuildName || 'HostVille', alvoGuild };
            const respostaIA = await kilo.chat({
                messages: [{ role: 'system', content: this.promptPrincipal(msg, message, ctx) },
                           { role: 'user', content: msg }],
                temperature: 0.4, max_tokens: 500
            });
            const parsed = this.parseAcao(respostaIA)
                || { acao: 'NENHUMA', alvo: '', valor: '', resposta: '', cor: '' };
            let acao = parsed.acao || 'NENHUMA';
            let textoInferido = false;
            if (acao === 'NENHUMA') {
                const inferida = this.inferirAcao(msg, parsed.alvo);
                if (inferida) {
                    acao = inferida.acao;
                    parsed.alvo = inferida.alvo;
                    // A IA principal escreveu um texto para NENHUMA ação;
                    // ele não pode ser reaproveitado depois que inferimos
                    // a ação real.
                    textoInferido = true;
                }
            }
            const simular = /\b(simular|sem executar|apenas teste|so teste)\b/i.test(msg);
            let resultado = { sucesso: true, detalhe: { simulado: true } };
            let recusado = null;

            if (acao !== 'NENHUMA') {
                if (this.SO_DONO.includes(acao) && message.author.id !== config.OWNER_ID) {
                    recusado = 'permissao';
                } else if (!await this.canModerateNoAlvo(message, conn)) {
                    recusado = 'permissao';
                } else if (!store.podeExecutar(message.author.id, cfg.cooldownMs)
                           && !this.CONSULTAS.includes(acao)) {
                    recusado = 'cooldown';
                } else if (simular) {
                    resultado = { sucesso: true, detalhe: { simulado: true, acao, alvo: parsed.alvo } };
                } else {
                    resultado = await Actions.executar(acao, {
                        guildAlvo: alvoGuild, autor: message.author, membroAutor:
                            await (async () => {
                                const g = global.client?.guilds?.cache?.get(alvoGuild);
                                return g ? g.members.fetch(message.author.id).catch(() => null) : null;
                            })(),
                        alvo: parsed.alvo, valor: parsed.valor,
                        resolverChave: (t) => this.resolverChave(t)
                    });
                    if (!this.CONSULTAS.includes(acao)) store.marcarExecucao(message.author.id);
                }
            }

            // Auditoria: sucesso, recusa e simulação.
            store.registrarAcao({
                autorId: message.author.id, autorTag: message.author.tag,
                pedido: msg, acao, alvo: parsed?.alvo, valor: parsed?.valor,
                sucesso: !recusado && resultado.sucesso,
                detalhe: recusado || JSON.stringify(resultado.detalhe || resultado.erro || '').slice(0, 200),
                guildOrigem: message.guild.id, guildAlvo: alvoGuild
            });

            // Texto final: usa o escrito pela IA principal quando há sucesso;
            // caso contrário pede um texto novo já com o resultado real.
            let texto = parsed?.resposta || '';
            let cor = parsed?.cor || '';
            if (acao !== 'NENHUMA' && (recusado || !resultado.sucesso || !texto || textoInferido)) {
                const gerado = await this.textoDaIA(msg, parsed, {
                    ...resultado, recusado, acao
                });
                texto = gerado.resposta || texto;
                cor = gerado.cor || cor;
            }
            if (!texto) {
                const gerado = await this.textoDaIA(msg, parsed, { resposta: respostaIA, acao });
                texto = gerado.resposta; cor = gerado.cor || cor;
            }

            await Memory.create({
                user: message.author.username, userId: message.author.id,
                question: msg, answer: respostaIA || 'Processado', understood: true,
                category: 'staff_learning', guildId: message.guild.id, timestamp: new Date()
            });

            await message.reply({ embeds: [this.buildEmbed(texto, cor)] });
            return true;
        } catch (e) {
            console.error('StaffLearner:', e.message);
            const gerado = await this.textoDaIA(msg, null, { erro: e.message });
            await message.reply({ embeds: [this.buildEmbed(gerado.resposta, gerado.cor)] }).catch(() => {});
            return true;
        }
    }
}

// Guarda de inicialização: uma config errada nunca pode transformar o
// servidor de staff no alvo das ações.
if (StaffLearner.BLOQUEADOS.includes(StaffLearner.GUILD_ALVO)) {
    throw new Error('[StaffLearner] GUILD_ALVO está na lista de bloqueados — abortando');
}

module.exports = StaffLearner;
