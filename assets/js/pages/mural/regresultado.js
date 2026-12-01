import { mostrarLoading, esconderLoading, mostrarFeedback } from "./ui-utils.js";
import { 
    collection,
    doc,
    getDocs,
    getDoc,
    query,
    Timestamp,
    where,
    writeBatch
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";
import { db } from "../../firebase.js";
import { anexarEventoAuditoria, gravarComAuditoria, obterAtorAuditoria } from "../../utils/auditoria.js";
import { normalizarAlvoPCR, separarAlvosPCR } from "../../utils/alvosPCR.js";

function escaparHTML(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caractere => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[caractere]);
}

async function salvarResultadoAuditado(tarefaRef, dados) {
    const snapshot = await getDoc(tarefaRef);
    if (!snapshot.exists()) throw new Error("Tarefa não encontrada");
    const tarefa = snapshot.data();
    await gravarComAuditoria({
        operacao: 'atualizar',
        referencia: tarefaRef,
        antes: tarefa,
        dados,
        modulo: 'Resultados dos exames',
        registroId: tarefaRef.id,
        registroNome: tarefa.id,
        acao: 'registrou resultado'
    });
}

async function separarTarefaPCRCombinada(tarefaRef, tarefa) {
    if (!['MOLECULAR', 'PCR'].includes(tarefa.tipo) || !['PCR', 'RT-PCR'].includes(tarefa.subTipo)) return tarefa;
    const alvos = separarAlvosPCR(tarefa.alvo);
    if (!alvos) return tarefa;
    if (tarefa.resultados) {
        throw new Error('Esta tarefa PCR combinada já tem resultados e não pode ser dividida com segurança. Revise o registro antes de continuar.');
    }
    if ((tarefa.status || 'pendente') !== 'pendente') {
        throw new Error('Coloque a tarefa PCR combinada como pendente antes de separá-la em atividades por alvo.');
    }

    const existentes = tarefa.id
        ? (await getDocs(query(collection(db, 'tarefas'), where('id', '==', tarefa.id))))
            .docs.map(snapshot => ({ docId: snapshot.id, ...snapshot.data() }))
            .filter(item => item.docId !== tarefaRef.id && item.tipo === tarefa.tipo && item.subTipo === tarefa.subTipo)
        : [];
    if (existentes.some(item => normalizarAlvoPCR(item.alvo) === normalizarAlvoPCR(alvos[0].nome))) {
        throw new Error('Já existe outra tarefa para o primeiro alvo deste exame. Atualize o Mural e revise as atividades antes de continuar.');
    }

    const lote = writeBatch(db);
    const ator = await obterAtorAuditoria();
    const atualizadoEm = Timestamp.now();
    const tarefaPrincipal = { ...tarefa, alvo: alvos[0].nome, atualizadoEm };
    if (tarefa.exameFicha === 'pcr_outros' || String(tarefa.exameFicha || '').startsWith('pcr_outros__')) {
        tarefaPrincipal.exameFicha = `pcr_outros__${alvos[0].chave}`;
        tarefaPrincipal.exameFichaNome = alvos[0].nome;
    }
    lote.update(tarefaRef, {
        alvo: tarefaPrincipal.alvo,
        atualizadoEm,
        ...(tarefaPrincipal.exameFicha ? {
            exameFicha: tarefaPrincipal.exameFicha,
            exameFichaNome: tarefaPrincipal.exameFichaNome
        } : {})
    });
    await anexarEventoAuditoria(lote, {
        acao: 'separou alvos de tarefa PCR',
        modulo: 'Exames',
        registroId: tarefaRef.id,
        registroNome: tarefa.id,
        antes: tarefa,
        depois: tarefaPrincipal
    }, ator);

    for (const alvo of alvos.slice(1)) {
        if (existentes.some(item => normalizarAlvoPCR(item.alvo) === normalizarAlvoPCR(alvo.nome))) continue;
        const novaTarefa = { ...tarefa, alvo: alvo.nome, atualizadoEm };
        if (tarefa.exameFicha === 'pcr_outros' || String(tarefa.exameFicha || '').startsWith('pcr_outros__')) {
            novaTarefa.exameFicha = `pcr_outros__${alvo.chave}`;
            novaTarefa.exameFichaNome = alvo.nome;
        }
        delete novaTarefa.resultados;
        const referencia = doc(collection(db, 'tarefas'));
        lote.set(referencia, novaTarefa);
        await anexarEventoAuditoria(lote, {
            acao: 'criou tarefa para alvo PCR separado',
            modulo: 'Exames',
            registroId: referencia.id,
            registroNome: tarefa.id,
            antes: {},
            depois: novaTarefa
        }, ator);
    }

    await lote.commit();
    return tarefaPrincipal;
}

// Função para registrar resultado SN
async function registrarResultadoSN(id) {
    try {
        mostrarLoading();

        const tarefaRef = doc(db, "tarefas", id);
        const tarefaSnap = await getDoc(tarefaRef);

        if (!tarefaSnap.exists()) throw new Error("Tarefa não encontrada");

        const tarefa = tarefaSnap.data();

        // Criar o modal de resultados
        const modal = document.createElement("div");
        modal.className = "modal-resultados";

        // Substitua o HTML do modal SN com este layout mais organizado:

        modal.innerHTML = `
            <div class="modal-resultados-content" style="max-width: 500px;">
                <h4 class="text-success mb-2"><i class="bi bi-clipboard-data me-2"></i>Resultados - ${tarefa.tipo}</h4>
                <div class="small mb-3">
                    <span class="me-3"><strong>ID:</strong> ${tarefa.id}</span>
                    <span><strong>Quantidade:</strong> ${tarefa.quantidade}</span>
                </div>
                
                <table class="table table-sm table-bordered">
                    <thead class="table-success">
                        <tr>
                            <th>Categoria</th>
                            <th>Identificação</th>
                        </tr>
                    </thead>
                    <tbody>
                        <!-- Negativos -->
                        <tr>
                            <td class="table-light"><strong>Negativas (<1:4)</strong></td>
                            <td><input type="text" id="negativas" class="form-control form-control-sm" value="${tarefa.resultados?.negativas || ''}"></td>
                        </tr>
                        
                        <!-- Títulos -->
                        <tr class="table-light">
                            <td colspan="2" class="text-center fw-bold">Títulos Positivos</td>
                        </tr>
                        <tr>
                            <td><strong>1:4</strong></td>
                            <td><input type="text" id="titulo4" class="form-control form-control-sm" value="${tarefa.resultados?.titulo4 || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>1:8</strong></td>
                            <td><input type="text" id="titulo8" class="form-control form-control-sm" value="${tarefa.resultados?.titulo8 || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>1:16</strong></td>
                            <td><input type="text" id="titulo16" class="form-control form-control-sm" value="${tarefa.resultados?.titulo16 || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>1:32</strong></td>
                            <td><input type="text" id="titulo32" class="form-control form-control-sm" value="${tarefa.resultados?.titulo32 || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>1:64</strong></td>
                            <td><input type="text" id="titulo64" class="form-control form-control-sm" value="${tarefa.resultados?.titulo64 || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>1:128</strong></td>
                            <td><input type="text" id="titulo128" class="form-control form-control-sm" value="${tarefa.resultados?.titulo128 || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>1:256</strong></td>
                            <td><input type="text" id="titulo256" class="form-control form-control-sm" value="${tarefa.resultados?.titulo256 || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>1:≥512</strong></td>
                            <td><input type="text" id="titulo512" class="form-control form-control-sm" value="${tarefa.resultados?.titulo512 || ''}"></td>
                        </tr>
                        
                        <!-- Outros -->
                        <tr class="table-light">
                            <td colspan="2" class="text-center fw-bold">Outros</td>
                        </tr>
                        <tr>
                            <td><strong>Impróprias</strong></td>
                            <td><input type="text" id="improprias" class="form-control form-control-sm" value="${tarefa.resultados?.improprias || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>Tóxicas</strong></td>
                            <td><input type="text" id="toxicas" class="form-control form-control-sm" value="${tarefa.resultados?.toxicas || ''}"></td>
                        </tr>
                        <tr>
                            <td><strong>Quant. insuf.</strong></td>
                            <td><input type="text" id="insuficiente" class="form-control form-control-sm" value="${tarefa.resultados?.insuficiente || ''}"></td>
                        </tr>
                    </tbody>
                </table>
                
                <div class="d-flex justify-content-end gap-2 mt-3">
                    <button id="cancelar-resultados" class="btn btn-sm btn-danger rounded-pill px-3">
                        <i class="bi bi-x-circle me-1"></i>Cancelar
                    </button>
                    <button id="salvar-resultados" class="btn btn-sm btn-success rounded-pill px-3">
                        <i class="bi bi-save me-1"></i>Salvar
                    </button>
                </div>
                
                <button id="fechar-modal-resultados"
                    class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-2 rounded-circle"
                    style="width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; padding: 0;">
                    <i class="bi bi-x"></i>
                </button>
            </div>
        `;

        document.body.appendChild(modal);

        // Event listeners para o modal
        const fecharModal = () => {
            if (document.body.contains(modal)) {
                document.body.removeChild(modal);
            }
            document.removeEventListener("keydown", handleKeyDown);
        };

        modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
        modal.querySelector("#cancelar-resultados").onclick = fecharModal;

        modal.querySelector("#salvar-resultados").onclick = async () => {
            try {
                mostrarLoading();

                const quantidadeRecebida = Number(tarefa.quantidade || 0);

                const contarAmostras = (valor) =>
                    valor
                        .split(";")
                        .map((item) => item.trim())
                        .filter((item) => item.length > 0).length;

                const camposAmostras = [
                    document.getElementById("negativas").value,
                    document.getElementById("titulo4").value,
                    document.getElementById("titulo8").value,
                    document.getElementById("titulo16").value,
                    document.getElementById("titulo32").value,
                    document.getElementById("titulo64").value,
                    document.getElementById("titulo128").value,
                    document.getElementById("titulo256").value,
                    document.getElementById("titulo512").value,
                    document.getElementById("improprias").value,
                    document.getElementById("toxicas").value,
                    document.getElementById("insuficiente").value
                ];

                const totalAmostrasInformadas = camposAmostras.reduce(
                    (total, campo) => total + contarAmostras(campo),
                    0
                );

                if (totalAmostrasInformadas !== quantidadeRecebida) {
                    mostrarFeedback(
                        `Foram recebidas ${quantidadeRecebida} amostra(s) e você informou ${totalAmostrasInformadas}. Preencha todas as amostras separando-as por ponto e vírgula (;).`,
                        "error"
                    );
                    esconderLoading();
                    return;
                }

                const resultados = {
                    negativas: document.getElementById("negativas").value,
                    titulo4: document.getElementById("titulo4").value,
                    titulo8: document.getElementById("titulo8").value,
                    titulo16: document.getElementById("titulo16").value,
                    titulo32: document.getElementById("titulo32").value,
                    titulo64: document.getElementById("titulo64").value,
                    titulo128: document.getElementById("titulo128").value,
                    titulo256: document.getElementById("titulo256").value,
                    titulo512: document.getElementById("titulo512").value,
                    improprias: document.getElementById("improprias").value,
                    toxicas: document.getElementById("toxicas").value,
                    insuficiente: document.getElementById("insuficiente").value,
                    dataRegistro: Timestamp.now()
                };

                await salvarResultadoAuditado(tarefaRef, {
                    resultados: resultados,
                    status: "resultados-registrados",
                    atualizadoEm: Timestamp.now()
                });

                fecharModal();
                mostrarFeedback("Resultados salvos com sucesso!", "success");
            } catch (error) {
                console.error("Erro ao salvar resultados:", error);
                mostrarFeedback(`Erro: ${error.message}`, "error");
            } finally {
                esconderLoading();
            }
        };

        // Fechar modal ao clicar fora
        modal.onclick = (e) => {
            if (e.target === modal) fecharModal();
        };

        // Fechar com ESC
        const handleKeyDown = (e) => {
            if (e.key === "Escape") fecharModal();
        };
        document.addEventListener("keydown", handleKeyDown);

    } catch (error) {
        console.error("Erro ao registrar resultado:", error);
        mostrarFeedback(`Erro: ${error.message}`, "error");
    } finally {
        esconderLoading();
    }
}

