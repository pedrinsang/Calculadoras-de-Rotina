// Etapa 2 — o responsável técnico preenche resultados, títulos de VN e laudo final
// na MESMA ficha (mesmo protocolo); ao emitir, o status vira "Laudo emitido".
import {
    exigirLogin, esc, dataBR, separarIdentificacoes, hojeISO, mostrarAviso, examesDoLaudo, nomeExame, OPCOES_RESULTADO,
    renderVNForm, coletarVNForm, renderCobrancaForm, coletarCobrancaForm,
    amostrasDaVN, gruposPorResultado, resultadoGeral, detalheAutomatico
} from "./sv-comum.js";
import { obterFicha, STATUS } from "../../utils/svFichasDB.js";
import {
    observarTarefasDaFicha, resultadosDoMural, descreverTarefa, statusTarefa,
    salvarFichaEIntegrarResultados, sincronizarTarefasDaFicha
} from "./sv-mural.js";

const $ = (id) => document.getElementById(id);
const protocolo = new URLSearchParams(location.search).get('id');
let ficha = null;
let usuarioAtual = {};
let examesEmEdicao = {};
// Resultado por amostra/pool de cada exame (vindo do Mural ou salvo na ficha): { exame: [{ nome, resultado }] }
let amostrasPorExame = {};
const examesEditadosLocalmente = new Set();

function renderResumo(f) {
    const itens = [
        ['Protocolo', f.protocolo],
        ['Data de entrada', dataBR(f.identificacao?.dataEntrada)],
        ['Recebido por', f.identificacao?.recebidoPor],
        ['Proprietário', f.proprietario?.nome],
        ['Cidade', f.proprietario?.cidade],
        ['Veterinário(a)', f.veterinario?.nome],
        ['Espécie', f.amostras?.especie],
        ['Amostra / tipo', f.amostras?.tipo],
        ['Data da coleta', dataBR(f.amostras?.dataColeta)],
        ['Identificação', separarIdentificacoes(f.amostras?.identificacao).join(', ')]
    ];
    $('resumo').innerHTML = itens.map(([r, v]) => `<div><span>${esc(r)}</span>${esc(v || '—')}</div>`).join('') +
        (f.amostras?.historico ? `<div style="grid-column:1/-1"><span>Histórico</span>${esc(f.amostras.historico)}</div>` : '');
    const emitido = f.status === STATUS.LAUDO_EMITIDO;
    $('status-atual').textContent = f.status;
    $('status-atual').className = `sv-status ${emitido ? 'sv-status-emitido' : 'sv-status-aguardando'}`;
}

function renderResultados(f) {
    const marcados = examesDoLaudo(f);
    const res = f.laudo?.resultados || {};
    examesEmEdicao = { ...(f.exames || {}) };
    if (!marcados.length) {
        $('resultados').innerHTML = '<p class="sv-dica">Nenhum exame marcado na requisição. <a href="sv-requisicao.html?id=' + encodeURIComponent(f.protocolo) + '">Editar requisição</a></p>';
    } else {
        $('resultados').innerHTML = marcados.map(i => linhaResultado(f, i, res[i.id] || {})).join('');
    }
    amostrasPorExame = Object.fromEntries(Object.entries(res).filter(([, r]) => r.amostras?.length).map(([k, r]) => [k, r.amostras]));
    const temAborto = marcados.some(i => i.grupo.secao);
    $('campo-aborto-resultado').hidden = !temAborto && !f.laudo?.abortoTesteResultado;
    $('aborto-teste-resultado').value = f.laudo?.abortoTesteResultado || '';
}

