// Ligação entre a ficha SV (Requisição de Exames / Laudo) e o Mural.
//
// - Ao salvar a requisição, cada exame marcado vira uma tarefa no Mural (coleção "tarefas"),
//   com o mesmo protocolo como ID e os campos fichaSV (protocolo) e exameFicha (id do exame).
// - Os resultados lançados no Mural (tarefas e histórico) são lidos em tempo real e convertidos
//   para o formato da ficha: títulos de VN por amostra e resultado por exame.
import {
    collection, query, where, getDocs, getDoc, doc, onSnapshot, Timestamp, writeBatch, runTransaction
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";
import { db } from "../../firebase.js";
import {
    anexarEventoAuditoria,
    exigirAdministradorAtual,
    gravarComAuditoria,
    obterAtorAuditoria
} from "../../utils/auditoria.js";
import { calcularDataPrazo, parseDateInputLocal } from "../../utils/prazosMural.js";
import { idDoc } from "../../utils/svFichasDB.js";
import { examesDoLaudo, nomeExame, separarIdentificacoes, amostrasDaVN, resultadoGeral } from "./sv-comum.js";
import { normalizarAlvoPCR, separarAlvosPCR } from "../../utils/alvosPCR.js";
import { nomesExame as nomesExameTV } from "../../utils/rotulosExameTV.js";

// ------------------------------------------------------------------
// Exame da ficha -> tarefa do Mural
// ------------------------------------------------------------------
function subtipoSNOutro(texto) {
    const t = String(texto || '').toLowerCase();
    if (/hobi/.test(t)) return 'SN HoBi';
    if (/bvdv.?2/.test(t)) return 'SN BVDV-2';
    if (/bvdv/.test(t)) return 'SN BVDV-1';
    if (/ehv|equin/.test(t)) return 'SN EHV-1';
    if (/ibr|bohv/.test(t)) return 'SN IBR';
    return null;
}

const MOLECULAR_ESPECIAL = {
    pcr_multiplex_crostas: 'Multiplex Crostas Bovina',
    painel_brd: 'Multiplex Doença Respiratória Bovina',
    painel_dnb: 'Multiplex Diarreia Neonatal Bovina',
    rtpcr_encefalites_equinas: 'Multiplex Encefalites Equina'
};

// Retorna { tipo, subTipo, alvo } ou null (exame sem tarefa correspondente no Mural)
export function tarefaParaExame(ficha, item) {
    if (item.personalizado) return { tipo: 'OUTRO', subTipo: 'Exame personalizado', alvo: item.exame };
    const outro = (ficha?.examesOutros?.[item.id] || '').trim();
    if (item.alvoPCR) return { tipo: 'MOLECULAR', subTipo: 'PCR', alvo: item.alvoPCR };
    switch (item.id) {
        case 'sorologia_bvdv': return { tipo: 'SN', subTipo: 'SN BVDV-1', alvo: null };
        case 'sorologia_bohv1_ibr': return { tipo: 'SN', subTipo: 'SN IBR', alvo: null };
        case 'sorologia_outro': return { tipo: 'SN', subTipo: subtipoSNOutro(outro) || 'SN Outro', alvo: outro || null };
        case 'elisa_bvdv_pi_antigeno': return { tipo: 'ELISA', subTipo: 'ELISA BVDV', alvo: null };
        case 'elisa_leucose_anticorpo': return { tipo: 'ELISA', subTipo: 'ELISA LEUCOSE', alvo: null };
        case 'raiva_imunofluorescencia': return { tipo: 'RAIVA', subTipo: null, alvo: 'Imunofluorescência' };
        case 'raiva_pcr': return { tipo: 'RAIVA', subTipo: null, alvo: 'PCR' };
        case 'vacina_papilomatose': return { tipo: 'VACINA', subTipo: null, alvo: null };
    }
    if (MOLECULAR_ESPECIAL[item.id]) return { tipo: 'MOLECULAR', subTipo: MOLECULAR_ESPECIAL[item.id], alvo: null };
    const grupo = item.grupo?.id;
    if (grupo === 'isolamento') return { tipo: 'ICC', subTipo: null, alvo: item.outro ? (outro || null) : item.nome };
    if (grupo === 'pcr') return { tipo: 'MOLECULAR', subTipo: 'PCR', alvo: item.outro ? (outro || null) : item.nome };
    if (grupo === 'rtpcr') return { tipo: 'MOLECULAR', subTipo: 'RT-PCR', alvo: item.outro ? (outro || null) : item.nome };
    // Investigação de abortos e demais itens: sem tarefa automática
    return null;
}

export function nomeExameTVPadraoDaFicha(ficha, item) {
    const exame = tarefaParaExame(ficha, item);
    if (!exame) return null;
    return nomesExameTV({
        ...exame,
        exameFicha: item.id,
        exameFichaNome: nomeExame(ficha, item)
    }).join(' / ');
}

function nomeExameTVPersonalizadoDaFicha(ficha, item) {
    const idOriginal = item.exameOriginalId || item.id;
    const informado = ficha?.nomesExamesTV?.[item.id] || ficha?.nomesExamesTV?.[idOriginal];
    return String(informado || '').trim() || null;
}

// Para tarefas antigas/criadas à mão (sem exameFicha): descobre a qual exame da ficha pertencem
function exameDaTarefa(ficha, t) {
    if (t.exameFicha) {
        if (t.exameFicha === 'pcr_outros' && t.alvo) {
            const virtual = examesDoLaudo(ficha).find(i =>
                i.exameOriginalId === 'pcr_outros' &&
                normalizarAlvoPCR(i.alvoPCR) === normalizarAlvoPCR(t.alvo)
            );
            if (virtual) return virtual.id;
        }
        return t.exameFicha;
    }
    const marcados = examesDoLaudo(ficha);
    const marcado = (id) => marcados.some(i => i.id === id) ? id : null;
    const tipo = String(t.tipo || '').toUpperCase();
    const sub = String(t.subTipo || '');
    const alvo = String(t.alvo || '').toLowerCase();
    if (tipo.startsWith('SN')) {
        const s = `${tipo} ${sub}`;
        if (/IBR/i.test(s)) return marcado('sorologia_bohv1_ibr') || marcado('sorologia_outro');
        if (/BVDV/i.test(s)) return marcado('sorologia_bvdv') || marcado('sorologia_outro');
        return marcado('sorologia_outro');
    }
    if (tipo.startsWith('ELISA')) {
        const s = `${tipo} ${sub}`;
        if (/LEUCOSE/i.test(s)) return marcado('elisa_leucose_anticorpo');
        if (/BVDV/i.test(s)) return marcado('elisa_bvdv_pi_antigeno');
        return null;
    }
    if (tipo === 'RAIVA') return /pcr/.test(alvo) ? marcado('raiva_pcr') : (marcado('raiva_imunofluorescencia') || marcado('raiva_pcr'));
    if (tipo === 'VACINA') return marcado('vacina_papilomatose');
    if (tipo === 'ICC') return marcados.find(i => i.grupo.id === 'isolamento')?.id || null;
    if (tipo === 'MOLECULAR' || tipo === 'PCR') {
        const especial = Object.entries(MOLECULAR_ESPECIAL).find(([, s]) => s === sub);
        if (especial) return marcado(especial[0]);
        const grupo = sub === 'RT-PCR' ? 'rtpcr' : sub === 'PCR' ? 'pcr' : null;
        const candidatos = marcados.filter(i => (!grupo || i.grupo.id === grupo) && (i.grupo.id === 'pcr' || i.grupo.id === 'rtpcr'));
        const nomeDoAlvo = (i) => i.alvoPCR || (i.outro ? ficha.examesOutros?.[i.id] : i.nome) || '';
        const exatos = candidatos.filter(i => alvo && normalizarAlvoPCR(nomeDoAlvo(i)) === normalizarAlvoPCR(alvo));
        if (exatos.length === 1) return exatos[0].id;
        if (exatos.length > 1) return null;
        const porAlvo = candidatos.filter(i => alvo && (
            alvo.includes(String(nomeDoAlvo(i)).toLowerCase()) ||
            String(nomeDoAlvo(i)).toLowerCase().includes(alvo)
        ));
        return porAlvo.length === 1 ? porAlvo[0].id : (candidatos.length === 1 ? candidatos[0].id : null);
    }
    return null;
}

// ------------------------------------------------------------------
// Criação / atualização das tarefas a partir da ficha
// ------------------------------------------------------------------
function dadosBaseTarefa(ficha, item) {
    const ids = separarIdentificacoes(ficha.amostras?.identificacao);
    const am = ficha.amostras || {};
    const identificacoes = item?.personalizado
        ? separarIdentificacoes(item.identificacao)
        : ids;
    return {
        quantidade: Math.max(identificacoes.length, 1),
        identificacoesAmostras: identificacoes,
        proprietario: {
            nome: ficha.proprietario?.nome || '',
            municipio: ficha.proprietario?.cidade || '',
            contato: ficha.proprietario?.contato || ''
        },
        veterinario: {
            nome: ficha.veterinario?.nome || '',
            crmv: ficha.veterinario?.crmv || '',
            municipio: '',
            contato: [ficha.veterinario?.celular, ficha.veterinario?.email].filter(Boolean).join(' · ')
        },
        observacoes: [item?.personalizado
            ? (ficha.laudo?.resultados?.[item.id]?.detalhe || item.observacoes)
            : am.observacoes,
            identificacoes.length ? `Amostras: ${identificacoes.join(', ')}` : ''].filter(Boolean).join('\n'),
        materialRecebido: [am.especie, am.tipo].filter(Boolean).join(' – ')
    };
}

async function buscar(colecao, campo, valor) {
    const snap = await getDocs(query(collection(db, colecao), where(campo, '==', valor)));
    return snap.docs.map(d => ({ docId: d.id, colecao, ...d.data() }));
}

export async function renomearTarefasDaFicha(protocoloAtual, novoProtocolo) {
    if (protocoloAtual === novoProtocolo) return;
    const documentos = new Map();
    for (const colecao of ['tarefas', 'historico']) {
        for (const campo of ['fichaSV', 'id']) {
            const itens = await buscar(colecao, campo, protocoloAtual);
            itens.forEach(item => documentos.set(`${colecao}/${item.docId}`, item));
        }
    }
    if (!documentos.size) return;
    const lote = writeBatch(db);
    documentos.forEach((item, chave) => {
        const barra = chave.indexOf('/');
        const colecao = chave.slice(0, barra);
        const docId = chave.slice(barra + 1);
        const alteracoes = { fichaSV: novoProtocolo, id: novoProtocolo };
        lote.update(doc(db, colecao, docId), alteracoes);
    });
    await lote.commit();
}

function semResultados(t) {
    return !t.resultados && (t.status || 'pendente') === 'pendente';
}

// Cria tarefas ausentes, sincroniza os dados da ficha e remove apenas tarefas pendentes desmarcadas.
// Retorna { criadas, atualizadas, removidas }.
export async function sincronizarTarefasDaFicha(ficha, usuario = {}) {
    const protocolo = ficha.protocolo;
    const consultas = await Promise.all([
        buscar('tarefas', 'fichaSV', protocolo),
        buscar('tarefas', 'id', protocolo),
        buscar('historico', 'fichaSV', protocolo),
        buscar('historico', 'id', protocolo)
    ]);
    const documentos = new Map();
    consultas.flat().forEach(t => documentos.set(`${t.colecao}/${t.docId}`, t));
    const vinculadas = [...documentos.values()];
    const ativas = vinculadas.filter(t => t.colecao === 'tarefas');
    const desejadas = examesDoLaudo(ficha)
        .map(item => ({ item, alvo: tarefaParaExame(ficha, item) }))
        .filter(x => x.alvo);
    const idsDesejados = new Set(desejadas.map(x => x.item.id));

    const combinarAlvos = (t) => {
        if (!['MOLECULAR', 'PCR'].includes(String(t.tipo || '').toUpperCase()) || t.subTipo !== 'PCR') return null;
        const alvos = separarAlvosPCR(t.alvo);
        if (!alvos) return null;
        const correspondencias = alvos.map(alvo => desejadas.filter(x =>
            x.alvo.tipo === 'MOLECULAR' &&
            x.alvo.subTipo === 'PCR' &&
            normalizarAlvoPCR(x.alvo.alvo) === normalizarAlvoPCR(alvo.nome)
        ));
        if (correspondencias.some(x => x.length !== 1)) return null;
        const exames = correspondencias.map(x => x[0]);
        return new Set(exames.map(x => x.item.id)).size === exames.length ? exames : null;
    };
    const tarefasCombinadas = ativas.filter(t =>
        ['MOLECULAR', 'PCR'].includes(String(t.tipo || '').toUpperCase()) &&
        t.subTipo === 'PCR' &&
        separarAlvosPCR(t.alvo)
    );
    if (tarefasCombinadas.length > 1) {
        throw new Error(`Há mais de uma tarefa PCR combinada no protocolo ${protocolo}. Revise o Mural antes de sincronizar.`);
    }
    const tarefaCombinada = tarefasCombinadas[0] || null;
    if (tarefaCombinada && !combinarAlvos(tarefaCombinada)) {
        throw new Error(`Não foi possível associar com segurança os alvos PCR da tarefa do protocolo ${protocolo} à ficha.`);
    }
    const jaExiste = new Set(vinculadas.map(t => exameDaTarefa(ficha, t)).filter(Boolean));
    const base = dadosBaseTarefa(ficha);
    const resultado = { criadas: 0, atualizadas: 0, removidas: 0 };

    if (tarefaCombinada) {
        const examesCombinados = combinarAlvos(tarefaCombinada);
        const primeiroExame = examesCombinados[0];
        const dadosAtualizados = {
            ...base,
            fichaSV: protocolo,
            exameFicha: primeiroExame.item.id,
            exameFichaNome: nomeExame(ficha, primeiroExame.item),
            nomeExameTV: nomeExameTVPersonalizadoDaFicha(ficha, primeiroExame.item),
            alvo: primeiroExame.alvo.alvo,
            atualizadoEm: Timestamp.now()
        };
        await gravarComAuditoria({
            operacao: 'atualizar',
            referencia: doc(db, 'tarefas', tarefaCombinada.docId),
            antes: tarefaCombinada,
            dados: dadosAtualizados,
            modulo: 'Exames',
            registroId: tarefaCombinada.docId,
            registroNome: protocolo,
            acao: 'separou alvos PCR da ficha'
        });
        Object.assign(tarefaCombinada, dadosAtualizados);
        jaExiste.add(primeiroExame.item.id);
        resultado.atualizadas++;
    }

    const recebimento = parseDateInputLocal(ficha.identificacao?.dataEntrada) || new Date();
    if (ficha.identificacao?.dataEntrada) {
        const agora = new Date();
        recebimento.setHours(agora.getHours(), agora.getMinutes(), 0, 0);
    }

    for (const { item, alvo } of desejadas) {
        if (jaExiste.has(item.id)) continue;
        const baseExame = item.personalizado ? dadosBaseTarefa(ficha, item) : base;
        const { dataPrazo, prazoInfo } = calcularDataPrazo(recebimento, alvo.tipo, alvo.subTipo);
        const dadosTarefa = {
            id: protocolo,
            tipo: alvo.tipo,
            subTipo: alvo.subTipo,
            alvo: alvo.alvo,
            gramatura: null,
            ...baseExame,
            status: 'pendente',
            criadoEm: Timestamp.fromDate(recebimento),
            dataRecebimento: Timestamp.fromDate(recebimento),
            dataPrazo: Timestamp.fromDate(dataPrazo),
            diasPrazo: prazoInfo.dias,
            tipoPrazo: prazoInfo.tipo,
            criadoPor: usuario.uid || null,
            siglaResponsavel: usuario.sigla || 'N/A',
            fichaSV: protocolo,
            exameFicha: item.id,
            exameFichaNome: nomeExame(ficha, item),
            nomeExameTV: nomeExameTVPersonalizadoDaFicha(ficha, item)
        };
        const referencia = doc(collection(db, 'tarefas'));
        await gravarComAuditoria({
            operacao: 'criar',
            referencia,
            dados: dadosTarefa,
            modulo: 'Exames',
            registroId: referencia.id,
            registroNome: protocolo,
            acao: 'criou exame a partir da ficha'
        });
        resultado.criadas++;
    }

    for (const t of vinculadas) {
        if (tarefaCombinada && t.docId === tarefaCombinada.docId) continue;
        const exame = exameDaTarefa(ficha, t);
        if (!exame) continue;
        if (!idsDesejados.has(exame)) {
            if (t.colecao !== 'tarefas' || !semResultados(t)) continue;
            const ref = doc(db, 'tarefas', t.docId);
            await gravarComAuditoria({
                operacao: 'excluir',
                referencia: ref,
                antes: t,
                modulo: 'Exames',
                registroId: t.docId,
                registroNome: protocolo,
                acao: 'removeu exame desmarcado da ficha'
            });
            resultado.removidas++;
            continue;
        }
        const item = desejadas.find(x => x.item.id === exame);
        const alvoAtual = item?.alvo || {};
        const baseExame = item?.item.personalizado ? dadosBaseTarefa(ficha, item.item) : base;
        const dadosAtualizados = {
            ...baseExame,
            fichaSV: protocolo,
            exameFicha: exame,
            subTipo: alvoAtual.subTipo,
            alvo: alvoAtual.alvo,
            exameFichaNome: item ? nomeExame(ficha, item.item) : (t.exameFichaNome || null),
            nomeExameTV: item ? nomeExameTVPersonalizadoDaFicha(ficha, item.item) : null,
            atualizadoEm: Timestamp.now()
        };
        await gravarComAuditoria({
            operacao: 'atualizar',
            referencia: doc(db, t.colecao, t.docId),
            antes: t,
            dados: dadosAtualizados,
            modulo: 'Exames',
            registroId: t.docId,
            registroNome: protocolo,
            acao: 'sincronizou exame com ficha'
        });
        resultado.atualizadas++;
    }
    return resultado;
}

// ------------------------------------------------------------------
// Resultados do Mural -> formato da ficha
// ------------------------------------------------------------------
const CAMPOS_SN = [
    ['negativas', '<4'], ['titulo4', '4'], ['titulo8', '8'], ['titulo16', '16'], ['titulo32', '32'],
    ['titulo64', '64'], ['titulo128', '128'], ['titulo256', '256'], ['titulo512', '≥512'],
    ['improprias', 'Imprópria'], ['toxicas', 'Tóxica'], ['insuficiente', 'Insuficiente']
];

const ROTULOS_ALVO = {
    coronavirusBovino: 'Coronavírus bovino', rotavirusBovino: 'Rotavírus bovino',
    coronavirusEquino: 'Coronavírus equino', rotavirusEquino: 'Rotavírus equino',
    vaccinia: 'Vaccinia', pseudocowpox: 'Pseudocowpox', estomatitePapular: 'Estomatite papular', herpesvirus: 'Herpesvírus',
    ecoli: 'E. coli', salmonella: 'Salmonella', cryptosporidium: 'Cryptosporidium',
    brsv: 'BRSV', bohv: 'BoHV', bohv1: 'BoHV-1', bvdv: 'BVDV', bpiv3: 'BPIV-3',
    virusRaiva: 'Vírus da raiva', ehv1: 'EHV-1', flavivirus: 'Flavivírus', alphavirus: 'Alphavírus', veev: 'VEEV'
};

function separarLista(texto) {
    return String(texto || '').split(/[;\n]/).map(s => s.trim()).filter(Boolean);
}

function rotuloMural(valor) {
    const texto = String(valor || '').trim().toLowerCase();
    if (!texto) return '';
    if (/n[ãa]o\s*reagente|negativ/.test(texto)) return 'Negativo';
    if (/positiv|reagente/.test(texto)) return 'Positivo';
    if (/inconclusiv/.test(texto)) return 'Inconclusivo';
    if (/n[ãa]o\s*realizad/.test(texto)) return 'Não realizado';
    return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function valorMural(valor) {
    const texto = String(valor || '').trim().toLowerCase();
    if (texto === 'positivo') return 'positivo';
    if (texto === 'negativo') return 'negativo';
    if (texto === 'inconclusivo') return 'inconclusivo';
    if (texto === 'não realizado' || texto === 'nao realizado') return 'nao_realizado';
    return texto;
}

export function amostrasEditaveisDoMural(tarefa) {
    return (tarefa.resultados?.amostras || []).flatMap((amostra, indice) => {
        const identificacao = amostra.identificacao || `Amostra ${amostra.id || indice + 1}`;
        const base = {
            id: Number(amostra.id) || indice + 1,
            identificacao
        };
        if (tarefa.subTipo === 'Multiplex Diarreia Neonatal Bovina') {
            return ['coronavirusBovino', 'rotavirusBovino']
                .filter(campo => Object.prototype.hasOwnProperty.call(amostra, campo))
                .map(campo => ({
                    ...base,
                    campo,
                    tipoAgente: ROTULOS_ALVO[campo],
                    resultado: rotuloMural(amostra[campo]),
                    detalhe: String(amostra[`${campo}Detalhe`] || '')
                }));
        }
        const campos = Object.keys(ROTULOS_ALVO).filter(campo =>
            Object.prototype.hasOwnProperty.call(amostra, campo)
        );
        if (campos.length) {
            return campos.map(campo => ({
                ...base,
                campo,
                tipoAgente: ROTULOS_ALVO[campo],
                resultado: rotuloMural(amostra[campo]),
                detalhe: String(amostra[`${campo}Detalhe`] || '')
            }));
        }
        const agente = String(amostra.tipoAgente || amostra.agente || '').trim();
        if (Object.prototype.hasOwnProperty.call(amostra, 'resultado')) {
            return [{
                ...base,
                tipoAgente: agente,
                resultado: rotuloMural(amostra.resultado),
                detalhe: String(amostra.detalhe || '')
            }];
        }
        const camposAdicionais = Object.entries(amostra).filter(([campo, valor]) =>
            !['id', 'identificacao', 'tipoAgente', 'agente', 'resultado', 'detalhe', 'dataRegistro'].includes(campo) &&
            !campo.endsWith('Detalhe') &&
            valor !== '' && valor != null
        );
        if (camposAdicionais.length) {
            return camposAdicionais.map(([campo, valor]) => ({
                ...base,
                campo,
                tipoAgente: ROTULOS_ALVO[campo] || campo,
                resultado: rotuloMural(valor),
                detalhe: String(amostra[`${campo}Detalhe`] || '')
            }));
        }
        return [{
            ...base,
            tipoAgente: agente,
            resultado: rotuloMural(amostra.resultado),
            detalhe: String(amostra.detalhe || '')
        }];
    });
}

function agruparResultadosSN(linhas) {
    const porTitulo = new Map(CAMPOS_SN.map(([campo, titulo]) => [titulo, campo]));
    const resultado = Object.fromEntries(CAMPOS_SN.map(([campo]) => [campo, '']));
    (linhas || []).forEach(linha => {
        const campo = porTitulo.get(linha.titulo);
        if (!campo || !linha.amostra) return;
        resultado[campo] = [resultado[campo], linha.amostra].filter(Boolean).join('; ');
    });
    return resultado;
}

export function resultadoFichaParaMural(tarefa, ficha) {
    const exame = exameDaTarefa(ficha, tarefa);
    if (!exame || !examesDoLaudo(ficha).some(item => item.id === exame)) return null;
    const resultadoFicha = ficha.laudo?.resultados?.[exame] || {};
    const dataRegistro = Timestamp.now();
    if (String(tarefa.tipo || '').toUpperCase().startsWith('SN')) {
        return {
            ...(tarefa.resultados || {}),
            ...agruparResultadosSN(ficha.vn?.[exame]),
            resultadoFicha: resultadoFicha.resultado || '',
            detalheFicha: resultadoFicha.detalhe || '',
            dataRegistro
        };
    }

    const existentes = tarefa.resultados?.amostras || resultadoFicha.dadosMural?.amostras || [];
    const amostrasPorId = new Map();
    (resultadoFicha.amostrasEditaveis || resultadoFicha.amostras || []).forEach((linha, indice) => {
        const id = Number(linha.id) || indice + 1;
        const atual = amostrasPorId.get(id) || { ...(existentes.find(a => Number(a.id) === id) || {}), id };
        atual.identificacao = String(linha.identificacao || linha.nome || '').trim();
        const campo = linha.campo || Object.entries(ROTULOS_ALVO)
            .find(([, rotulo]) => rotulo.toLowerCase() === String(linha.tipoAgente || '').toLowerCase())?.[0];
        if (campo) {
            atual[campo] = valorMural(linha.resultado);
            atual[`${campo}Detalhe`] = String(linha.detalhe || '');
        } else {
            if (linha.tipoAgente) atual.tipoAgente = String(linha.tipoAgente).trim();
            atual.resultado = valorMural(linha.resultado);
            atual.detalhe = String(linha.detalhe || '');
        }
        amostrasPorId.set(id, atual);
    });

    return {
        ...(resultadoFicha.dadosMural || {}),
        ...(tarefa.resultados || {}),
        resultadoFicha: resultadoFicha.resultado || '',
        detalheFicha: resultadoFicha.detalhe || '',
        amostras: [...amostrasPorId.values()].sort((a, b) => a.id - b.id),
        dataRegistro
    };
}

function linhasVNdoSN(resultados) {
    const linhas = [];
    CAMPOS_SN.forEach(([campo, titulo]) => {
        separarLista(resultados?.[campo]).forEach(amostra => linhas.push({ amostra, titulo }));
    });
    return linhas;
}

// Mantém a ordem das amostras como foram identificadas na requisição
function ordenarPelaFicha(ficha, linhas) {
    const ordem = separarIdentificacoes(ficha.amostras?.identificacao).map(a => a.toLowerCase());
    const pos = (l) => { const i = ordem.indexOf(String(l.amostra).toLowerCase()); return i === -1 ? ordem.length : i; };
    return linhas
        .map((l, i) => ({ l, i }))
        .sort((a, b) => pos(a.l) - pos(b.l) || String(a.l.amostra).localeCompare(String(b.l.amostra), 'pt-BR', { numeric: true }) || a.i - b.i)
        .map(x => x.l);
}

function chaveAmostra(amostra) {
    return amostra.id != null && amostra.campo
        ? `${amostra.id}\u0000${amostra.campo}`
        : amostra.nome;
}

function atualizarResultado(resultadoAtual, amostras, detalhe, editaveis = []) {
    const porAmostra = new Map((resultadoAtual?.amostras || []).map(amostra => [
        chaveAmostra(amostra),
        amostra
    ]));
    amostras.forEach(amostra => {
        const chave = chaveAmostra(amostra);
        if (amostra.resultado) porAmostra.set(chave, amostra);
        else porAmostra.delete(chave);
    });
    const mescladas = [...porAmostra.values()];
    const detalhes = detalhe || resultadoAtual?.detalhe || '';
    const porLinha = new Map((resultadoAtual?.amostrasEditaveis || []).map(linha => [
        `${linha.id}\u0000${linha.campo || ''}\u0000${linha.tipoAgente || ''}`,
        linha
    ]));
    editaveis.forEach(linha => porLinha.set(
        `${linha.id}\u0000${linha.campo || ''}\u0000${linha.tipoAgente || ''}`,
        linha
    ));
    return {
        resultado: resultadoGeral(mescladas),
        detalhe: detalhes,
        amostras: mescladas,
        amostrasEditaveis: [...porLinha.values()]
    };
}

// Converte as tarefas do Mural em { vn, resultados, tarefasPorExame, semVinculo }
export function resultadosDoMural(ficha, tarefas) {
    const vn = {};
    const resultados = {};
    const tarefasPorExame = {};
    const semVinculo = [];
    for (const t of tarefas) {
        const exame = exameDaTarefa(ficha, t);
        if (!exame || !examesDoLaudo(ficha).some(item => item.id === exame)) { semVinculo.push(t); continue; }
        (tarefasPorExame[exame] ||= []).push(t);
        if (!t.resultados) continue;
        const tipo = String(t.tipo || '').toUpperCase();
        if (tipo.startsWith('SN')) {
            const linhas = linhasVNdoSN(t.resultados);
            vn[exame] = ordenarPelaFicha(ficha, [...(vn[exame] || []), ...linhas]);
            const amostras = amostrasDaVN(vn[exame]);
            resultados[exame] = {
                resultado: resultadoGeral(amostras),
                detalhe: t.resultados.detalheFicha || '',
                amostras,
                dadosMural: t.resultados
            };
        } else if (Array.isArray(t.resultados.amostras)) {
            const editaveis = amostrasEditaveisDoMural(t);
            const camposAlvo = [...new Set(editaveis.map(amostra => amostra.campo).filter(Boolean))]
                .map(campo => [campo, ROTULOS_ALVO[campo] || campo]);
            if (camposAlvo.length) {
                camposAlvo.forEach(([campo, nomeAlvo]) => {
                    const destino = examesDoLaudo(ficha).find(item =>
                        item.alvoPCR && normalizarAlvoPCR(item.alvoPCR) === normalizarAlvoPCR(nomeAlvo)
                    )?.id || exame;
                    const editaveisAlvo = editaveis.filter(amostra => amostra.campo === campo);
                    const amostrasAlvo = editaveisAlvo.filter(a => a.resultado).map(a => ({
                        nome: `${a.identificacao} – ${nomeAlvo}`,
                        resultado: a.resultado,
                        identificacao: a.identificacao,
                        tipoAgente: nomeAlvo,
                        campo,
                        id: a.id,
                        detalhe: a.detalhe
                    }));
                    resultados[destino] = atualizarResultado(
                        resultados[destino],
                        editaveisAlvo.map(a => ({
                            nome: `${a.identificacao} – ${nomeAlvo}`,
                            resultado: a.resultado,
                            identificacao: a.identificacao,
                            tipoAgente: nomeAlvo,
                            campo,
                            id: a.id,
                            detalhe: a.detalhe
                        })),
                        t.resultados.detalheFicha || '',
                        editaveisAlvo
                    );
                });
            } else {
                const amostrasEditaveis = editaveis.map(a => ({
                    ...a,
                    nome: a.tipoAgente ? `${a.identificacao} – ${a.tipoAgente}` : a.identificacao
                }));
                const amostras = amostrasEditaveis.filter(a => a.resultado).map(a => ({
                    nome: a.nome,
                    resultado: a.resultado,
                    identificacao: a.identificacao,
                    tipoAgente: a.tipoAgente,
                    id: a.id,
                    detalhe: a.detalhe
                }));
                resultados[exame] = atualizarResultado(
                    resultados[exame],
                    amostrasEditaveis.map(a => ({
                        nome: a.nome,
                        resultado: a.resultado,
                        identificacao: a.identificacao,
                        tipoAgente: a.tipoAgente,
                        id: a.id,
                        detalhe: a.detalhe
                    })),
                    t.resultados.detalheFicha || '',
                    amostrasEditaveis
                );
            }
            if (resultados[exame]) resultados[exame].dadosMural = t.resultados;
        }
        if (resultados[exame] && Object.prototype.hasOwnProperty.call(t.resultados, 'resultadoFicha')) {
            resultados[exame].resultado = t.resultados.resultadoFicha;
        }
        if (resultados[exame] && Object.prototype.hasOwnProperty.call(t.resultados, 'detalheFicha')) {
            resultados[exame].detalhe = t.resultados.detalheFicha;
        }
    }
    return { vn, resultados, tarefasPorExame, semVinculo };
}

// Aplica os resultados do Mural sobre a ficha (o Mural tem prioridade nos exames que já têm resultado)
export function fichaComResultadosDoMural(ficha, tarefas) {
    const m = resultadosDoMural(ficha, tarefas);
    return {
        ...ficha,
        vn: { ...(ficha.vn || {}), ...m.vn },
        laudo: {
            ...(ficha.laudo || {}),
            resultados: { ...(ficha.laudo?.resultados || {}), ...m.resultados }
        }
    };
}

export async function salvarFichaEIntegrarResultados(protocolo, alteracoes) {
    await exigirAdministradorAtual();
    const ator = await obterAtorAuditoria();
    const fontes = await Promise.all([
        buscar('tarefas', 'fichaSV', protocolo),
        buscar('tarefas', 'id', protocolo),
        buscar('historico', 'fichaSV', protocolo),
        buscar('historico', 'id', protocolo)
    ]);
    const tarefas = new Map();
    fontes.flat().forEach(t => tarefas.set(`${t.colecao}/${t.docId}`, t));
    const referenciaFicha = doc(db, 'fichasSV', idDoc(protocolo));
    const referenciasTarefas = [...tarefas.values()].map(t => ({
        tarefa: t,
        referencia: doc(db, t.colecao, t.docId)
    }));

    return runTransaction(db, async transacao => {
        const [snapshotFicha, ...snapshotsTarefas] = await Promise.all([
            transacao.get(referenciaFicha),
            ...referenciasTarefas.map(({ referencia }) => transacao.get(referencia))
        ]);
        if (!snapshotFicha.exists()) throw new Error(`Ficha ${protocolo} não encontrada.`);
        const antesFicha = snapshotFicha.data();
        const agora = new Date().toISOString();
        const depoisFicha = JSON.parse(JSON.stringify({
            ...antesFicha,
            ...alteracoes,
            protocolo,
            criadoEm: antesFicha.criadoEm,
            atualizadoEm: agora
        }));

        for (let indice = 0; indice < referenciasTarefas.length; indice++) {
            const { tarefa, referencia } = referenciasTarefas[indice];
            const snapshot = snapshotsTarefas[indice];
            if (!snapshot.exists()) continue;
            const tarefaAtual = {
                ...snapshot.data(),
                docId: tarefa.docId,
                colecao: tarefa.colecao
            };
            const resultados = resultadoFichaParaMural(tarefaAtual, depoisFicha);
            if (!resultados) continue;
            const dados = { resultados, atualizadoEm: Timestamp.now() };
            transacao.update(referencia, dados);
            await anexarEventoAuditoria(transacao, {
                acao: 'sincronizou resultado da ficha',
                modulo: 'Resultados dos exames',
                registroId: tarefa.docId,
                registroNome: protocolo,
                antes: tarefaAtual,
                depois: { ...tarefaAtual, ...dados }
            }, ator);
        }

        transacao.set(referenciaFicha, depoisFicha);
        await anexarEventoAuditoria(transacao, {
            acao: 'atualizou ficha e sincronizou resultados',
            modulo: 'Fichas',
            registroId: idDoc(protocolo),
            registroNome: protocolo,
            antes: antesFicha,
            depois: depoisFicha
        }, ator);
        return depoisFicha;
    });
}

// Observa em tempo real as tarefas do Mural (ativas e concluídas) ligadas ao protocolo.
// Também pega tarefas criadas à mão no Mural com o mesmo ID ("SV 07/26").
export function observarTarefasDaFicha(protocolo, callback, onErro) {
    const fontes = [
        ['tarefas', 'fichaSV'], ['tarefas', 'id'], ['historico', 'fichaSV'], ['historico', 'id']
    ];
    const atuais = fontes.map(() => []);
    const prontas = fontes.map(() => false);
    const falhas = fontes.map(() => false);
    const emitir = () => {
        if (!prontas.every(Boolean) || falhas.some(Boolean)) return;
        const mapa = new Map();
        atuais.flat().forEach(t => mapa.set(`${t.colecao}/${t.docId}`, t));
        callback([...mapa.values()]);
    };
    const cancelar = fontes.map(([colecao, campo], i) => onSnapshot(
        query(collection(db, colecao), where(campo, '==', protocolo)),
        snap => {
            atuais[i] = snap.docs.map(d => ({ docId: d.id, colecao, ...d.data() }));
            prontas[i] = true;
            falhas[i] = false;
            emitir();
        },
        err => {
            prontas[i] = true;
            falhas[i] = true;
            console.warn(`[SV] Não foi possível ler ${colecao}:`, err);
            onErro?.(err);
            emitir();
        }
    ));
    return () => cancelar.forEach(c => c());
}

// Nome amigável de uma tarefa do Mural
export function descreverTarefa(t) {
    const partes = [t.subTipo || t.tipo];
    if (t.alvo) partes.push(t.alvo);
    return partes.filter(Boolean).join(' · ');
}

export function statusTarefa(t) {
    if (t.colecao === 'historico') return 'Concluída';
    if (t.status === 'resultados-registrados' || t.resultados) return 'Resultados lançados';
    if (t.status === 'em-progresso') return 'Em andamento';
    return 'Pendente';
}

// ------------------------------------------------------------------
// Exclusão: apaga a ficha e as tarefas dela no Mural, tudo de uma vez (se uma parte falhar,
// nada é apagado). O Histórico (tarefas já concluídas) é mantido como registro.
// ------------------------------------------------------------------
export async function tarefasAtivasDaFicha(protocolo) {
    const [porFicha, porId] = await Promise.all([
        buscar('tarefas', 'fichaSV', protocolo),
        buscar('tarefas', 'id', protocolo)
    ]);
    const mapa = new Map();
    [...porFicha, ...porId].forEach(t => mapa.set(t.docId, t));
    return [...mapa.values()];
}

export async function excluirFichaComTarefas(protocolo, tarefas) {
    await exigirAdministradorAtual();
    const lista = tarefas || await tarefasAtivasDaFicha(protocolo);
    const referenciaFicha = doc(db, 'fichasSV', idDoc(protocolo));
    const fichaSnapshot = await getDoc(referenciaFicha);
    if (!fichaSnapshot.exists()) throw new Error(`Ficha ${protocolo} não encontrada.`);
    const ficha = fichaSnapshot.data();
    const ator = await obterAtorAuditoria();
    const batch = writeBatch(db);
    for (const tarefa of lista) {
        batch.delete(doc(db, 'tarefas', tarefa.docId));
        await anexarEventoAuditoria(batch, {
            ator,
            acao: 'excluiu exame com a ficha',
            modulo: 'Exames',
            registroId: tarefa.docId,
            registroNome: protocolo,
            antes: tarefa,
            depois: {}
        }, ator);
    }
    batch.delete(referenciaFicha);
    await anexarEventoAuditoria(batch, {
        ator,
        acao: 'excluiu ficha',
        modulo: 'Fichas',
        registroId: idDoc(protocolo),
        registroNome: protocolo,
        antes: ficha,
        depois: {}
    }, ator);
    await batch.commit();
    return lista.length;
}