// Função para registrar resultado ELISA
async function registrarResultadoELISA(id) {
    try {
        mostrarLoading();

        const tarefaRef = doc(db, "tarefas", id);
        const tarefaSnap = await getDoc(tarefaRef);

        if (!tarefaSnap.exists()) throw new Error("Tarefa não encontrada");

        const tarefa = tarefaSnap.data();

        // Array de amostras baseado na quantidade
        const amostras = [];
        for (let i = 0; i < tarefa.quantidade; i++) {
            amostras.push({
                id: i + 1,
                identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
                resultado: tarefa.resultados?.amostras?.[i]?.resultado || ""
            });
        }

        // Criar o modal
        const modal = document.createElement("div");
        modal.className = "modal-resultados";

        modal.innerHTML = `
            <div class="modal-resultados-content">
                <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo}${tarefa.subTipo ? ` - ${tarefa.subTipo}` : ''}</h3>
                <div class="alert alert-light border-start border-success border-4">
                    <div class="row">
                        <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                        <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                    </div>
                </div>
                
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover">
                        <thead class="table-success">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <select class="form-select select-resultado" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.resultado === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.resultado === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
                
                <div class="mt-4 d-flex justify-content-end gap-3">
                    <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                        <i class="bi bi-x-circle me-1"></i>Cancelar
                    </button>
                    <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                        <i class="bi bi-save me-1"></i>Salvar Resultados
                    </button>
                </div>
                
                <button id="fechar-modal-resultados"
                    class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                    style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                    <i class="bi bi-x-lg"></i>
                </button>
            </div>
        `;

        document.body.appendChild(modal);

        // Fechar modal
        const fecharModal = () => {
            if (document.body.contains(modal)) {
                document.body.removeChild(modal);
            }
            document.removeEventListener("keydown", handleKeyDown);
        };

        modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
        modal.querySelector("#cancelar-resultados").onclick = fecharModal;

        modal.querySelector("#salvar-resultados").onclick = async () => {
            try {
                mostrarLoading();
                const amostrasAtualizadas = [];
                const identificacoes = modal.querySelectorAll(".input-identificacao");
                const resultados = modal.querySelectorAll(".select-resultado");

                for (let i = 0; i < tarefa.quantidade; i++) {
                    amostrasAtualizadas.push({
                        id: i + 1,
                        identificacao: identificacoes[i].value.trim(),
                        resultado: resultados[i].value
                    });
                }

                await salvarResultadoAuditado(tarefaRef, {
                    resultados: {
                        amostras: amostrasAtualizadas,
                        dataRegistro: Timestamp.now()
                    },
                    status: "resultados-registrados",
                    atualizadoEm: Timestamp.now()
                });

                fecharModal();
                mostrarFeedback("Resultados salvos com sucesso!", "success");
            } catch (error) {
                console.error("Erro ao salvar resultados:", error);
                mostrarFeedback(`Erro: ${error.message}`, "error");
            } finally {
                esconderLoading();
            }
        };

        // Fechar modal ao clicar fora
        modal.onclick = (e) => {
            if (e.target === modal) fecharModal();
        };

        // Fechar com ESC
        const handleKeyDown = (e) => {
            if (e.key === "Escape") fecharModal();
        };
        document.addEventListener("keydown", handleKeyDown);

    } catch (error) {
        mostrarFeedback(`Erro: ${error.message}`, "error");
    } finally {
        esconderLoading();
    }
}

// Função para registrar resultado Molecular
async function registrarResultadoMolecular(id) {
    try {
        mostrarLoading();

        const tarefaRef = doc(db, "tarefas", id);
        const tarefaSnap = await getDoc(tarefaRef);

        if (!tarefaSnap.exists()) throw new Error("Tarefa não encontrada");

        let tarefa = tarefaSnap.data();
        const alvosCombinados = ['MOLECULAR', 'PCR'].includes(tarefa.tipo) && ['PCR', 'RT-PCR'].includes(tarefa.subTipo)
            ? separarAlvosPCR(tarefa.alvo)
            : null;
        if (alvosCombinados?.length && tarefa.resultados) {
            return registrarResultadoPCRDuplo(tarefa, tarefaRef, alvosCombinados);
        }
        const alvoOriginal = tarefa.alvo;
        tarefa = await separarTarefaPCRCombinada(tarefaRef, tarefa);
        if (tarefa.alvo !== alvoOriginal && typeof window.carregarTarefas === 'function') {
            await window.carregarTarefas();
        }

        // Verificar o tipo específico de Molecular e chamar a função apropriada
        switch(tarefa.subTipo) {
            case "PCR":
            case "RT-PCR":
                return registrarResultadoMolecularSimples(tarefa, tarefaRef);
            case "Duplex Rota e Corona Bovino":
                return registrarResultadoDuplexRotaCoronaBovino(tarefa, tarefaRef);
            case "Duplex Rota e Corona Equino":
                return registrarResultadoDuplexRotaCoronaEquino(tarefa, tarefaRef);
            case "Multiplex Crostas Bovina":
                return registrarResultadoMultiplexCrostasBovina(tarefa, tarefaRef);
            case "Multiplex Diarreia Neonatal Bovina":
                return registrarResultadoMultiplexDiarreiaBovinaNeonatal(tarefa, tarefaRef);
            case "Multiplex Doença Respiratória Bovina":
                return registrarResultadoMultiplexDoencaRespiratoriaBovina(tarefa, tarefaRef);
            case "Multiplex Encefalites Equina":
                return registrarResultadoMultiplexEncefalitesEquina(tarefa, tarefaRef);
            default:
                return registrarResultadoMolecularSimples(tarefa, tarefaRef);
        }

    } catch (error) {
        console.error("Erro ao registrar resultado PCR:", error);
        mostrarFeedback(`Erro: ${error.message}`, "error");
    } finally {
        esconderLoading();
    }
}