function linhaResultado(f, item, resultado) {
    const nome = nomeExame(f, item);
    const adicional = item.personalizado;
    const linhas = adicional || item.grupo.id === 'sorologia' ? [] :
        (resultado.amostrasEditaveis || (resultado.amostras || []).map((amostra, indice) => ({
            id: amostra.id || indice + 1,
            identificacao: amostra.identificacao || amostra.nome || '',
            tipoAgente: amostra.tipoAgente || '',
            resultado: amostra.resultado || '',
            detalhe: amostra.detalhe || ''
        })));
    const originalId = item.exameOriginalId || item.id;
    return `
        <div class="sv-resultado ${adicional ? 'sv-resultado-adicional' : ''}" data-resultado="${esc(item.id)}"
            data-exame-original="${esc(originalId)}" ${adicional ? `data-adicional-id="${esc(item.id.replace(/^adicional_/, ''))}"` : ''}>
            <div class="sv-resultado-nome">
                ${adicional ? `<label>Exame<input type="text" data-adicional-exame value="${esc(item.exame || '')}" required></label>
                    <label>Identificação<input type="text" data-adicional-identificacao value="${esc(item.identificacao || '')}"></label>` : `<span>${esc(nome)}</span><small>${esc(item.grupo.secao ? item.grupo.secao + ' · ' : '')}${esc(item.grupo.titulo)}</small>`}
                <button type="button" class="sv-btn-icone sv-excluir-exame" data-excluir-exame aria-label="Excluir exame ${esc(nome)}" title="Excluir exame"><i class="bi bi-x-lg"></i></button>
            </div>
            <select aria-label="Resultado de ${esc(nome)}">
                ${OPCOES_RESULTADO.map(o => `<option value="${esc(o)}" ${resultado.resultado === o ? 'selected' : ''}>${o ? esc(o) : 'Resultado…'}</option>`).join('')}
            </select>
            <input type="text" placeholder="${adicional ? 'Observações' : 'Detalhes / valor / observação'}" value="${esc(adicional ? (item.observacoes || resultado.detalhe || '') : (resultado.detalhe || ''))}" aria-label="${adicional ? 'Observações' : 'Detalhes'} de ${esc(nome)}">
            <div class="sv-resultado-amostras" hidden></div>
            <div class="sv-resultado-edicao" ${linhas.length ? '' : 'hidden'}>${linhas.map(linhaAmostraEditavel).join('')}</div>
        </div>`;
}

function linhaAmostraEditavel(amostra, indice) {
    const resultado = amostra.resultado || '';
    const opcoes = OPCOES_RESULTADO.includes(resultado) ? OPCOES_RESULTADO : ['', resultado, ...OPCOES_RESULTADO.slice(1)];
    return `
        <div class="sv-amostra-editavel" data-amostra-editavel data-id="${esc(amostra.id || indice + 1)}"
            data-campo="${esc(amostra.campo || '')}" data-tipo-agente="${esc(amostra.tipoAgente || '')}">
            <label>Amostra / identificação
                <input type="text" data-amostra-identificacao value="${esc(amostra.identificacao || amostra.nome || '')}">
            </label>
            <label>Resultado
                <select data-amostra-resultado>
                    ${opcoes.map(opcao => `<option value="${esc(opcao)}" ${resultado === opcao ? 'selected' : ''}>${opcao ? esc(opcao) : 'Resultado…'}</option>`).join('')}
                </select>
            </label>
            <label>Detalhe / observação
                <input type="text" data-amostra-detalhe value="${esc(amostra.detalhe || '')}">
            </label>
            ${amostra.tipoAgente ? `<span class="sv-amostra-agente">${esc(amostra.tipoAgente)}</span>` : ''}
        </div>`;
}

