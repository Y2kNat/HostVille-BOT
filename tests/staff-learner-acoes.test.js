/**
 * StaffLearner — escopo rígido, catálogo ampliado e resposta em embed.
 *
 * Toda ação mira apenas o servidor alvo. Nenhuma pode tocar o servidor de
 * staff (origem dos pedidos). A resposta é sempre um embed escrito pelo
 * modelo: sem emojis, sem texto fixo e com cor gerada.
 *
 *   node tests/staff-learner-acoes.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = path.join(os.tmpdir(), 'staffLearner-teste-' + process.pid + '.json');
const TMP_ACOES = path.join(os.tmpdir(), 'staffLearnerAcoes-teste-' + process.pid + '.json');
process.env.STAFFLEARNER_CONFIG_FILE = TMP;
process.env.STAFFLEARNER_ACTIONS_FILE = TMP_ACOES;
process.env.LOG_FILE = process.env.LOG_FILE || 'teste.log';

const RAIZ = path.join(__dirname, '..');
const SL = require(path.join(RAIZ, 'managers/StaffLearner'));
const Actions = require(path.join(RAIZ, 'managers/StaffLearnerActions'));
const store = require(path.join(RAIZ, 'utils/staffLearnerStore'));
const Features = require(path.join(RAIZ, 'managers/FeatureRegistry'));
const db = require(path.join(RAIZ, 'database/db'));

const ALVO = '928614664840052757';
const BLOQUEADO = '1519076712413925416';

let passou = 0, falhou = 0;
async function teste(nome, fn) {
    try { await fn(); console.log('  ok   ' + nome); passou++; }
    catch (e) {
        console.log('  FALHA ' + nome);
        console.log('       ' + (e && e.message ? e.message : e));
        falhou++;
    }
}

function configurarTmp() {
    fs.writeFileSync(TMP, JSON.stringify({ guildAlvo: ALVO, bloqueados: [BLOQUEADO], cooldownMs: 0, execucoes: {} }));
    fs.writeFileSync(TMP_ACOES, JSON.stringify({ registros: [] }));
}

(async () => {
    try {
        configurarTmp();

        await teste('alvo é fixo e o servidor de staff está bloqueado', () => {
            assert.strictEqual(SL.GUILD_ALVO, ALVO);
            assert.ok(SL.BLOQUEADOS.includes(BLOQUEADO));
            assert.ok(!SL.BLOQUEADOS.includes(SL.GUILD_ALVO));
        });

        await teste('parser lê ACAO / ALVO / VALOR / RESPOSTA / COR', () => {
            const r = SL.parseAcao('ACAO: DESLIGAR_FUNCAO\nALVO: punicao automatica\nVALOR: teste\nRESPOSTA: A punição automática foi desativada.\nCOR: #2F6FEB');
            assert.strictEqual(r.acao, 'DESLIGAR_FUNCAO');
            assert.strictEqual(r.alvo, 'punicao automatica');
            assert.strictEqual(r.resposta, 'A punição automática foi desativada.');
            assert.strictEqual(r.cor, '#2F6FEB');
            assert.strictEqual(SL.parseAcao(null), null);
        });

        await teste('resolverChave aceita apelidos e chaves exatas', () => {
            assert.strictEqual(SL.resolverChave('Punição Automática'), 'punicao_auto');
            assert.strictEqual(SL.resolverChave('filtro de palavras'), 'filtro_palavras');
            assert.strictEqual(SL.resolverChave('ia_moderacao'), 'ia_moderacao');
            assert.strictEqual(SL.resolverChave('coisa inexistente'), null);
        });

        await teste('pedido natural é inferido quando a IA responde NENHUMA', () => {
            // Caso real 28/11: "desligue a punição automática" voltou como
            // ACAO: NENHUMA com o ALVO correto e pedido de especificação.
            assert.deepStrictEqual(
                SL.inferirAcao('desligue a punição automatica', 'punição automática'),
                { acao: 'DESLIGAR_FUNCAO', alvo: 'punicao_auto' });
            assert.deepStrictEqual(
                SL.inferirAcao('ative o anti spam', 'anti spam'),
                { acao: 'ATIVAR_FUNCAO', alvo: 'anti_spam' });
            assert.strictEqual(SL.inferirAcao('olá, tudo bem?', ''), null);
        });

        await teste('inferência cobre gírias, erros e artigos', () => {
            const esperado = {
                'cria um canal chamado rp': 'CRIAR_CANAL',
                'fecha o ticket 3': 'FECHAR_TICKET',
                'assumo o ticket': 'ASSUMIR_TICKET',
                'abre um ticket pro joão': 'CRIAR_TICKET',
                'libera a palavra lixo': 'LIBERAR_PALAVRA',
                'bane a palavra lixo': 'BANIR_PALAVRA',
                'mostra os warn dele': 'VER_WARNINGS',
                'tira os avisos do cara': 'LIMPAR_AVISOS',
                'desbloqueia o canal': 'DESLIGAR_TRANCA',
                'unlock': 'DESLIGAR_TRANCA',
                'tira a voz dele': 'MUTAR',
                'mute de 5 min no cara': 'MUTAR',
                'tira ele do server': 'EXPULSAR',
                'remove ele pra sempre': 'BANIR',
                'como tá o servidor': 'STATUS',
                'liga o sistema de punir': 'ATIVAR_FUNCAO',
                'desabilita o sistema de punish': 'DESLIGAR_FUNCAO'
            };
            for (const [frase, acao] of Object.entries(esperado)) {
                const r = SL.inferirAcao(frase, '');
                assert.ok(r, `sem inferência para: ${frase}`);
                assert.strictEqual(r.acao, acao, `${frase} -> ${r.acao} (esperado ${acao})`);
            }
        });

        await teste('embed vem sem emoji e com cor escolhida', () => {
            const e = SL.buildEmbed('🔴 DESLIGADA: punição automática 🎉', '#2f6feb');
            assert.ok(!/[\p{Extended_Pictographic}]/u.test(e.data.description), e.data.description);
            assert.strictEqual(e.data.color, 0x2f6feb);
            const semCor = SL.buildEmbed('texto', 'laranja');
            assert.strictEqual(semCor.data.color, 0x808080);
        });

        await teste('assertAlvoSeguro barra o servidor de staff', () => {
            assert.ok(Actions.assertAlvoSeguro({ guildId: BLOQUEADO }));
            assert.ok(Actions.assertAlvoSeguro({ guildId: 'outro-servidor' }));
            assert.strictEqual(Actions.assertAlvoSeguro({ guildId: ALVO }), null);
            global.client = { channels: { cache: new Map([['c-admin', { id: 'c-admin', guildId: BLOQUEADO }]]) } };
            assert.ok(Actions.assertAlvoSeguro({ channelId: 'c-admin' }));
        });

        await teste('ATIVAR/DESLIGAR_FUNCAO recusam chave global', async () => {
            const original = db.getConnection;
            db.getConnection = async () => ({});
            try {
                const r = await Actions.executar('DESLIGAR_FUNCAO', {
                    guildAlvo: ALVO, alvo: 'manutencao', valor: '',
                    autor: { id: 'dono', tag: 'dono#1' },
                    resolverChave: (t) => SL.resolverChave(t)
                });
                assert.strictEqual(r.sucesso, false);
                assert.ok(r.erro.includes('global'), r.erro);
            } finally { db.getConnection = original; }
        });

        await teste('DESLIGAR_FUNCAO altera somente o servidor alvo', async () => {
            const original = db.getConnection;
            const setOriginal = Features.set;
            let visto = null;
            db.getConnection = async () => ({});
            Features.set = async (chave, guild, valor) => { visto = { chave, guild, valor }; return { ok: true, valor }; };
            try {
                const r = await Actions.executar('DESLIGAR_FUNCAO', {
                    guildAlvo: ALVO, alvo: 'punicao automatica',
                    autor: { id: 'dono', tag: 'dono#1' },
                    resolverChave: (t) => SL.resolverChave(t)
                });
                assert.strictEqual(r.sucesso, true);
                assert.deepStrictEqual(visto, { chave: 'punicao_auto', guild: ALVO, valor: false });
                assert.strictEqual(r.detalhe.chave, 'punicao_auto');
                assert.ok(!r.detalhe.texto, 'ação não pode devolver texto para o usuário');
            } finally { db.getConnection = original; Features.set = setOriginal; }
        });

        await teste('permissão é validada no servidor alvo, não no canal', async () => {
            const cliente = global.client;
            const membroSemCargo = { roles: { cache: { has: () => false } }, permissions: { has: () => false } };
            const membroComCargo = { roles: { cache: { has: () => true } }, permissions: { has: () => false } };
            const guildCache = new Map([[ALVO, { members: { fetch: async () => membroSemCargo } }]]);
            global.client = { guilds: { cache: guildCache } };
            try {
                const ok = await SL.canModerateNoAlvo({
                    author: { id: 'staff' }, member: { roles: { cache: { has: () => true } } }
                }, { staffRoleId: 'r1' });
                assert.strictEqual(ok, false, 'cargo na origem não conta; o alvo não tem o cargo');
                guildCache.set(ALVO, { members: { fetch: async () => membroComCargo } });
                const ok2 = await SL.canModerateNoAlvo({ author: { id: 'staff' } }, { staffRoleId: 'r1' });
                assert.strictEqual(ok2, true, 'cargo no servidor alvo autoriza');
            } finally { global.client = cliente; }
        });

        await teste('cooldown e auditoria funcionam', async () => {
            configurarTmp();
            fs.writeFileSync(TMP, JSON.stringify({
                guildAlvo: ALVO, bloqueados: [BLOQUEADO], cooldownMs: 5000,
                execucoes: { u1: Date.now() }
            }));
            assert.strictEqual(store.podeExecutar('u1'), false);
            assert.strictEqual(store.podeExecutar('u2'), true);
            store.registrarAcao({ autorId: 'u2', pedido: 'teste', acao: 'DESLIGAR_FUNCAO', sucesso: true });
            assert.strictEqual(store.ultimasAcoes(1).length, 1);
            configurarTmp();
        });

        await teste('DESFAZER_ULTIMA desfaz a última mudança', async () => {
            Actions._desfazer = [];
            let desfez = false;
            Actions.registrarDesfazer(async () => { desfez = true; });
            const original = db.getConnection;
            db.getConnection = async () => ({});
            try {
                const r = await Actions.executar('DESFAZER_ULTIMA', { guildAlvo: ALVO });
                assert.strictEqual(r.sucesso, true);
                assert.strictEqual(desfez, true);
            } finally { db.getConnection = original; }
        });

        await teste('todas as ações com efeito externo exigem permissão', () => {
            for (const acao of Actions.CATALOGO) {
                assert.ok(SL.EXIGEM_PERMISSAO.includes(acao), `${acao} sem checagem de permissão`);
            }
        });
    } finally {
        try { fs.unlinkSync(TMP); } catch (e) {}
        try { fs.unlinkSync(TMP_ACOES); } catch (e) {}
    }

    console.log(`\n  ${passou} passaram, ${falhou} falharam`);
    process.exit(falhou ? 1 : 0);
})();
