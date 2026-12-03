import assert from 'node:assert/strict';
import test from 'node:test';
import {
  todosExames, examesDoLaudo, normalizarProtocolo, coletarNomesExamesTVForm
} from '../assets/js/pages/ficha/sv-comum.js';
import { idDoc } from '../assets/js/utils/svFichasDB.js';
import { htmlFicha } from '../assets/js/pages/ficha/sv-impressao.js';
import {
  amostrasEditaveisDoMural,
  fichaComResultadosDoMural,
  resultadoFichaParaMural,
  resultadosDoMural,
  sincronizarTarefasDaFicha,
  nomeExameTVPadraoDaFicha,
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

test('a identificação aceita texto livre e mantém a normalização dos protocolos SV', () => {
  assert.equal(normalizarProtocolo(' sv 3/26 '), 'SV 03/26');
  assert.equal(normalizarProtocolo('Amostra-X12'), 'Amostra-X12');
  assert.equal(normalizarProtocolo(''), null);
  assert.equal(idDoc('SV 03/26'), 'SV 03-26');
  assert.notEqual(idDoc('LOTE/A-12'), idDoc('LOTE-A-12'));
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

test('a requisição usa o rótulo atual da TV como padrão para cada exame integrado', () => {
  assert.equal(nomeExameTVPadraoDaFicha(ficha(['sorologia_bvdv']), item('sorologia_bvdv')), 'SN BVDV');
  assert.equal(nomeExameTVPadraoDaFicha(ficha(['raiva_imunofluorescencia']), item('raiva_imunofluorescencia')), 'IFA- RAIVA');
  assert.equal(nomeExameTVPadraoDaFicha(ficha(['aborto_virus_pcr']), item('aborto_virus_pcr')), null);
});

test('o editor da TV só salva nomes diferentes do padrão automático', () => {
  const campos = [
    { value: 'SN BVDV', dataset: { nomeTv: 'sorologia_bvdv', nomeTvPadrao: 'SN BVDV' } },
    { value: 'Teste customizado', dataset: { nomeTv: 'elisa_bvdv_pi_antigeno', nomeTvPadrao: 'BVDV – PI' } }
  ];

  assert.deepEqual(coletarNomesExamesTVForm({
    querySelectorAll: () => campos
  }), { elisa_bvdv_pi_antigeno: 'Teste customizado' });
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
        : {
          amostras: [exame.id === 'painel_dnb'
            ? { identificacao: 'A-1', coronavirusBovino: 'positivo', rotavirusBovino: 'positivo' }
            : { identificacao: 'A-1', resultado: 'positivo' }]
        }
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
      assert.equal(resultado.resultados[exame.id]?.amostras[0]?.nome,
        exame.id === 'painel_dnb' ? 'A-1 – Coronavírus bovino' : 'A-1', exame.id);
      assert.equal(resultado.resultados[exame.id]?.amostras[0]?.resultado, 'Positivo', exame.id);
      assert.equal(resultado.resultados[exame.id]?.amostras[0]?.identificacao, 'A-1', exame.id);
    }
  }
});

test('resultados de painéis multiplex preservam todos os agentes preenchidos', () => {
  const casos = [
    ['painel_brd', {
      coronavirusBovino: 'positivo', brsv: 'negativo', bohv: 'positivo', bvdv: 'negativo', bpiv3: 'positivo'
    }, ['Coronavírus bovino', 'BRSV', 'BoHV', 'BVDV', 'BPIV-3']],
    ['painel_dnb', {
      ecoli: 'positivo', salmonella: 'negativo', cryptosporidium: 'positivo',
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
    if (id === 'painel_dnb') {
      assert.deepEqual(resultado.amostrasEditaveis.map(amostra => amostra.campo),
        ['coronavirusBovino', 'rotavirusBovino']);
    }
    const camposIncluidos = id === 'painel_dnb'
      ? ['coronavirusBovino', 'rotavirusBovino']
      : Object.keys(campos);
    assert.equal(resultado.amostras.filter(amostra => amostra.resultado === 'Positivo').length,
      camposIncluidos.filter(campo => campos[campo] === 'positivo').length, id);
  }

  assert.deepEqual(amostrasEditaveisDoMural({
    subTipo: 'Multiplex Diarreia Neonatal Bovina',
    resultados: { amostras: [{ identificacao: 'A-1', ecoli: 'positivo', salmonella: 'negativo', cryptosporidium: 'positivo' }] }
  }), []);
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

test('uma observação da amostra não é confundida com um resultado de agente', () => {
  const dadosFicha = ficha(['pcr_bpsv']);
  const tarefa = {
    tipo: 'MOLECULAR',
    subTipo: 'PCR',
    exameFicha: 'pcr_bpsv',
    resultados: {
      amostras: [{
        id: 1,
        tipoAgente: 'BPSV',
        identificacao: 'A-1 revisada',
        resultado: 'negativo',
        detalhe: 'Ct 31'
      }]
    }
  };

  assert.deepEqual(amostrasEditaveisDoMural(tarefa), [{
    id: 1,
    identificacao: 'A-1 revisada',
    tipoAgente: 'BPSV',
    resultado: 'Negativo',
    detalhe: 'Ct 31'
  }]);

  const sincronizada = fichaComResultadosDoMural(dadosFicha, [tarefa]);
  assert.deepEqual(sincronizada.laudo.resultados.pcr_bpsv.amostras, [{
    nome: 'A-1 revisada – BPSV',
    resultado: 'Negativo',
    identificacao: 'A-1 revisada',
    tipoAgente: 'BPSV',
    id: 1,
    detalhe: 'Ct 31'
  }]);
});

test('um caso com vários exames gera tarefas separadas e não duplica ao sincronizar novamente', async () => {
  globalThis.__fakeFirestoreData.clear();
  const ids = ['sorologia_bvdv', 'elisa_bvdv_pi_antigeno', 'pcr_bpsv', 'painel_brd'];
  const dadosFicha = ficha(ids, {
    protocolo: 'SV 41/26',
    identificacao: { dataEntrada: '2026-12-01' },
    amostras: { identificacao: 'A-1; A-2', especie: 'Bovina', tipo: 'Soro' }
  });

  const primeira = await sincronizarTarefasDaFicha(dadosFicha, { uid: 'recepcao-1', sigla: 'REC' });
  let tarefas = [...globalThis.__fakeFirestoreData.entries()]
    .filter(([chave]) => chave.startsWith('tarefas/'))
    .map(([, tarefa]) => tarefa);

  assert.equal(primeira.criadas, ids.length);
  assert.equal(tarefas.length, ids.length);
  assert.deepEqual(new Set(tarefas.map(tarefa => tarefa.exameFicha)), new Set(ids));
  assert.ok(tarefas.every(tarefa =>
    tarefa.fichaSV === dadosFicha.protocolo &&
    tarefa.quantidade === 2 &&
    tarefa.identificacoesAmostras.join(', ') === 'A-1, A-2' &&
    tarefa.observacoes.includes('Amostras: A-1, A-2')
  ));
  assert.deepEqual(new Set(tarefas.map(tarefa => tarefa.tipo)), new Set([
    'SN', 'ELISA', 'MOLECULAR'
  ]));

  const segunda = await sincronizarTarefasDaFicha(dadosFicha, { uid: 'recepcao-1', sigla: 'REC' });
  tarefas = [...globalThis.__fakeFirestoreData.entries()]
    .filter(([chave]) => chave.startsWith('tarefas/'));
  assert.equal(segunda.criadas, 0);
  assert.equal(tarefas.length, ids.length);
});

test('uma identificação personalizada da ficha é preservada nas tarefas integradas ao Mural', async () => {
  globalThis.__fakeFirestoreData.clear();
  const dadosFicha = ficha(['elisa_bvdv_pi_antigeno'], {
    protocolo: 'LOTE-A12',
    nomesExamesTV: { elisa_bvdv_pi_antigeno: 'ELISA BVDV personalizado' },
    identificacao: { dataEntrada: '2026-12-01' }
  });

  const resultado = await sincronizarTarefasDaFicha(dadosFicha);
  const tarefa = [...globalThis.__fakeFirestoreData.entries()]
    .find(([chave]) => chave.startsWith('tarefas/'))?.[1];

  assert.equal(resultado.criadas, 1);
  assert.equal(tarefa.id, 'LOTE-A12');
  assert.equal(tarefa.fichaSV, 'LOTE-A12');
  assert.equal(tarefa.nomeExameTV, 'ELISA BVDV personalizado');
});

test('exames personalizados são vinculados ao Mural e removidos da lista de tarefas pendentes', async () => {
  globalThis.__fakeFirestoreData.clear();
  const dadosFicha = ficha([], {
    protocolo: 'SV 58/26',
    identificacao: { dataEntrada: '2026-12-01' },
    laudo: {
      examesAdicionais: [{
        id: 'livre-1',
        exame: 'Exame fora da tabela',
        identificacao: 'Feto-1',
        observacoes: 'Material refrigerado'
      }],
      resultados: {
        'adicional_livre-1': {
          resultado: 'Positivo',
          detalhe: 'Material refrigerado',
          amostrasEditaveis: [{
            id: 1,
            identificacao: 'Feto-1',
            tipoAgente: 'Exame fora da tabela',
            resultado: 'Positivo',
            detalhe: 'Material refrigerado'
          }]
        }
      }
    }
  });
  const [exame] = examesDoLaudo(dadosFicha);

  assert.equal(exame.id, 'adicional_livre-1');
  assert.equal(exame.personalizado, true);
  assert.deepEqual(tarefaParaExame(dadosFicha, exame), {
    tipo: 'OUTRO',
    subTipo: 'Exame personalizado',
    alvo: 'Exame fora da tabela'
  });

  const criada = await sincronizarTarefasDaFicha(dadosFicha);
  const entrada = [...globalThis.__fakeFirestoreData.entries()].find(([chave]) => chave.startsWith('tarefas/'));
  assert.equal(criada.criadas, 1);
  assert.equal(entrada[1].tipo, 'OUTRO');
  assert.equal(entrada[1].exameFicha, 'adicional_livre-1');
  assert.deepEqual(entrada[1].identificacoesAmostras, ['Feto-1']);
  assert.match(entrada[1].observacoes, /Material refrigerado/);
  const dadosParaMural = resultadoFichaParaMural(entrada[1], dadosFicha);
  assert.equal(dadosParaMural.amostras[0].resultado, 'positivo');
  assert.equal(dadosParaMural.amostras[0].detalhe, 'Material refrigerado');
  const retornoMural = resultadosDoMural(dadosFicha, [{
    ...entrada[1],
    resultados: { amostras: dadosParaMural.amostras }
  }]);
  assert.equal(retornoMural.resultados['adicional_livre-1'].amostras[0].resultado, 'Positivo');

  const dadosSemExame = {
    ...dadosFicha,
    laudo: { ...dadosFicha.laudo, examesAdicionais: [] }
  };
  const tarefaConcluida = {
    ...entrada[1],
    status: 'concluido',
    resultados: { amostras: [{ id: 1, identificacao: 'Feto-1', resultado: 'positivo' }] }
  };
  assert.equal(resultadoFichaParaMural(tarefaConcluida, dadosSemExame), null);
  assert.equal(resultadosDoMural(dadosSemExame, [tarefaConcluida]).semVinculo.length, 1);

  const removida = await sincronizarTarefasDaFicha(dadosSemExame);
  assert.equal(removida.removidas, 1);
  assert.equal([...globalThis.__fakeFirestoreData.keys()].some(chave => chave.startsWith('tarefas/')), false);
});

test('a impressão mostra exame personalizado sem rótulo interno nem identificação repetida', () => {
  const documento = htmlFicha(ficha([], {
    laudo: {
      examesAdicionais: [{ id: 'livre-2', exame: 'Imunofluorescencia', identificacao: 'Fígado' }],
      resultados: {
        'adicional_livre-2': {
          resultado: 'Negativo',
          detalhe: 'Sem lesões observadas',
          amostras: [{ nome: 'Fígado – Imunofluorescencia', resultado: 'Negativo' }]
        }
      }
    }
  }));
  const tabelaLaudo = documento.split('<p class="titulo-secao">Laudo</p>')[1].split('</table>')[0];

  assert.doesNotMatch(documento, /Exames adicionais/);
  assert.doesNotMatch(tabelaLaudo, /Exame adicional/);
  assert.equal((tabelaLaudo.match(/Imunofluorescencia/g) || []).length, 1);
  assert.equal((tabelaLaudo.match(/Fígado/g) || []).length, 1);
  assert.match(tabelaLaudo, /Sem lesões observadas/);
});

test('exames incluídos no Mural por agentes diferentes retornam ao mesmo protocolo sem misturar alvos', () => {
  const dadosFicha = ficha([
    'elisa_bvdv_pi_antigeno', 'pcr_bpsv', 'pcr_bohv2'
  ], { protocolo: 'SV 43/26' });
  const tarefas = [
    {
      id: dadosFicha.protocolo,
      criadoPor: 'agente-elisa',
      tipo: 'ELISA',
      subTipo: 'ELISA BVDV',
      resultados: {
        amostras: [{ id: 1, identificacao: 'S-1', resultado: 'positivo', detalhe: 'DO 0,8' }]
      }
    },
    {
      id: dadosFicha.protocolo,
      criadoPor: 'agente-pcr',
      tipo: 'MOLECULAR',
      subTipo: 'PCR',
      alvo: 'BPSV',
      resultados: {
        amostras: [{ id: 1, tipoAgente: 'BPSV', identificacao: 'S-1', resultado: 'negativo' }]
      }
    }
  ];

  const retorno = resultadosDoMural(dadosFicha, tarefas);

  assert.equal(retorno.semVinculo.length, 0);
  assert.equal(retorno.resultados.elisa_bvdv_pi_antigeno.amostras[0].resultado, 'Positivo');
  assert.equal(retorno.resultados.elisa_bvdv_pi_antigeno.amostras[0].detalhe, 'DO 0,8');
  assert.equal(retorno.resultados.pcr_bpsv.amostras[0].resultado, 'Negativo');
  assert.equal(retorno.resultados.pcr_bohv2, undefined);
});

test('alterações da ficha atualizam amostras em andamento e no histórico sem apagar resultados', async () => {
  globalThis.__fakeFirestoreData.clear();
  const dadosFicha = ficha(['elisa_bvdv_pi_antigeno'], {
    protocolo: 'SV 42/26',
    amostras: { identificacao: 'A-1 corrigida; A-2', especie: 'Bovina', tipo: 'Soro' }
  });
  const resultadoSalvo = {
    amostras: [{ id: 1, identificacao: 'A-1', resultado: 'positivo' }],
    dataRegistro: '2026-12-01'
  };
  globalThis.__fakeFirestoreData.set('tarefas/em-andamento', {
    id: dadosFicha.protocolo,
    fichaSV: dadosFicha.protocolo,
    exameFicha: 'elisa_bvdv_pi_antigeno',
    tipo: 'ELISA',
    status: 'em-progresso',
    resultados: resultadoSalvo
  });
  globalThis.__fakeFirestoreData.set('historico/concluida', {
    id: dadosFicha.protocolo,
    fichaSV: dadosFicha.protocolo,
    exameFicha: 'elisa_bvdv_pi_antigeno',
    tipo: 'ELISA',
    status: 'resultados-registrados',
    resultados: resultadoSalvo
  });

  const sincronizacao = await sincronizarTarefasDaFicha(dadosFicha);

  assert.equal(sincronizacao.atualizadas, 2);
  for (const chave of ['tarefas/em-andamento', 'historico/concluida']) {
    const tarefa = globalThis.__fakeFirestoreData.get(chave);
    assert.equal(tarefa.quantidade, 2);
    assert.ok(tarefa.observacoes.includes('Amostras: A-1 corrigida, A-2'));
    assert.deepEqual(tarefa.resultados, resultadoSalvo);
  }
  assert.equal(globalThis.__fakeFirestoreData.get('tarefas/em-andamento').status, 'em-progresso');
});

test('edições de identificação, resultado e detalhe na ficha voltam ao mural e são lidas de volta', () => {
  const dadosFicha = ficha(['pcr_bpsv'], {
    laudo: {
      resultados: {
        pcr_bpsv: {
          resultado: 'Negativo',
          detalhe: 'Revisado pelo responsável',
          amostrasEditaveis: [{
            id: 1,
            tipoAgente: 'BPSV',
            identificacao: 'A-1 corrigida',
            resultado: 'Negativo',
            detalhe: 'Ct 31'
          }]
        }
      }
    }
  });
  const tarefa = {
    tipo: 'MOLECULAR',
    subTipo: 'PCR',
    exameFicha: 'pcr_bpsv',
    resultados: { amostras: [{ id: 1, identificacao: 'A-1', resultado: 'positivo' }] }
  };

  tarefa.resultados = resultadoFichaParaMural(tarefa, dadosFicha);
  assert.deepEqual(tarefa.resultados.amostras, [{
    id: 1,
    identificacao: 'A-1 corrigida',
    tipoAgente: 'BPSV',
    resultado: 'negativo',
    detalhe: 'Ct 31'
  }]);
  assert.equal(tarefa.resultados.resultadoFicha, 'Negativo');
  assert.equal(tarefa.resultados.detalheFicha, 'Revisado pelo responsável');

  const resultadoFicha = fichaComResultadosDoMural(dadosFicha, [tarefa]);
  assert.equal(resultadoFicha.laudo.resultados.pcr_bpsv.amostrasEditaveis[0].identificacao, 'A-1 corrigida');
  assert.equal(resultadoFicha.laudo.resultados.pcr_bpsv.amostrasEditaveis[0].detalhe, 'Ct 31');
  assert.equal(resultadoFicha.laudo.resultados.pcr_bpsv.amostras[0].resultado, 'Negativo');
});