function coletarLaudo() {
    const resultados = {};
    document.querySelectorAll('[data-resultado]').forEach(el => {
        const amostras = amostrasDoExame(el.dataset.resultado);
        const areaEdicao = el.querySelector('.sv-resultado-edicao');
        const exameAdicional = el.querySelector('[data-adicional-exame]');
        const amostrasEditaveis = exameAdicional ? [{
            id: 1,
            tipoAgente: exameAdicional.value.trim(),
            identificacao: el.querySelector('[data-adicional-identificacao]').value.trim(),
            resultado: el.querySelector(':scope > select').value,
            detalhe: el.querySelector(':scope > input').value.trim()
        }] : [...areaEdicao.querySelectorAll('[data-amostra-editavel]')].map(linha => ({
            id: Number(linha.dataset.id) || 1,
            campo: linha.dataset.campo || '',
            tipoAgente: linha.dataset.tipoAgente || '',
            identificacao: linha.querySelector('[data-amostra-identificacao]').value.trim(),
            resultado: linha.querySelector('[data-amostra-resultado]').value,
            detalhe: linha.querySelector('[data-amostra-detalhe]').value.trim()
        }));
        resultados[el.dataset.resultado] = {
            resultado: el.querySelector('select').value,
            detalhe: el.querySelector(':scope > input').value.trim(),
            ...(amostras.length ? { amostras } : {}),
            ...(amostrasEditaveis.length || areaEdicao.dataset.editavel === 'true'
                ? { amostrasEditaveis } : {})
        };
    });
    return {
        resultados,
        examesAdicionais: [...document.querySelectorAll('[data-adicional-id]')].map(el => ({
            id: el.dataset.adicionalId,
            exame: el.querySelector('[data-adicional-exame]').value.trim(),
            identificacao: el.querySelector('[data-adicional-identificacao]').value.trim(),
            observacoes: el.querySelector(':scope > input').value.trim()
        })).filter(item => item.exame),
        exames: { ...examesEmEdicao },
        abortoTesteResultado: $('aborto-teste-resultado').value.trim(),
        conclusao: $('conclusao').value.trim(),
        dataEmissao: $('data-emissao').value,
        analisadoPor: $('analisado-por').value.trim()
    };
}

async function salvar(emitir) {
    const exameSemNome = [...document.querySelectorAll('[data-adicional-exame]')]
        .find(input => !input.value.trim());
    if (exameSemNome) {
        exameSemNome.focus();
        mostrarAviso('Informe o nome de cada exame adicional.', 'erro');
        return;
    }
    const laudo = coletarLaudo();
    const exames = laudo.exames;
    delete laudo.exames;
    if (emitir) {
        if (!laudo.conclusao) {
            $('conclusao').focus();
            mostrarAviso('Escreva o laudo final antes de emitir.', 'erro');
            return;
        }
        if (!laudo.dataEmissao) laudo.dataEmissao = hojeISO();
    }
    const botoes = [$('btn-rascunho'), $('btn-emitir')];
    botoes.forEach(b => { b.disabled = true; });
    try {
        const status = emitir ? STATUS.LAUDO_EMITIDO : (ficha.status || STATUS.AGUARDANDO);
        ficha = await salvarFichaEIntegrarResultados(protocolo, {
            laudo,
            exames,
            vn: coletarVNForm($('vn')),
            cobranca: coletarCobrancaForm($('cobranca')),
            status,
            ...(emitir ? { envioLaudo: { enviado: false } } : {})
        });
        await sincronizarTarefasDaFicha(ficha, { uid: usuarioAtual?.uid });
        examesEditadosLocalmente.clear();
        if (emitir) {
            location.href = `sv-visualizar.html?id=${encodeURIComponent(protocolo)}`;
            return;
        }
        renderResumo(ficha);
        mostrarAviso('Alterações salvas.');
    } catch (err) {
        console.error(err);
        mostrarAviso('Erro ao salvar: ' + (err?.message || err), 'erro');
    } finally {
        botoes.forEach(b => { b.disabled = false; });
    }
}