async function registrarResultadoPCRDuplo(tarefa, tarefaRef, alvos) {
    const amostras = Array.from({ length: Number(tarefa.quantidade) || 0 }, (_, indice) => {
        const salva = tarefa.resultados?.amostras?.[indice] || {};
        return {
            id: indice + 1,
            identificacao: salva.identificacao || '',
            resultados: Object.fromEntries(alvos.map(alvo => [alvo.chave, salva[alvo.chave] || ''])),
            detalhes: Object.fromEntries(alvos.map(alvo => [alvo.chave, salva[`${alvo.chave}Detalhe`] || '']))
        };
    });
    const modal = document.createElement('div');
    modal.className = 'modal-resultados';
    modal.innerHTML = `
        <div class="modal-resultados-content">
            <h3 class="text-primary mb-3"><i class="bi bi-clipboard-data me-2"></i>Resultados PCR - ${escaparHTML(alvos.map(alvo => alvo.nome).join(' / '))}</h3>
            <div class="alert alert-light border-start border-primary border-4">
                <strong>ID:</strong> ${escaparHTML(tarefa.id)} &nbsp; <strong>Quantidade:</strong> ${escaparHTML(tarefa.quantidade)}
            </div>
            <div class="table-responsive">
                <table class="tabela-resultados table table-hover">
                    <thead class="table-primary"><tr>
                        <th>Identificação da amostra</th>
                        ${alvos.map(alvo => `<th>${escaparHTML(alvo.nome)} · resultado</th><th>${escaparHTML(alvo.nome)} · observação</th>`).join('')}
                    </tr></thead>
                    <tbody>${amostras.map((amostra, indice) => `<tr>
                        <td><input type="text" class="form-control input-identificacao" data-index="${indice}"
                            value="${escaparHTML(amostra.identificacao)}" placeholder="Identificação #${indice + 1}"></td>
                        ${alvos.map(alvo => `<td><select class="form-select select-alvo" data-alvo="${alvo.chave}" data-index="${indice}">
                            <option value="">Selecione...</option>
                            <option value="positivo" ${amostra.resultados[alvo.chave] === 'positivo' ? 'selected' : ''}>Positivo</option>
                            <option value="negativo" ${amostra.resultados[alvo.chave] === 'negativo' ? 'selected' : ''}>Negativo</option>
                        </select></td><td><input type="text" class="form-control detalhe-alvo" data-alvo="${alvo.chave}" data-index="${indice}"
                            value="${escaparHTML(amostra.detalhes[alvo.chave])}" placeholder="Resultado / observação"></td>`).join('')}
                    </tr>`).join('')}</tbody>
                </table>
            </div>
            <div class="mt-4 d-flex justify-content-end gap-3">
                <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4"><i class="bi bi-x-circle me-1"></i>Cancelar</button>
                <button id="salvar-resultados" class="btn btn-primary rounded-pill px-4"><i class="bi bi-save me-1"></i>Salvar Resultados</button>
            </div>
            <button id="fechar-modal-resultados" class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                style="width:32px;height:32px;display:flex;align-items:center;justify-content:center" aria-label="Fechar">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>`;
    document.body.appendChild(modal);

    const fecharModal = () => {
        modal.remove();
        document.removeEventListener('keydown', handleKeyDown);
    };
    const handleKeyDown = evento => { if (evento.key === 'Escape') fecharModal(); };
    modal.querySelector('#fechar-modal-resultados').onclick = fecharModal;
    modal.querySelector('#cancelar-resultados').onclick = fecharModal;
    modal.onclick = evento => { if (evento.target === modal) fecharModal(); };
    document.addEventListener('keydown', handleKeyDown);

    modal.querySelector('#salvar-resultados').onclick = async () => {
        try {
            mostrarLoading();
            const amostrasAtualizadas = amostras.map((amostra, indice) => {
                const nova = {
                    id: amostra.id,
                    identificacao: modal.querySelector(`.input-identificacao[data-index="${indice}"]`).value.trim()
                };
                alvos.forEach(alvo => {
                    nova[alvo.chave] = modal.querySelector(`.select-alvo[data-alvo="${alvo.chave}"][data-index="${indice}"]`).value;
                    nova[`${alvo.chave}Detalhe`] = modal.querySelector(`.detalhe-alvo[data-alvo="${alvo.chave}"][data-index="${indice}"]`).value.trim();
                });
                return nova;
            });
            if (amostrasAtualizadas.some(amostra => alvos.some(alvo => !amostra[alvo.chave]))) {
                throw new Error('Selecione o resultado de cada PCR para todas as amostras.');
            }
            await salvarResultadoAuditado(tarefaRef, {
                resultados: { amostras: amostrasAtualizadas, dataRegistro: Timestamp.now() },
                status: 'resultados-registrados',
                atualizadoEm: Timestamp.now()
            });
            fecharModal();
            mostrarFeedback('Resultados salvos com sucesso!', 'success');
        } catch (error) {
            console.error('Erro ao salvar resultados PCR:', error);
            mostrarFeedback(`Erro: ${error.message}`, 'error');
        } finally {
            esconderLoading();
        }
    };
}

// Função para PCR simples (sem seleção de DNA/RNA)
async function registrarResultadoMolecularSimples(tarefa, tarefaRef) {
    const existentes = Array.isArray(tarefa.resultados?.amostras) ? tarefa.resultados.amostras : [];
    const quantidadeInicial = Math.max(Number(tarefa.quantidade) || 1, existentes.length, 1);
    const amostras = Array.from({ length: quantidadeInicial }, (_, index) => {
        const anterior = existentes[index] || {};
        return {
            id: index + 1,
            tipoAgente: anterior.tipoAgente || anterior.agente || tarefa.alvo || '',
            identificacao: anterior.identificacao || '',
            resultado: String(anterior.resultado || '').toLowerCase()
        };
    });
    const modal = document.createElement("div");
    modal.className = "modal-resultados";
    const linhaAmostra = (amostra, index) => `
        <tr data-amostra-row>
            <td><input type="text" class="form-control input-agente" value="${escaparHTML(amostra.tipoAgente)}" placeholder="Ex.: BoHV-1"></td>
            <td><input type="text" class="form-control input-identificacao" value="${escaparHTML(amostra.identificacao)}" placeholder="Identificação #${index + 1}"></td>
            <td>
                <select class="form-select select-resultado">
                    <option value="">Selecione...</option>
                    <option value="positivo" ${amostra.resultado === "positivo" ? "selected" : ""}>Positivo</option>
                    <option value="negativo" ${amostra.resultado === "negativo" ? "selected" : ""}>Negativo</option>
                </select>
            </td>
            <td><button type="button" class="btn btn-outline-danger btn-sm" data-remover-amostra aria-label="Remover amostra"><i class="bi bi-trash"></i></button></td>
        </tr>`;

    modal.innerHTML = `
        <div class="modal-resultados-content">
            <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${escaparHTML(tarefa.tipo)}${tarefa.subTipo ? ` - ${escaparHTML(tarefa.subTipo)}` : ''}</h3>
            <div class="alert alert-light border-start border-success border-4">
                <div class="row">
                    <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${escaparHTML(tarefa.id)}</div>
                    <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Amostras:</strong> <span data-quantidade-amostras>${quantidadeInicial}</span></div>
                </div>
            </div>

            <div class="table-responsive">
                <table class="tabela-resultados table table-hover">
                    <thead class="table-success">
                        <tr>
                            <th>Tipo de agente</th>
                            <th>Identificação da amostra</th>
                            <th>Resultado</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody data-amostras>${amostras.map(linhaAmostra).join("")}</tbody>
                </table>
            </div>

            <div class="d-flex justify-content-between align-items-center gap-2">
                <button type="button" class="btn btn-outline-primary rounded-pill px-3" data-adicionar-amostra>
                    <i class="bi bi-plus-lg me-1"></i>Adicionar amostra
                </button>
                <span class="text-danger small" data-erro-amostra role="alert" hidden></span>
            </div>

            <div class="mt-4 d-flex justify-content-end gap-3">
                <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                    <i class="bi bi-x-circle me-1"></i>Cancelar
                </button>
                <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                    <i class="bi bi-save me-1"></i>Salvar Resultados
                </button>
            </div>
            
            <button id="fechar-modal-resultados"
                class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>
    `;

    if (tarefa.alvo && (tarefa.subTipo === "PCR" || tarefa.subTipo === "RT-PCR")) {
        modal.querySelector("h3").append(document.createTextNode(` - ${tarefa.alvo}`));
    }

    document.body.appendChild(modal);

    // Fechar modal
    const fecharModal = () => {
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
        }
        document.removeEventListener("keydown", handleKeyDown);
    };

    modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
    modal.querySelector("#cancelar-resultados").onclick = fecharModal;

    const corpoAmostras = modal.querySelector("[data-amostras]");
    const erroAmostra = modal.querySelector("[data-erro-amostra]");
    const atualizarQuantidade = () => {
        modal.querySelector("[data-quantidade-amostras]").textContent =
            String(corpoAmostras.querySelectorAll("[data-amostra-row]").length);
    };
    modal.querySelector("[data-adicionar-amostra]").addEventListener("click", () => {
        const index = corpoAmostras.querySelectorAll("[data-amostra-row]").length;
        if (index >= 999) {
            erroAmostra.textContent = "O limite é de 999 amostras por tarefa.";
            erroAmostra.hidden = false;
            return;
        }
        corpoAmostras.insertAdjacentHTML("beforeend", linhaAmostra({
            id: index + 1,
            tipoAgente: tarefa.alvo || '',
            identificacao: '',
            resultado: ''
        }, index));
        atualizarQuantidade();
        corpoAmostras.lastElementChild.querySelector(".input-identificacao")?.focus();
    });
    corpoAmostras.addEventListener("click", event => {
        const remover = event.target.closest("[data-remover-amostra]");
        if (!remover) return;
        if (corpoAmostras.querySelectorAll("[data-amostra-row]").length === 1) {
            erroAmostra.textContent = "Mantenha pelo menos uma amostra.";
            erroAmostra.hidden = false;
            return;
        }
        remover.closest("[data-amostra-row]").remove();
        atualizarQuantidade();
    });
    corpoAmostras.addEventListener("input", () => { erroAmostra.hidden = true; });
    corpoAmostras.addEventListener("change", () => { erroAmostra.hidden = true; });

    modal.querySelector("#salvar-resultados").onclick = async () => {
        const amostrasAtualizadas = [...corpoAmostras.querySelectorAll("[data-amostra-row]")].map((linha, index) => ({
            id: index + 1,
            tipoAgente: linha.querySelector(".input-agente").value.trim(),
            identificacao: linha.querySelector(".input-identificacao").value.trim(),
            resultado: linha.querySelector(".select-resultado").value
        }));
        const incompleta = amostrasAtualizadas.findIndex(amostra =>
            !amostra.tipoAgente || !amostra.identificacao || !["positivo", "negativo"].includes(amostra.resultado));
        if (incompleta !== -1) {
            erroAmostra.textContent = "Preencha tipo de agente, identificação e resultado para cada amostra.";
            erroAmostra.hidden = false;
            const linha = corpoAmostras.querySelectorAll("[data-amostra-row]")[incompleta];
            const campo = !amostrasAtualizadas[incompleta].tipoAgente
                ? ".input-agente"
                : !amostrasAtualizadas[incompleta].identificacao
                    ? ".input-identificacao"
                    : ".select-resultado";
            linha.querySelector(campo).focus();
            return;
        }

        try {
            mostrarLoading();
            await salvarResultadoAuditado(tarefaRef, {
                quantidade: amostrasAtualizadas.length,
                resultados: {
                    amostras: amostrasAtualizadas,
                    dataRegistro: Timestamp.now()
                },
                status: "resultados-registrados",
                atualizadoEm: Timestamp.now()
            });

            fecharModal();
            mostrarFeedback("Resultados salvos com sucesso!", "success");
        } catch (error) {
            console.error("Erro ao salvar resultados:", error);
            mostrarFeedback(`Erro: ${error.message}`, "error");
        } finally {
            esconderLoading();
        }
    };

    // Fechar modal ao clicar fora
    modal.onclick = (e) => {
        if (e.target === modal) fecharModal();
    };

    // Fechar com ESC
    const handleKeyDown = (e) => {
        if (e.key === "Escape") fecharModal();
    };
    document.addEventListener("keydown", handleKeyDown);
}

