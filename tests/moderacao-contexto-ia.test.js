/**
 * Reforma 7.0 — IA AUXILIAR de contexto (não decididora de toda mensagem).
 *
 * Cobre três coisas que o motor determinístico sozinho não consegue:
 *   1. a IA recebe as últimas mensagens do canal e decide com contexto;
 *   2. a cota por HORA (200) impede estouro de custo;
 *   3. a decisão da IA prevalece sobre o flagged do motor.
 *
 * Também travam a isonomia: staff não tem mais `reason:'staff'` no
 * ModerationPunish — passa pelo mesmo caminho de todo mundo.
 *
 *   node tests/moderacao-contexto-ia.test.js
 */
const assert = require('assert');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
process.env.LOG_FILE = process.env.LOG_FILE || 'teste.log';

const config = require(path.join(RAIZ, 'config'));
const FilterManager = require(path.join(RAIZ, 'managers/FilterManager'));
const Classifier = require(path.join(RAIZ, 'managers/ModerationClassifier'));
const Queue = require(path.join(RAIZ, 'managers/ModerationQueue'));
const MessageCache = require(path.join(RAIZ, 'utils/messageCache'));
const Features = require(path.join(RAIZ, 'managers/FeatureRegistry'));
const ModerationPunish = require(path.join(RAIZ, 'managers/ModerationPunish'));

let passou = 0, falhou = 0;
async function teste(nome, fn) {
    try { await fn(); console.log('  ok   ' + nome); passou++; }
    catch (e) {
        console.log('  FALHA ' + nome);
        console.log('       ' + (e && e.message ? e.message : e));
        falhou++;
    }
}

function respostaFake(conteudo) {
    return {
        ok: true, status: 200,
        json: async () => ({ choices: [{ message: { content: conteudo }, finish_reason: 'stop' }] })
    };
}

/** Mensagem fake para o MessageCache.recentes. */
function msgFake(id, content, channelId, offsetMs = 0) {
    return {
        id,
        guild: { id: 'g1' },
        channel: { id: channelId, name: 'geral' },
        author: { id: 'u1', tag: 'user#0001', bot: false },
        content,
        attachments: [],
        embeds: [],
        createdTimestamp: Date.now() - 60000 + offsetMs
    };
}

