/**
 * /userticket, /adicionar restrito e fallback único por ticket.
 *
 *   node tests/userticket.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = path.join(os.tmpdir(), 'ticketChannels-userticket-' + process.pid + '.json');
const TMP_COUNTER = path.join(os.tmpdir(), 'ticketCounter-userticket-' + process.pid + '.json');
process.env.TICKET_CHANNELS_FILE = TMP;
process.env.TICKET_COUNTER_FILE = TMP_COUNTER;
process.env.LOG_FILE = process.env.LOG_FILE || 'teste.log';

const RAIZ = path.join(__dirname, '..');
const Userticket = require(path.join(RAIZ, 'commands/ticket/userticket'));
const Adicionar = require(path.join(RAIZ, 'commands/ticket/adicionar'));
const TicketManager = require(path.join(RAIZ, 'managers/TicketManager'));
const db = require(path.join(RAIZ, 'database/db'));
const { podeGerenciarTicket, CARGO_TICKETS } = require(path.join(RAIZ, 'utils/ticketPermissions'));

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
    try {
        fs.writeFileSync(TMP, JSON.stringify({}));
        fs.writeFileSync(TMP_COUNTER, JSON.stringify({ ultimo: 0 }));

        await teste('comando registrado no ready e no interactionCreate', () => {
            const ready = fs.readFileSync(path.join(RAIZ, 'events/ready.js'), 'utf8');
            const mapa = fs.readFileSync(path.join(RAIZ, 'events/interactionCreate.js'), 'utf8');
            assert.ok(/commands\/ticket\/userticket/.test(ready), 'não registrado no ready');
            assert.ok(/userticket:\s*require\('\.\.\/commands\/ticket\/userticket'\)/.test(mapa), 'não registrado no mapa');
        });

        await teste('userticket tem usuario, tipo com 4 choices e motivo opcional', () => {
            const json = Userticket.data.toJSON();
            assert.strictEqual(json.name, 'userticket');
            const usuario = json.options.find(o => o.name === 'usuario');
            const tipo = json.options.find(o => o.name === 'tipo');
            const motivo = json.options.find(o => o.name === 'motivo');
            assert.ok(usuario && usuario.required);
            assert.ok(tipo && tipo.required);
            assert.strictEqual(tipo.choices.length, 4);
            assert.deepStrictEqual(tipo.choices.map(c => c.value).sort(),
                ['atendimento', 'denuncias', 'duvidas', 'suporte']);
            assert.ok(motivo && !motivo.required);
        });

        await teste('permissão é Administrador ou cargo de tickets', () => {
            const admin = { permissions: { has: () => true }, roles: { cache: { has: () => false } } };
            const cargo = { permissions: { has: () => false }, roles: { cache: { has: (id) => id === CARGO_TICKETS } } };
            const outro = { permissions: { has: () => false }, roles: { cache: { has: () => false } } };
            assert.strictEqual(podeGerenciarTicket(admin), true);
            assert.strictEqual(podeGerenciarTicket(cargo), true);
            assert.strictEqual(podeGerenciarTicket(outro), false);
            assert.strictEqual(podeGerenciarTicket(null), false);
        });

        await teste('userticket recusa sem permissão', async () => {
            const original = TicketManager.criarTicketPara;
            let chamou = false;
            TicketManager.criarTicketPara = async () => { chamou = true; };
            let resposta = null;
            try {
                await Userticket.execute({
                    member: { permissions: { has: () => false }, roles: { cache: { has: () => false } } },
                    options: { getUser: () => ({ id: 'u1' }), getString: () => 'suporte' },
                    reply: async (r) => { resposta = r; }
                });
                assert.strictEqual(chamou, false);
                assert.ok(resposta.content.includes('Sem permissão'));
            } finally { TicketManager.criarTicketPara = original; }
        });

        await teste('userticket chama criarTicketPara com tipo e usuário', async () => {
            const original = TicketManager.criarTicketPara;
            let visto = null;
            TicketManager.criarTicketPara = async (interaction, tipo, opts) => { visto = { tipo, opts }; };
            let reply = null;
            try {
                const interaction = {
                    member: { permissions: { has: () => true }, roles: { cache: { has: () => false } } },
                    options: {
                        getUser: () => ({ id: 'u1', tag: 'joao#1' }),
                        getString: (n) => n === 'tipo' ? 'duvidas' : 'Minha dúvida'
                    },
                    deferReply: async () => {}, editReply: async (r) => { reply = r; }
                };
                await Userticket.execute(interaction);
                assert.deepStrictEqual(visto, {
                    tipo: 'duvidas', opts: { usuario: { id: 'u1', tag: 'joao#1' }, motivo: 'Minha dúvida' }
                });
            } finally { TicketManager.criarTicketPara = original; }
        });

        await teste('/adicionar só aceita suporte e duvidas', async () => {
            const origGet = db.getTicket;
            const origPut = require('discord.js').Routes ? null : null;
            let respondido = null;
            try {
                for (const categoria of ['atendimento', 'denuncias']) {
                    db.getTicket = async () => ({ category: categoria, number: 1 });
                    respondido = null;
                    await Adicionar.execute({
                        member: { permissions: { has: () => true }, roles: { cache: { has: () => false } } },
                        options: { getUser: () => ({ id: 'u1' }), getInteger: () => 2 },
                        channel: { id: 'c1', name: '🎫・suporte-0001', guild: { members: { fetch: async () => null } } },
                        client: { rest: { put: async () => { throw new Error('não devia chamar put'); } } },
                        reply: async (r) => { respondido = r; }
                    });
                    assert.ok(respondido.content.includes('suporte e dúvidas'), respondido.content);
                }
                db.getTicket = async () => ({ category: 'suporte', number: 2 });
                respondido = null;
                await Adicionar.execute({
                    member: { permissions: { has: () => true }, roles: { cache: { has: () => false } } },
                    options: { getUser: () => ({ id: 'u1' }), getInteger: () => 2 },
                    channel: { id: 'c1', name: '🎫・suporte-0002', guild: { members: { fetch: async () => null } } },
                    client: { rest: { put: async () => {} } },
                    reply: async () => {}, deferReply: async () => {}, editReply: async (r) => { respondido = r; }
                });
                assert.ok(!respondido || !String(respondido.content).includes('suporte e dúvidas'));
            } finally { db.getTicket = origGet; }
        });

        await teste('fallback é gravado e lido do registro do ticket', () => {
            fs.writeFileSync(TMP, JSON.stringify({ c1: { status: 'ativo', category: 'suporte', number: 1 } }));
            assert.strictEqual(TicketManager.jaEnviouFallback('c1'), false);
            assert.strictEqual(TicketManager.marcarFallbackEnviado('c1'), true);
            assert.strictEqual(TicketManager.jaEnviouFallback('c1'), true);
            assert.strictEqual(JSON.parse(fs.readFileSync(TMP, 'utf8')).c1.fallbackEnviado, true);
        });

        await teste('os três managers usam o fallback único', () => {
            for (const arquivo of ['TicketSuporte.js', 'TicketDuvidas.js', 'TicketAtendimento.js']) {
                const src = fs.readFileSync(path.join(RAIZ, 'managers', arquivo), 'utf8');
                assert.ok(/jaEnviouFallback/.test(src), `${arquivo} sem checagem de fallback`);
                assert.ok(/marcarFallbackEnviado/.test(src), `${arquivo} sem marcação de fallback`);
            }
        });
    } finally {
        try { fs.unlinkSync(TMP); } catch (e) {}
        try { fs.unlinkSync(TMP_COUNTER); } catch (e) {}
    }

    console.log(`\n  ${passou} passaram, ${falhou} falharam`);
    process.exit(falhou ? 1 : 0);
})();