// Função para Duplex Rota e Corona Bovino
async function registrarResultadoDuplexRotaCoronaBovino(tarefa, tarefaRef) {
    // Array de amostras baseado na quantidade
    const amostras = [];
    for (let i = 0; i < tarefa.quantidade; i++) {
        amostras.push({
            id: i + 1,
            identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
            coronavirusBovino: tarefa.resultados?.amostras?.[i]?.coronavirusBovino || "",
            rotavirusBovino: tarefa.resultados?.amostras?.[i]?.rotavirusBovino || ""
        });
    }

    // Criar o modal
    const modal = document.createElement("div");
    modal.className = "modal-resultados";

    modal.innerHTML = `
        <div class="modal-resultados-content">
            <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo} - ${tarefa.subTipo}</h3>
            <div class="alert alert-light border-start border-success border-4">
                <div class="row">
                    <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                    <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                </div>
            </div>
            
            <!-- Tabela para Coronavírus Bovino (BCoV) -->
            <div class="mb-4">
                <h5 class="text-primary mb-3"><i class="bi bi-virus me-2"></i>Coronavírus Bovino (BCoV)</h5>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover">
                        <thead class="table-primary">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado - BCoV</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <select class="form-select select-coronavirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.coronavirusBovino === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.coronavirusBovino === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Rotavírus Bovino (BRoV) -->
            <div class="mb-4">
                <h5 class="text-info mb-3"><i class="bi bi-virus2 me-2"></i>Rotavírus Bovino (BRoV)</h5>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover">
                        <thead class="table-info">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado - BRoV</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select select-rotavirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.rotavirusBovino === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.rotavirusBovino === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <div class="mt-4 d-flex justify-content-end gap-3">
                <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                    <i class="bi bi-x-circle me-1"></i>Cancelar
                </button>
                <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                    <i class="bi bi-save me-1"></i>Salvar Resultados
                </button>
            </div>
            
            <button id="fechar-modal-resultados"
                class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>
    `;

    document.body.appendChild(modal);

    // Fechar modal
    const fecharModal = () => {
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
        }
        document.removeEventListener("keydown", handleKeyDown);
    };

    modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
    modal.querySelector("#cancelar-resultados").onclick = fecharModal;

    // Sincronizar identificação entre as tabelas
    const inputsIdentificacao = modal.querySelectorAll(".input-identificacao");
    inputsIdentificacao.forEach((input, index) => {
        input.addEventListener('input', function() {
            const identificacao = this.value;
            // Atualizar o texto na segunda tabela
            const span = modal.querySelectorAll('.form-control-plaintext')[index];
            if (span) {
                span.textContent = identificacao || `Amostra #${index + 1}`;
            }
        });
    });

    modal.querySelector("#salvar-resultados").onclick = async () => {
        try {
            mostrarLoading();
            const amostrasAtualizadas = [];
            const identificacoes = modal.querySelectorAll(".input-identificacao");
            const resultadosCorona = modal.querySelectorAll(".select-coronavirus");
            const resultadosRota = modal.querySelectorAll(".select-rotavirus");

            for (let i = 0; i < tarefa.quantidade; i++) {
                amostrasAtualizadas.push({
                    id: i + 1,
                    identificacao: identificacoes[i].value.trim(),
                    coronavirusBovino: resultadosCorona[i].value,
                    rotavirusBovino: resultadosRota[i].value
                });
            }

            await salvarResultadoAuditado(tarefaRef, {
                resultados: {
                    amostras: amostrasAtualizadas,
                    dataRegistro: Timestamp.now()
                },
                status: "resultados-registrados",
                atualizadoEm: Timestamp.now()
            });

            fecharModal();
            mostrarFeedback("Resultados salvos com sucesso!", "success");
        } catch (error) {
            console.error("Erro ao salvar resultados:", error);
            mostrarFeedback(`Erro: ${error.message}`, "error");
        } finally {
            esconderLoading();
        }
    };

    // Fechar modal ao clicar fora
    modal.onclick = (e) => {
        if (e.target === modal) fecharModal();
    };

    // Fechar com ESC
    const handleKeyDown = (e) => {
        if (e.key === "Escape") fecharModal();
    };
    document.addEventListener("keydown", handleKeyDown);
}

// Função para Duplex Rota e Corona Equino  
async function registrarResultadoDuplexRotaCoronaEquino(tarefa, tarefaRef) {
    // Array de amostras baseado na quantidade
    const amostras = [];
    for (let i = 0; i < tarefa.quantidade; i++) {
        amostras.push({
            id: i + 1,
            identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
            coronavirusEquino: tarefa.resultados?.amostras?.[i]?.coronavirusEquino || "",
            rotavirusEquino: tarefa.resultados?.amostras?.[i]?.rotavirusEquino || ""
        });
    }

    // Criar o modal
    const modal = document.createElement("div");
    modal.className = "modal-resultados";

    modal.innerHTML = `
        <div class="modal-resultados-content">
            <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo} - ${tarefa.subTipo}</h3>
            <div class="alert alert-light border-start border-success border-4">
                <div class="row">
                    <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                    <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                </div>
            </div>
            
            <!-- Tabela para Coronavírus Equino -->
            <div class="mb-4">
                <h5 class="text-primary mb-3"><i class="bi bi-virus me-2"></i>Coronavírus Equino</h5>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover">
                        <thead class="table-primary">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado - Coronavírus Equino</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <select class="form-select select-coronavirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.coronavirusEquino === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.coronavirusEquino === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Rotavírus Equino -->
            <div class="mb-4">
                <h5 class="text-info mb-3"><i class="bi bi-virus2 me-2"></i>Rotavírus Equino</h5>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover">
                        <thead class="table-info">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado - Rotavírus Equino</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select select-rotavirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.rotavirusEquino === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.rotavirusEquino === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <div class="mt-4 d-flex justify-content-end gap-3">
                <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                    <i class="bi bi-x-circle me-1"></i>Cancelar
                </button>
                <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                    <i class="bi bi-save me-1"></i>Salvar Resultados
                </button>
            </div>
            
            <button id="fechar-modal-resultados"
                class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>
    `;

    document.body.appendChild(modal);

    // Fechar modal
    const fecharModal = () => {
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
        }
        document.removeEventListener("keydown", handleKeyDown);
    };

    modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
    modal.querySelector("#cancelar-resultados").onclick = fecharModal;

    // Sincronizar identificação entre as tabelas
    const inputsIdentificacao = modal.querySelectorAll(".input-identificacao");
    inputsIdentificacao.forEach((input, index) => {
        input.addEventListener('input', function() {
            const identificacao = this.value;
            // Atualizar o texto na segunda tabela
            const span = modal.querySelectorAll('.form-control-plaintext')[index];
            if (span) {
                span.textContent = identificacao || `Amostra #${index + 1}`;
            }
        });
    });

    modal.querySelector("#salvar-resultados").onclick = async () => {
        try {
            mostrarLoading();
            const amostrasAtualizadas = [];
            const identificacoes = modal.querySelectorAll(".input-identificacao");
            const resultadosCorona = modal.querySelectorAll(".select-coronavirus");
            const resultadosRota = modal.querySelectorAll(".select-rotavirus");

            for (let i = 0; i < tarefa.quantidade; i++) {
                amostrasAtualizadas.push({
                    id: i + 1,
                    identificacao: identificacoes[i].value.trim(),
                    coronavirusEquino: resultadosCorona[i].value,
                    rotavirusEquino: resultadosRota[i].value
                });
            }

            await salvarResultadoAuditado(tarefaRef, {
                resultados: {
                    amostras: amostrasAtualizadas,
                    dataRegistro: Timestamp.now()
                },
                status: "resultados-registrados",
                atualizadoEm: Timestamp.now()
            });

            fecharModal();
            mostrarFeedback("Resultados salvos com sucesso!", "success");
        } catch (error) {
            console.error("Erro ao salvar resultados:", error);
            mostrarFeedback(`Erro: ${error.message}`, "error");
        } finally {
            esconderLoading();
        }
    };

    // Fechar modal ao clicar fora
    modal.onclick = (e) => {
        if (e.target === modal) fecharModal();
    };

    // Fechar com ESC
    const handleKeyDown = (e) => {
        if (e.key === "Escape") fecharModal();
    };
    document.addEventListener("keydown", handleKeyDown);
}

