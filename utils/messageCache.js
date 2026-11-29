const MAX = 2000;
const TTL = 24 * 60 * 60 * 1000;
const cache = new Map();

function resumo(m) {
    return {
        id: m.id,
        guildId: m.guild?.id || null,
        channelId: m.channel?.id || null,
        authorId: m.author?.id || null,
        authorTag: m.author?.tag || 'Desconhecido',
        content: String(m.content || ''),
        attachments: (m.attachments || []).map(a => ({ name: a.name, url: a.url })),
        embeds: (m.embeds || []).map(e => ({ title: e.title, description: e.description })),
        ts: m.createdTimestamp || Date.now()
    };
}

function prune() {
    const now = Date.now();
    for (const [id, v] of cache) {
        if (now - v.ts > TTL) cache.delete(id);
    }
    if (cache.size > MAX) {
        const ids = [...cache.keys()].slice(0, cache.size - MAX);
        for (const id of ids) cache.delete(id);
    }
}

function add(m) {
    if (!m || !m.id) return;
    cache.set(m.id, resumo(m));
    if (cache.size > MAX + 200) prune();
}

function update(m) {
    if (!m || !m.id || !cache.has(m.id)) return;
    const old = cache.get(m.id);
    cache.set(m.id, Object.assign({}, old, resumo(m)));
}

function get(id) { return cache.get(String(id)) || null; }
function size() { return cache.size; }

/**
 * Últimas N mensagens de um canal, anteriores a `antesDeId`.
 *
 * Usado pela IA auxiliar de moderação: quando o motor está na zona cinzenta
 * (ex.: "é um lixo" falado sobre um produto), o classificador precisa ver a
 * conversa para saber se é reclamação ou ofensa dirigida. A mensagem atual
 * já está no cache (`messageCreate` chama `add` antes da moderação), por
 * isso o id precisa ser excluída explicitamente.
 */
function recentes(channelId, limite = 5, antesDeId = null) {
    if (!channelId) return [];
    const n = Math.max(1, Math.min(10, parseInt(limite, 10) || 5));
    const lista = [];
    for (const v of cache.values()) {
        if (v.channelId !== String(channelId)) continue;
        if (antesDeId && v.id === String(antesDeId)) continue;
        lista.push(v);
    }
    lista.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    return lista.slice(-n).map(v => ({
        id: v.id,
        authorTag: v.authorTag,
        content: v.content,
        ts: v.ts
    }));
}

module.exports = { add, update, get, size, recentes };