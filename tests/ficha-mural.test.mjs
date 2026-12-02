import assert from 'node:assert/strict';
import test from 'node:test';
import { todosExames, examesDoLaudo } from '../assets/js/pages/ficha/sv-comum.js';
import {
  fichaComResultadosDoMural,
  resultadosDoMural,
  tarefaParaExame
} from '../assets/js/pages/ficha/sv-mural.js';

const exames = todosExames();
const item = id => {
  const encontrado = exames.find(exame => exame.id === id);
  assert.ok(encontrado, `Exame ${id} deve existir no catálogo`);
  return encontrado;
};
const ficha = (ids, extras = {}) => ({
  exames: Object.fromEntries(ids.map(id => [id, true])),
  amostras: { identificacao: 'A-1; A-2' },
  ...extras
});

test('todos os exames do catálogo com integração automática geram uma tarefa', () => {
  const gruposIntegrados = new Set([
    'sorologia', 'elisa', 'raiva', 'isolamento', 'pcr',
    'pcr_multiplex', 'rtpcr', 'paineis', 'vacina'
  ]);
  const esperados = exames.filter(exame => gruposIntegrados.has(exame.grupo.id));
  const marcados = ficha(esperados.map(exame => exame.id));
  const criados = esperados.filter(exame => tarefaParaExame(marcados, exame));

  assert.deepEqual(criados.map(exame => exame.id), esperados.map(exame => exame.id));
  assert.equal(tarefaParaExame(marcados, item('aborto_virus_pcr')), null);
});

test('a ficha associa os exames de sorologia e mantém SN selecionável para resultados', () => {
  const casos = [
    ['sorologia_bvdv', {}, { tipo: 'SN', subTipo: 'SN BVDV-1', alvo: null }],
    ['sorologia_bohv1_ibr', {}, { tipo: 'SN', subTipo: 'SN IBR', alvo: null }],
    ['sorologia_outro', { examesOutros: { sorologia_outro: 'BVDV-2' } }, { tipo: 'SN', subTipo: 'SN BVDV-2', alvo: 'BVDV-2' }],
    ['sorologia_outro', { examesOutros: { sorologia_outro: 'HoBi' } }, { tipo: 'SN', subTipo: 'SN HoBi', alvo: 'HoBi' }],
    ['sorologia_outro', { examesOutros: { sorologia_outro: 'EHV-1' } }, { tipo: 'SN', subTipo: 'SN EHV-1', alvo: 'EHV-1' }],
    ['sorologia_outro', { examesOutros: { sorologia_outro: 'Vírus X' } }, { tipo: 'SN', subTipo: 'SN Outro', alvo: 'Vírus X' }]
  ];

  for (const [id, extras, esperado] of casos) {
    assert.deepEqual(tarefaParaExame(ficha([id], extras), item(id)), esperado, id);
  }
});

test('as variações PCR, RT-PCR, painéis, raiva, ELISA, isolamento e vacina são tipadas', () => {
  const casos = [
    ['elisa_bvdv_pi_antigeno', 'ELISA', 'ELISA BVDV'],
    ['elisa_leucose_anticorpo', 'ELISA', 'ELISA LEUCOSE'],
    ['raiva_imunofluorescencia', 'RAIVA', null],
    ['raiva_pcr', 'RAIVA', null],
    ['vacina_papilomatose', 'VACINA', null],
    ['isolamento_bvdv', 'ICC', null],
    ['isolamento_bohv1_bohv5', 'ICC', null],
    ['pcr_bohv1_bohv5', 'MOLECULAR', 'PCR'],
    ['rtpcr_bvdv', 'MOLECULAR', 'RT-PCR'],
    ['pcr_multiplex_crostas', 'MOLECULAR', 'Multiplex Crostas Bovina'],
    ['painel_brd', 'MOLECULAR', 'Multiplex Doença Respiratória Bovina'],
    ['painel_dnb', 'MOLECULAR', 'Multiplex Diarreia Neonatal Bovina'],
    ['rtpcr_encefalites_equinas', 'MOLECULAR', 'Multiplex Encefalites Equina']
  ];

  for (const [id, tipo, subTipo] of casos) {
    const tarefa = tarefaParaExame(ficha([id]), item(id));
    assert.equal(tarefa.tipo, tipo, id);
    assert.equal(tarefa.subTipo, subTipo, id);
  }

  for (const exame of exames.filter(item =>
    ['pcr', 'rtpcr'].includes(item.grupo.id) &&
    !['pcr_outros', 'rtpcr_encefalites_equinas'].includes(item.id)
  )) {
    const textoOutro = `Agente de ${exame.id}`;
    const dadosFicha = ficha([exame.id], {
      examesOutros: exame.outro ? { [exame.id]: textoOutro } : {}
    });
    const tarefa = tarefaParaExame(dadosFicha, exame);
    assert.equal(tarefa.tipo, 'MOLECULAR', exame.id);
    assert.equal(tarefa.subTipo, exame.grupo.id === 'rtpcr' ? 'RT-PCR' : 'PCR', exame.id);
    assert.equal(tarefa.alvo, exame.outro ? textoOutro : exame.nome, exame.id);
  }
});

