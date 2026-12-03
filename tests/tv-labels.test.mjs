import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ehPCR, exameRaivaImunofluorescencia, identificacoesAmostrasTV,
  nomeExame, nomesExame, ordenarGruposPorChegada, paginarGruposTV,
  protocoloTarefaTV
} from '../assets/js/utils/rotulosExameTV.js';

test('a TV mostra o exame de soroneutralização BoHV-1/IBR com o prefixo SN', () => {
  assert.equal(nomeExame({
    tipo: 'SN',
    subTipo: 'SN IBR',
    exameFicha: 'sorologia_bohv1_ibr',
    exameFichaNome: 'BoHV-1/IBR'
  }), 'SN BoHV-1/IBR');
});

test('sorologias da ficha e tarefas antigas sempre mantêm o nome do exame', () => {
  assert.equal(nomeExame({ tipo: 'SN', subTipo: 'SN BVDV-1', exameFichaNome: 'BVDV' }), 'SN BVDV');
  assert.equal(nomeExame({ tipo: 'SN', subTipo: 'SN Outro', alvo: 'Vírus X' }), 'SN Outro · Vírus X');
  assert.equal(nomeExame({ tipo: 'SN IBR' }), 'SN IBR');
});

test('a TV distingue painéis combinados SN e PCR sem perder a identificação dos alvos', () => {
  assert.deepEqual(nomesExame({ tipo: 'SN', subTipo: 'SN BVDV-1', exameFichaNome: 'BVDV/BoHV-1' }), [
    'SN BVDV', 'SN BoHV-1/IBR'
  ]);
  assert.deepEqual(nomesExame({ tipo: 'MOLECULAR', subTipo: 'PCR', alvo: 'BVDV + BoHV-1' }), [
    'PCR BVDV', 'PCR BoHV-1'
  ]);
});

test('um nome de exame personalizado substitui o rótulo automático na TV', () => {
  assert.equal(nomeExame({
    tipo: 'RAIVA',
    exameFicha: 'raiva_imunofluorescencia',
    nomeExameTV: 'Teste personalizado 2'
  }), 'Teste personalizado 2');
  assert.deepEqual(nomesExame({
    tipo: 'MOLECULAR',
    subTipo: 'PCR',
    alvo: 'BVDV + BoHV-1',
    nomeExameTV: 'PCR combinado personalizado'
  }), ['PCR combinado personalizado']);
});

test('rótulos de PCR e imunofluorescência de raiva preservam o comportamento anterior', () => {
  assert.equal(ehPCR({ tipo: 'MOLECULAR', subTipo: 'RT-PCR' }), true);
  assert.equal(nomeExame({ tipo: 'MOLECULAR', subTipo: 'PCR', alvo: 'BVDV' }), 'MOLECULAR — PCR — BVDV');
  assert.equal(exameRaivaImunofluorescencia({ tipo: 'RAIVA', exameFicha: 'raiva_imunofluorescencia' }), true);
  assert.equal(nomeExame({ tipo: 'RAIVA', exameFicha: 'raiva_imunofluorescencia' }), 'IFA- RAIVA');
});

test('a TV lista as amostras da ficha sem duplicar tarefas do mesmo protocolo', () => {
  assert.deepEqual(identificacoesAmostrasTV({
    identificacoesAmostras: ['SV-1', 'SV-2'],
    observacoes: 'Amostras: antiga'
  }), ['SV-1', 'SV-2']);
  assert.deepEqual(identificacoesAmostrasTV({
    observacoes: 'Observação\nAmostras: SV-1, SV-2; SV-3'
  }), ['SV-1', 'SV-2', 'SV-3']);
  assert.deepEqual(identificacoesAmostrasTV({
    identificacoesAmostras: ['SV-1', 'SV-1', 'SV-2']
  }), ['SV-1', 'SV-2']);
});

test('a TV ordena os protocolos por chegada, deixando os sem data por último', () => {
  const grupos = [
    { protocolo: 'SV 12/26', chegada: new Date('2026-12-02T10:00:00') },
    { protocolo: 'SV 10/26', chegada: new Date('2026-12-01T10:00:00') },
    { protocolo: 'SV 11/26', chegada: null }
  ];

  assert.deepEqual(ordenarGruposPorChegada(grupos).map(grupo => grupo.protocolo), [
    'SV 10/26', 'SV 12/26', 'SV 11/26'
  ]);
});

test('a paginação da TV percorre todos os protocolos e volta ao início', () => {
  const grupos = Array.from({ length: 16 }, (_, indice) => ({ protocolo: `SV ${indice + 209}/26` }));

  assert.deepEqual(paginarGruposTV(grupos, 0, 7), {
    pagina: 0,
    totalPaginas: 3,
    itens: grupos.slice(0, 7)
  });
  assert.deepEqual(paginarGruposTV(grupos, 2, 7).itens, grupos.slice(14, 16));
  assert.equal(paginarGruposTV(grupos, 3, 7).pagina, 0);
});

test('a TV exibe exatamente o protocolo informado na ficha ou na tarefa', () => {
  assert.equal(protocoloTarefaTV({ fichaSV: 'Rebanho Setor A', id: 'SV 224/26' }), 'Rebanho Setor A');
  assert.equal(protocoloTarefaTV({ protocolo: '224/26', id: 'amostra-1' }), '224/26');
  assert.equal(protocoloTarefaTV({ id: 'Coleta especial #4' }), 'Coleta especial #4');
});

test('a paginação da TV permite dar mais altura a linhas com conteúdo denso', () => {
  const grupos = Array.from({ length: 10 }, (_, indice) => ({ protocolo: `SV ${indice + 220}/26` }));

  assert.equal(paginarGruposTV(grupos, 0, 7).totalPaginas, 2);
  assert.equal(paginarGruposTV(grupos, 0, 4).totalPaginas, 3);
  assert.equal(paginarGruposTV(grupos, 0, 4).itens.length, 4);
});