async function iniciar(usuario) {
    usuarioAtual = usuario || {};
    ficha = protocolo ? await obterFicha(protocolo) : null;
    if (!ficha) {
        $('carregando').innerHTML = 'Ficha não encontrada. <a href="sv-fichas.html">Buscar ficha</a>';
        return;
    }
    const id = encodeURIComponent(protocolo);
    $('link-requisicao').href = `sv-requisicao.html?id=${id}`;
    $('link-visualizar').href = `sv-visualizar.html?id=${id}`;
    document.title = `Laudo ${protocolo} - Setor de Virologia`;
    $('subtitulo').textContent = `Etapa 2 · Análise e laudo da ficha ${protocolo}`;

    renderResumo(ficha);
    renderResultados(ficha);
    renderVNForm($('vn'), ficha, ficha.amostras?.identificacao);
    renderCobrancaForm($('cobranca'), ficha.cobranca || {});
    atualizarAmostras();
    // Títulos da VN digitados aqui atualizam o resultado por amostra da sorologia
    ['input', 'change'].forEach(ev => $('vn').addEventListener(ev, atualizarAmostras));
    $('vn').addEventListener('click', () => setTimeout(atualizarAmostras));
    $('conclusao').value = ficha.laudo?.conclusao || '';
    $('data-emissao').value = ficha.laudo?.dataEmissao || hojeISO();
    $('analisado-por').value = ficha.laudo?.analisadoPor || usuario?.nome || '';
    if (ficha.status === STATUS.LAUDO_EMITIDO) $('btn-emitir').innerHTML = '<i class="bi bi-check2-circle"></i> Salvar e reemitir laudo';

    $('carregando').hidden = true;
    $('form-laudo').hidden = false;

    // Resultados lançados no Mural entram na ficha em tempo real
    observarTarefasDaFicha(protocolo, aplicarMural, () => {
        $('mural-painel').innerHTML = '<span class="sv-mural-aviso">Não foi possível ler as tarefas do Mural agora.</span>';
    });

    $('resultados').addEventListener('input', marcarExameEditado);
    $('resultados').addEventListener('change', marcarExameEditado);
    $('btn-adicionar-exame').addEventListener('click', () => {
        $('form-exame-adicional').hidden = !$('form-exame-adicional').hidden;
        if (!$('form-exame-adicional').hidden) $('novo-exame').focus();
    });
    $('btn-confirmar-exame').addEventListener('click', () => {
        const exame = $('novo-exame').value.trim();
        if (!exame) return $('novo-exame').focus();
        const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const item = {
            id: `adicional_${id}`,
            exame,
            identificacao: $('novo-exame-identificacao').value.trim(),
            observacoes: $('novo-exame-observacoes').value.trim(),
            personalizado: true,
            grupo: { id: 'adicional', titulo: 'Exame adicional' }
        };
        $('resultados').querySelector('.sv-dica')?.remove();
        $('resultados').insertAdjacentHTML('beforeend', linhaResultado(ficha, item, {}));
        $('novo-exame').value = '';
        $('novo-exame-identificacao').value = '';
        $('novo-exame-observacoes').value = '';
        $('form-exame-adicional').hidden = true;
        $('resultados').querySelector(`[data-adicional-id="${CSS.escape(id)}"] [data-adicional-exame]`)?.focus();
    });
    $('resultados').addEventListener('click', event => {
        const botao = event.target.closest('[data-excluir-exame]');
        if (!botao) return;
        const linha = botao.closest('[data-resultado]');
        if (!linha) return;
        if (linha.dataset.adicionalId == null) examesEmEdicao[linha.dataset.exameOriginal] = false;
        delete amostrasPorExame[linha.dataset.resultado];
        linha.remove();
    });
    $('vn').addEventListener('input', event => {
        const exame = event.target.closest('[data-vn]')?.dataset.vn;
        if (exame) examesEditadosLocalmente.add(exame);
    });
    $('vn').addEventListener('change', event => {
        const exame = event.target.closest('[data-vn]')?.dataset.vn;
        if (exame) examesEditadosLocalmente.add(exame);
    });
}

function marcarExameEditado(event) {
    const exame = event.target.closest('[data-resultado]')?.dataset.resultado;
    if (!exame) return;
    examesEditadosLocalmente.add(exame);
    if (event.target.closest('[data-adicional-id]')) atualizarAmostras();
    if (event.target.matches('[data-amostra-editavel] input, [data-amostra-editavel] select')) {
        const linhas = amostrasDoExame(exame);
        if (linhas.length) {
            const sel = event.target.closest('[data-resultado]').querySelector(':scope > select');
            sel.value = resultadoGeral(linhas);
        }
        atualizarAmostras();
    }
}