// Função para Multiplex Crostas Bovina
async function registrarResultadoMultiplexCrostasBovina(tarefa, tarefaRef) {
    // Array de amostras baseado na quantidade
    const amostras = [];
    for (let i = 0; i < tarefa.quantidade; i++) {
        amostras.push({
            id: i + 1,
            identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
            vaccinia: tarefa.resultados?.amostras?.[i]?.vaccinia || "negativo", // Padrão negativo
            pseudocowpox: tarefa.resultados?.amostras?.[i]?.pseudocowpox || "negativo", // Padrão negativo
            estomatitePapular: tarefa.resultados?.amostras?.[i]?.estomatitePapular || "negativo", // Padrão negativo
            herpesvirus: tarefa.resultados?.amostras?.[i]?.herpesvirus || "negativo" // Padrão negativo
        });
    }

    // Criar o modal
    const modal = document.createElement("div");
    modal.className = "modal-resultados";

    modal.innerHTML = `
        <div class="modal-resultados-content" style="max-width: 90%; max-height: 85vh; overflow-y: auto;">
            <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo} - ${tarefa.subTipo}</h3>
            <div class="alert alert-light border-start border-success border-4">
                <div class="row">
                    <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                    <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                </div>
            </div>
            
            <!-- Tabela para Vaccínia -->
            <div class="mb-4">
                <h5 class="text-primary mb-3"><i class="bi bi-virus me-2"></i>Vaccínia</h5>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-primary">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado - Vaccínia</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control form-control-sm input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-vaccinia" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.vaccinia === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.vaccinia === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Pseudocowpox -->
            <div class="mb-4">
                <h5 class="text-info mb-3"><i class="bi bi-virus2 me-2"></i>Pseudocowpox</h5>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-info">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado - Pseudocowpox</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext text-sm">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-pseudocowpox" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.pseudocowpox === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.pseudocowpox === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Estomatite Papular Bovina -->
            <div class="mb-4">
                <h5 class="text-warning mb-3"><i class="bi bi-virus me-2"></i>Estomatite Papular Bovina</h5>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-warning">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado - Estomatite Papular</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext text-sm">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-estomatite" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.estomatitePapular === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.estomatitePapular === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Herpesvírus Bovino tipo 2 -->
            <div class="mb-4">
                <h5 class="text-danger mb-3"><i class="bi bi-virus2 me-2"></i>Herpesvírus Bovino tipo 2</h5>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-danger">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado - BoHV-2</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext text-sm">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-herpesvirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.herpesvirus === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.herpesvirus === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <div class="mt-4 d-flex justify-content-end gap-3">
                <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                    <i class="bi bi-x-circle me-1"></i>Cancelar
                </button>
                <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                    <i class="bi bi-save me-1"></i>Salvar Resultados
                </button>
            </div>
            
            <button id="fechar-modal-resultados"
                class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>
    `;

    document.body.appendChild(modal);

    // Fechar modal
    const fecharModal = () => {
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
        }
        document.removeEventListener("keydown", handleKeyDown);
    };

    modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
    modal.querySelector("#cancelar-resultados").onclick = fecharModal;

    // Sincronizar identificação entre as tabelas
    const inputsIdentificacao = modal.querySelectorAll(".input-identificacao");
    inputsIdentificacao.forEach((input, index) => {
        input.addEventListener('input', function() {
            const identificacao = this.value;
            // Atualizar o texto nas outras tabelas (Multiplex Crostas tem 4 tabelas: Vaccínia, Pseudocowpox, Estomatite, Herpesvírus)
            const spans = modal.querySelectorAll('.form-control-plaintext');
            // Para 4 tabelas: spans estão agrupados por 3 (segunda, terceira e quarta tabela de cada amostra)
            const spansParaEstaAmostra = [
                index + tarefa.quantidade * 0, // Pseudocowpox (segunda tabela)  
                index + tarefa.quantidade * 1, // Estomatite (terceira tabela)
                index + tarefa.quantidade * 2  // Herpesvírus (quarta tabela)
            ];
            
            spansParaEstaAmostra.forEach(spanIndex => {
                if (spans[spanIndex]) {
                    spans[spanIndex].textContent = identificacao || `Amostra #${index + 1}`;
                }
            });
        });
    });

    modal.querySelector("#salvar-resultados").onclick = async () => {
        try {
            mostrarLoading();
            const amostrasAtualizadas = [];
            const identificacoes = modal.querySelectorAll(".input-identificacao");
            const resultadosVaccinia = modal.querySelectorAll(".select-vaccinia");
            const resultadosPseudocowpox = modal.querySelectorAll(".select-pseudocowpox");
            const resultadosEstomatite = modal.querySelectorAll(".select-estomatite");
            const resultadosHerpesvirus = modal.querySelectorAll(".select-herpesvirus");

            for (let i = 0; i < tarefa.quantidade; i++) {
                amostrasAtualizadas.push({
                    id: i + 1,
                    identificacao: identificacoes[i].value.trim(),
                    vaccinia: resultadosVaccinia[i].value,
                    pseudocowpox: resultadosPseudocowpox[i].value,
                    estomatitePapular: resultadosEstomatite[i].value,
                    herpesvirus: resultadosHerpesvirus[i].value
                });
            }

            await salvarResultadoAuditado(tarefaRef, {
                resultados: {
                    amostras: amostrasAtualizadas,
                    dataRegistro: Timestamp.now()
                },
                status: "resultados-registrados",
                atualizadoEm: Timestamp.now()
            });

            fecharModal();
            mostrarFeedback("Resultados salvos com sucesso!", "success");
        } catch (error) {
            console.error("Erro ao salvar resultados:", error);
            mostrarFeedback(`Erro: ${error.message}`, "error");
        } finally {
            esconderLoading();
        }
    };

    // Fechar modal ao clicar fora
    modal.onclick = (e) => {
        if (e.target === modal) fecharModal();
    };

    // Fechar com ESC
    const handleKeyDown = (e) => {
        if (e.key === "Escape") fecharModal();
    };
    document.addEventListener("keydown", handleKeyDown);
}

