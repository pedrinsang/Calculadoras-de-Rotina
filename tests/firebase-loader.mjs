const firestoreStub = `
  const dados = globalThis.__fakeFirestoreData ||= new Map();
  let sequencia = 0;
  const copiar = valor => structuredClone(valor);
  const chave = referencia => referencia.collection + '/' + referencia.id;
  const snapshot = (id, valor) => ({
    id,
    exists: () => valor !== undefined,
    data: () => copiar(valor)
  });
  export const collection = (_db, nome) => ({ collection: nome });
  export const query = (referencia, ...filtros) => ({ ...referencia, filtros });
  export const where = (campo, operador, valor) => ({ campo, operador, valor });
  export const getDocs = async referencia => ({
    docs: [...dados.entries()]
      .filter(([id]) => id.startsWith(referencia.collection + '/'))
      .map(([id, valor]) => ({ id: id.slice(referencia.collection.length + 1), valor }))
      .filter(({ valor }) => (referencia.filtros || []).every(filtro =>
        filtro.operador !== '==' || valor[filtro.campo] === filtro.valor
      ))
      .map(({ id, valor }) => ({ id, data: () => copiar(valor) }))
  });
  export const getDoc = async referencia => snapshot(referencia.id, dados.get(chave(referencia)));
  export const doc = (pai, nome, id) => {
    const colecao = id === undefined ? pai.collection : nome;
    const identificador = id === undefined ? 'teste-' + (++sequencia) : id;
    return { collection: colecao, id: identificador };
  };
  export const onSnapshot = () => () => {};
  export const runTransaction = async (_db, callback) => callback({
    get: getDoc,
    set: (referencia, valor) => dados.set(chave(referencia), copiar(valor)),
    update: (referencia, valor) => dados.set(chave(referencia), { ...dados.get(chave(referencia)), ...copiar(valor) }),
    delete: referencia => dados.delete(chave(referencia))
  });
  export const serverTimestamp = () => new Date();
  export const writeBatch = () => {
    const operacoes = [];
    return {
      set: (referencia, valor) => operacoes.push(() => dados.set(chave(referencia), copiar(valor))),
      update: (referencia, valor) => operacoes.push(() => dados.set(chave(referencia), { ...dados.get(chave(referencia)), ...copiar(valor) })),
      delete: referencia => operacoes.push(() => dados.delete(chave(referencia))),
      commit: async () => operacoes.forEach(operacao => operacao())
    };
  };
  export class Timestamp {
    static now() { return new Date(); }
    static fromDate(value) { return value; }
  }
`;

const mocks = new Map([
  [new URL('../assets/js/firebase.js', import.meta.url).href,
    'export const db = {}; export const auth = {};'],
  [new URL('../assets/js/utils/svFichasDB.js', import.meta.url).href,
    'export const idDoc = value => String(value); export const listarFichas = async () => [];'],
  [new URL('../assets/js/utils/auditoria.js', import.meta.url).href, `
    export const anexarEventoAuditoria = async () => {};
    export const criarEventoAuditoria = async () => {};
    export const exigirAdministradorAtual = async () => {};
    export const exigirSecretariaAtual = async () => {};
    export const gravarComAuditoria = async ({ operacao, referencia, dados }) => {
      const store = globalThis.__fakeFirestoreData;
      const chave = referencia.collection + '/' + referencia.id;
      if (operacao === 'criar') store.set(chave, structuredClone(dados));
      else if (operacao === 'atualizar') store.set(chave, { ...store.get(chave), ...structuredClone(dados) });
      else if (operacao === 'excluir') store.delete(chave);
    };
    export const novaReferenciaAuditoria = () => ({});
    export const obterAtorAuditoria = async () => ({});
  `]
]);

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('https://www.gstatic.com/firebase/')) {
    return { url: specifier, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('/firebase-firestore.js')) {
    return { format: 'module', source: firestoreStub, shortCircuit: true };
  }
  if (url.endsWith('/firebase-auth.js')) {
    return {
      format: 'module',
      source: 'export const onAuthStateChanged = () => () => {}; export const signOut = async () => {};',
      shortCircuit: true
    };
  }
  if (mocks.has(url)) {
    return { format: 'module', source: mocks.get(url), shortCircuit: true };
  }
  return nextLoad(url, context);
}
