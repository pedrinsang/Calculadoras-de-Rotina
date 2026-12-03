// TV da sala de diagnóstico: exames pendentes, prazos e laudos emitidos nos últimos 7 dias.
// Dados ao vivo (onSnapshot): a tela se atualiza sozinha, sem recarregar.
import { collection, query, where, onSnapshot, Timestamp } from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";
import { db } from "../firebase.js";
import { observarFichas, STATUS } from "../utils/svFichasDB.js";

const LINHAS = 7;
const EMITIDOS = 4;
const DIAS_EMITIDOS = 7;

const estado = { tarefas: [], historico: [], fichas: [] };
let paginaTV = 0;
let totalPaginasTV = 0;
const $ = id => document.getElementById(id);
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const dia0 = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dd = d => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const paraData = v => v?.toDate ? v.toDate() : (v instanceof Date ? v : null);

function protocoloTarefaTV(tarefa, fallback = '') {
  const candidatos = [tarefa.fichaSV, tarefa.protocolo, tarefa.id]
    .map(valor => String(valor || '').trim())
    .filter(Boolean);
  return candidatos[0] || fallback;
}

function textoLista(valores) {
  const itens = [...new Set([...valores].filter(Boolean).map(v => String(v).trim()))];
  if (itens.length < 2) return itens[0] || '';
  if (itens.length === 2) return `${itens[0]} e ${itens[1]}`;
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}

function nomeExame(tarefa) {
  const nomeFicha = String(tarefa?.exameFichaNome || '').trim();
  if (nomeFicha) return nomeFicha;

  const tipo = String(tarefa?.tipo || '').trim();
  const subTipo = String(tarefa?.subTipo || '').trim();
  const alvo = String(tarefa?.alvo || '').trim();

  if (subTipo) {
    if (tipo && subTipo.toLowerCase().startsWith(tipo.toLowerCase())) return subTipo;
    if (tipo) return `${tipo} ${subTipo}`;
    return subTipo;
  }
  if (alvo) {
    if (tipo) return tipo === alvo || alvo.toLowerCase().startsWith(tipo.toLowerCase()) ? alvo : `${tipo} ${alvo}`;
    return alvo;
  }
  return tipo;
}

function area(tipo = '') {
  const t = String(tipo).toUpperCase();
  if (t.startsWith('SN')) return { cor: '#7ccf86', nome: 'SN' };
  if (t.startsWith('ELISA')) return { cor: '#f0b44c', nome: 'ELISA' };
  if (t.startsWith('MOLECULAR') || t === 'PCR') return { cor: '#5fd0d8', nome: 'PCR' };
  if (t.startsWith('RAIVA')) return { cor: '#ff8a75', nome: 'Raiva' };
  if (t.startsWith('ICC')) return { cor: '#b9a3ff', nome: 'ICC' };
  if (t.startsWith('VACINA')) return { cor: '#7cb4ff', nome: 'Vacina' };
  return { cor: '#c6e87a', nome: tipo || 'Outros' };
}