// Função para Multiplex Diarreia Neonatal Bovina
async function registrarResultadoMultiplexDiarreiaBovinaNeonatal(tarefa, tarefaRef) {
    // Array de amostras baseado na quantidade
    const amostras = [];
    for (let i = 0; i < tarefa.quantidade; i++) {
        amostras.push({
            id: i + 1,
            identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
            ecoli: tarefa.resultados?.amostras?.[i]?.ecoli || "negativo", // Padrão negativo
            salmonella: tarefa.resultados?.amostras?.[i]?.salmonella || "negativo", // Padrão negativo
            coronavirusBovino: tarefa.resultados?.amostras?.[i]?.coronavirusBovino || "negativo", // Padrão negativo
            rotavirusBovino: tarefa.resultados?.amostras?.[i]?.rotavirusBovino || "negativo", // Padrão negativo
            cryptosporidium: tarefa.resultados?.amostras?.[i]?.cryptosporidium || "negativo" // Padrão negativo
        });
    }

    // Criar o modal
    const modal = document.createElement("div");
    modal.className = "modal-resultados";

    modal.innerHTML = `
        <div class="modal-resultados-content" style="max-width: 95%; max-height: 90vh; overflow-y: auto;">
            <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo} - ${tarefa.subTipo}</h3>
            <div class="alert alert-light border-start border-success border-4">
                <div class="row">
                    <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                    <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                </div>
            </div>
            
            <!-- Tabela para E. coli -->
            <div class="mb-3">
                <h6 class="text-primary mb-2"><i class="bi bi-virus me-2"></i>E. coli</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-primary">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - E. coli</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control form-control-sm input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-ecoli" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.ecoli === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.ecoli === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Salmonella -->
            <div class="mb-3">
                <h6 class="text-info mb-2"><i class="bi bi-virus2 me-2"></i>Salmonella</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-info">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - Salmonella</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-salmonella" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.salmonella === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.salmonella === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Coronavírus Bovino -->
            <div class="mb-3">
                <h6 class="text-warning mb-2"><i class="bi bi-virus me-2"></i>Coronavírus Bovino</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-warning">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - BCoV</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-coronavirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.coronavirusBovino === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.coronavirusBovino === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Rotavírus Bovino -->
            <div class="mb-3">
                <h6 class="text-danger mb-2"><i class="bi bi-virus2 me-2"></i>Rotavírus Bovino</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-danger">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - BRoV</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-rotavirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.rotavirusBovino === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.rotavirusBovino === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Cryptosporidium parvum -->
            <div class="mb-4">
                <h6 class="text-secondary mb-2"><i class="bi bi-virus me-2"></i>Cryptosporidium parvum</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-secondary">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - C. parvum</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-cryptosporidium" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.cryptosporidium === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.cryptosporidium === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <div class="mt-4 d-flex justify-content-end gap-3">
                <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                    <i class="bi bi-x-circle me-1"></i>Cancelar
                </button>
                <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                    <i class="bi bi-save me-1"></i>Salvar Resultados
                </button>
            </div>
            
            <button id="fechar-modal-resultados"
                class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>
    `;

    document.body.appendChild(modal);

    // Fechar modal
    const fecharModal = () => {
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
        }
        document.removeEventListener("keydown", handleKeyDown);
    };

    modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
    modal.querySelector("#cancelar-resultados").onclick = fecharModal;

    // Sincronizar identificação entre as tabelas
    const inputsIdentificacao = modal.querySelectorAll(".input-identificacao");
    inputsIdentificacao.forEach((input, index) => {
        input.addEventListener('input', function() {
            const identificacao = this.value;
            // Atualizar o texto nas outras tabelas (Multiplex Diarreia tem 5 tabelas: E.coli, Salmonella, Coronavírus, Rotavírus, Cryptosporidium)
            const spans = modal.querySelectorAll('.form-control-plaintext');
            // Para 5 tabelas: spans estão agrupados por 4 (segunda, terceira, quarta e quinta tabela de cada amostra)
            const spansParaEstaAmostra = [
                index + tarefa.quantidade * 0, // Salmonella (segunda tabela)  
                index + tarefa.quantidade * 1, // Coronavírus (terceira tabela)
                index + tarefa.quantidade * 2, // Rotavírus (quarta tabela)
                index + tarefa.quantidade * 3  // Cryptosporidium (quinta tabela)
            ];
            
            spansParaEstaAmostra.forEach(spanIndex => {
                if (spans[spanIndex]) {
                    spans[spanIndex].textContent = identificacao || `Amostra #${index + 1}`;
                }
            });
        });
    });

    modal.querySelector("#salvar-resultados").onclick = async () => {
        try {
            mostrarLoading();
            const amostrasAtualizadas = [];
            const identificacoes = modal.querySelectorAll(".input-identificacao");
            const resultadosEcoli = modal.querySelectorAll(".select-ecoli");
            const resultadosSalmonella = modal.querySelectorAll(".select-salmonella");
            const resultadosCorona = modal.querySelectorAll(".select-coronavirus");
            const resultadosRota = modal.querySelectorAll(".select-rotavirus");
            const resultadosCrypto = modal.querySelectorAll(".select-cryptosporidium");

            for (let i = 0; i < tarefa.quantidade; i++) {
                amostrasAtualizadas.push({
                    id: i + 1,
                    identificacao: identificacoes[i].value.trim(),
                    ecoli: resultadosEcoli[i].value,
                    salmonella: resultadosSalmonella[i].value,
                    coronavirusBovino: resultadosCorona[i].value,
                    rotavirusBovino: resultadosRota[i].value,
                    cryptosporidium: resultadosCrypto[i].value
                });
            }

            await salvarResultadoAuditado(tarefaRef, {
                resultados: {
                    amostras: amostrasAtualizadas,
                    dataRegistro: Timestamp.now()
                },
                status: "resultados-registrados",
                atualizadoEm: Timestamp.now()
            });

            fecharModal();
            mostrarFeedback("Resultados salvos com sucesso!", "success");
        } catch (error) {
            console.error("Erro ao salvar resultados:", error);
            mostrarFeedback(`Erro: ${error.message}`, "error");
        } finally {
            esconderLoading();
        }
    };

    // Fechar modal ao clicar fora
    modal.onclick = (e) => {
        if (e.target === modal) fecharModal();
    };

    // Fechar com ESC
    const handleKeyDown = (e) => {
        if (e.key === "Escape") fecharModal();
    };
    document.addEventListener("keydown", handleKeyDown);
}

// Função para Multiplex Doença Respiratória Bovina
async function registrarResultadoMultiplexDoencaRespiratoriaBovina(tarefa, tarefaRef) {
    // Array de amostras baseado na quantidade
    const amostras = [];
    for (let i = 0; i < tarefa.quantidade; i++) {
        amostras.push({
            id: i + 1,
            identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
            coronavirusBovino: tarefa.resultados?.amostras?.[i]?.coronavirusBovino || "negativo", // Padrão negativo
            brsv: tarefa.resultados?.amostras?.[i]?.brsv || "negativo", // Padrão negativo
            bohv: tarefa.resultados?.amostras?.[i]?.bohv || "negativo", // Padrão negativo
            bvdv: tarefa.resultados?.amostras?.[i]?.bvdv || "negativo", // Padrão negativo
            bpiv3: tarefa.resultados?.amostras?.[i]?.bpiv3 || "negativo" // Padrão negativo
        });
    }

    // Criar o modal
    const modal = document.createElement("div");
    modal.className = "modal-resultados";

    modal.innerHTML = `
        <div class="modal-resultados-content" style="max-width: 95%; max-height: 90vh; overflow-y: auto;">
            <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo} - ${tarefa.subTipo}</h3>
            <div class="alert alert-light border-start border-success border-4">
                <div class="row">
                    <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                    <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                </div>
            </div>
            
            <!-- Tabela para Coronavírus bovino -->
            <div class="mb-3">
                <h6 class="text-primary mb-2"><i class="bi bi-virus me-2"></i>Coronavírus bovino</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-primary">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - BCoV</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control form-control-sm input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-coronavirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.coronavirusBovino === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.coronavirusBovino === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para BRSV -->
            <div class="mb-3">
                <h6 class="text-info mb-2"><i class="bi bi-virus2 me-2"></i>BRSV (Vírus Respiratório Sincicial Bovino)</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-info">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - BRSV</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-brsv" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.brsv === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.brsv === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para BoHV-1/5 -->
            <div class="mb-3">
                <h6 class="text-warning mb-2"><i class="bi bi-virus me-2"></i>BoHV-1/5 (Herpesvírus Bovino)</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-warning">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - BoHV-1/5</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-bohv" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.bohv === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.bohv === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para BVDV -->
            <div class="mb-3">
                <h6 class="text-danger mb-2"><i class="bi bi-virus2 me-2"></i>BVDV (Vírus da Diarreia Viral Bovina)</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-danger">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - BVDV</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-bvdv" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.bvdv === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.bvdv === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para BPIV-3 -->
            <div class="mb-4">
                <h6 class="text-secondary mb-2"><i class="bi bi-virus me-2"></i>BPIV-3 (Parainfluenza Bovina tipo 3)</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-secondary">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - BPIV-3</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-bpiv3" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.bpiv3 === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.bpiv3 === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <div class="mt-4 d-flex justify-content-end gap-3">
                <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                    <i class="bi bi-x-circle me-1"></i>Cancelar
                </button>
                <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                    <i class="bi bi-save me-1"></i>Salvar Resultados
                </button>
            </div>
            
            <button id="fechar-modal-resultados"
                class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>
    `;

    document.body.appendChild(modal);

    // Fechar modal
    const fecharModal = () => {
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
        }
        document.removeEventListener("keydown", handleKeyDown);
    };

    modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
    modal.querySelector("#cancelar-resultados").onclick = fecharModal;

    // Sincronizar identificação entre as tabelas
    const inputsIdentificacao = modal.querySelectorAll(".input-identificacao");
    inputsIdentificacao.forEach((input, index) => {
        input.addEventListener('input', function() {
            const identificacao = this.value;
            // Atualizar o texto nas outras tabelas (Multiplex Respiratória tem 5 tabelas: Coronavírus, BRSV, BoHV-1, BVDV, BPIV-3)
            const spans = modal.querySelectorAll('.form-control-plaintext');
            // Para 5 tabelas: spans estão agrupados por 4 (segunda, terceira, quarta e quinta tabela de cada amostra)
            const spansParaEstaAmostra = [
                index + tarefa.quantidade * 0, // BRSV (segunda tabela)  
                index + tarefa.quantidade * 1, // BoHV-1 (terceira tabela)
                index + tarefa.quantidade * 2, // BVDV (quarta tabela)
                index + tarefa.quantidade * 3  // BPIV-3 (quinta tabela)
            ];
            
            spansParaEstaAmostra.forEach(spanIndex => {
                if (spans[spanIndex]) {
                    spans[spanIndex].textContent = identificacao || `Amostra #${index + 1}`;
                }
            });
        });
    });

    modal.querySelector("#salvar-resultados").onclick = async () => {
        try {
            mostrarLoading();
            const amostrasAtualizadas = [];
            const identificacoes = modal.querySelectorAll(".input-identificacao");
            const resultadosCorona = modal.querySelectorAll(".select-coronavirus");
            const resultadosBrsv = modal.querySelectorAll(".select-brsv");
            const resultadosBohv = modal.querySelectorAll(".select-bohv");
            const resultadosBvdv = modal.querySelectorAll(".select-bvdv");
            const resultadosBpiv3 = modal.querySelectorAll(".select-bpiv3");

            for (let i = 0; i < tarefa.quantidade; i++) {
                amostrasAtualizadas.push({
                    id: i + 1,
                    identificacao: identificacoes[i].value.trim(),
                    coronavirusBovino: resultadosCorona[i].value,
                    brsv: resultadosBrsv[i].value,
                    bohv: resultadosBohv[i].value,
                    bvdv: resultadosBvdv[i].value,
                    bpiv3: resultadosBpiv3[i].value
                });
            }

            await salvarResultadoAuditado(tarefaRef, {
                resultados: {
                    amostras: amostrasAtualizadas,
                    dataRegistro: Timestamp.now()
                },
                status: "resultados-registrados",
                atualizadoEm: Timestamp.now()
            });

            fecharModal();
            mostrarFeedback("Resultados salvos com sucesso!", "success");
        } catch (error) {
            console.error("Erro ao salvar resultados:", error);
            mostrarFeedback(`Erro: ${error.message}`, "error");
        } finally {
            esconderLoading();
        }
    };

    // Fechar modal ao clicar fora
    modal.onclick = (e) => {
        if (e.target === modal) fecharModal();
    };

    // Fechar com ESC
    const handleKeyDown = (e) => {
        if (e.key === "Escape") fecharModal();
    };
    document.addEventListener("keydown", handleKeyDown);
}

