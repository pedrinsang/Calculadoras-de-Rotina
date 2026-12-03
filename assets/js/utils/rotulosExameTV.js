export function ehPCR(tarefa) {
  const tipo = String(tarefa.tipo || '').trim().toUpperCase();
  const subTipo = String(tarefa.subTipo || '').trim().toUpperCase();
  return tipo === 'PCR' || (tipo === 'MOLECULAR' && ['PCR', 'RT-PCR'].includes(subTipo));
}

export function exameRaivaImunofluorescencia(tarefa) {
  const tipo = String(tarefa?.tipo || '').toUpperCase();
  const exame = `${tarefa?.alvo || ''} ${tarefa?.exameFichaNome || ''}`.toLowerCase();
  return tipo.startsWith('RAIVA') &&
    (tarefa?.exameFicha === 'raiva_imunofluorescencia' || exame.includes('imunofluoresc'));
}

export function nomeExame(tarefa) {
  const personalizado = String(tarefa?.nomeExameTV || '').trim();
  if (personalizado) return personalizado;
  if (exameRaivaImunofluorescencia(tarefa)) return 'IFA- RAIVA';
  const limparNome = valor => String(valor || '').trim().replace(/^Outros\s*:\s*/i, '');
  const ficha = limparNome(tarefa.exameFichaNome);
  const tipo = limparNome(tarefa.tipo);
  const subTipo = limparNome(tarefa.subTipo);
  const alvo = limparNome(tarefa.alvo);
  if (ehPCR(tarefa)) {
    const exame = ficha && ficha.toLowerCase() !== 'outros' ? ficha : alvo;
    const fichaJaDescrita = ficha.toUpperCase().startsWith(tipo.toUpperCase()) &&
      (!subTipo || ficha.toUpperCase().includes(subTipo.toUpperCase()));
    if (fichaJaDescrita) return ficha;
    return [tipo, subTipo, exame].filter(Boolean).join(' — ');
  }
  if (String(tarefa.tipo || '').toUpperCase().startsWith('SN')) {
    const base = ficha && ficha.toLowerCase() !== 'outros'
      ? ficha
      : [subTipo, alvo].filter(Boolean).join(' · ');
    if (!base) return tipo || alvo;
    return /^SN\b/i.test(base) ? base : `SN ${base}`;
  }
  if (ficha && ficha.toLowerCase() !== 'outros') return ficha;
  const base = alvo && /^PCR\b/i.test(alvo)
    ? alvo
    : [subTipo, alvo].filter(Boolean).join(' · ');
  if (base) return base;
  if (tipo.toLowerCase() === 'outros') return alvo || tipo;
  return tipo || alvo;
}

export function nomesExame(tarefa) {
  const personalizado = String(tarefa?.nomeExameTV || '').trim();
  if (personalizado) return [personalizado];
  const texto = [tarefa.tipo, tarefa.subTipo, tarefa.alvo, tarefa.exameFichaNome].filter(Boolean).join(' ');
  if (!/BVDV/i.test(texto) || !/(?:BoHV\s*-?\s*1|IBR)/i.test(texto)) return [nomeExame(tarefa)];
  if (String(tarefa.tipo || '').toUpperCase().startsWith('SN')) return ['SN BVDV', 'SN BoHV-1/IBR'];
  if (`${tarefa.tipo || ''} ${tarefa.subTipo || ''}`.toUpperCase().includes('PCR')) return ['PCR BVDV', 'PCR BoHV-1'];
  return [nomeExame(tarefa)];
}

export function identificacoesAmostrasTV(tarefa) {
  const explicitas = Array.isArray(tarefa.identificacoesAmostras)
    ? tarefa.identificacoesAmostras
    : [];
  const daObservacao = String(tarefa.observacoes || '')
    .match(/(?:^|\n)Amostras:\s*([^\n]+)/i)?.[1]
    ?.split(/[;,]/) || [];
  const identificacoes = explicitas.length ? explicitas : daObservacao;
  return [...new Set(identificacoes.map(valor => String(valor || '').trim()).filter(Boolean))];
}

export function protocoloTarefaTV(tarefa, fallback = '') {
  const candidatos = [tarefa.fichaSV, tarefa.protocolo, tarefa.id]
    .map(valor => String(valor || '').trim())
    .filter(Boolean);
  return candidatos[0] || fallback;
}

export function ordenarGruposPorChegada(grupos) {
  return [...grupos].sort((a, b) => {
    const chegadaA = a.chegada instanceof Date ? a.chegada.getTime() : Infinity;
    const chegadaB = b.chegada instanceof Date ? b.chegada.getTime() : Infinity;
    return chegadaA - chegadaB ||
      String(a.protocolo || '').localeCompare(String(b.protocolo || ''), 'pt-BR', { numeric: true });
  });
}

export function paginarGruposTV(grupos, pagina, itensPorPagina) {
  const tamanho = Math.max(1, Math.floor(Number(itensPorPagina) || 1));
  const totalPaginas = Math.ceil(grupos.length / tamanho);
  const atual = totalPaginas
    ? ((Math.floor(Number(pagina) || 0) % totalPaginas) + totalPaginas) % totalPaginas
    : 0;
  return {
    pagina: atual,
    totalPaginas,
    itens: grupos.slice(atual * tamanho, (atual + 1) * tamanho)
  };
}

export function escalaConteudoTV(protocolo, quantidadeExames, quantidadeAmostras) {
  const complexidade = Math.max(
    1,
    Math.max(0, Number(quantidadeExames) || 0) / 4,
    String(protocolo || '').length / 22,
    Math.max(0, Number(quantidadeAmostras) || 0) / 6
  );
  return Math.max(0.62, Math.round((1 / Math.sqrt(complexidade)) * 100) / 100);
}
