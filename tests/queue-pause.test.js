/**
 * Fila travável e silêncio no servidor de staff fora do canal dev.
 *
 *   node tests/queue-pause.test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.LOG_FILE = process.env.LOG_FILE || 'teste.log';
const RAIZ = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(RAIZ, 'events/messageCreate.js'), 'utf8');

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
    await teste('messageCreate silencia fora do canal dev no servidor de staff', () => {
        assert.ok(/SERVIDOR_STAFF\s*=\s*'1519076712413925416'/.test(src));
        assert.ok(/CANAL_DEV\s*=\s*'1519076713395519510'/.test(src));
        assert.ok(/message\.guild\?\.id === SERVIDOR_STAFF && message\.channel\?\.id !== CANAL_DEV/.test(src),
            'guard de silêncio sumiu');
    });

    await teste('QueueManager expõe travamento e o loop respeita', () => {
        const q = fs.readFileSync(path.join(RAIZ, 'managers/QueueManager.js'), 'utf8');
        assert.ok(/isPaused\(\)/.test(q), 'sem isPaused');
        assert.ok(/setPaused\(/.test(q), 'sem setPaused');
        assert.ok(/if \(this\.isPaused\(\)\) return;/.test(q), 'o loop não respeita a pausa');
        assert.ok(/clearAll\(\)/.test(q), 'sem clearAll');
    });

    console.log(`\n  ${passou} passaram, ${falhou} falharam`);
    process.exit(falhou ? 1 : 0);
})();