// Função para Multiplex Encefalites Equina
async function registrarResultadoMultiplexEncefalitesEquina(tarefa, tarefaRef) {
    // Array de amostras baseado na quantidade
    const amostras = [];
    for (let i = 0; i < tarefa.quantidade; i++) {
        amostras.push({
            id: i + 1,
            identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
            virusRaiva: tarefa.resultados?.amostras?.[i]?.virusRaiva || "negativo", // Padrão negativo
            ehv1: tarefa.resultados?.amostras?.[i]?.ehv1 || "negativo", // Padrão negativo
            flavivirus: tarefa.resultados?.amostras?.[i]?.flavivirus || "negativo", // Padrão negativo
            alphavirus: tarefa.resultados?.amostras?.[i]?.alphavirus || "negativo", // Padrão negativo
            veev: tarefa.resultados?.amostras?.[i]?.veev || "negativo" // Padrão negativo
        });
    }

    // Criar o modal
    const modal = document.createElement("div");
    modal.className = "modal-resultados";

    modal.innerHTML = `
        <div class="modal-resultados-content" style="max-width: 95%; max-height: 90vh; overflow-y: auto;">
            <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo} - ${tarefa.subTipo}</h3>
            <div class="alert alert-light border-start border-success border-4">
                <div class="row">
                    <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                    <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                </div>
            </div>
            
            <!-- Tabela para Vírus da Raiva -->
            <div class="mb-3">
                <h6 class="text-primary mb-2"><i class="bi bi-virus me-2"></i>Vírus da Raiva</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-primary">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - Raiva</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control form-control-sm input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-raiva" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.virusRaiva === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.virusRaiva === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para EHV-1 -->
            <div class="mb-3">
                <h6 class="text-info mb-2"><i class="bi bi-virus2 me-2"></i>EHV-1 (Herpesvírus Equino tipo 1)</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-info">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - EHV-1</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-ehv1" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.ehv1 === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.ehv1 === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Flavivírus -->
            <div class="mb-3">
                <h6 class="text-warning mb-2"><i class="bi bi-virus me-2"></i>Flavivírus</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-warning">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - Flavivírus</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-flavivirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.flavivirus === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.flavivirus === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para Alphavírus -->
            <div class="mb-3">
                <h6 class="text-danger mb-2"><i class="bi bi-virus2 me-2"></i>Alphavírus</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-danger">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - Alphavírus</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-alphavirus" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.alphavirus === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.alphavirus === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <!-- Tabela para VEEV -->
            <div class="mb-4">
                <h6 class="text-secondary mb-2"><i class="bi bi-virus me-2"></i>VEEV (Vírus da Encefalite Equina Venezuelana)</h6>
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover table-sm">
                        <thead class="table-secondary">
                            <tr>
                                <th style="width: 60%;">Identificação da amostra</th>
                                <th style="width: 40%;">Resultado - VEEV</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <span class="form-control-plaintext small">${amostra.identificacao || `Amostra #${amostra.id}`}</span>
                                    </td>
                                    <td>
                                        <select class="form-select form-select-sm select-veev" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.veev === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.veev === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <div class="mt-4 d-flex justify-content-end gap-3">
                <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                    <i class="bi bi-x-circle me-1"></i>Cancelar
                </button>
                <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                    <i class="bi bi-save me-1"></i>Salvar Resultados
                </button>
            </div>
            
            <button id="fechar-modal-resultados"
                class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>
    `;

    document.body.appendChild(modal);

    // Fechar modal
    const fecharModal = () => {
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
        }
        document.removeEventListener("keydown", handleKeyDown);
    };

    modal.querySelector("#fechar-modal-resultados").onclick = fecharModal;
    modal.querySelector("#cancelar-resultados").onclick = fecharModal;

    // Sincronizar identificação entre as tabelas
    const inputsIdentificacao = modal.querySelectorAll(".input-identificacao");
    inputsIdentificacao.forEach((input, index) => {
        input.addEventListener('input', function() {
            const identificacao = this.value;
            // Atualizar o texto nas outras tabelas (Multiplex Encefalites tem 5 tabelas: Raiva, EHV-1, Flavivírus, Alphavírus, VEEV)
            const spans = modal.querySelectorAll('.form-control-plaintext');
            // Para 5 tabelas: spans estão agrupados por 4 (segunda, terceira, quarta e quinta tabela de cada amostra)
            const spansParaEstaAmostra = [
                index + tarefa.quantidade * 0, // EHV-1 (segunda tabela)  
                index + tarefa.quantidade * 1, // Flavivírus (terceira tabela)
                index + tarefa.quantidade * 2, // Alphavírus (quarta tabela)
                index + tarefa.quantidade * 3  // VEEV (quinta tabela)
            ];
            
            spansParaEstaAmostra.forEach(spanIndex => {
                if (spans[spanIndex]) {
                    spans[spanIndex].textContent = identificacao || `Amostra #${index + 1}`;
                }
            });
        });
    });

    modal.querySelector("#salvar-resultados").onclick = async () => {
        try {
            mostrarLoading();
            const amostrasAtualizadas = [];
            const identificacoes = modal.querySelectorAll(".input-identificacao");
            const resultadosRaiva = modal.querySelectorAll(".select-raiva");
            const resultadosEhv1 = modal.querySelectorAll(".select-ehv1");
            const resultadosFlavivirus = modal.querySelectorAll(".select-flavivirus");
            const resultadosAlphavirus = modal.querySelectorAll(".select-alphavirus");
            const resultadosVeev = modal.querySelectorAll(".select-veev");

            for (let i = 0; i < tarefa.quantidade; i++) {
                amostrasAtualizadas.push({
                    id: i + 1,
                    identificacao: identificacoes[i].value.trim(),
                    virusRaiva: resultadosRaiva[i].value,
                    ehv1: resultadosEhv1[i].value,
                    flavivirus: resultadosFlavivirus[i].value,
                    alphavirus: resultadosAlphavirus[i].value,
                    veev: resultadosVeev[i].value
                });
            }

            await salvarResultadoAuditado(tarefaRef, {
                resultados: {
                    amostras: amostrasAtualizadas,
                    dataRegistro: Timestamp.now()
                },
                status: "resultados-registrados",
                atualizadoEm: Timestamp.now()
            });

            fecharModal();
            mostrarFeedback("Resultados salvos com sucesso!", "success");
        } catch (error) {
            console.error("Erro ao salvar resultados:", error);
            mostrarFeedback(`Erro: ${error.message}`, "error");
        } finally {
            esconderLoading();
        }
    };

    // Fechar modal ao clicar fora
    modal.onclick = (e) => {
        if (e.target === modal) fecharModal();
    };

    // Fechar com ESC
    const handleKeyDown = (e) => {
        if (e.key === "Escape") fecharModal();
    };
    document.addEventListener("keydown", handleKeyDown);
}

