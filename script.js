// ==========================================================================
// CONFIGURAÇÕES GERAIS E BANCO DE DADOS (SUPABASE)
// ==========================================================================
const SUPABASE_URL = "https://amqbggvxcyutlzubadio.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtcWJnZ3Z4Y3l1dGx6dWJhZGlvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ2Mzc1NDksImV4cCI6MjA5MDIxMzU0OX0.PtlDWAmK7wCmFAs4QZIv3CSnlbqS11v8DCXw6K7NTvg"; 
const NOME_USUARIO = "mateusfsr";

const MESES_ANO = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

// Estrutura: dados[ano][mes] = [...]  (ex.: dados["2026"]["Janeiro"])
function migrarEstruturaLegada(obj) {
    if (!obj || typeof obj !== "object") {
        return { [String(new Date().getFullYear())]: Object.fromEntries(MESES_ANO.map((m) => [m, []])) };
    }
    const keys = Object.keys(obj);
    if (keys.length === 0) {
        return { [String(new Date().getFullYear())]: Object.fromEntries(MESES_ANO.map((m) => [m, []])) };
    }
    const k0 = keys[0];
    if (/^\d{4}$/.test(k0) && obj[k0] && typeof obj[k0] === "object") {
        const inner = Object.keys(obj[k0]);
        if (inner.some((ik) => MESES_ANO.includes(ik))) {
            return obj;
        }
    }
    if (MESES_ANO.some((m) => Object.prototype.hasOwnProperty.call(obj, m))) {
        return { [String(new Date().getFullYear())]: { ...obj } };
    }
    return { [String(new Date().getFullYear())]: Object.fromEntries(MESES_ANO.map((m) => [m, []])) };
}

function parsePayloadNuvem(raw) {
    if (!raw || typeof raw !== "object") return { data: null, updatedAt: 0, modelosFixos: undefined };
    // Envelope guardado no Supabase: { data, updatedAt?, modelosFixos? }
    // Se `updatedAt` faltar (ex.: só a Edge Function do Telegram gravou), ainda precisamos usar `data`.
    if (raw.data !== undefined && raw.data !== null && typeof raw.data === "object") {
        return {
            data: raw.data,
            updatedAt: raw.updatedAt != null ? Number(raw.updatedAt) || 0 : 0,
            modelosFixos: Array.isArray(raw.modelosFixos) ? raw.modelosFixos : undefined,
        };
    }
    return { data: raw, updatedAt: 0, modelosFixos: undefined };
}

const DEFAULT_MODELOS_FIXOS = [
    { desc: "Internet", valor: 100.0, cat: "Necessidades", origem: "Pagamento" },
    { desc: "Copel", valor: 180.0, cat: "Necessidades", origem: "Pagamento" },
];

function normalizarModelosFixos(arr) {
    if (!Array.isArray(arr)) return [];
    return arr
        .map((m) => {
            const valor = m ? parseFloat(m.valor) : 0;
            const diaVencimento = m && m.diaVencimento != null ? Number(m.diaVencimento) : null;
            const observacao = typeof m?.observacao === "string" ? m.observacao.trim() : "";
            const ativo = typeof m?.ativo === "boolean" ? m.ativo : true;
            return {
                desc: m && m.desc != null ? String(m.desc).trim() : "",
                valor: Number.isNaN(valor) ? 0 : valor,
                cat: (m && m.cat) || "Necessidades",
                origem: (m && m.origem) || "Pagamento",
                diaVencimento: Number.isFinite(diaVencimento) ? diaVencimento : null,
                observacao,
                ativo,
                dataCriacao: typeof m?.dataCriacao === "string" ? m.dataCriacao : undefined,
            };
        })
        .filter((m) => m.desc.length > 0 && !Number.isNaN(m.valor));
}

function limparPersistenciaLocalDados() {
    // Não usa armazenamento local. A fonte de verdade continua sendo o Supabase.
}

function persistDadosLocal() {
    // Não persiste dados no navegador.
}

function loadDadosInicialLocal() {
    return migrarEstruturaLegada(null);
}

function getAnoSelecionado() {
    const el = document.getElementById("filtroAno");
    if (el && el.value) return String(el.value);
    return String(new Date().getFullYear());
}

function ensureAnoMes(ano, mes) {
    if (!dados[ano]) dados[ano] = {};
    if (!dados[ano][mes]) dados[ano][mes] = [];
    return dados[ano][mes];
}

function modalShow(id, show) {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.display = show ? "flex" : "none";
    el.setAttribute("aria-hidden", show ? "false" : "true");
}

let dados = loadDadosInicialLocal();

let grafDistribuicao = null;
let grafCategoria = null;
let grafEvolucao = null;

let sortableExtrato = null;
let sortableModelosFixos = null;
let syncStatusHideTimer = null;
let ultimoRemovido = null;
let desfazerToastTimer = null;

function setSyncStatus(mode) {
    const el = document.getElementById("sync-status");
    if (!el) return;
    clearTimeout(syncStatusHideTimer);
    el.className = "sync-status sync-status--" + mode;
    const labels = {
        idle: "",
        loading: "Sincronizando…",
        saved: "Salvo na nuvem",
        error: "Falha ao sincronizar",
    };
    el.textContent = labels[mode] ?? "";
    if (mode === "saved") {
        syncStatusHideTimer = setTimeout(() => {
            el.textContent = "";
            el.className = "sync-status sync-status--idle";
        }, 2800);
    }
}

