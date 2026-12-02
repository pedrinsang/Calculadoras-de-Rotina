const firestoreStub = `
  export const collection = () => ({});
  export const query = () => ({});
  export const where = () => ({});
  export const getDocs = async () => ({ docs: [] });
  export const getDoc = async () => ({ exists: () => false });
  export const doc = () => ({});
  export const onSnapshot = () => () => {};
  export const runTransaction = async () => {};
  export const serverTimestamp = () => null;
  export const writeBatch = () => ({});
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
    export const gravarComAuditoria = async () => {};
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