// ------------------------------------------------------------------
// Resultado por amostra/pool: cada classificação em sua linha, positivos em negrito
// ------------------------------------------------------------------
function amostrasDoExame(exame) {
    const vn = coletarVNForm($('vn'))[exame];
    if (vn) return amostrasDaVN(vn);
    const elemento = document.querySelector(`[data-resultado="${exame}"]`);
    const examePersonalizado = elemento?.querySelector('[data-adicional-exame]');
    if (examePersonalizado) {
        const identificacao = elemento.querySelector('[data-adicional-identificacao]').value.trim();
        const nome = examePersonalizado.value.trim();
        const resultado = elemento.querySelector(':scope > select').value;
        return resultado ? [{
            id: 1,
            nome: identificacao ? `${identificacao} – ${nome}` : nome,
            identificacao,
            tipoAgente: nome,
            resultado,
            detalhe: elemento.querySelector(':scope > input').value.trim()
        }] : [];
    }
    const linhasEditaveis = [...(elemento?.querySelectorAll('.sv-resultado-edicao [data-amostra-editavel]') || [])];
    if (linhasEditaveis.length) {
        return linhasEditaveis.map(linha => {
            const identificacao = linha.querySelector('[data-amostra-identificacao]').value.trim();
            const tipoAgente = linha.dataset.tipoAgente || '';
            const resultado = linha.querySelector('[data-amostra-resultado]').value;
            return {
                nome: tipoAgente ? `${identificacao} – ${tipoAgente}` : identificacao,
                resultado,
                id: Number(linha.dataset.id) || undefined,
                campo: linha.dataset.campo || '',
                identificacao,
                tipoAgente,
                detalhe: linha.querySelector('[data-amostra-detalhe]').value.trim()
            };
        }).filter(amostra => amostra.nome && amostra.resultado);
    }
    return amostrasPorExame[exame] || [];
}

function atualizarAmostras() {
    document.querySelectorAll('[data-resultado]').forEach(el => {
        const grupos = gruposPorResultado(amostrasDoExame(el.dataset.resultado));
        const alvo = el.querySelector('.sv-resultado-amostras');
        alvo.innerHTML = grupos.map(g => `
            <div class="sv-res-grupo ${g.resultado === 'Positivo' ? 'sv-res-pos' : g.resultado === 'Negativo' ? 'sv-res-neg' : ''}">
                <span>${esc(g.resultado)} (${g.amostras.length})</span> ${esc(g.amostras.join(', '))}
            </div>`).join('');
        alvo.hidden = !grupos.length;
    });
}

// Texto do laudo final montado a partir dos resultados (o responsável revisa antes de emitir)
function textoConclusao() {
    return [...document.querySelectorAll('[data-resultado]')].map(el => {
        const nome = el.querySelector('[data-adicional-exame]')?.value.trim() ||
            el.querySelector('.sv-resultado-nome > span')?.textContent.trim();
        if (!nome) return '';
        const grupos = gruposPorResultado(amostrasDoExame(el.dataset.resultado));
        const identificacao = el.querySelector('[data-adicional-identificacao]')?.value.trim();
        const observacoes = el.dataset.adicionalId != null ? el.querySelector(':scope > input').value.trim() : '';
        if (grupos.length) return `${nome}${identificacao ? ` (${identificacao})` : ''}: ${grupos.map(g => `${g.resultado} – ${g.amostras.join(', ')}`).join('; ')}${observacoes ? `; Observações: ${observacoes}` : ''}.`;
        const r = el.querySelector('select').value;
        const d = el.querySelector(':scope > input').value.trim();
        const partes = [r, identificacao ? `Identificação: ${identificacao}` : '', d ? `Observações: ${d}` : ''].filter(Boolean);
        return partes.length ? `${nome}: ${partes.join(' — ')}.` : '';
    }).filter(Boolean).join('\n');
}

$('btn-conclusao').addEventListener('click', () => {
    const texto = textoConclusao();
    if (!texto) { mostrarAviso('Ainda não há resultados para montar o laudo.', 'erro'); return; }
    const atual = $('conclusao').value.trim();
    if (atual && atual !== texto && !confirm('Substituir o texto atual do laudo final pelos resultados?')) return;
    $('conclusao').value = texto;
});