(async () => {

    await teste('config: IA auxiliar desligada por padrão e cota é por hora', () => {
        assert.strictEqual(config.MODERATION_AI_ALL, false,
            'MODERATION_AI_ALL precisa ser false: a IA não decide toda mensagem');
        assert.ok(config.MODERATION_AI_HOURLY_LIMIT <= 200,
            `a chave suporta no máximo 200 chamadas/hora, veio ${config.MODERATION_AI_HOURLY_LIMIT}`);
    });

    await teste('MessageCache.recentes traz o histórico e exclui a mensagem atual', () => {
        const canal = 'canal-historico';
        MessageCache.add(msgFake('h1', 'olha o iphone que comprei', canal, 1));
        MessageCache.add(msgFake('h2', 'e ele é muito lento', canal, 2));
        MessageCache.add(msgFake('atual', 'é um lixo', canal, 3));
        const lista = MessageCache.recentes(canal, 5, 'atual');
        assert.strictEqual(lista.length, 2, 'a mensagem atual não pode entrar no histórico');
        assert.strictEqual(lista[0].content, 'olha o iphone que comprei');
        assert.strictEqual(lista[1].content, 'e ele é muito lento');
    });

    await teste('IA auxiliar recebe o histórico e o veredito NEUTRO prevalece', async () => {
        const historico = [
            { id: 'h1', content: 'olha o iphone 7 plus que comprei', authorTag: 'u#1', ts: 1 },
            { id: 'h2', content: 'a bateria dele dura pouco', authorTag: 'u#2', ts: 2 }
        ];
        let promptVisto = '';
        Classifier.__setFetch(async (url, opts) => {
            const corpo = JSON.parse(opts.body);
            promptVisto = corpo.messages[0].content;
            return respostaFake('NEUTRO | 0.93 | none');
        });
        Classifier.__setCota(0);
        const r = await FilterManager.decide('o iPhone 7 Plus é uma merda', {
            guildId: 'g1', channelId: 'c1', messageId: 'm1', historico
        });
        assert.ok(promptVisto.includes('<historico>'), 'o prompt não trouxe o histórico');
        assert.ok(promptVisto.includes('iphone 7 plus que comprei'), 'histórico truncado no prompt');
        assert.ok(promptVisto.includes('aparelho, produto, marca'), 'regra de produto faltou no prompt');
        assert.strictEqual(r.flagged, false, 'a IA disse NEUTRO, mas o motor puniu');
        assert.ok(r.reasons.includes('ai_classified_clean'), JSON.stringify(r.reasons));
        Classifier.__setFetch((...args) => fetch(...args));
    });

    await teste('IA auxiliar não é chamada para caso óbvio (custo zero)', async () => {
        let chamou = false;
        Classifier.__setFetch(async () => { chamou = true; return respostaFake('OFENSIVO | 0.9 | high'); });
        Classifier.__setCota(0);
        const base = await FilterManager.decide('você é um idiota', { guildId: 'g1' });
        assert.strictEqual(chamou, false, 'caso óbvio não pode gastar chamada de IA');
        assert.strictEqual(base.flagged, true, 'o óbvio continua sendo pego pelo motor');
        Classifier.__setFetch((...args) => fetch(...args));
    });

    await teste('cota por hora estourada: fail-open, sem chamada e sem punição', async () => {
        let chamou = false;
        Classifier.__setFetch(async () => { chamou = true; return respostaFake('OFENSIVO | 0.9 | high'); });
        Classifier.__setCota(config.MODERATION_AI_HOURLY_LIMIT);
        const r = await FilterManager.decide('o iPhone 7 Plus é uma merda', {
            guildId: 'g1', channelId: 'c2', messageId: 'm2', historico: []
        });
        assert.strictEqual(chamou, false, 'a cota estourou: nenhuma chamada pode sair');
        assert.strictEqual(r.flagged, false, 'fail-open não pode punir');
        assert.strictEqual(r.aiError, 'cota_hora_esgotada');
        Classifier.__setCota(0);
        Classifier.__setFetch((...args) => fetch(...args));
    });

    await teste('cache da fila é distinto por canal e por histórico', () => {
        const a = Queue.__chaveCache('é um lixo', 'canal-a', [{ id: 'x' }]);
        const b = Queue.__chaveCache('é um lixo', 'canal-b', [{ id: 'x' }]);
        const c = Queue.__chaveCache('é um lixo', 'canal-a', [{ id: 'y' }]);
        assert.notStrictEqual(a, b, 'mesmo texto em canais diferentes não pode compartilhar veredito');
        assert.notStrictEqual(a, c, 'histórico diferente não pode compartilhar veredito');
    });

    await teste('isonomia: staff não tem mais reason staff no ModerationPunish', async () => {
        const original = Features.ligadoSync;
        Features.ligadoSync = (key) => {
            if (key === 'punicao_auto') return false;
            if (key === 'roast') return false;
            return true;
        };
        const message = {
            author: { id: 'staff-1', tag: 'staff#0001', toString: () => '<@staff-1>' },
            member: { permissions: { has: () => true } },
            guild: { id: 'g1', name: 'Teste' },
            channel: { id: 'c1', name: 'geral', permissionsFor: () => ({ has: () => true }), send: async () => ({ delete: async () => {} }) },
            client: { user: { id: 'bot' } },
            content: 'seu idiota',
            deletable: true,
            delete: async () => {}
        };
        try {
            // O módulo usa utils/permissions (staff fixo por id). Mesmo que
            // isStaff devolva true, o retorno agora é punicao_auto_off.
            const r = await ModerationPunish.apply(message, 'idiota', {
                category: 'personal_insult', severity: 'high', confidence: 0.9, aiStatus: 'not_needed'
            });
            assert.notStrictEqual(r.reason, 'staff', 'a isenção de staff ainda existe');
            assert.strictEqual(r.reason, 'punicao_auto_off',
                'com a escada desligada ninguém é punido, inclusive staff');
        } finally {
            Features.ligadoSync = original;
        }
    });

    console.log(`\n  ${passou} passaram, ${falhou} falharam`);
    process.exit(falhou ? 1 : 0);
})();