test('alvos PCR personalizados viram tarefas distintas ligadas ao mesmo exame da ficha', () => {
  const dadosFicha = ficha(['pcr_outros'], { examesOutros: { pcr_outros: 'BVDV + BoHV-1' } });
  const alvos = examesDoLaudo(dadosFicha);

  assert.deepEqual(alvos.map(exame => exame.id), ['pcr_outros__bvdv', 'pcr_outros__bohv1']);
  assert.deepEqual(alvos.map(exame => tarefaParaExame(dadosFicha, exame)), [
    { tipo: 'MOLECULAR', subTipo: 'PCR', alvo: 'BVDV' },
    { tipo: 'MOLECULAR', subTipo: 'PCR', alvo: 'BoHV-1' }
  ]);
});

test('resultados SN alimentam títulos VN e respeitam a ordem de identificação da ficha', () => {
  const dadosFicha = ficha(['sorologia_bohv1_ibr']);
  const tarefa = {
    tipo: 'SN',
    subTipo: 'SN IBR',
    exameFicha: 'sorologia_bohv1_ibr',
    resultados: { negativas: 'A-2', titulo16: 'A-1' }
  };
  const resultado = resultadosDoMural(dadosFicha, [tarefa]);

  assert.deepEqual(resultado.vn.sorologia_bohv1_ibr, [
    { amostra: 'A-1', titulo: '16' },
    { amostra: 'A-2', titulo: '<4' }
  ]);
  assert.deepEqual(resultado.resultados.sorologia_bohv1_ibr.amostras, [
    { nome: 'A-1', resultado: 'Positivo' },
    { nome: 'A-2', resultado: 'Negativo' }
  ]);
  assert.equal(resultado.resultados.sorologia_bohv1_ibr.resultado, '');
});

test('SN Outro preserva o subtipo para registrar e sincronizar resultados', () => {
  const dadosFicha = ficha(['sorologia_outro'], {
    examesOutros: { sorologia_outro: 'Vírus X' }
  });
  const alvo = tarefaParaExame(dadosFicha, item('sorologia_outro'));
  const resultado = resultadosDoMural(dadosFicha, [{
    ...alvo,
    exameFicha: 'sorologia_outro',
    resultados: { titulo32: 'A-1' }
  }]);

  assert.equal(alvo.tipo, 'SN');
  assert.equal(alvo.subTipo, 'SN Outro');
  assert.equal(resultado.resultados.sorologia_outro.amostras[0].resultado, 'Positivo');
  assert.deepEqual(resultado.vn.sorologia_outro, [{ amostra: 'A-1', titulo: '32' }]);
});

test('resultados de todos os tipos de exame retornam à ficha vinculada pelo identificador do exame', () => {
  const idsIntegrados = new Set([
    'sorologia_bvdv', 'sorologia_bohv1_ibr', 'sorologia_outro',
    'elisa_bvdv_pi_antigeno', 'elisa_leucose_anticorpo', 'raiva_imunofluorescencia',
    'raiva_pcr', 'vacina_papilomatose', 'isolamento_bvdv', 'isolamento_bohv1_bohv5',
    'isolamento_outro', 'pcr_bohv1_bohv5', 'pcr_bpsv', 'pcr_outros', 'rtpcr_bvdv',
    'pcr_multiplex_crostas', 'painel_brd', 'painel_dnb', 'rtpcr_encefalites_equinas'
  ]);

  for (const exame of exames.filter(item => idsIntegrados.has(item.id))) {
    const dadosFicha = ficha([exame.id]);
    const alvo = tarefaParaExame(dadosFicha, exame);
    const tarefa = {
      ...alvo,
      exameFicha: exame.id,
      resultados: alvo.tipo === 'SN'
        ? { negativas: 'A-1', titulo4: 'A-2' }
        : { amostras: [{ identificacao: 'A-1', resultado: 'positivo' }] }
    };
    const resultado = resultadosDoMural(dadosFicha, [tarefa]);

    if (alvo.tipo === 'SN') {
      assert.deepEqual(resultado.vn[exame.id], [
        { amostra: 'A-1', titulo: '<4' },
        { amostra: 'A-2', titulo: '4' }
      ], exame.id);
      assert.equal(resultado.resultados[exame.id]?.resultado, '', exame.id);
    } else {
      assert.equal(resultado.resultados[exame.id]?.resultado, 'Positivo', exame.id);
      assert.deepEqual(resultado.resultados[exame.id]?.amostras, [
        { nome: 'A-1', resultado: 'Positivo' }
      ], exame.id);
    }
  }
});

