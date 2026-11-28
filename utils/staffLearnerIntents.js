/**
 * staffLearnerIntents — vocabulário do canal dev.
 *
 * Concentra tudo que o usuário PODE escrever: sinônimos, gírias,
 * abreviações e erros de ortografia. Serve para enriquecer o prompt e para
 * inferir a ação quando o modelo responde NENHUMA ou erra o nome.
 */
const Features = require('../managers/FeatureRegistry');

const LIMPAR = (s) => String(s || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const ALIASES_EXTRA = {
    'punicão automatica': 'punicao_auto', 'puniciao automatica': 'punicao_auto',
    'punicacao automatica': 'punicao_auto', 'punição autmatica': 'punicao_auto',
    'punição autom': 'punicao_auto', 'puni': 'punicao_auto', 'punicao': 'punicao_auto',
    'anti span': 'anti_spam', 'antispam': 'anti_spam', 'anti spam': 'anti_spam', 'span': 'anti_spam',
    'filtro de palavra': 'filtro_palavras', 'filtro palavras': 'filtro_palavras',
    'filtro de palavroes': 'filtro_palavras', 'filtro': 'filtro_palavras',
    'ia de moderaçao': 'ia_moderacao', 'ia moderação': 'ia_moderacao',
    'moderação por ia': 'ia_moderacao', 'monitora': 'monitoramento', 'monitor': 'monitoramento',
    'anti raid': 'anti_raid', 'antiraid': 'anti_raid', 'anti linque': 'anti_link',
    'convite': 'anti_link', 'convites': 'anti_link', 'auto kb': 'autokb', 'autokb': 'autokb',
    'atendente': 'atendente_auto', 'atendente automatico': 'atendente_auto',
    'transcriçao': 'transcript', 'transcrição em pdf': 'transcript'
};

// Ações específicas primeiro; DESLIGAR/ATIVAR genéricos ficam no fim.
const PADROES = [
    { acao: 'LIBERAR_PALAVRA', desc: 'libera/permite/remove palavra do filtro', re: /(libera (a )?palavra|permitir palavra|tira a palavra do filtro|remove (a )?palavra do filtro)/i },
    { acao: 'BANIR_PALAVRA', desc: 'bane/proíbe/bloqueia palavra no filtro', re: /(banir (a )?palavra|bane (a )?palavra|proibi (essa|esta|a)? ?palavra|proibir palavra|adiciona palavra ao filtro|bloqueia a palavra)/i },
    { acao: 'BANIR', desc: 'bane, dá ban, remove pra sempre', re: /(banir|bane|\bban\b|banimento|remove (ele |o |a )?pra sempre|dá ban|da ban)/i },
    { acao: 'EXPULSAR', desc: 'expulsa, kick, tira do servidor, manda embora', re: /(expuls|kick|tira (ele |o |a )?do (servidor|server|grupo)|manda embora|remove (ele )?do (grupo|server|servidor)|retira do server)/i },
    { acao: 'DESMUTAR', desc: 'desmuta, devolve a voz, libera usuário, tira mute', re: /(desmuta|devolve a voz|libera o (usuario|user)|tira o (mute|silenciamento)|fala de novo)/i },
    { acao: 'MUTAR', desc: 'muta, silencia, cala, tira a voz, dá mute', re: /(muta|silencia|cala (ele|a boca|o cara)|tira a voz|\bmute\b|da mute|dar mute|timeout)/i },
    { acao: 'LIMPAR_AVISOS', desc: 'limpa/zera/apaga/remove avisos', re: /(limpa (os )?avisos|zera (os )?avisos|zera os warn|apaga (os )?avisos|tira (os )?avisos|remove (os )?avisos)/i },
    { acao: 'VER_WARNINGS', desc: 'ver/quantos/mostrar avisos e warns', re: /((ver|quantos|mostra|histórico de|historico de) (os )?(avisos|warns)|avisos do|warns do|warn dele)/i },
    { acao: 'DAR_AVISO', desc: 'dá aviso, warn, adverte', re: /(aviso|warn|adverte|anota uma infração)/i },
    { acao: 'DELETAR_CANAL', desc: 'apaga/deleta/remove canal', re: /((apaga|apagar|deleta|deletar|remove|exclui|mata) (o |a |aquele )?canal)/i },
    { acao: 'DESLIGAR_TRANCA', desc: 'destranca, desbloqueia, unlock', re: /(destranca|destrancar|abre o canal|desbloqueia o canal|unlock|libera o canal)/i },
    { acao: 'CRIAR_CANAL', desc: 'cria/faz/abre canal, sala ou chat', re: /((cria|criar|faz|fazer) (um |uma |o |a )?(canal|sala|chat)|abre (um |uma |novo )?(canal|sala|chat)|abrir canal|novo canal)/i },
    { acao: 'TRANCAR_CANAL', desc: 'tranca/trava/fecha/bloqueia canal', re: /((tranca|trancar|fecha|trava) (o )?canal|(?<!des)bloqueia o canal|\block\b)/i },
    { acao: 'SLOWMODE', desc: 'slowmode, modo lento, delay no canal', re: /(slow ?mode|modo lento|canal lento|rate limit|delay (do|de|no) canal|delay de)/i },
    { acao: 'CRIAR_TICKET', desc: 'abre/cria/faz ticket ou atendimento', re: /((cria|criar|abre|abrir|faz|fazer) (um |o )?(ticket|atendimento|chamado))/i },
    { acao: 'FECHAR_TICKET', desc: 'fecha/encerra/resolve ticket', re: /((fecha|fechar|encerra|resolve) (o |um )?(ticket|atendimento|chamado))/i },
    { acao: 'ASSUMIR_TICKET', desc: 'assume/assumo/pego/atendo ticket', re: /((assume|assumir|assumo|pego|eu atendo|atendo esse|vou atender) (o |esse |um )?(ticket|atendimento)?)/i },
    { acao: 'LIMPAR', desc: 'limpa/apaga mensagens ou chat', re: /((limpa|limpar|apaga|apagar) (o |as )?(chat|mensagens|canal)|purga|purgar|clean)/i },
    { acao: 'CRIAR_CARGO', desc: 'cria/faz cargo ou role', re: /((cria|criar|faz|fazer) (um |o |um novo |o novo )?(cargo|role)|novo cargo)/i },
    { acao: 'DAR_CARGO', desc: 'dá/coloca/adiciona cargo', re: /((da|dar|coloca|adiciona|entrega) (o )?cargo)/i },
    { acao: 'REMOVER_CARGO', desc: 'remove/tira cargo', re: /((remove|tira|retira) (o )?cargo|tira o role)/i },
    { acao: 'MOVER_PARA_VOZ', desc: 'move para canal de voz', re: /(move para voz|move pra voz|puxa para a chamada|puxa pra chamada|move o usuario)/i },
    { acao: 'DESFAZER_ULTIMA', desc: 'desfaz/volta atrás/reverte', re: /(desfaz|desfazer|volta atrás|volta atras|reverte|anula a ultima)/i },
    { acao: 'EXPORTAR_LOG', desc: 'exporta/gera/manda log', re: /((exporta|exportar|gera|manda) (o )?(log|relatorio)|(relatório|relatorio) de log)/i },
    { acao: 'AGENDAR_LEMBRETE', desc: 'lembrete/agenda/avisa depois', re: /(lembrete|lembra|agenda|agendar|me avisa|avisa daqui|tarefa pra depois)/i },
    { acao: 'LISTAR_CANAIS', desc: 'lista/quais/mostra canais', re: /((lista|listar|quais|ver|mostra) (os )?canais|canais do servidor)/i },
    { acao: 'LISTAR_CARGOS', desc: 'lista/quais/mostra cargos', re: /((lista|listar|quais|ver|mostra) (os )?cargos|ver roles|roles do servidor)/i },
    { acao: 'LISTAR_FEATURES', desc: 'lista/quais/mostra funções', re: /((lista|listar|quais|ver|mostra) (as )?(funções|funcoes|features)|o que (está|ta) ligado)/i },
    { acao: 'AJUDA', desc: 'ajuda/comandos/o que você faz', re: /(ajuda|help|o que você faz|o que vc faz|comandos|quais ações|quais acoes|me ajuda)/i },
    { acao: 'STATUS', desc: 'status/resumo/estatísticas', re: /(status|como t[áa] o servidor|relatório|relatorio|resumo|quantos tickets|estatísticas|estatisticas)/i },
    { acao: 'DESLIGAR_FUNCAO', desc: 'desligue, desative, pare, tire, mata, pausa uma função', re: /(deslig|desativ|desabilit|inativ|tira (a |o )?|para (a |o )?|pare (a |o )?|mata (a |o )?(fun|puni)|acaba com|freeza|congela|suspende|pausa|n(ão)? (quero|ativa|liga) mais|desliga o negocio|desliga a parada)/i },
    { acao: 'ATIVAR_FUNCAO', desc: 'ligue, ative, habilite, volte com, reative', re: /(ativ|habilit|(?:^| )liga|ligue|volta com|volta a|bota|coloca .* de volta|acende|reativ|retoma|quero .* de novo)/i }
];

function extrairChave(texto) {
    const cru = String(texto || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (Features.keys().includes(cru)) return cru;
    const alvo = LIMPAR(texto);
    if (Features.keys().includes(alvo)) return alvo;
    for (const [nome, chave] of Object.entries(ALIASES_EXTRA)) {
        if (LIMPAR(nome) === alvo) return chave;
    }
    for (const [nome, chave] of Object.entries(ALIASES_EXTRA)) {
        const n = LIMPAR(nome);
        if (n.length >= 6 && alvo.includes(n)) return chave;
    }
    return null;
}

function chavePorTema(texto) {
    const f = LIMPAR(texto);
    if (/puni|punish/.test(f)) return 'punicao_auto';
    if (/filtro|palavra/.test(f)) return 'filtro_palavras';
    if (/span/.test(f)) return 'anti_spam';
    if (/linque|convite/.test(f)) return 'anti_link';
    if (/raid/.test(f)) return 'anti_raid';
    if (/monitora/.test(f)) return 'monitoramento';
    if (/modera/.test(f)) return 'ia_moderacao';
    return null;
}

function inferir(texto, alvo) {
    const frase = String(texto || '');
    for (const item of PADROES) {
        if (item.acao === 'DESLIGAR_FUNCAO' || item.acao === 'ATIVAR_FUNCAO') continue;
        if (item.re.test(frase)) return { acao: item.acao, alvo: alvo || '' };
    }
    const desligar = PADROES.find(p => p.acao === 'DESLIGAR_FUNCAO');
    const ativar = PADROES.find(p => p.acao === 'ATIVAR_FUNCAO');
    const chave = extrairChave(alvo) || extrairChave(frase) || chavePorTema(frase);
    if (chave) {
        if (desligar.re.test(frase)) return { acao: 'DESLIGAR_FUNCAO', alvo: chave };
        if (ativar.re.test(frase)) return { acao: 'ATIVAR_FUNCAO', alvo: chave };
    }
    return null;
}

function descricoesPrompt() {
    return PADROES.map(p => `- ${p.acao}: ${p.desc || p.acao}`).join('\n');
}

module.exports = { LIMPAR, ALIASES_EXTRA, PADROES, extrairChave, chavePorTema, inferir, descricoesPrompt };
