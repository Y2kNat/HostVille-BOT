/**
 * Ações em linguagem natural do canal de aprendizado (#⚙️・dev).
 *
 * Cobre o parser ACAO/ALVO/VALOR, o mapa de nomes -> chaves do /adm e as
 * quatro ações novas (ativar/desligar função, criar ticket e criar canal),
 * sempre com a mesma checagem de permissão de staff.
 *
 *   node tests/staff-learner-acoes.test.js
 */
const assert = require('assert');
const path = require('path');

process.env.LOG_FILE = process.env.LOG_FILE || 'teste.log';
const RAIZ = path.join(__dirname, '..');
const SL = require(path.join(RAIZ, 'managers/StaffLearner'));
const Features = require(path.join(RAIZ, 'managers/FeatureRegistry'));

let passou = 0, falhou = 0;
async function teste(nome, fn) {
    try { await fn(); console.log('  ok   ' + nome); passou++; }
    catch (e) {
        console.log('  FALHA ' + nome);
        console.log('       ' + (e && e.message ? e.message : e));
        falhou++;
    }
}

(async () => {

    await teste('parser reconhece ACAO / ALVO / VALOR em qualquer ordem', () => {
        const r = SL.parseAcao('Ok!\nACAO: DESLIGAR_FUNCAO\nALVO: punicao automatica\nVALOR: temporario');
        assert.deepStrictEqual(r, {
            acao: 'DESLIGAR_FUNCAO', alvo: 'punicao automatica', valor: 'temporario'
        });
        assert.strictEqual(SL.parseAcao('resposta normal sem acao'), null);
        assert.strictEqual(SL.parseAcao(null), null);
    });

    await teste('nomes em linguagem natural viram chaves do /adm', () => {
        assert.strictEqual(SL.resolverChave('filtro de palavras'), 'filtro_palavras');
        assert.strictEqual(SL.resolverChave('Punição Automática'), 'punicao_auto');
        assert.strictEqual(SL.resolverChave('anti raid'), 'anti_raid');
        assert.strictEqual(SL.resolverChave('canal de aprendizado'), 'canal_estudo');
        assert.strictEqual(SL.resolverChave('ia_moderacao'), 'ia_moderacao');
        assert.strictEqual(SL.resolverChave('coisa que nao existe'), null);
    });

    await teste('todas as ações com efeito externo exigem staff', () => {
        for (const acao of [
            'FECHAR_TICKET', 'MUTAR', 'BANIR', 'LIMPAR', 'RESPONDER_CANAL',
            'ATIVAR_FUNCAO', 'DESLIGAR_FUNCAO', 'CRIAR_TICKET', 'CRIAR_CANAL'
        ]) {
            assert.ok(SL.EXIGEM_PERMISSAO.includes(acao), `${acao} ficou sem checagem de permissão`);
        }
    });

    await teste('DESLIGAR_FUNCAO chama Features.set com false', async () => {
        const original = Features.set;
        let visto = null;
        Features.set = async (chave, guild, valor, autor) => {
            visto = { chave, guild, valor, autor };
            return { ok: true, valor };
        };
        const msg = {
            author: { id: 'dono', tag: 'dono#0001' },
            channel: { id: SL.LEARN_CHANNEL },
            reply: async () => {},
            member: { permissions: { has: () => true }, roles: { cache: { has: () => true } } }
        };
        try {
            const out = await SL.executeAnyAction(
                'ACAO: DESLIGAR_FUNCAO\nALVO: punicao automatica\nVALOR: teste',
                msg, 'g1', { staffRoleId: 'r1' });
            assert.deepStrictEqual(visto, {
                chave: 'punicao_auto', guild: 'g1', valor: false, autor: 'dono#0001'
            });
            assert.ok(out.includes('DESLIGADA'), out);
        } finally {
            Features.set = original;
        }
    });

    await teste('ATIVAR_FUNCAO chama Features.set com true', async () => {
        const original = Features.set;
        let visto = null;
        Features.set = async (chave, guild, valor) => { visto = { chave, valor }; return { ok: true, valor }; };
        const msg = {
            author: { id: 'dono', tag: 'dono#0001' },
            channel: { id: SL.LEARN_CHANNEL },
            reply: async () => {},
            member: { permissions: { has: () => true }, roles: { cache: { has: () => true } } }
        };
        try {
            const out = await SL.executeAnyAction(
                'ACAO: ATIVAR_FUNCAO\nALVO: filtro de palavras', msg, 'g1', { staffRoleId: 'r1' });
            assert.deepStrictEqual(visto, { chave: 'filtro_palavras', valor: true });
            assert.ok(out.includes('LIGADA'), out);
        } finally {
            Features.set = original;
        }
    });

    await teste('sem staff, ação nova é recusada', async () => {
        const original = Features.set;
        let chamou = false;
        Features.set = async () => { chamou = true; return { ok: true }; };
        const msg = {
            author: { id: 'membro', tag: 'membro#0001' },
            channel: { id: SL.LEARN_CHANNEL },
            reply: async () => {},
            member: { permissions: { has: () => false }, roles: { cache: { has: () => false } } }
        };
        try {
            const out = await SL.executeAnyAction(
                'ACAO: CRIAR_CANAL\nALVO: teste', msg, 'g1', { staffRoleId: 'r1' });
            assert.ok(out.includes('Sem permissão'), out);
            assert.strictEqual(chamou, false);
        } finally {
            Features.set = original;
        }
    });

    console.log(`\n  ${passou} passaram, ${falhou} falharam`);
    process.exit(falhou ? 1 : 0);
})();