test('resultados de painéis multiplex preservam todos os agentes preenchidos', () => {
  const casos = [
    ['painel_brd', {
      coronavirusBovino: 'positivo', brsv: 'negativo', bohv: 'positivo', bvdv: 'negativo', bpiv3: 'positivo'
    }, ['Coronavírus bovino', 'BRSV', 'BoHV', 'BVDV', 'BPIV-3']],
    ['painel_dnb', {
      coronavirusBovino: 'negativo', rotavirusBovino: 'positivo'
    }, ['Coronavírus bovino', 'Rotavírus bovino']],
    ['rtpcr_encefalites_equinas', {
      virusRaiva: 'positivo', ehv1: 'negativo', flavivirus: 'positivo', alphavirus: 'negativo', veev: 'positivo'
    }, ['Vírus da raiva', 'EHV-1', 'Flavivírus', 'Alphavírus', 'VEEV']],
    ['pcr_multiplex_crostas', {
      vaccinia: 'positivo', pseudocowpox: 'negativo', estomatitePapular: 'positivo', herpesvirus: 'negativo'
    }, ['Vaccinia', 'Pseudocowpox', 'Estomatite papular', 'Herpesvírus']]
  ];

  for (const [id, campos, rótulos] of casos) {
    const dadosFicha = ficha([id]);
    const tarefa = {
      ...tarefaParaExame(dadosFicha, item(id)),
      exameFicha: id,
      resultados: { amostras: [{ identificacao: 'A-1', ...campos }] }
    };
    const resultado = resultadosDoMural(dadosFicha, [tarefa]).resultados[id];

    assert.equal(resultado.amostras.length, rótulos.length, id);
    assert.deepEqual(resultado.amostras.map(amostra => amostra.nome), rótulos.map(rotulo => `A-1 – ${rotulo}`), id);
    assert.equal(resultado.amostras.filter(amostra => amostra.resultado === 'Positivo').length,
      Object.values(campos).filter(valor => valor === 'positivo').length, id);
  }
});

test('resultados multiplex de PCR distribuem BVDV e BoHV-1 aos alvos personalizados', () => {
  const dadosFicha = ficha(['pcr_outros'], { examesOutros: { pcr_outros: 'BVDV + BoHV-1' } });
  const tarefa = {
    tipo: 'MOLECULAR',
    subTipo: 'PCR',
    exameFicha: 'pcr_outros__bvdv',
    resultados: { amostras: [{ identificacao: 'A-1', bvdv: 'positivo', bohv1: 'negativo' }] }
  };
  const resultado = resultadosDoMural(dadosFicha, [tarefa]);

  assert.equal(resultado.resultados.pcr_outros__bvdv.amostras[0].resultado, 'Positivo');
  assert.equal(resultado.resultados.pcr_outros__bohv1.amostras[0].resultado, 'Negativo');
  assert.equal(resultado.resultados.pcr_outros__bohv1.amostras[0].nome, 'A-1 – BoHV-1');
});

test('histórico sem resultado e tarefas sem exame correspondente são reportados sem atribuição errada', () => {
  const dadosFicha = ficha(['sorologia_bvdv', 'sorologia_bohv1_ibr']);
  const tarefaSemVinculo = { tipo: 'SN', subTipo: 'SN HoBi', resultados: { negativas: 'A-1' } };
  const resultado = resultadosDoMural(dadosFicha, [tarefaSemVinculo]);

  assert.deepEqual(resultado.semVinculo, [tarefaSemVinculo]);
  assert.deepEqual(resultado.tarefasPorExame, {});
});

test('a ficha mescla o resultado do Mural com os dados existentes sem apagar exames não sincronizados', () => {
  const dadosFicha = {
    ...ficha(['elisa_bvdv_pi_antigeno']),
    vn: { legado: [{ amostra: 'A-1', titulo: '4' }] },
    laudo: { resultados: { outro_exame: { resultado: 'Negativo' } } }
  };
  const tarefa = {
    tipo: 'ELISA',
    subTipo: 'ELISA BVDV',
    exameFicha: 'elisa_bvdv_pi_antigeno',
    resultados: { amostras: [{ identificacao: 'A-1', resultado: 'positivo' }] }
  };
  const resultado = fichaComResultadosDoMural(dadosFicha, [tarefa]);

  assert.deepEqual(resultado.vn, dadosFicha.vn);
  assert.equal(resultado.laudo.resultados.outro_exame.resultado, 'Negativo');
  assert.equal(resultado.laudo.resultados.elisa_bvdv_pi_antigeno.resultado, 'Positivo');
});