async function registrarResultadoRAIVA(id) {
    try {
        mostrarLoading();

        const tarefaRef = doc(db, "tarefas", id);
        const tarefaSnap = await getDoc(tarefaRef);

        if (!tarefaSnap.exists()) throw new Error("Tarefa não encontrada");

        const tarefa = tarefaSnap.data();

        // Array de amostras baseado na quantidade
        const amostras = [];
        for (let i = 0; i < tarefa.quantidade; i++) {
            amostras.push({
                id: i + 1,
                identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
                resultado: tarefa.resultados?.amostras?.[i]?.resultado || "negativo" // Padrão negativo
            });
        }

        // Criar o modal
        const modal = document.createElement("div");
        modal.className = "modal-resultados";

        modal.innerHTML = `
            <div class="modal-resultados-content">
                <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo}${tarefa.subTipo ? ` - ${tarefa.subTipo}` : ''}</h3>
                <div class="alert alert-light border-start border-success border-4">
                    <div class="row">
                        <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                        <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                    </div>
                </div>
                
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover">
                        <thead class="table-success">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <select class="form-select select-resultado" data-index="${index}">
                                            <option value="">Selecione...</option>
                                            <option value="positivo" ${amostra.resultado === "positivo" ? "selected" : ""}>Positivo</option>
                                            <option value="negativo" ${amostra.resultado === "negativo" ? "selected" : ""}>Negativo</option>
                                        </select>
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
                
                <div class="mt-4 d-flex justify-content-end gap-3">
                    <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                        <i class="bi bi-x-circle me-1"></i>Cancelar
                    </button>
                    <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                        <i class="bi bi-save me-1"></i>Salvar Resultados
                    </button>
                </div>
                
                <button id="fechar-modal-resultados"
                    class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                    style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                    <i class="bi bi-x-lg"></i>
                </button>
            </div>
        `;

        document.body.appendChild(modal);

        // Variável para controlar se o salvamento está em andamento
        let salvandoResultados = false;

        // Fechar modal
        const fecharModal = () => {
            try {
                if (document.body.contains(modal)) {
                    document.body.removeChild(modal);
                }
                document.removeEventListener("keydown", handleKeyDown);
            } catch (error) {
                console.error("Erro ao fechar modal RAIVA:", error);
            }
        };

        // Event listeners com verificação de existência dos elementos
        const btnFechar = modal.querySelector("#fechar-modal-resultados");
        const btnCancelar = modal.querySelector("#cancelar-resultados");
        const btnSalvar = modal.querySelector("#salvar-resultados");

        if (btnFechar) btnFechar.onclick = fecharModal;
        if (btnCancelar) btnCancelar.onclick = fecharModal;

        if (btnSalvar) {
            btnSalvar.onclick = async () => {
                // Prevenir múltiplos cliques
                if (salvandoResultados) {
                    console.log("Salvamento já em andamento...");
                    return;
                }

                try {
                    salvandoResultados = true;
                    
                    // Desabilitar botão durante o salvamento
                    btnSalvar.disabled = true;
                    btnSalvar.innerHTML = '<i class="bi bi-hourglass-split me-1"></i>Salvando...';
                    
                    mostrarLoading();
                    
                    const amostrasAtualizadas = [];
                    const identificacoes = modal.querySelectorAll(".input-identificacao");
                    const resultados = modal.querySelectorAll(".select-resultado");

                    if (!identificacoes || !resultados || identificacoes.length === 0 || resultados.length === 0) {
                        throw new Error("Elementos de entrada não encontrados");
                    }

                    for (let i = 0; i < tarefa.quantidade; i++) {
                        if (!identificacoes[i] || !resultados[i]) {
                            throw new Error(`Elementos não encontrados na linha ${i + 1}`);
                        }

                        amostrasAtualizadas.push({
                            id: i + 1,
                            identificacao: identificacoes[i].value.trim(),
                            resultado: resultados[i].value
                        });
                    }

                    await salvarResultadoAuditado(tarefaRef, {
                        resultados: {
                            amostras: amostrasAtualizadas,
                            dataRegistro: Timestamp.now()
                        },
                        status: "resultados-registrados",
                        atualizadoEm: Timestamp.now()
                    });

                    fecharModal();
                    mostrarFeedback("Resultados salvos com sucesso!", "success");
                    
                } catch (error) {
                    console.error("Erro ao salvar resultados RAIVA:", error);
                    mostrarFeedback(`Erro ao salvar resultados: ${error.message}`, "error");
                    
                    // Reabilitar botão em caso de erro
                    if (btnSalvar && document.body.contains(modal)) {
                        btnSalvar.disabled = false;
                        btnSalvar.innerHTML = '<i class="bi bi-save me-1"></i>Salvar Resultados';
                    }
                } finally {
                    salvandoResultados = false;
                    esconderLoading();
                }
            };
        }

        // Fechar modal ao clicar fora
        modal.onclick = (e) => {
            if (e.target === modal && !salvandoResultados) {
                fecharModal();
            }
        };

        // Fechar com ESC
        const handleKeyDown = (e) => {
            if (e.key === "Escape" && !salvandoResultados) {
                fecharModal();
            }
        };
        document.addEventListener("keydown", handleKeyDown);

    } catch (error) {
        console.error("Erro ao registrar resultado RAIVA:", error);
        mostrarFeedback(`Erro: ${error.message}`, "error");
    } finally {
        esconderLoading();
    }
}

async function registrarResultadoICC(id) {
    try {
        mostrarLoading();

        const tarefaRef = doc(db, "tarefas", id);
        const tarefaSnap = await getDoc(tarefaRef);

        if (!tarefaSnap.exists()) throw new Error("Tarefa não encontrada");

        const tarefa = tarefaSnap.data();

        // Array de amostras baseado na quantidade
        const amostras = [];
        for (let i = 0; i < tarefa.quantidade; i++) {
            amostras.push({
                id: i + 1,
                identificacao: tarefa.resultados?.amostras?.[i]?.identificacao || "",
                resultado: tarefa.resultados?.amostras?.[i]?.resultado || ""
            });
        }

        // Criar o modal
        const modal = document.createElement("div");
        modal.className = "modal-resultados";

        modal.innerHTML = `
            <div class="modal-resultados-content">
                <h3 class="text-success mb-3"><i class="bi bi-clipboard-data me-2"></i>Registrar Resultados - ${tarefa.tipo}${tarefa.subTipo ? ` - ${tarefa.subTipo}` : ''}</h3>
                <div class="alert alert-light border-start border-success border-4">
                    <div class="row">
                        <div class="col-md-6"><strong><i class="bi bi-upc me-2"></i>ID:</strong> ${tarefa.id}</div>
                        <div class="col-md-6"><strong><i class="bi bi-123 me-2"></i>Quantidade:</strong> ${tarefa.quantidade}</div>
                    </div>
                </div>
                
                <div class="table-responsive">
                    <table class="tabela-resultados table table-hover">
                        <thead class="table-success">
                            <tr>
                                <th>Identificação da amostra</th>
                                <th>Resultado</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${amostras.map((amostra, index) => `
                                <tr>
                                    <td>
                                        <input type="text"
                                               class="form-control input-identificacao"
                                               data-index="${index}"
                                               value="${amostra.identificacao}"
                                               placeholder="Identificação #${amostra.id}">
                                    </td>
                                    <td>
                                        <input type="text"
                                               class="form-control input-resultado"
                                               data-index="${index}"
                                               value="${amostra.resultado}"
                                               placeholder="Resultado #${amostra.id}">
                                    </td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </div>
                
                <div class="mt-4 d-flex justify-content-end gap-3">
                    <button id="cancelar-resultados" class="btn btn-danger rounded-pill px-4">
                        <i class="bi bi-x-circle me-1"></i>Cancelar
                    </button>
                    <button id="salvar-resultados" class="btn btn-success rounded-pill px-4">
                        <i class="bi bi-save me-1"></i>Salvar Resultados
                    </button>
                </div>
                
                <button id="fechar-modal-resultados"
                    class="btn btn-sm btn-outline-danger position-absolute top-0 end-0 m-3 rounded-circle"
                    style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
                    <i class="bi bi-x-lg"></i>
                </button>
            </div>
        `;

        document.body.appendChild(modal);

        // Variável para controlar se o salvamento está em andamento
        let salvandoResultados = false;

        // Fechar modal
        const fecharModal = () => {
            try {
                if (document.body.contains(modal)) {
                    document.body.removeChild(modal);
                }
                document.removeEventListener("keydown", handleKeyDown);
            } catch (error) {
                console.error("Erro ao fechar modal ICC:", error);
            }
        };

        // Event listeners com verificação de existência dos elementos
        const btnFechar = modal.querySelector("#fechar-modal-resultados");
        const btnCancelar = modal.querySelector("#cancelar-resultados");
        const btnSalvar = modal.querySelector("#salvar-resultados");

        if (btnFechar) btnFechar.onclick = fecharModal;
        if (btnCancelar) btnCancelar.onclick = fecharModal;

        if (btnSalvar) {
            btnSalvar.onclick = async () => {
                // Prevenir múltiplos cliques
                if (salvandoResultados) {
                    console.log("Salvamento já em andamento...");
                    return;
                }

                try {
                    salvandoResultados = true;
                    
                    // Desabilitar botão durante o salvamento
                    btnSalvar.disabled = true;
                    btnSalvar.innerHTML = '<i class="bi bi-hourglass-split me-1"></i>Salvando...';
                    
                    mostrarLoading();
                    
                    const amostrasAtualizadas = [];
                    const rows = modal.querySelectorAll(".tabela-resultados tbody tr");

                    if (!rows || rows.length === 0) {
                        throw new Error("Nenhuma linha de resultado encontrada");
                    }

                    for (let i = 0; i < rows.length; i++) {
                        const row = rows[i];
                        const inputIdentificacao = row.querySelector(".input-identificacao");
                        const inputResultado = row.querySelector(".input-resultado");

                        if (!inputIdentificacao || !inputResultado) {
                            throw new Error(`Elementos de entrada não encontrados na linha ${i + 1}`);
                        }

                        const identificacao = inputIdentificacao.value.trim();
                        const resultado = inputResultado.value.trim();

                        amostrasAtualizadas.push({
                            id: i + 1,
                            identificacao: identificacao,
                            resultado: resultado
                        });
                    }

                    await salvarResultadoAuditado(tarefaRef, {
                        resultados: {
                            amostras: amostrasAtualizadas,
                            dataRegistro: Timestamp.now()
                        },
                        status: "resultados-registrados",
                        atualizadoEm: Timestamp.now()
                    });

                    fecharModal();
                    mostrarFeedback("Resultados salvos com sucesso!", "success");
                    
                } catch (error) {
                    console.error("Erro ao salvar resultados ICC:", error);
                    mostrarFeedback(`Erro ao salvar resultados: ${error.message}`, "error");
                    
                    // Reabilitar botão em caso de erro
                    if (btnSalvar && document.body.contains(modal)) {
                        btnSalvar.disabled = false;
                        btnSalvar.innerHTML = '<i class="bi bi-save me-1"></i>Salvar Resultados';
                    }
                } finally {
                    salvandoResultados = false;
                    esconderLoading();
                }
            };
        }

        // Fechar modal ao clicar fora
        modal.onclick = (e) => {
            if (e.target === modal && !salvandoResultados) {
                fecharModal();
            }
        };

        // Fechar com ESC
        const handleKeyDown = (e) => {
            if (e.key === "Escape" && !salvandoResultados) {
                fecharModal();
            }
        };
        document.addEventListener("keydown", handleKeyDown);

    } catch (error) {
        console.error("Erro ao registrar resultado ICC:", error);
        mostrarFeedback(`Erro: ${error.message}`, "error");
    } finally {
        esconderLoading();
    }
}

export { registrarResultadoSN, registrarResultadoELISA, registrarResultadoMolecular, registrarResultadoRAIVA, registrarResultadoICC };