function normalizarTexto(txt) {
    return (txt || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function normalizarChave(txt) {
    return normalizarTexto(txt).replace(/[_\s]+/g, "-");
}

function isCategoria(cat, nomeEsperado) {
    return normalizarChave(cat) === normalizarChave(nomeEsperado);
}

function isOrigemCredito(origem) {
    const o = normalizarChave(origem);
    return (
        o === "credito-saldo" ||
        o === "credito-adiantamento" ||
        o === "credito-pagamento" ||
        o === "credito-pag" ||
        o === "credito-adi"
    );
}

function classificarOrigemMeta(origem, desc) {
    const o = normalizarChave(origem);
    const d = normalizarChave(desc);

    if (
        o === "pagamento" ||
        o === "credito-pag" ||
        o === "credito-pagamento" ||
        o.includes("pagamento")
    ) {
        return "Pagamento";
    }
    if (
        o === "adiantamento" ||
        o === "credito-adi" ||
        o === "credito-adiantamento" ||
        o.includes("adiantamento")
    ) {
        return "Adiantamento";
    }

    // Fallback para entradas antigas/inconsistentes baseadas na descrição.
    if (d.includes("pagamento") || d.includes("-pag")) return "Pagamento";
    if (d.includes("adiantamento") || d.includes("-adi")) return "Adiantamento";
    return null;
}

function isConsumoCredito(item) {
    return isCategoria(item.cat, "Pessoal") && isOrigemCredito(item.origem);
}

function isInvestimento(item) {
    const texto = normalizarTexto(`${item?.desc || ""} ${item?.cat || ""} ${item?.origem || ""}`);
    return texto.includes("investir") || texto.includes("investido") || texto.includes("investimento");
}

function calcularTotalGuardadoDoMes(anoStr, mesNome) {
    if (!dados[anoStr] || !dados[anoStr][mesNome]) return 0;
    let total = 0;
    dados[anoStr][mesNome].forEach((item) => {
        if (isCategoria(item.cat, "Guardar") && !isInvestimento(item)) {
            total += parseFloat(item.valor) || 0;
        }
    });
    return total;
}

function calcularTotalGuardadoAteMes(anoStr, mesNome) {
    const indexMes = MESES_ANO.indexOf(mesNome);
    if (indexMes === -1) return 0;

    let total = 0;
    for (let i = 0; i <= indexMes; i += 1) {
        total += calcularTotalGuardadoDoMes(anoStr, MESES_ANO[i]);
    }
    return total;
}

function calcularTotalInvestidoDoMes(anoStr, mesNome) {
    if (!dados[anoStr] || !dados[anoStr][mesNome]) return 0;
    let total = 0;
    dados[anoStr][mesNome].forEach((item) => {
        if (isInvestimento(item)) {
            total += parseFloat(item.valor) || 0;
        }
    });
    return total;
}

function calcularTotalInvestidoAteMes(anoStr, mesNome) {
    const indexMes = MESES_ANO.indexOf(mesNome);
    if (indexMes === -1) return 0;

    let total = 0;
    for (let i = 0; i <= indexMes; i += 1) {
        total += calcularTotalInvestidoDoMes(anoStr, MESES_ANO[i]);
    }
    return total;
}

function calcularResumoMes(anoStr, mesNome) {
    if (!dados[anoStr] || !dados[anoStr][mesNome]) {
        return { totalEntradas: 0, totalSaidas: 0, liquido: 0 };
    }
    let totalEntradas = 0;
    let totalSaidas = 0;
    dados[anoStr][mesNome].forEach((item) => {
        const valor = parseFloat(item.valor) || 0;
        if (isCategoria(item.cat, "Entrada")) {
            totalEntradas += valor;
        } else if (!isConsumoCredito(item)) {
            totalSaidas += valor;
        }
    });
    return {
        totalEntradas,
        totalSaidas,
        liquido: totalEntradas - totalSaidas,
    };
}

function mesAnteriorRef(anoStr, mesNome) {
    const idx = MESES_ANO.indexOf(mesNome);
    if (idx <= 0) {
        return { ano: String(Number(anoStr) - 1), mes: MESES_ANO[11] };
    }
    return { ano: anoStr, mes: MESES_ANO[idx - 1] };
}

function formatarDataExtrato(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

function normalizarLancamentosMes(lista) {
    if (!Array.isArray(lista)) return [];
    const vistos = new Set();
    const deduplicado = [];

    lista.forEach((item, index) => {
        const descFallback = typeof item.desc === "string" && item.desc.trim()
            ? item.desc.trim()
            : (typeof item.origem === "string" && item.origem.trim()
                ? item.origem.trim()
                : "Sem descrição");
        const chave = `${descFallback.toLowerCase()}|${Number(item.valor) || 0}|${String(item.cat || "Necessidades").trim().toLowerCase()}|${String(item.origem || "Pagamento").trim().toLowerCase()}`;
        if (vistos.has(chave)) return;
        vistos.add(chave);

        const itemNormalizado = {
            ...item,
            desc: descFallback,
            id: item.id ?? `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
        };

        deduplicado.push(itemNormalizado);
    });

    return deduplicado;
}

function garantirIdsLancamentos() {
    Object.entries(dados).forEach(([ano, meses]) => {
        if (!meses || typeof meses !== "object") return;
        Object.entries(meses).forEach(([mes, lista]) => {
            if (!Array.isArray(lista)) return;
            dados[ano][mes] = lista.map((item, index) => {
                const descFallback = typeof item.desc === "string" && item.desc.trim()
                    ? item.desc.trim()
                    : (typeof item.origem === "string" && item.origem.trim()
                        ? item.origem.trim()
                        : "Sem descrição");

                return {
                    ...item,
                    desc: descFallback,
                    id: item.id ?? `${ano}-${mes}-${index}-${Math.random().toString(36).slice(2, 8)}`,
                };
            });
        });
    });
}

function selecionarMesPadraoComDados() {
    const ano = getAnoSelecionado();
    const atual = MESES_ANO[new Date().getMonth()];
    if (Array.isArray(dados[ano]?.[atual]) && dados[ano][atual].length > 0) {
        return atual;
    }

    for (let i = MESES_ANO.length - 1; i >= 0; i -= 1) {
        const mes = MESES_ANO[i];
        if (Array.isArray(dados[ano]?.[mes]) && dados[ano][mes].length > 0) {
            return mes;
        }
    }

    return atual;
}

// ==========================================================================
// COMUNICAÇÃO COM SUPABASE (PERSISTÊNCIA REMOTA)
// ==========================================================================
async function carregarDadosDoBanco() {
    console.log("🔄 Sincronizando com Supabase...");
    setSyncStatus("loading");
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/financas?usuario=eq.${NOME_USUARIO}&select=dados_json`, {
            method: 'GET',
            headers: {
                "apikey": SUPABASE_KEY,
                "Authorization": `Bearer ${SUPABASE_KEY}`,
                "Content-Type": "application/json"
            }
        });

        if (!response.ok) throw new Error("Erro na requisição");

        const resultado = await response.json();
        if (resultado && resultado.length > 0) {
            const { data: rawData, modelosFixos: modelosNuvem } = parsePayloadNuvem(resultado[0].dados_json);
            const remoteData = migrarEstruturaLegada(rawData);
            dados = remoteData;
            garantirIdsLancamentos();
            const mesPadrao = selecionarMesPadraoComDados();
            const filtroMes = document.getElementById("filtroMes");
            if (filtroMes) {
                filtroMes.value = mesPadrao;
            }
            if (Array.isArray(modelosNuvem)) {
                const backupModelos = carregarBackupModelosFixos();
                const localBase = backupModelos.length > 0 ? backupModelos : modelosFixos;
                modelosFixos = mesclarModelosFixos(modelosNuvem, localBase);
                salvarBackupModelosFixos();
                if (document.getElementById("listaModelosFixos")) {
                    renderizarListaModelos();
                }
            }
            console.log("✅ Dados da nuvem aplicados.");
        }
        render();
        setSyncStatus("saved");
        return true;
    } catch (error) {
        const backupModelos = carregarBackupModelosFixos();
        if (backupModelos.length > 0) {
            modelosFixos = mesclarModelosFixos(backupModelos, modelosFixos);
            if (document.getElementById("listaModelosFixos")) {
                renderizarListaModelos();
            }
        }

        console.error("❌ Falha ao carregar dados:", error);
        setSyncStatus("error");
        mostrarToastErro("Não foi possível atualizar da nuvem. Mostrando dados em memória.");
        render();
        return false;
    }
}

async function salvarNoBanco() {
    const btn = document.getElementById("btnSalvar");

    if (btn) {
        btn.innerHTML = "<span>⏳</span><br><small>Salvando</small>";
        btn.disabled = true;
    }

    setSyncStatus("loading");

    try {
        // 2. Verifica se o usuário já tem dados no banco
        const checkRes = await fetch(`${SUPABASE_URL}/rest/v1/financas?usuario=eq.${NOME_USUARIO}`, {
            headers: { 
                "apikey": SUPABASE_KEY, 
                "Authorization": `Bearer ${SUPABASE_KEY}` 
            }
        });
        
        const existe = await checkRes.json();
        const updatedAt = Date.now();
        const envelope = { data: dados, updatedAt, modelosFixos };
        const payload = { usuario: NOME_USUARIO, dados_json: envelope };
        let finalRes;

        // 3. Lógica de PATCH (Atualizar) ou POST (Criar novo)
        if (existe && existe.length > 0) {
            finalRes = await fetch(`${SUPABASE_URL}/rest/v1/financas?usuario=eq.${NOME_USUARIO}`, {
                method: 'PATCH',
                headers: {
                    "apikey": SUPABASE_KEY,
                    "Authorization": `Bearer ${SUPABASE_KEY}`,
                    "Content-Type": "application/json",
                    "Prefer": "return=minimal"
                },
                body: JSON.stringify({ dados_json: envelope })
            });
        } else {
            finalRes = await fetch(`${SUPABASE_URL}/rest/v1/financas`, {
                method: 'POST',
                headers: {
                    "apikey": SUPABASE_KEY,
                    "Authorization": `Bearer ${SUPABASE_KEY}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });
        }

        if (finalRes.ok) {
            setSyncStatus("saved");
        } else {
            throw new Error("Erro no servidor");
        }
    } catch (error) {
        console.error(error);
        setSyncStatus("error");
        mostrarToastErro("Erro ao salvar na nuvem. Verifique sua conexão.");
    } finally {
        if (btn) {
            btn.innerHTML = "<span>☁️</span><br><small>Salvar</small>";
            btn.disabled = false;
        }
    }
}

// Modelos de fixos: fonte na nuvem (dados_json.modelosFixos)
let modelosFixos = DEFAULT_MODELOS_FIXOS.map((m) => ({ ...m }));
modelosFixos = normalizarModelosFixos(modelosFixos);

// Abre o gerenciador
function abrirGerenciadorFixos() {
    modalShow("modalConfigFixos", true);
    renderizarListaModelos();
}

function fecharModalFixos() {
    if (sortableModelosFixos) {
        sortableModelosFixos.destroy();
        sortableModelosFixos = null;
    }
    modalShow("modalConfigFixos", false);
}

const CHAVE_MODELO_FIXO_STORAGE = "modelosFixosBackup";

function chaveModeloFixo(modelo) {
    const desc = String(modelo?.desc || "").trim().toLowerCase();
    const valor = Number(modelo?.valor) || 0;
    const cat = String(modelo?.cat || "Necessidades").trim().toLowerCase();
    const origem = String(modelo?.origem || "Pagamento").trim().toLowerCase();
    const dia = modelo?.diaVencimento == null ? "" : String(modelo.diaVencimento);
    const observacao = String(modelo?.observacao || "").trim().toLowerCase();
    return `${desc}|${valor}|${cat}|${origem}|${dia}|${observacao}`;
}

function salvarBackupModelosFixos() {
    try {
        const backup = normalizarModelosFixos(modelosFixos);
        localStorage.setItem(CHAVE_MODELO_FIXO_STORAGE, JSON.stringify(backup));
    } catch (error) {
        console.error("Falha ao salvar backup local dos modelos:", error);
    }
}

function carregarBackupModelosFixos() {
    try {
        const raw = localStorage.getItem(CHAVE_MODELO_FIXO_STORAGE);
        if (!raw) return [];

        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? normalizarModelosFixos(parsed) : [];
    } catch (error) {
        console.error("Falha ao carregar backup local dos modelos:", error);
        return [];
    }
}

function mesclarModelosFixos(remoteList, baseList) {
    const base = Array.isArray(baseList) ? normalizarModelosFixos(baseList) : [];
    const remoto = Array.isArray(remoteList) ? normalizarModelosFixos(remoteList) : [];
    const merged = [];
    const vistos = new Set();

    base.forEach((modelo) => {
        const chave = chaveModeloFixo(modelo);
        if (!chave) return;
        if (vistos.has(chave)) return;
        vistos.add(chave);
        merged.push(modelo);
    });

    remoto.forEach((modelo) => {
        const chave = chaveModeloFixo(modelo);
        if (!chave || vistos.has(chave)) return;
        vistos.add(chave);
        merged.push(modelo);
    });

    return normalizarModelosFixos(merged);
}

function escapeHtmlModelo(str) {
    if (str == null) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

async function salvarModelosFixosNoBanco() {
    try {
        const checkRes = await fetch(`${SUPABASE_URL}/rest/v1/financas?usuario=eq.${NOME_USUARIO}&select=*`, {
            headers: {
                "apikey": SUPABASE_KEY,
                "Authorization": `Bearer ${SUPABASE_KEY}`,
                "Content-Type": "application/json"
            }
        });

        if (!checkRes.ok) throw new Error("Erro na requisição");

        const rows = await checkRes.json();
        const row = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
        const normalized = normalizarModelosFixos(modelosFixos);

        const envelope = row
            ? (() => {
                const parsed = parsePayloadNuvem(row.dados_json);
                return {
                    data: parsed.data ?? {},
                    updatedAt: Date.now(),
                    modelosFixos: normalized
                };
            })()
            : {
                data: {},
                updatedAt: Date.now(),
                modelosFixos: normalized
            };

        const endpoint = row
            ? `${SUPABASE_URL}/rest/v1/financas?usuario=eq.${NOME_USUARIO}`
            : `${SUPABASE_URL}/rest/v1/financas`;

        const method = row ? "PATCH" : "POST";
        const body = row ? { dados_json: envelope } : { usuario: NOME_USUARIO, dados_json: envelope };

        const finalRes = await fetch(endpoint, {
            method,
            headers: {
                "apikey": SUPABASE_KEY,
                "Authorization": `Bearer ${SUPABASE_KEY}`,
                "Content-Type": "application/json",
                ...(row ? { "Prefer": "return=minimal" } : {})
            },
            body: JSON.stringify(body)
        });

        if (!finalRes.ok) throw new Error("Erro ao salvar modelos no servidor");
        setSyncStatus("saved");
    } catch (error) {
        console.error(error);
        setSyncStatus("error");
        mostrarToastErro("Erro ao salvar modelos. Verifique sua conexão.");
    }
}

function persistModelosFixosOrdem() {
    salvarBackupModelosFixos();
    if (typeof salvarModelosFixosNoBanco === "function") {
        void salvarModelosFixosNoBanco();
    }
}

function initSortableModelosFixos() {
    const el = document.getElementById("listaModelosFixos");
    if (!el || typeof Sortable === "undefined" || modelosFixos.length < 2) return;

    if (sortableModelosFixos) {
        sortableModelosFixos.destroy();
        sortableModelosFixos = null;
    }

    sortableModelosFixos = Sortable.create(el, {
        animation: 150,
        handle: ".modelo-fixo-handle",
        draggable: ".modelo-fixo-item",
        filter: "button",
        preventOnFilter: true,
        ghostClass: "sortable-ghost",
        chosenClass: "sortable-chosen",
        scroll: true,
        forceAutoScrollFallback: true,
        bubbleScroll: true,
        scrollSensitivity: 48,
        scrollSpeed: 14,
        onEnd(evt) {
            if (evt.oldIndex === evt.newIndex) return;
            const [movido] = modelosFixos.splice(evt.oldIndex, 1);
            modelosFixos.splice(evt.newIndex, 0, movido);
            persistModelosFixosOrdem();
            queueMicrotask(() => renderizarListaModelos());
        },
    });
}

// Renderiza a lista dentro do modal (mesmo layout em todas as telas; ordem arrastável)
function renderizarListaModelos() {
    const container = document.getElementById("listaModelosFixos");
    if (!container) return;

    if (sortableModelosFixos) {
        sortableModelosFixos.destroy();
        sortableModelosFixos = null;
    }

    const contador = document.getElementById("resumoModelosContador");
    if (contador) {
        contador.textContent = String(modelosFixos.length);
    }

    if (modelosFixos.length === 0) {
        container.innerHTML =
            '<p class="lista-modelos-fixos__empty" role="status">Nenhum modelo cadastrado. Preencha o formulário acima para começar.</p>';
        return;
    }

    container.innerHTML = modelosFixos
        .map(
            (m, index) => {
                const detalhes = [];
                detalhes.push(`${escapeHtmlModelo(m.cat || "Necessidades")} · ${escapeHtmlModelo(m.origem || "Pagamento")}`);
                if (m.diaVencimento != null && Number.isFinite(Number(m.diaVencimento))) {
                    detalhes.push(`Vencimento dia ${Number(m.diaVencimento)}`);
                }
                if (m.observacao) {
                    detalhes.push(escapeHtmlModelo(m.observacao));
                }

                return `
        <div class="modelo-fixo-item" data-index="${index}">
            <div class="modelo-fixo-handle" aria-label="Arrastar para reordenar" title="Arrastar">⋮⋮</div>
            <div class="modelo-fixo-body">
                <span class="modelo-fixo-desc">${escapeHtmlModelo(m.desc)}</span>
                <span class="modelo-fixo-valor">R$ ${Number(m.valor).toFixed(2)}</span>
                <span class="modelo-fixo-meta">${detalhes.join(" · ")}</span>
            </div>
            <div class="modelo-fixo-actions">
                <button type="button" onclick="editarModeloFixo(${index})" class="modelo-fixo-edit btn-clear" aria-label="Editar modelo">✎</button>
                <button type="button" onclick="removerModeloFixo(${index})" class="modelo-fixo-remove btn-clear" aria-label="Remover modelo">✕</button>
            </div>
        </div>
    `;
            }
        )
        .join("");

    queueMicrotask(() => initSortableModelosFixos());
}

let indiceModeloFixoEditando = null;

function atualizarTextoBotaoSalvarModeloFixo() {
    const botaoPagina = document.getElementById("btnAdicionarModelo");
    if (botaoPagina) {
        botaoPagina.textContent = indiceModeloFixoEditando === null ? "Salvar modelo" : "Atualizar modelo";
    }

    const botaoPainel = document.getElementById("btnSalvarModeloFixoPainel");
    if (botaoPainel) {
        botaoPainel.textContent = indiceModeloFixoEditando === null ? "Adicionar modelo" : "Atualizar modelo";
    }
}

function limparFormularioModeloFixo() {
    const desc = document.getElementById("fixoDesc");
    const valor = document.getElementById("fixoValor");
    const cat = document.getElementById("fixoCat");
    const origem = document.getElementById("fixoOrigem");
    const dia = document.getElementById("fixoDiaVencimento");
    const observacao = document.getElementById("fixoObservacao");
    const ativo = document.getElementById("fixoAtivo");

    indiceModeloFixoEditando = null;
    atualizarTextoBotaoSalvarModeloFixo();

    if (desc) desc.value = "";
    if (valor) valor.value = "";
    if (cat) cat.value = "Necessidades";
    if (origem) origem.value = "Pagamento";
    if (dia) dia.value = "";
    if (observacao) observacao.value = "";
    if (ativo) ativo.checked = true;
}

function editarModeloFixo(index) {
    const modelo = modelosFixos[index];
    if (!modelo) return;

    const desc = document.getElementById("fixoDesc");
    const valor = document.getElementById("fixoValor");
    const cat = document.getElementById("fixoCat");
    const origem = document.getElementById("fixoOrigem");
    const dia = document.getElementById("fixoDiaVencimento");
    const observacao = document.getElementById("fixoObservacao");
    const ativo = document.getElementById("fixoAtivo");

    indiceModeloFixoEditando = index;
    atualizarTextoBotaoSalvarModeloFixo();

    if (desc) desc.value = modelo.desc || "";
    if (valor) valor.value = Number(modelo.valor ?? 0).toFixed(2);
    if (cat) cat.value = modelo.cat || "Necessidades";
    if (origem) origem.value = modelo.origem || "Pagamento";
    if (dia) dia.value = modelo.diaVencimento == null ? "" : String(modelo.diaVencimento);
    if (observacao) observacao.value = modelo.observacao || "";
    if (ativo) ativo.checked = modelo.ativo !== false;

    const form = document.getElementById("formModeloFixo");
    if (form) {
        form.scrollIntoView({ behavior: "smooth", block: "center" });
    }
}

function adicionarNovoModeloFixo() {
    const descInput = document.getElementById("fixoDesc");
    const valorInput = document.getElementById("fixoValor");
    const catInput = document.getElementById("fixoCat");
    const origemInput = document.getElementById("fixoOrigem");
    const diaInput = document.getElementById("fixoDiaVencimento");
    const observacaoInput = document.getElementById("fixoObservacao");
    const ativoInput = document.getElementById("fixoAtivo");

    const desc = descInput ? descInput.value.trim() : "";
    const valor = valorInput ? parseFloat(valorInput.value) : NaN;
    const cat = catInput?.value || "Necessidades";
    const origem = origemInput?.value || "Pagamento";
    const diaValue = diaInput ? Number.parseInt(diaInput.value, 10) : NaN;
    const observacao = observacaoInput ? observacaoInput.value.trim() : "";
    const ativo = ativoInput ? ativoInput.checked : true;

    if (!desc) {
        mostrarToastErro("Informe a descrição do gasto fixo.");
        return;
    }

    if (Number.isNaN(valor) || valor <= 0) {
        mostrarToastErro("Informe um valor válido maior que zero.");
        return;
    }

    if (diaInput && diaInput.value !== "" && (Number.isNaN(diaValue) || diaValue < 1 || diaValue > 31)) {
        mostrarToastErro("O dia de vencimento deve estar entre 1 e 31.");
        return;
    }

    const novoModelo = {
        desc,
        valor,
        cat,
        origem,
        diaVencimento: Number.isNaN(diaValue) ? null : diaValue,
        observacao,
        ativo,
        dataCriacao: new Date().toISOString(),
    };

    if (indiceModeloFixoEditando !== null && indiceModeloFixoEditando >= 0 && indiceModeloFixoEditando < modelosFixos.length) {
        const modeloExistente = modelosFixos[indiceModeloFixoEditando];
        modelosFixos[indiceModeloFixoEditando] = {
            ...modeloExistente,
            ...novoModelo,
            dataCriacao: modeloExistente.dataCriacao || novoModelo.dataCriacao,
        };
        persistModelosFixosOrdem();

        limparFormularioModeloFixo();
        renderizarListaModelos();
        mostrarToastSucesso(`Modelo de ${desc} atualizado com sucesso.`);
        return;
    }

    modelosFixos.push(novoModelo);
    persistModelosFixosOrdem();

    limparFormularioModeloFixo();
    renderizarListaModelos();
    mostrarToastSucesso(`Modelo de ${desc} salvo com sucesso.`);
}

function removerModeloFixo(index) {
    if (indiceModeloFixoEditando === index) {
        limparFormularioModeloFixo();
    }

    modelosFixos.splice(index, 1);
    persistModelosFixosOrdem();
    renderizarListaModelos();
}

function abrirConfirmacaoFixos() {
    modalShow("modalConfirmarFixos", true);
}

function fecharModalConfirmarFixos() {
    modalShow("modalConfirmarFixos", false);
}

async function lancarContasFixas() {
    const mes = document.getElementById("filtroMes").value;

    if (modelosFixos.length === 0) {
        mostrarToastErro("Nenhum modelo cadastrado.");
        return;
    }

    fecharModalConfirmarFixos();

    const ano = getAnoSelecionado();
    const listaMes = ensureAnoMes(ano, mes);
    const novosLancamentos = [];

    modelosFixos
        .slice()
        .reverse()
        .forEach((c) => {
            const chave = `${String(c.desc).trim().toLowerCase()}|${Number(c.valor)}|${String(c.cat || "Necessidades").trim().toLowerCase()}|${String(c.origem || "Pagamento").trim().toLowerCase()}`;
            const jaExiste = listaMes.some((item) => {
                const chaveExistente = `${String(item.desc).trim().toLowerCase()}|${Number(item.valor)}|${String(item.cat || "Necessidades").trim().toLowerCase()}|${String(item.origem || "Pagamento").trim().toLowerCase()}`;
                return chaveExistente === chave;
            });

            if (jaExiste) return;

            const lancamento = {
                id: Date.now() + Math.random(),
                desc: c.desc,
                valor: c.valor,
                cat: c.cat || "Necessidades",
                origem: c.origem || "Pagamento",
                pago: false,
                dataCriacao: new Date().toISOString(),
            };

            novosLancamentos.push(lancamento);
            listaMes.unshift(lancamento);
        });

    if (novosLancamentos.length === 0) {
        mostrarToastErro("Todos os gastos fixos já foram lançados neste mês.");
        return;
    }

    render();
    await salvarDados();
    
    mostrarToastSucesso(`${novosLancamentos.length} gastos fixos novos lançados!`);
    
    const menu = document.getElementById("menuFixosOpcoes");
    const btnGear = document.getElementById("btnMasterFixos");
    if (menu) {
        menu.classList.remove("aberto");
        menu.setAttribute("aria-hidden", "true");
    }
    if (btnGear) {
        btnGear.setAttribute("aria-expanded", "false");
        btnGear.style.transform = "";
        btnGear.style.background = "";
    }
}

// 1. Lógica do Modo Furtivo Atualizada
let modoFurtivo = localStorage.getItem("modoFurtivo") === "true";

function toggleModoFurtivo() {
    modoFurtivo = !modoFurtivo;
    localStorage.setItem("modoFurtivo", modoFurtivo);
    
    // Aplica o efeito visual imediatamente sem precisar mudar de mês
    aplicarModoFurtivo();
}

function aplicarModoFurtivo() {
    const btnOlho = document.getElementById("btnFurtivo");
    if (btnOlho) btnOlho.classList.toggle("is-blurring", modoFurtivo);

    // Seleciona todos os elementos que devem ser borrados
    // IDs dos saldos + classes de valores na tabela
    const seletores = "#vTotal, #vPag, #vAdi, .guardado-valor, .investido-valor, .valor-tabela, .input-valor, .comparacao-valor";
    const elementos = document.querySelectorAll(seletores);

    elementos.forEach(el => {
        if (modoFurtivo) {
            el.classList.add("blur-effect");
        } else {
            el.classList.remove("blur-effect");
        }
    });
}

// ==========================================================================
// LÓGICA DE CRUD
// ==========================================================================
function adicionar() {
    const desc = document.getElementById("desc");
    const valor = document.getElementById("valor");
    const cat = document.getElementById("cat"); 
    const origem = document.getElementById("origem"); 
    const mes = document.getElementById("filtroMes").value;

    if (!desc.value || !valor.value) {
        mostrarToastErro("Preencha a descrição e o valor.");
        return;
    }

    const novoItem = {
        id: Date.now(),
        desc: desc.value,
        valor: parseFloat(valor.value),
        cat: cat.value,
        origem: origem.value,
        pago: false, 
        dataCriacao: new Date().toISOString()
    };

    const ano = getAnoSelecionado();
    ensureAnoMes(ano, mes).unshift(novoItem);

    // Limpeza
    desc.value = "";
    valor.value = "";
    if (check) check.checked = false;

    render();
}

let indexParaRemover = null;

function fecharConfirmacao() {
    modalShow("modalConfirmarExclusao", false);
    indexParaRemover = null;
}

let timeoutAutoSave;

function editarCampo(index, campo, novoValor) {
    const mes = document.getElementById("filtroMes").value;
    const ano = getAnoSelecionado();
    if (!dados[ano] || !dados[ano][mes]) return;
    if (campo === "valor") {
        dados[ano][mes][index][campo] = parseFloat(novoValor) || 0;
    } else {
        dados[ano][mes][index][campo] = novoValor;
    }
    
    // Lógica de Auto-salvamento com delay de 1.5s para não travar o banco
    clearTimeout(timeoutAutoSave);
    timeoutAutoSave = setTimeout(() => {
        salvarNoBanco();
    }, 1500);
}

// ==========================================================================
// RENDERIZAÇÃO E INTERFACE
// ==========================================================================
function render() {
    const filtroEl = document.getElementById("filtroMes");
    const lista = document.getElementById("lista");
    const resumo = document.getElementById("resumo");
    if (!filtroEl || !lista || !resumo) return;

    if (!filtroEl.value) filtroEl.value = MESES_ANO[new Date().getMonth()];

    const mesAtualNome = filtroEl.value;
    const indexMesAtual = MESES_ANO.indexOf(mesAtualNome);
    const ano = getAnoSelecionado();

    ensureAnoMes(ano, mesAtualNome);
    const listaMesAtual = normalizarLancamentosMes(dados[ano][mesAtualNome]);
    dados[ano][mesAtualNome] = listaMesAtual;

    // Ajuste de layout para o header fixo
    const header = document.querySelector(".bank-header-main");
    const containerMain = document.querySelector(".container");
    if (header && containerMain) {
        containerMain.style.marginTop = (header.offsetHeight + 10) + "px";
    }

    let totalEntradas = 0, totalSaidas = 0;
    let pagIn = 0, adiIn = 0;
    let pagOut = 0, adiOut = 0
    
    // 1. CÁLCULOS
    listaMesAtual.forEach(item => {
    const valor = parseFloat(item.valor) || 0;
    const origem = normalizarTexto(item.origem);
    const desc = normalizarTexto(item.desc);
    const isCreditoConsumo = isConsumoCredito(item);
    // =====================
    // ENTRADAS
    // =====================
    if (isCategoria(item.cat, "Entrada")) {
        totalEntradas += valor;

        if (desc.includes("pagamento") || origem.includes("pag")) {
            pagIn += valor;
        }

        if (desc.includes("adiantamento") || origem.includes("adi")) {
            adiIn += valor;
        }
    }

    // =====================
    // SAÍDAS
    // =====================
    else if (!isCreditoConsumo) {
        totalSaidas += valor;

        if (origem.includes("pag")) {
            pagOut += valor;
        }

        if (origem.includes("adi")) {
            adiOut += valor;
        }
    }
    });

    const saldoPagamento = pagIn - pagOut;
    const saldoAdiantamento = adiIn - adiOut;

    const totalGuardado = calcularTotalGuardadoAteMes(ano, mesAtualNome);
    const totalInvestido = calcularTotalInvestidoAteMes(ano, mesAtualNome);

    // 2. RENDERIZAÇÃO DO RESUMO
    resumo.innerHTML = `
    <div class="bank-grid">

        <!-- CARD PRINCIPAL -->
        <div class="bank-card full no-padding">
            <div class="resumo-topo">

                <!-- ESQUERDA -->
                <div class="resumo-esquerda">
                    <span class="bank-label">SALDO TOTAL EM CONTA</span>
                    
                    <strong class="bank-value destaque tabular-nums" id="vTotal">
                        R$ 0,00
                    </strong>

                    <div class="acoes-saldo">
                        <button onclick="abrirModal()" class="btn-acao destaque">
                            <span class="icone">›</span>
                            novo lançamento
                        </button>

                        <button onclick="toggleMetasFlutuante()" class="btn-acao">
                            <span class="icone">📊</span>
                            ver metas
                        </button>
                    </div>
                </div>

                <!-- DIREITA -->
                <div class="resumo-direita">
                    <div class="resumo-patrimonio-item">
                        <span class="bank-label">TOTAL GUARDADO</span>

                        <strong class="bank-value guardado-valor tabular-nums">
                            R$ ${totalGuardado.toLocaleString('pt-BR', {minimumFractionDigits: 2})}
                        </strong>
                    </div>

                    <div class="resumo-patrimonio-item">
                        <span class="bank-label">INVESTIDO</span>

                        <strong class="bank-value investido-valor tabular-nums">
                            R$ ${totalInvestido.toLocaleString('pt-BR', {minimumFractionDigits: 2})}
                        </strong>
                    </div>
                </div>

            </div>
        </div>

        <!-- CARD INFERIOR -->
        <div class="bank-card resumo-inferior">

            <div class="resumo-item esquerda">
                <span class="bank-label">SALDO PAGAMENTO</span>
                <strong id="vPag" class="tabular-nums">R$ 0,00</strong>
            </div>

            <div class="divisor-vertical"></div>

            <div class="resumo-item direita">
                <span class="bank-label">SALDO ADIANTAMENTO</span>
                <strong id="vAdi" class="tabular-nums">R$ 0,00</strong>
            </div>

        </div>

    </div>
    `;

    // 3. EXTRATO — ordem = ordem do array (permite reordenar livremente; data só informativa)
    let htmlExtrato = `
        <div class="bank-card extrato-card">
            <div class="extrato-head">
                <h3 class="extrato-title">Extrato</h3>
                <span class="extrato-hint">${listaMesAtual.length} lançamentos · arraste pela coluna ⋮⋮</span>
            </div>
            <div class="container-extrato">`;

    listaMesAtual.forEach((item) => {
        const isEntrada = item.cat === "Entrada";
        const estaPendente = item.pago === false;
        const icones = {"Pessoal": "🛒", "Necessidades": "🏠", "Guardar": "💰", "Investir": "R$", "Entrada": "💵"};
        const icone = icones[item.cat] || "📝";
        const dataLabel = formatarDataExtrato(item.dataCriacao);
        const idJs = JSON.stringify(String(item.id));
        const descSafe = escapeHtmlModelo(item.desc);
        const origemSafe = escapeHtmlModelo(item.origem || "Carteira");
        const valorCls = isEntrada ? "extrato-valor extrato-valor--entrada tabular-nums" : "extrato-valor extrato-valor--saida tabular-nums";

        htmlExtrato += `
                <div class="item-transacao" data-item-id="${String(item.id).replace(/"/g, "&quot;")}" data-pago="${estaPendente ? "false" : "true"}">
                    <div class="extrato-handle" aria-label="Arrastar para reordenar" title="Arrastar">⋮⋮</div>
                    <div class="item-transacao__main" onclick='abrirEdicao(${idJs})'>
                    <div class="extrato-icone" aria-hidden="true">${icone}</div>
                    <div class="extrato-info">
                        <div class="extrato-desc">${descSafe}</div>
                        <div class="extrato-meta">${origemSafe}${dataLabel ? " · " + dataLabel : ""}</div>
                    </div>
                    <div class="extrato-valores">
                    <div class="${valorCls}">
                        ${isEntrada ? "" : "- "}R$ ${parseFloat(item.valor).toFixed(2)}
                    </div>
                    <button type="button" class="extrato-btn-pendente"
                        onclick='confirmarPagamentoDireto(event, ${idJs})'
                        aria-pressed="${estaPendente ? "false" : "true"}"
                        title="${estaPendente ? "Marcar como pago" : "Desmarcar como pago"}">
                        Pago
                    </button>
                    </div>
                    <div class="extrato-chevron" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </div>
                    </div>
                </div>
            `;
    });

    htmlExtrato += `</div></div>`;
    lista.innerHTML = htmlExtrato;

    document.querySelectorAll(".mes-btn").forEach((btn) =>
        btn.classList.toggle("ativo", (btn.dataset.mes || btn.textContent.trim()) === mesAtualNome)
    );
    animarValoresTela(
    totalEntradas - totalSaidas,
    saldoPagamento,
    saldoAdiantamento
    );
    aplicarModoFurtivo();
    ativarDragAndDrop();
}

// FUNÇÃO COMPLEMENTAR PARA O BOTÃO "PAGAR"
async function confirmarPagamento(id) {
    const mes = document.getElementById("filtroMes").value;
    const ano = getAnoSelecionado();
    if (!dados[ano] || !dados[ano][mes]) return;
    const item = dados[ano][mes].find(i => i.id == id || i.id === parseFloat(id));
    if (item) {
        item.pago = true;
        item.desc = item.desc.replace("[PREVISTO] ", "");
        render();
        await salvarDados();
    }
}

// Função auxiliar para não repetir código das metas
function renderizarBlocoMeta(titulo, totalEntrada, gastos) {
    const metasConfig = { Necessidades: 0.4, Pessoal: 0.3, Guardar: 0.3 };
    let html = `<div class="meta-grupo"><h4 class="meta-grupo__titulo">${escapeHtmlModelo(titulo)} <span class="tabular-nums">(R$ ${totalEntrada.toFixed(2)})</span></h4>`;

    for (let cat in metasConfig) {
        const metaValor = totalEntrada * metasConfig[cat];
        const gasto = gastos[cat] || 0;
        const porcentagem = metaValor > 0 ? (gasto / metaValor) * 100 : 0;
        const sobra = Math.max(0, metaValor - gasto);
        const excedente = Math.max(0, gasto - metaValor);
        const fillBg = porcentagem > 100 ? "var(--red)" : "var(--inter-orange)";

        html += `
            <div class="meta-linha">
                <div class="meta-linha__top">
                    <span>${escapeHtmlModelo(cat)}</span>
                    <span class="meta-linha__pct tabular-nums">${porcentagem.toFixed(1)}%</span>
                </div>
                <div class="meta-barra-track">
                    <div class="meta-barra-fill" style="width: ${Math.min(porcentagem, 100)}%; background: ${fillBg};"></div>
                </div>
                <div class="meta-linha__foot">
                    <span class="tabular-nums">Gasto: R$ ${gasto.toFixed(2)}</span>
                    <span class="tabular-nums">${excedente > 0 ? "Excedente" : "Sobra"}: R$ ${(excedente > 0 ? excedente : sobra).toFixed(2)}</span>
                </div>
            </div>`;
    }
    return html + `</div>`;
}

// ==========================================================================
// COMPONENTES DE UI E UTILITÁRIOS
// ==========================================================================
function gerarBarraUI(nome, atual, limite) {
    const porcento = limite > 0 ? Math.min((atual / limite) * 100, 100) : 0;
    const corBarra = porcento >= 100 ? "var(--red)" : "var(--inter-orange)";
    return `
        <div class="bank-progress-container meta-barra-ui">
            <div class="meta-barra-ui__row">
                <span>${nome}</span><span class="tabular-nums">${porcento.toFixed(1)}%</span>
            </div>
            <div class="bank-progress-bg bank-progress-bg--metas">
                <div class="bank-progress-fill" style="width: ${porcento}%; background:${corBarra};"></div>
            </div>
            <div class="meta-barra-ui__foot">
                <span class="tabular-nums">Gasto: R$ ${atual.toFixed(2)}</span><span class="tabular-nums">Sobra: R$ ${(limite - atual).toFixed(2)}</span>
            </div>
        </div>`;
}

function animarValoresTela(total, pag, adi) {
    const formatar = (v) => "R$ " + v.toLocaleString("pt-BR", { minimumFractionDigits: 2 });
    const vTotal = document.getElementById("vTotal");
    const vPag = document.getElementById("vPag");
    const vAdi = document.getElementById("vAdi");
    if (vTotal) vTotal.innerText = formatar(total);
    if (vPag) vPag.innerText = formatar(pag);
    if (vAdi) vAdi.innerText = formatar(adi);
}

function mudarMes(novoMes) {
    const el = document.getElementById("filtroMes");
    if (el) el.value = novoMes;
    render();
}

function buildMenuMeses() {
    const container = document.getElementById("menuMeses");
    if (!container || container.dataset.built) return;
    container.innerHTML = MESES_ANO.map(
        (m) => `<button type="button" class="mes-btn" data-mes="${m}">${m}</button>`
    ).join("");
    container.dataset.built = "1";
    container.addEventListener("click", (e) => {
        const btn = e.target.closest(".mes-btn");
        if (btn?.dataset.mes) mudarMes(btn.dataset.mes);
    });
}

function applyStoredTheme() {
    if (document.body.classList.contains("login-page")) return;
    const saved = localStorage.getItem("darkMode");
    const useDark = saved === null ? true : saved === "true";
    document.body.classList.toggle("dark-mode", useDark);
}

function toggleDarkMode() {
    const isDark = document.body.classList.toggle("dark-mode");
    localStorage.setItem("darkMode", String(isDark));
}

// ==========================================================================
// MODAIS E DASHBOARD
// ==========================================================================

function abrirModal() {
    modalShow("modalLancamento", true);
    const d = document.getElementById("desc");
    setTimeout(() => d && d.focus(), 0);
}

function fecharModal() {
    modalShow("modalLancamento", false);
}

function mostrarToastSucesso(mensagem) {
    const toast = document.getElementById("toast-sucesso");
    if (!toast) return;
    const msgEl = toast.querySelector(".toast-msg");
    if (mensagem && msgEl) msgEl.textContent = mensagem;
    toast.style.display = "flex";
    toast.style.animation = "slideInRight 0.5s ease forwards";

    setTimeout(() => {
        toast.style.animation = "slideOutRight 0.5s ease forwards";
        setTimeout(() => {
            toast.style.display = "none";
            if (msgEl) msgEl.textContent = "Dados atualizados com êxito.";
        }, 500);
    }, 3000);
}

function mostrarToastErro(mensagem) {
    const toast = document.getElementById("toast-erro");
    if (!toast) return;
    const msgEl = toast.querySelector(".toast-msg");
    if (mensagem && msgEl) msgEl.textContent = mensagem;
    toast.style.display = "flex";
    toast.style.animation = "slideInRight 0.5s ease forwards";

    setTimeout(() => {
        toast.style.animation = "slideOutRight 0.5s ease forwards";
        setTimeout(() => {
            toast.style.display = "none";
            if (msgEl) msgEl.textContent = "Algo deu errado.";
        }, 500);
    }, 4000);
}

function adicionarComModal() {
    const desc = document.getElementById("desc");
    const valor = document.getElementById("valor");
    const cat = document.getElementById("cat"); 
    const origem = document.getElementById("origem"); 
    const mes = document.getElementById("filtroMes").value;

    if (!desc.value || !valor.value) {
        mostrarToastErro("Preencha a descrição e o valor.");
        return;
    }

    const novoItem = {
        id: Date.now().toString(), // Usando string para evitar problemas de tipos
        desc: desc.value,
        valor: parseFloat(valor.value),
        cat: cat.value,
        origem: origem.value,
        pago: false, 
        dataCriacao: new Date().toISOString()
    };

    const ano = getAnoSelecionado();
    ensureAnoMes(ano, mes).unshift(novoItem);

    // Limpar e fechar
    desc.value = "";
    valor.value = "";

    fecharModal(); // Fecha o modal após adicionar
    
    render();
    if (typeof salvarNoBanco === "function") salvarNoBanco();
}

function abrirDashboard() {
    document.getElementById("dashboardModal").classList.add("ativo");
    setTimeout(renderizarGraficosDashboard, 100);
}
function fecharDashboard() { document.getElementById("dashboardModal").classList.remove("ativo"); }

function renderizarGraficosDashboard() {
    const mes = document.getElementById("filtroMes").value;
    const ano = getAnoSelecionado();
    const dMes = (dados[ano] && dados[ano][mes]) || [];
    let cats = { Necessidades: 0, Pessoal: 0, Guardar: 0 };
    dMes.forEach(i => { if(cats[i.cat] !== undefined) cats[i.cat] += i.valor; });

    if (grafCategoria) grafCategoria.destroy();
    const ctx = document.getElementById('graficoCategoria')?.getContext('2d');
    if (ctx) {
        grafCategoria = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: Object.keys(cats),
                datasets: [{ label: 'Gastos por Categoria', data: Object.values(cats), backgroundColor: '#FF7A00' }]
            }
        });
    }
}

// ==========================================================================
// IMPORT/EXPORT E DRAG
// ==========================================================================
function exportarExcel() {
    let rows = [];
    const anos = Object.keys(dados).sort();
    for (const ano of anos) {
        const porMes = dados[ano];
        if (!porMes || typeof porMes !== "object") continue;
        for (const m of MESES_ANO) {
            if (!porMes[m] || !porMes[m].length) continue;
            porMes[m].forEach(item => {
                rows.push({
                    "Ano": ano,
                    "Mês": m,
                    "Descrição": item.desc,
                    "Valor": item.valor,
                    "Categoria": item.cat,
                    "Origem": item.origem
                });
            });
        }
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Finanças");
    XLSX.writeFile(wb, `Financeiro_Inter.xlsx`);
}

function importarExcel(input) {
    const file = input.files[0];
    const reader = new FileReader();
    reader.onload = (e) => {
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        const json = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
        let novosDados = {};
        json.forEach(row => {
            const m = row["Mês"];
            if (!m) return;
            const ano = row["Ano"] != null && row["Ano"] !== "" ? String(row["Ano"]) : getAnoSelecionado();
            if (!novosDados[ano]) novosDados[ano] = {};
            if (!novosDados[ano][m]) novosDados[ano][m] = [];
            novosDados[ano][m].push({
                id: Date.now() + Math.random(),
                desc: row["Descrição"],
                valor: parseFloat(row["Valor"]),
                cat: row["Categoria"],
                origem: row["Origem"],
                pago: false,
                dataCriacao: new Date().toISOString()
            });
        });
        dados = migrarEstruturaLegada(novosDados);
        render();
        if (typeof salvarNoBanco === "function") salvarNoBanco();
    };
    reader.readAsArrayBuffer(file);
}

function ativarDragAndDrop() {
    const container = document.querySelector(".container-extrato");
    if (!container || typeof Sortable === "undefined") return;

    if (sortableExtrato) {
        sortableExtrato.destroy();
        sortableExtrato = null;
    }

    sortableExtrato = Sortable.create(container, {
        animation: 150,
        handle: ".extrato-handle",
        draggable: ".item-transacao",
        filter: "button, a, input, textarea, select",
        preventOnFilter: true,
        ghostClass: "sortable-ghost",
        chosenClass: "sortable-chosen",
        scroll: true,
        forceAutoScrollFallback: true,
        bubbleScroll: true,
        scrollSensitivity: 48,
        scrollSpeed: 14,
        onEnd(evt) {
            if (evt.oldIndex === evt.newIndex) return;
            const mes = document.getElementById("filtroMes").value;
            const ano = getAnoSelecionado();
            const listaMes = dados[ano] && dados[ano][mes];
            if (!listaMes) return;
            const [movido] = listaMes.splice(evt.oldIndex, 1);
            listaMes.splice(evt.newIndex, 0, movido);
            queueMicrotask(() => {
                render();
                if (typeof salvarNoBanco === "function") salvarNoBanco();
            });
        },
    });
}

function toggleMetasFlutuante() {
    const modal = document.getElementById("modalMetas");
    
    if (!modal) {
        console.error("Erro: Elemento #modalMetas não encontrado no DOM.");
        return;
    }

    if (modal.style.display === "none" || modal.style.display === "") {
        renderizarMetasDetalhadas();
        modal.style.display = "flex";
        modal.setAttribute("aria-hidden", "false");
    } else {
        modal.style.display = "none";
        modal.setAttribute("aria-hidden", "true");
    }
}

function renderizarMetasDetalhadas() {
    const container = document.getElementById("conteudoMetas");
    if (!container) return;

    const mes = document.getElementById("filtroMes").value;
    const ano = getAnoSelecionado();
    
    let pagIn = 0, adiIn = 0;
    let gastos = {
        Pagamento: { Necessidades: 0, Pessoal: 0, Guardar: 0 },
        Adiantamento: { Necessidades: 0, Pessoal: 0, Guardar: 0 }
    };

    if (!dados[ano] || !dados[ano][mes]) return;

    dados[ano][mes].forEach((item) => {
        const valor = parseFloat(item.valor) || 0;
        const origemMeta = classificarOrigemMeta(item.origem, item.desc);

        if (!origemMeta) return;

        // 1. ENTRADAS
        if (isCategoria(item.cat, "Entrada")) {
            if (origemMeta === "Pagamento") pagIn += valor;
            if (origemMeta === "Adiantamento") adiIn += valor;
            return;
        }

        // 2. GASTOS
        const alvo = gastos[origemMeta];
        if (!alvo) return;

        if (isCategoria(item.cat, "Pessoal")) {
            alvo.Pessoal += valor;
        } else if (isCategoria(item.cat, "Necessidades")) {
            alvo.Necessidades += valor;
        } else if (isCategoria(item.cat, "Guardar")) {
            alvo.Guardar += valor;
        }
    });

    container.innerHTML = `
        ${renderizarBlocoMeta("Metas Pagamento", pagIn, gastos.Pagamento)}
        ${renderizarBlocoMeta("Metas Adiantamento", adiIn, gastos.Adiantamento)}
    `;
}

function initSortable() {
    const el = document.getElementById('tabela-corpo');
    if (!el) return;

    Sortable.create(el, {
        handle: '.handle', // Só arrasta se pegar no ícone ≡
        animation: 150,
        scroll: true,
        forceAutoScrollFallback: true,
        bubbleScroll: true,
        scrollSensitivity: 48,
        scrollSpeed: 14,
        onEnd: function (evt) {
            const mesAtualNome = document.getElementById("filtroMes").value;
            const ano = getAnoSelecionado();
            const listaMes = dados[ano] && dados[ano][mesAtualNome];
            if (!listaMes) return;
            
            // Remove o item da posição antiga e coloca na nova
            const itemMovido = listaMes.splice(evt.oldIndex, 1)[0];
            listaMes.splice(evt.newIndex, 0, itemMovido);
            
            // Atualiza a tela e sincroniza a nova ordem com o Supabase automaticamente
            render(); 

            if (typeof salvarNoBanco === "function") {
                salvarNoBanco();
            }
        }
    });
}

// ==========================================================================
// INICIALIZAÇÃO
// ==========================================================================
function buildMenuAnos() {
    const sel = document.getElementById("filtroAno");
    if (!sel || sel.dataset.built) return;
    const y = new Date().getFullYear();
    for (let a = y - 5; a <= y + 3; a++) {
        const opt = document.createElement("option");
        opt.value = String(a);
        opt.textContent = String(a);
        sel.appendChild(opt);
    }
    sel.value = String(y);
    sel.dataset.built = "1";
    sel.addEventListener("change", () => render());
}

function inicializarPainel() {
    const filtroMes = document.getElementById("filtroMes");
    if (!filtroMes) return;

    buildMenuAnos();
    filtroMes.value = MESES_ANO[new Date().getMonth()];
    buildMenuMeses();
    void carregarDadosDoBanco();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", inicializarPainel);
} else {
    inicializarPainel();
}

function toggleMenuFixos() {
    const menu = document.getElementById("menuFixosOpcoes");
    const btn = document.getElementById("btnMasterFixos");
    if (!menu || !btn) return;

    if (!menu.classList.contains("aberto")) {
        menu.classList.add("aberto");
        btn.setAttribute("aria-expanded", "true");
        menu.setAttribute("aria-hidden", "false");
        btn.style.transform = "rotate(90deg)";
        btn.style.background = "var(--inter-orange)";
    } else {
        menu.classList.remove("aberto");
        btn.setAttribute("aria-expanded", "false");
        menu.setAttribute("aria-hidden", "true");
        btn.style.transform = "rotate(0deg)";
        btn.style.background = "";
    }
}

// Fechar o menu se clicar fora dele
window.addEventListener("click", function (e) {
    const menuFixos = document.getElementById("menuFixosOpcoes");
    const btnFixos = document.getElementById("btnMasterFixos");
    if (menuFixos && btnFixos && !btnFixos.contains(e.target) && !menuFixos.contains(e.target)) {
        menuFixos.classList.remove("aberto");
        btnFixos.setAttribute("aria-expanded", "false");
        menuFixos.setAttribute("aria-hidden", "true");
        btnFixos.style.transform = "";
        btnFixos.style.background = "";
    }
});

function abrirEdicao(id) {
    const mesAtual = document.getElementById("filtroMes").value;
    const ano = getAnoSelecionado();
    if (!dados[ano] || !dados[ano][mesAtual]) return;
    const item = dados[ano][mesAtual].find(i => i.id == id);

    if (item) {
        document.getElementById("editId").value = item.id;
        document.getElementById("editDesc").value = item.desc;
        document.getElementById("editValor").value = item.valor;
        document.getElementById("editCat").value = item.cat;
        document.getElementById("editOrigem").value = item.origem || "Carteira";
        
        const btnPagar = document.getElementById("btnPagarAgora");
        if (btnPagar) btnPagar.style.display = item.pago === false ? "block" : "none";

        modalShow("modalEdicao", true);
        const ev = document.getElementById("editDesc");
        setTimeout(() => ev && ev.focus(), 0);
    }
}

///EXTRATO

function fecharModalEdicao() {
    modalShow("modalEdicao", false);
}

// Função centralizadora de salvamento (Resolve o erro de "not defined")
async function salvarDados() {
    if (typeof salvarNoBanco === "function") {
        await salvarNoBanco();
    }
}

async function salvarEdicao() {
    const mesAtual = document.getElementById("filtroMes").value;
    const ano = getAnoSelecionado();
    const id = document.getElementById("editId").value;
    
    if (!dados[ano] || !dados[ano][mesAtual]) return;
    const index = dados[ano][mesAtual].findIndex(i => i.id == id);
    
    if (index !== -1) {
        // Atualiza os dados no objeto local
        dados[ano][mesAtual][index].desc = document.getElementById("editDesc").value;
        dados[ano][mesAtual][index].valor = parseFloat(document.getElementById("editValor").value);
        dados[ano][mesAtual][index].cat = document.getElementById("editCat").value;
        dados[ano][mesAtual][index].origem = document.getElementById("editOrigem").value;
        
        fecharModalEdicao();
        
        // Chama a persistência
        await salvarDados(); 
        render(); 
    }
}

// 1. Acionado pelo botão de lixeira no modal de Edição
function removerItemEdicao() {
    // Em vez de confirm(), apenas abrimos o modal de confirmação interno
    const id = document.getElementById("editId").value;
    indexParaRemover = id; // Usamos o ID como referência
    
    // Esconde o modal de edição para não sobrepor
    fecharModalEdicao();
    
    // Abre o modal de confirmação do próprio site
    const modalConfirm = document.getElementById("modalConfirmarExclusao");
    if(modalConfirm) {
        modalShow("modalConfirmarExclusao", true);
        document.getElementById("btnConfirmarDeletar").onclick = executarRemocao;
    }
}

function fecharToastDesfazer() {
    const t = document.getElementById("toast-desfazer");
    if (t) t.style.display = "none";
    clearTimeout(desfazerToastTimer);
}

function mostrarToastDesfazer() {
    const t = document.getElementById("toast-desfazer");
    if (!t) return;
    t.style.display = "flex";
    clearTimeout(desfazerToastTimer);
    desfazerToastTimer = setTimeout(() => {
        ultimoRemovido = null;
        fecharToastDesfazer();
    }, 8000);
}

async function desfazerExclusao() {
    if (!ultimoRemovido) return;
    const { ano, mes, index, item } = ultimoRemovido;
    if (!dados[ano]) dados[ano] = {};
    if (!dados[ano][mes]) dados[ano][mes] = [];
    const insertAt = Math.min(Math.max(0, index), dados[ano][mes].length);
    dados[ano][mes].splice(insertAt, 0, item);
    ultimoRemovido = null;
    fecharToastDesfazer();
    render();
    await salvarDados();
}

async function executarRemocao() {
    const mesAtual = document.getElementById("filtroMes").value;
    const ano = getAnoSelecionado();
    const idParaRemover = indexParaRemover;

    if (!dados[ano] || !dados[ano][mesAtual]) return;
    const arr = dados[ano][mesAtual];
    const idx = arr.findIndex((item) => item.id == idParaRemover);
    if (idx === -1) {
        fecharConfirmacao();
        return;
    }
    ultimoRemovido = {
        ano,
        mes: mesAtual,
        index: idx,
        item: JSON.parse(JSON.stringify(arr[idx])),
    };
    dados[ano][mesAtual] = arr.filter((item) => item.id != idParaRemover);

    fecharConfirmacao();

    await salvarDados();
    render();
    mostrarToastDesfazer();
}

async function confirmarPagamentoDireto(event, id) {
    event.stopPropagation();
    const mes = document.getElementById("filtroMes").value;
    const ano = getAnoSelecionado();
    if (!dados[ano] || !dados[ano][mes]) return;
    const item = dados[ano][mes].find(i => i.id == id);
    if (item) {
        item.pago = item.pago === false ? true : false;
        render();
        await salvarDados();
        if (item.pago === true) {
            mostrarToastSucesso("Gasto marcado como pago.");
        } else {
            mostrarToastSucesso("Pagamento desmarcado.");
        }
    }
}


let startY = 0;
const pullThreshold = 100;
const pullIndicator = document.getElementById("pull-to-refresh");
const pullText = document.getElementById("pullText");
const spinner = document.getElementById("spinnerIcon");

if (pullIndicator && pullText && spinner) {
    window.addEventListener("touchstart", (e) => {
        if (window.scrollY === 0) {
            startY = e.touches[0].pageY;
        }
    }, { passive: true });

    window.addEventListener("touchmove", (e) => {
        const currentY = e.touches[0].pageY;
        const pullDistance = currentY - startY;

        if (window.scrollY === 0 && pullDistance > 0) {
            pullIndicator.style.display = "flex";
            pullIndicator.style.height = `${Math.min(pullDistance * 0.5, pullThreshold)}px`;
            const opacity = Math.min(pullDistance / pullThreshold, 1);
            pullIndicator.style.opacity = opacity;

            if (pullDistance > pullThreshold * 2) {
                pullText.innerText = "✨ Solte para atualizar";
                spinner.style.display = "block";
            } else {
                pullText.innerText = "⬇️ Puxe para atualizar";
                spinner.style.display = "none";
            }
        }
    }, { passive: true });

    window.addEventListener("touchend", async () => {
        const height = parseInt(pullIndicator.style.height, 10) || 0;

        if (height >= pullThreshold / 2) {
            pullText.innerText = "Atualizando...";
            spinner.classList.add("spinning");

            let ok = true;
            if (typeof carregarDadosDoBanco === "function") {
                ok = await carregarDadosDoBanco();
            } else {
                render();
            }

            setTimeout(() => {
                pullIndicator.style.height = "0px";
                pullIndicator.style.opacity = "0";
                spinner.classList.remove("spinning");
                if (ok) mostrarToastSucesso("Lista atualizada.");
            }, 400);
        } else {
            pullIndicator.style.height = "0px";
            pullIndicator.style.opacity = "0";
        }
        startY = 0;
    });
}

function isOverlayOpen(id) {
    const el = document.getElementById(id);
    return el && el.style.display === "flex";
}

document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (isOverlayOpen("modalLancamento")) {
        fecharModal();
        e.preventDefault();
        return;
    }
    if (isOverlayOpen("modalConfirmarFixos")) {
        fecharModalConfirmarFixos();
        e.preventDefault();
        return;
    }
    if (isOverlayOpen("modalConfirmarExclusao")) {
        fecharConfirmacao();
        e.preventDefault();
        return;
    }
    if (isOverlayOpen("modalConfigFixos")) {
        fecharModalFixos();
        e.preventDefault();
        return;
    }
    if (isOverlayOpen("modalEdicao")) {
        fecharModalEdicao();
        e.preventDefault();
        return;
    }
    const metas = document.getElementById("modalMetas");
    if (metas && metas.style.display === "flex") {
        toggleMetasFlutuante();
        e.preventDefault();
    }
});

applyStoredTheme();

function initPaginaModelos() {
    const form = document.getElementById("formModeloFixo");
    const btnSalvar = document.getElementById("btnAdicionarModelo");
    const btnLimpar = document.getElementById("btnLimparModelo");

    if (typeof carregarDadosDoBanco === "function") {
        void carregarDadosDoBanco().finally(() => {
            renderizarListaModelos();
        });
    } else {
        renderizarListaModelos();
    }

    if (form) {
        form.addEventListener("submit", (event) => {
            event.preventDefault();
            adicionarNovoModeloFixo();
        });
    }

    if (btnLimpar) {
        btnLimpar.addEventListener("click", limparFormularioModeloFixo);
    }
    // Removido o listener duplicado do btnSalvar
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPaginaModelos);
} else {
    initPaginaModelos();
}

(function syncFurtivoIcon() {
    const btn = document.getElementById("btnFurtivo");
    if (btn) btn.classList.toggle("is-blurring", modoFurtivo);
})();
