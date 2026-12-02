import assert from 'node:assert/strict';
import test from 'node:test';
import { ehPCR, exameRaivaImunofluorescencia, nomeExame, nomesExame } from '../assets/js/utils/rotulosExameTV.js';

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

test('rótulos de PCR e imunofluorescência de raiva preservam o comportamento anterior', () => {
  assert.equal(ehPCR({ tipo: 'MOLECULAR', subTipo: 'RT-PCR' }), true);
  assert.equal(nomeExame({ tipo: 'MOLECULAR', subTipo: 'PCR', alvo: 'BVDV' }), 'MOLECULAR — PCR — BVDV');
  assert.equal(exameRaivaImunofluorescencia({ tipo: 'RAIVA', exameFicha: 'raiva_imunofluorescencia' }), true);
  assert.equal(nomeExame({ tipo: 'RAIVA', exameFicha: 'raiva_imunofluorescencia' }), 'IFA- RAIVA');
});