// ------------------------------------------------------------------
// Mural -> laudo
// ------------------------------------------------------------------
function aplicarMural(tarefas) {
    const m = resultadosDoMural(ficha, tarefas);
    renderPainelMural(tarefas, m);

    // Resultado por exame: o Mural tem prioridade quando já há resultado lançado
    Object.entries(m.resultados).forEach(([exame, r]) => {
        const el = document.querySelector(`[data-resultado="${exame}"]`);
        if (!el || examesEditadosLocalmente.has(exame)) return;
        const sel = el.querySelector('select');
        const input = el.querySelector(':scope > input');
        if (Array.isArray(r.amostrasEditaveis)) {
            const area = el.querySelector('.sv-resultado-edicao');
            if (el.dataset.adicionalId == null) {
                area.dataset.editavel = 'true';
                area.innerHTML = r.amostrasEditaveis.map(linhaAmostraEditavel).join('');
                area.hidden = !r.amostrasEditaveis.length;
            } else if (r.amostrasEditaveis[0]?.tipoAgente) {
                el.querySelector('[data-adicional-exame]').value = r.amostrasEditaveis[0].tipoAgente;
            }
            amostrasPorExame[exame] = r.amostras || [];
            const identificacaoAdicional = el.querySelector('[data-adicional-identificacao]');
            if (identificacaoAdicional && r.amostrasEditaveis[0]?.identificacao) {
                identificacaoAdicional.value = r.amostrasEditaveis[0].identificacao;
            }
        }
        if (Array.isArray(r.amostrasEditaveis)) {
            sel.value = r.resultado || '';
            input.value = r.detalhe || '';
        } else if (r.amostras?.length) {
            // Por amostra: o resultado geral só é preenchido quando todas concordam (misto fica em branco)
            amostrasPorExame[exame] = r.amostras;
            sel.value = resultadoGeral(r.amostras);
            if (r.detalhe) input.value = r.detalhe;
            else if (detalheAutomatico(input.value)) input.value = '';
        } else {
            if ([...sel.options].some(o => o.value === r.resultado)) sel.value = r.resultado || '';
            input.value = r.detalhe || '';
        }
        const nome = el.querySelector('.sv-resultado-nome span');
        if (nome && !nome.querySelector('.sv-mural-selo')) nome.insertAdjacentHTML('beforeend', '<span class="sv-mural-selo">do Mural</span>');
    });

    // VN: amostras e títulos vindos da SN do Mural substituem as do vírus correspondente
    if (Object.keys(m.vn).length) {
        const atual = coletarVNForm($('vn'));
        const vnAtualizado = { ...atual };
        Object.entries(m.vn).forEach(([exame, linhas]) => {
            if (!examesEditadosLocalmente.has(exame)) vnAtualizado[exame] = linhas;
        });
        renderVNForm($('vn'), { ...ficha, vn: vnAtualizado }, ficha.amostras?.identificacao);
        Object.keys(m.vn).forEach(v => {
            const h = document.querySelector(`[data-vn="${v}"] h4`);
            if (h && !h.querySelector('.sv-mural-selo')) h.insertAdjacentHTML('beforeend', '<span class="sv-mural-selo">do Mural</span>');
        });
    }
    atualizarAmostras();
}

function renderPainelMural(tarefas, m) {
    const painel = $('mural-painel');
    if (!tarefas.length) {
        painel.innerHTML = `<strong>Mural:</strong> nenhuma tarefa ligada a esta ficha.
            <a href="sv-requisicao.html?id=${encodeURIComponent(protocolo)}">Abra e salve a requisição</a> para criá-las.`;
        return;
    }
    const nomes = Object.fromEntries(examesDoLaudo(ficha).map(i => [i.id, nomeExame(ficha, i)]));
    const itens = Object.entries(m.tarefasPorExame).flatMap(([exame, ts]) =>
        ts.map(t => `<li><strong>${esc(nomes[exame] || t.exameFichaNome || exame)}</strong> — ${esc(descreverTarefa(t))}: ${esc(statusTarefa(t))}</li>`));
    m.semVinculo.forEach(t => itens.push(`<li class="sv-mural-aviso">${esc(descreverTarefa(t))}: ${esc(statusTarefa(t))} (não ligada a nenhum exame marcado)</li>`));
    const comResultado = tarefas.filter(t => t.resultados).length;
    painel.innerHTML = `<strong>Mural:</strong> ${tarefas.length} tarefa${tarefas.length === 1 ? '' : 's'}, ${comResultado} com resultado.
        Os resultados lançados no Mural preenchem os campos abaixo automaticamente.
        <ul>${itens.join('')}</ul>
        <a href="../mural.html">Abrir o Mural</a>`;
}

$('form-laudo').addEventListener('submit', (e) => { e.preventDefault(); salvar(true); });
$('btn-rascunho').addEventListener('click', () => salvar(false));

exigirLogin(iniciar);