function tique() {
  const agora = new Date();
  const hora = agora.getHours();
  const saudacao = hora >= 6 && hora < 12
    ? 'Bom dia'
    : hora >= 12 && hora < 18
      ? 'Boa tarde'
      : 'Boa noite';
  $('tv-hora').textContent = agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  $('tv-data').textContent = cap(agora.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
  $('tv-saudacao').textContent = saudacao;
  if (agora.getHours() === 5 && agora.getMinutes() === 0 && agora.getSeconds() < 20) location.reload();
}

function pendentes() {
  return estado.tarefas
    .filter(t => t.status !== 'concluido')
    .map(t => ({ t, prazo: paraData(t.dataPrazo) }))
    .sort((a, b) => (a.prazo?.getTime() ?? Infinity) - (b.prazo?.getTime() ?? Infinity));
}

function emitidosRecentes() {
  const limite = dia0(new Date()); limite.setDate(limite.getDate() - DIAS_EMITIDOS);
  const mapa = new Map();
  const pegar = id => { if (!mapa.has(id)) mapa.set(id, { id, quando: null, exames: new Set(), dono: '', laudo: false }); return mapa.get(id); };

  estado.historico.forEach(h => {
    const q = paraData(h.dataConclusao);
    if (!q || q < limite) return;
    const e = pegar(h.id || '—');
    if (!e.quando || q > e.quando) e.quando = q;
    e.exames.add(nomeExame(h));
    e.dono = e.dono || h.proprietario?.nome || '';
  });

  estado.fichas.forEach(f => {
    if (f.status !== STATUS.LAUDO_EMITIDO || !f.laudo?.dataEmissao) return;
    const [a, m, d] = String(f.laudo.dataEmissao).split('-').map(Number);
    if (!a) return;
    const q = new Date(a, m - 1, d, 12);
    if (q < limite) return;
    const e = pegar(f.protocolo);
    e.laudo = true;
    if (!e.quando || q > e.quando) e.quando = q;
    e.dono = e.dono || f.proprietario?.nome || '';
  });

  return [...mapa.values()].filter(e => e.quando).sort((a, b) => b.quando - a.quando);
}

function quandoTexto(d) {
  const n = Math.round((dia0(new Date()) - dia0(d)) / 864e5);
  return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`;
}

function desenharKpis(lista) {
  const hoje = dia0(new Date());
  let atras = 0, hojeN = 0, andando = 0;
  lista.forEach(({ t, prazo }) => {
    if (t.status === 'em-progresso') andando++;
    if (!prazo) return;
    const n = Math.round((dia0(prazo) - hoje) / 864e5);
    if (n < 0) atras++; else if (n === 0) hojeN++;
  });
  const k = (num, rot, cls = '') => `<div class="tv-kpi ${cls}"><strong>${num}</strong><span>${rot}</span></div>`;
  $('tv-kpis').innerHTML =
    k(lista.length, 'pendentes') +
    k(atras, 'atrasados', atras ? 'alerta' : '') +
    k(hojeN, 'vencem hoje', hojeN ? 'aviso' : '') +
    k(andando, 'em andamento');
}

function prazoHtml(prazo, t) {
  if (!prazo) return '<span class="tv-prazo">sem prazo</span>';
  const n = Math.round((dia0(prazo) - dia0(new Date())) / 864e5);
  const ate = `${dd(prazo)} · ${prazo.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}`;
  const and = t.status === 'em-progresso' ? 'em andamento' : '';
  if (n < 0) return `<span class="tv-prazo">Atrasado ${-n} d<small>venceu ${dd(prazo)}</small></span>`;
  if (n === 0) return `<span class="tv-prazo">Vence hoje<small>${and}</small></span>`;
  if (n === 1) return `<span class="tv-prazo">Amanhã<small>${and || ate}</small></span>`;
  return `<span class="tv-prazo">${ate}<small>${and || `em ${n} dias`}</small></span>`;
}

function desenharLista(lista) {
  const el = $('tv-lista');
  el.style.setProperty('--linhas', LINHAS);
  $('tv-pag').textContent = lista.length ? `${lista.length} no total` : '';

  if (!lista.length) {
    $('tv-lista').innerHTML = '<li class="tv-vazio"><i class="bi bi-check2-circle"></i>Nenhum exame pendente</li>';
    return;
  }

  const grupos = new Map();
  lista.forEach(({ t, prazo }, indice) => {
    const chave = protocoloTarefaTV(t, `__sem-protocolo-${indice}`);
    if (!grupos.has(chave)) grupos.set(chave, { t: { ...t, protocoloTV: chave }, prazo, exames: new Set(), quantidade: 0 });
    const grupo = grupos.get(chave);
    const exame = nomeExame(t);
    if (exame) grupo.exames.add(exame);
    if (prazo && (!grupo.prazo || prazo < grupo.prazo)) grupo.prazo = prazo;
    grupo.quantidade = Math.max(grupo.quantidade, Number(t.quantidade) || 0);
  });
  const linhas = [...grupos.values()].map(grupo => ({
    t: {
      ...grupo.t,
      examesAgrupados: textoLista(grupo.exames),
      quantidade: grupo.quantidade || null,
      escalaTV: escalaLinhaTV(grupo.t.protocoloTV, grupo.exames.size, grupo.quantidade)
    },
    prazo: grupo.prazo
  }));
  totalPaginasTV = Math.ceil(linhas.length / LINHAS);
  paginaTV = totalPaginasTV ? paginaTV % totalPaginasTV : 0;
  const linhasPagina = linhas.slice(paginaTV * LINHAS, (paginaTV + 1) * LINHAS);
  $('tv-pag').textContent = linhas.length
    ? totalPaginasTV > 1 ? `${paginaTV + 1}/${totalPaginasTV} · ${linhas.length} no total` : `${linhas.length} no total`
    : '';

  const hoje = dia0(new Date());
  let h = linhasPagina.map(({ t, prazo }) => {
    const n = prazo ? Math.round((dia0(prazo) - hoje) / 864e5) : 99;
    const urg = n < 0 ? 'atrasada' : n === 0 ? 'hoje' : n <= 2 ? 'breve' : '';
    const a = area(t.tipo);
    const exame = t.examesAgrupados || nomeExame(t);
    const sub = [t.exameFichaNome, t.proprietario?.nome].filter(Boolean).join(' · ');
    return `<li class="tv-linha ${urg}" style="--cor:${a.cor};--escala-linha:${t.escalaTV}">
      <span class="tv-prot" title="${esc(t.protocoloTV || t.id || '—')}">${esc(t.protocoloTV || t.id || '—')}</span>
      <span class="tv-exame"><b>${esc(exame)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      <span class="tv-qtd">${Number(t.quantidade) || '–'}</span>
      <span class="tv-resp">${esc(t.siglaResponsavel || '')}</span>
      ${prazoHtml(prazo, t)}
    </li>`;
  }).join('');
  for (let i = linhasPagina.length; i < LINHAS; i++) h += '<li class="tv-linha vazia"></li>';
  $('tv-lista').innerHTML = h;
  requestAnimationFrame(() => ajustarEscalaLinhas(el));
}

function ajustarEscalaLinhas(lista) {
  lista.querySelectorAll('.tv-linha:not(.vazia)').forEach(linha => {
    let escala = Number(linha.style.getPropertyValue('--escala-linha')) || 1;
    while (linha.scrollHeight > linha.clientHeight + 1 && escala > 0.62) {
      escala = Math.max(0.62, Math.round((escala - 0.05) * 100) / 100);
      linha.style.setProperty('--escala-linha', escala);
    }
  });
}

setInterval(() => {
  if (totalPaginasTV <= 1) { paginaTV = 0; return; }
  paginaTV = (paginaTV + 1) % totalPaginasTV;
  desenharLista(pendentes());
}, 10000);

function desenharEmitidos() {
  const lista = emitidosRecentes();
  $('tv-emit-qtd').textContent = lista.length ? `${lista.length} protocolo${lista.length === 1 ? '' : 's'}` : '';
  if (!lista.length) {
    $('tv-emitidos').innerHTML = '<li class="tv-emit-vazio">Nada emitido nos últimos 7 dias</li>';
    return;
  }
  $('tv-emitidos').innerHTML = lista.slice(0, EMITIDOS).map(e => {
    const tipos = [...e.exames].filter(Boolean);
    const principais = tipos.slice(0, 3);
    const exames = textoLista(principais) + (tipos.length > 3 ? ` +${tipos.length - 3}` : '');
    const q = quandoTexto(e.quando);
    return `<li class="tv-emit${q === 'hoje' ? ' novo' : ''}">
      <i class="bi ${e.laudo ? 'bi-patch-check-fill' : 'bi-check-circle'}"></i>
      <span class="p">${esc(e.id)}</span>
      <span class="e">${esc(exames || (e.laudo ? 'Laudo' : ''))}${e.dono ? `<small>${esc(e.dono)}</small>` : ''}</span>
      <span class="q">${q}</span></li>`;
  }).join('');
}

let agendado = false;
function desenhar() {
  if (agendado) return;
  agendado = true;
  requestAnimationFrame(() => {
    agendado = false;
    const lista = pendentes();
    desenharKpis(lista);
    desenharLista(lista);
    desenharEmitidos();
  });
}

function status(ok, texto) {
  const el = $('tv-status');
  el.classList.toggle('off', !ok);
  el.querySelector('span').textContent = texto;
}
let ultimaAtualizacao = null;
function registrarAtualizacao() {
  ultimaAtualizacao = new Date();
  const hora = ultimaAtualizacao.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  $('tv-atualizacao').textContent = `Atualizado às ${hora}`;
}
const falha = () => status(false, 'Sem conexão com o banco — mostrando o último dado recebido');
const ok = () => { status(true, 'Ao vivo'); registrarAtualizacao(); };

function iniciarDados() {
  onSnapshot(collection(db, 'tarefas'), snap => {
    estado.tarefas = snap.docs.map(d => d.data()); ok(); desenhar();
  }, falha);

  const desde = dia0(new Date()); desde.setDate(desde.getDate() - DIAS_EMITIDOS);
  onSnapshot(query(collection(db, 'historico'), where('dataConclusao', '>=', Timestamp.fromDate(desde))), snap => {
    estado.historico = snap.docs.map(d => d.data()); ok(); desenhar();
  }, falha);

  observarFichas(lista => { estado.fichas = lista; ok(); desenhar(); }, falha);

  setInterval(desenhar, 60000);
}

let trava = null;
async function manterAcesa() {
  try { trava = await navigator.wakeLock?.request('screen'); } catch (_) { /* sem suporte: tudo bem */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') manterAcesa(); });
function alternarTela() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
$('tv-tela').addEventListener('click', alternarTela);
document.addEventListener('keydown', e => { if (e.key === 'f' || e.key === 'F') alternarTela(); });
window.addEventListener('offline', falha);
window.addEventListener('online', ok);

tique();
setInterval(tique, 1000);
iniciarDados();
manterAcesa();
