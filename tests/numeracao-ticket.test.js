/**
 * Testes da numeração de tickets.
 *
 * A contagem é CRESCENTE e mora em data/ticketCounter.json, separada do
 * registro de canais (ticketChannels.json). Apagar o ticket — ou apagar
 * todos os canais — NÃO devolve número nem zera a contagem.
 *
 * Estes testes rodam contra arquivos temporários: o registro real nunca
 * é tocado.
 *
 *   node tests/numeracao-ticket.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = path.join(os.tmpdir(), 'ticketChannels-teste-' + process.pid + '.json');
const TMP_COUNTER = path.join(os.tmpdir(), 'ticketCounter-teste-' + process.pid + '.json');
process.env.TICKET_CHANNELS_FILE = TMP;
process.env.TICKET_COUNTER_FILE = TMP_COUNTER;

const RAIZ = path.join(__dirname, '..');

// Log separado do bot (ver utils/logger.js: LOG_FILE). Sem isto as linhas de
// teste caem no logs/bot-*.log junto com as do bot rodando.
process.env.LOG_FILE = process.env.LOG_FILE || 'teste.log';

function gravar(obj) { fs.writeFileSync(TMP, JSON.stringify(obj, null, 2)); }
function carregar() { return JSON.parse(fs.readFileSync(TMP, 'utf8')); }
function zerarContador() { fs.writeFileSync(TMP_COUNTER, JSON.stringify({ ultimo: 0 })); }
function contador() {
    try { return JSON.parse(fs.readFileSync(TMP_COUNTER, 'utf8')).ultimo; }
    catch (e) { return null; }
}
function recarregar() {
    for (const k of Object.keys(require.cache)) {
        if (k.includes('TicketManager')) delete require.cache[k];
    }
    return require(path.join(RAIZ, 'managers/TicketManager'));
}

let passou = 0, falhou = 0;
async function teste(nome, fn) {
    try { await fn(); console.log('  ok   ' + nome); passou++; }
    catch (e) {
        console.log('  FALHA ' + nome);
        console.log('       ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e));
        falhou++;
    }
}

(async () => {
    try {
        await teste('arquivo vazio começa no #0001', async () => {
            gravar({}); zerarContador();
            const TM = recarregar();
            assert.strictEqual(TM.nextTicketNumber(), 1);
            assert.strictEqual(TM.nextTicketNumber(), 2);
        });

        await teste('começa depois do maior numero registrado', async () => {
            gravar({
                c1: { status: 'ativo', category: 'suporte', number: 27 },
                c2: { status: 'ativo', category: 'duvidas', number: 5 },
            });
            zerarContador();
            const TM = recarregar();
            assert.strictEqual(TM.nextTicketNumber(), 28);
        });

        await teste('duas alocacoes seguidas nunca colidem', async () => {
            gravar({ c1: { status: 'ativo', number: 10 } }); zerarContador();
            const TM = recarregar();
            const a = TM.nextTicketNumber();
            const b = TM.nextTicketNumber();
            assert.notStrictEqual(a, b, `colidiu: ${a} e ${b}`);
            assert.strictEqual(b, a + 1);
        });

        await teste('apagar o ticket NAO devolve o numero', async () => {
            gravar({}); zerarContador();
            const TM = recarregar();
            const n1 = TM.nextTicketNumber();   // 1
            TM.registerTicketChannel('c1', { category: 'suporte', number: n1, guildId: 'g', userId: 'u', createdAt: 1 });
            const n2 = TM.nextTicketNumber();   // 2
            TM.registerTicketChannel('c2', { category: 'suporte', number: n2, guildId: 'g', userId: 'u', createdAt: 2 });
            assert.strictEqual(carregar()['c2'].number, 2);

            await TM.removeTicketChannel('c2');
            assert.strictEqual(carregar()['c2'], undefined, 'a entrada deveria sumir do arquivo');
            assert.strictEqual(TM.nextTicketNumber(), 3, 'o #2 NÃO pode ser reaproveitado');
        });

        await teste('apagar o registro de canais NAO zera a contagem', async () => {
            gravar({}); zerarContador();
            const TM = recarregar();
            for (let i = 0; i < 3; i++) {
                const n = TM.nextTicketNumber();
                TM.registerTicketChannel('c' + i, { category: 'suporte', number: n, guildId: 'g', userId: 'u', createdAt: i });
            }
            gravar({});             // "apaguei todos os tickets"
            const TM2 = recarregar();
            assert.strictEqual(TM2.nextTicketNumber(), 4, 'a contagem tem que continuar crescente');
        });

        await teste('ticket antigo aberto nunca e renumerado', async () => {
            gravar({}); zerarContador();
            const TM = recarregar();
            const a = TM.nextTicketNumber(); // 1 (fica aberto)
            const b = TM.nextTicketNumber(); // 2 (sera apagado)
            TM.registerTicketChannel('cA', { category: 'suporte', number: a, guildId: 'g', userId: 'u', createdAt: 1 });
            TM.registerTicketChannel('cB', { category: 'suporte', number: b, guildId: 'g', userId: 'u', createdAt: 2 });
            await TM.removeTicketChannel('cB');
            const c = TM.nextTicketNumber();
            assert.notStrictEqual(c, a, `o ticket aberto #${a} nao pode ser reatribuido (veio ${c})`);
            assert.strictEqual(carregar()['cA'].number, a, 'o registro do ticket aberto foi alterado');
        });

        await teste('remover canal desconhecido nao quebra nada', async () => {
            gravar({}); zerarContador();
            const TM = recarregar();
            assert.strictEqual(await TM.removeTicketChannel('nao-existe'), false);
        });

        await teste('contador fica em arquivo proprio e sobrevive ao reload', () => {
            gravar({}); zerarContador();
            const TM = recarregar();
            const n = TM.nextTicketNumber();
            TM.registerTicketChannel('cx', { category: 'suporte', number: n, guildId: 'g', userId: 'u', createdAt: 1 });
            assert.strictEqual(contador(), 1, 'ticketCounter.json deveria guardar o ultimo numero');
            gravar({});
            const TM2 = recarregar();
            assert.strictEqual(TM2.nextTicketNumber(), 2);
            assert.strictEqual(contador(), 1);
        });

        await teste('nenhum caminho de criacao usa o contador do Mongo', () => {
            const src = fs.readFileSync(path.join(RAIZ, 'managers/TicketManager.js'), 'utf8');
            assert.ok(!/incrementTicketCounter\(\)/.test(src), 'ainda ha chamada ao contador do Mongo');
            assert.ok(!/db\.incrementTicketCounter/.test(src), 'ainda ha db.incrementTicketCounter');
            const usos = (src.match(/this\.nextTicketNumber\(\)/g) || []).length;
            assert.strictEqual(usos, 1, `esperava 1 uso de nextTicketNumber (criarTicketPara), achei ${usos}`);
            assert.ok(/criarTicketPara\(/.test(src), 'caminho unificado de criação sumiu');
        });
    } finally {
        try { fs.unlinkSync(TMP); } catch (e) {}
        try { fs.unlinkSync(TMP_COUNTER); } catch (e) {}
    }

    console.log(`\n  ${passou} passaram, ${falhou} falharam`);
    process.exit(falhou ? 1 : 0);
})();
