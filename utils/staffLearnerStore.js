/**
 * staffLearnerStore — configuração e auditoria do agente do canal dev.
 *
 * Dois arquivos locais, escrita atômica (tmp + rename) e cache por mtime:
 *   data/staffLearner.json        config do agente + cooldowns
 *   data/staffLearnerActions.json ring buffer de ações executadas/recusadas
 *
 * Nenhuma chamada de rede: o agente pode operar mesmo com o Mongo instável.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');

const DIR = path.join(__dirname, '..', 'data');
const CONFIG_FILE = process.env.STAFFLEARNER_CONFIG_FILE
    || path.join(DIR, 'staffLearner.json');
const ACTIONS_FILE = process.env.STAFFLEARNER_ACTIONS_FILE
    || path.join(DIR, 'staffLearnerActions.json');
const MAX_ACOES = 500;

function ler(arquivo, fallback) {
    try {
        if (!fs.existsSync(arquivo)) return JSON.parse(JSON.stringify(fallback));
        return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    } catch (e) {
        console.error('[staffLearnerStore] leitura falhou:', e.message);
        return JSON.parse(JSON.stringify(fallback));
    }
}

function gravar(arquivo, dados) {
    try {
        fs.mkdirSync(path.dirname(arquivo), { recursive: true });
        const tmp = arquivo + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(dados, null, 2));
        fs.renameSync(tmp, arquivo);
        return true;
    } catch (e) {
        console.error('[staffLearnerStore] escrita falhou:', e.message);
        return false;
    }
}

function configuracaoPadrao() {
    return {
        guildAlvo: config.STAFFLEARNER_GUILD_ID,
        bloqueados: config.STAFFLEARNER_BLOCKED_GUILDS.slice(),
        cooldownMs: config.STAFFLEARNER_COOLDOWN_MS,
        execucoes: {}
    };
}

function configAtual() {
    const dados = ler(CONFIG_FILE, configuracaoPadrao());
    const base = configuracaoPadrao();
    const cfg = {
        guildAlvo: String(dados.guildAlvo || base.guildAlvo),
        bloqueados: Array.isArray(dados.bloqueados) ? dados.bloqueados.map(String) : base.bloqueados,
        cooldownMs: Number.isFinite(Number(dados.cooldownMs)) ? Number(dados.cooldownMs) : base.cooldownMs,
        execucoes: (dados.execucoes && typeof dados.execucoes === 'object') ? dados.execucoes : {}
    };
    // Guarda de inicialização: config errada nunca pode apontar de volta
    // ao servidor de staff.
    if (cfg.bloqueados.includes(cfg.guildAlvo)) {
        console.error('[staffLearnerStore] guildAlvo está na lista de bloqueados — usando o default seguro.');
        cfg.guildAlvo = config.STAFFLEARNER_GUILD_ID;
    }
    return cfg;
}

function salvarConfig(parcial = {}) {
    const atual = configAtual();
    const proximo = { ...atual, ...parcial };
    if (proximo.bloqueados.includes(proximo.guildAlvo)) return { ok: false, erro: 'alvo não pode ser um servidor bloqueado' };
    gravar(CONFIG_FILE, proximo);
    return { ok: true, config: proximo };
}

function registrarAcao(reg) {
    const dados = ler(ACTIONS_FILE, { registros: [] });
    const lista = Array.isArray(dados.registros) ? dados.registros : [];
    lista.push({
        ts: Date.now(),
        autorId: String(reg.autorId || ''),
        autorTag: String(reg.autorTag || '').slice(0, 80),
        pedido: String(reg.pedido || '').slice(0, 400),
        acao: String(reg.acao || 'NENHUMA').slice(0, 40),
        alvo: String(reg.alvo || '').slice(0, 100),
        valor: String(reg.valor || '').slice(0, 200),
        sucesso: !!reg.sucesso,
        detalhe: String(reg.detalhe || '').slice(0, 200),
        guildOrigem: String(reg.guildOrigem || ''),
        guildAlvo: String(reg.guildAlvo || '')
    });
    gravar(ACTIONS_FILE, { registros: lista.slice(-MAX_ACOES) });
}

function ultimasAcoes(n = 20) {
    const dados = ler(ACTIONS_FILE, { registros: [] });
    const lista = Array.isArray(dados.registros) ? dados.registros : [];
    return lista.slice(-Math.max(1, Math.min(100, n))).reverse();
}

function podeExecutar(userId, cooldownMs) {
    const cfg = configAtual();
    const janela = Number.isFinite(Number(cooldownMs)) ? Number(cooldownMs) : cfg.cooldownMs;
    if (janela <= 0) return true;
    const ultimo = Number(cfg.execucoes[String(userId)] || 0);
    return (Date.now() - ultimo) >= janela;
}

function marcarExecucao(userId) {
    const cfg = configAtual();
    cfg.execucoes[String(userId)] = Date.now();
    gravar(CONFIG_FILE, cfg);
}

function reset() {
    try { fs.unlinkSync(CONFIG_FILE); } catch (e) {}
    try { fs.unlinkSync(ACTIONS_FILE); } catch (e) {}
}

module.exports = {
    configAtual, salvarConfig, registrarAcao, ultimasAcoes,
    podeExecutar, marcarExecucao, reset,
    _arquivos: { CONFIG_FILE, ACTIONS_FILE }
};
