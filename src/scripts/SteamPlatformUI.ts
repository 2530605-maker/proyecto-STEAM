import * as BABYLON from "@babylonjs/core";
import * as GUI from "@babylonjs/gui";
import { SteamStateMachine, FlightLogRecord } from "./steam";
import type { TelemetryData } from "./physics";

export interface SteamPlatformController {
    steam: SteamStateMachine;
    updatePhasePills: () => void;
    openModal: (tab?: "lecciones" | "rubrica" | "bitacora" | "tutorial") => void;
    closeModal: () => void;
    setHudVisible: (visible: boolean) => void;
    pushTelemetrySample: (t: TelemetryData) => void;
    toggleChartPanel: () => void;
    setChartVisible: (visible: boolean) => void;
    showDebouncedAlert: (key: string, type: "success" | "info" | "warn", msg: string) => void;
}

/**
 * Builds the Rescue Orange High-Visibility Aerodynamic Canopy (Phase A - Arte & Diseño).
 * Reduces parasitic fuselage drag Cx from 0.42 down to 0.12.
 */
export function buildRescueCanopyMesh(scene: BABYLON.Scene, droneRoot: BABYLON.TransformNode): BABYLON.TransformNode {
    const canopyRoot = new BABYLON.TransformNode("rescueCanopyRoot", scene);
    canopyRoot.parent = droneRoot;
    canopyRoot.setEnabled(false);

    const orangeLexanMat = new BABYLON.PBRMaterial("rescueOrangeLexanMat", scene);
    orangeLexanMat.albedoColor = BABYLON.Color3.FromHexString("#FF3D00");
    orangeLexanMat.metallic = 0.22;
    orangeLexanMat.roughness = 0.14;
    if (orangeLexanMat.clearCoat) {
        orangeLexanMat.clearCoat.isEnabled = true;
        orangeLexanMat.clearCoat.intensity = 1.0;
        orangeLexanMat.clearCoat.roughness = 0.05;
    }

    const shell = BABYLON.MeshBuilder.CreateSphere("rescueShell", { diameterX: 0.24, diameterY: 0.11, diameterZ: 0.32, segments: 18 }, scene);
    shell.position.set(0, 0.055, 0);
    shell.material = orangeLexanMat;
    shell.parent = canopyRoot;

    // Dorsal aerodynamic fin with reflective white rescue stripe
    const fin = BABYLON.MeshBuilder.CreateBox("rescueFin", { width: 0.014, height: 0.055, depth: 0.12 }, scene);
    fin.position.set(0, 0.115, -0.06);
    fin.rotation.x = -0.25;
    fin.material = orangeLexanMat;
    fin.parent = canopyRoot;

    const stripeMat = new BABYLON.StandardMaterial("rescueStripeMat", scene);
    stripeMat.emissiveColor = new BABYLON.Color3(0.95, 0.98, 1.0);
    const stripe = BABYLON.MeshBuilder.CreateBox("rescueStripe", { width: 0.245, height: 0.012, depth: 0.04 }, scene);
    stripe.position.set(0, 0.058, 0.02);
    stripe.material = stripeMat;
    stripe.parent = canopyRoot;

    // Optical FLIR Thermal Dome mounted under nose
    const domeMat = new BABYLON.PBRMaterial("flirDomeMat", scene);
    domeMat.albedoColor = new BABYLON.Color3(0.05, 0.06, 0.08);
    domeMat.metallic = 0.9;
    domeMat.roughness = 0.08;
    const flirDome = BABYLON.MeshBuilder.CreateSphere("flirDome", { diameter: 0.055, segments: 12 }, scene);
    flirDome.position.set(0, -0.025, 0.12);
    flirDome.material = domeMat;
    flirDome.parent = canopyRoot;

    return canopyRoot;
}

export function createSteamPlatformUI(
    ui: GUI.AdvancedDynamicTexture,
    showToast: (type: "success" | "info" | "warn", msg: string) => void,
    onPhaseAction?: (phase: string) => void
): SteamPlatformController {
    const steam = new SteamStateMachine();
    steam.syncFromServer();

    // Debounced alert map so telemetry warnings never spam every frame
    const alertCooldowns: { [key: string]: number } = {};
    const showDebouncedAlert = (key: string, type: "success" | "info" | "warn", msg: string) => {
        const now = performance.now();
        if (alertCooldowns[key] && now - alertCooldowns[key] < 4500) return;
        alertCooldowns[key] = now;
        showToast(type, msg);
    };

    // ================= 1. TOP-LEFT STEAM PHASE BAR (M -> S -> E -> T -> A) =================
    const steamBar = new GUI.Rectangle("steamPhaseBar");
    steamBar.width = "370px";
    steamBar.height = "58px";
    steamBar.cornerRadius = 8;
    steamBar.thickness = 1.2;
    steamBar.color = "rgba(0, 229, 255, 0.45)";
    steamBar.background = "rgba(6, 12, 28, 0.92)";
    steamBar.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
    steamBar.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
    steamBar.left = "18px";
    steamBar.top = "12px";
    steamBar.isPointerBlocker = true;
    ui.addControl(steamBar);

    const lblStudent = new GUI.TextBlock();
    lblStudent.text = steam.isTeacherMode
        ? `👨‍🏫 MODO PROFESOR • ALUMNO: ${steam.studentId}`
        : `🎓 RUTA STEAM • ALUMNO: ${steam.studentId}`;
    lblStudent.color = steam.isTeacherMode ? "#fbbf24" : "#38bdf8";
    lblStudent.fontSize = 9.5;
    lblStudent.fontStyle = "bold";
    lblStudent.top = "-17px";
    steamBar.addControl(lblStudent);

    const phaseStack = new GUI.StackPanel();
    phaseStack.isVertical = false;
    phaseStack.height = "26px";
    phaseStack.top = "10px";
    steamBar.addControl(phaseStack);

    const phaseBtns: { [phase: string]: { rect: GUI.Rectangle; txt: GUI.TextBlock } } = {};
    const phaseOrder = ["M", "S", "E", "T", "A"];

    phaseOrder.forEach((p) => {
        const b = new GUI.Rectangle("phasePill_" + p);
        b.width = "36px";
        b.height = "22px";
        b.cornerRadius = 4;
        b.thickness = 1;
        b.left = "2px";
        b.hoverCursor = "pointer";
        const t = new GUI.TextBlock();
        t.text = p;
        t.fontSize = 10;
        t.fontStyle = "bold";
        t.isHitTestVisible = false;
        b.addControl(t);
        b.onPointerClickObservable.add(() => {
            openModal("lecciones");
            if (onPhaseAction) onPhaseAction(p);
        });
        phaseStack.addControl(b);
        phaseBtns[p] = { rect: b, txt: t };
    });

    const makeBarQuickBtn = (label: string, w: string, bg: string, onClick: () => void) => {
        const b = new GUI.Rectangle();
        b.width = w;
        b.height = "22px";
        b.cornerRadius = 4;
        b.thickness = 1;
        b.color = "rgba(255,255,255,0.28)";
        b.background = bg;
        b.left = "5px";
        b.hoverCursor = "pointer";
        const t = new GUI.TextBlock();
        t.text = label;
        t.color = "#ffffff";
        t.fontSize = 9;
        t.fontStyle = "bold";
        t.isHitTestVisible = false;
        b.addControl(t);
        b.onPointerClickObservable.add(onClick);
        phaseStack.addControl(b);
        return b;
    };

    makeBarQuickBtn("📖 STEAM", "58px", "#0369a1", () => openModal("lecciones"));
    makeBarQuickBtn("📋 Bitácora", "64px", "#4338ca", () => openModal("bitacora"));
    makeBarQuickBtn("❓ Guía", "48px", "#334155", () => openModal("tutorial"));

    function updatePhasePills() {
        phaseOrder.forEach((p) => {
            const pd = steam.state.phaseData[p];
            const btn = phaseBtns[p];
            if (!btn || !pd) return;
            if (pd.completed) {
                btn.rect.background = "#065f46";
                btn.rect.color = "#34d399";
                btn.txt.color = "#ecfdf5";
                btn.txt.text = `✓${p}`;
            } else if (pd.unlocked) {
                btn.rect.background = "#0e7490";
                btn.rect.color = "#00e5ff";
                btn.txt.color = "#ffffff";
                btn.txt.text = p;
            } else {
                btn.rect.background = "#1e293b";
                btn.rect.color = "#475569";
                btn.txt.color = "#64748b";
                btn.txt.text = `🔒${p}`;
            }
        });
    }
    updatePhasePills();

    // ================= 2. REAL-TIME FLIGHT TELEMETRY OSCILLOSCOPE CHART =================
    const chartPanel = new GUI.Rectangle("telemetryChartPanel");
    chartPanel.width = "330px";
    chartPanel.height = "195px";
    chartPanel.cornerRadius = 8;
    chartPanel.thickness = 1.5;
    chartPanel.color = "#00e5ff";
    chartPanel.background = "rgba(4, 12, 28, 0.90)";
    chartPanel.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
    chartPanel.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_BOTTOM;
    chartPanel.left = "-18px";
    chartPanel.top = "-18px";
    chartPanel.isVisible = false;
    ui.addControl(chartPanel);

    const chartTitle = new GUI.TextBlock();
    chartTitle.text = "📈 OSCILOSCOPIO TELEMETRÍA EN VIVO";
    chartTitle.color = "#00e5ff";
    chartTitle.fontSize = 10.5;
    chartTitle.fontStyle = "bold";
    chartTitle.top = "-82px";
    chartPanel.addControl(chartTitle);

    const chartLegend = new GUI.TextBlock();
    chartLegend.text = "■ Altitud (m)   ■ Voltaje (V)   ■ Corriente (A)   ■ Temp (°C)";
    chartLegend.color = "#cbd5e1";
    chartLegend.fontSize = 8.5;
    chartLegend.top = "-65px";
    chartPanel.addControl(chartLegend);

    const chartImg = new GUI.Image("telemetryChartCanvas", "");
    chartImg.width = "304px";
    chartImg.height = "132px";
    chartImg.top = "14px";
    chartPanel.addControl(chartImg);

    const offCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    if (offCanvas) {
        offCanvas.width = 304;
        offCanvas.height = 132;
    }

    const historyAlt: number[] = [];
    const historyVolt: number[] = [];
    const historyAmps: number[] = [];
    const historyTemp: number[] = [];
    let lastChartDraw = 0;

    function pushTelemetrySample(t: TelemetryData) {
        historyAlt.push(t.altitude);
        historyVolt.push(t.voltage);
        historyAmps.push(t.current);
        historyTemp.push(t.batteryTemp);
        if (historyAlt.length > 75) {
            historyAlt.shift();
            historyVolt.shift();
            historyAmps.shift();
            historyTemp.shift();
        }
        const now = performance.now();
        if (!chartPanel.isVisible || !offCanvas || now - lastChartDraw < 140) return;
        lastChartDraw = now;

        const ctx = offCanvas.getContext("2d");
        if (!ctx) return;

        ctx.fillStyle = "#061021";
        ctx.fillRect(0, 0, 304, 132);

        // Grid
        ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
        ctx.lineWidth = 1;
        for (let y = 22; y < 132; y += 22) {
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(304, y); ctx.stroke();
        }
        for (let x = 38; x < 304; x += 38) {
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 132); ctx.stroke();
        }

        const drawCurve = (arr: number[], maxVal: number, color: string) => {
            if (arr.length < 2) return;
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            arr.forEach((val, idx) => {
                const x = (idx / 74) * 300 + 2;
                const norm = Math.max(0, Math.min(1, val / maxVal));
                const y = 126 - norm * 116;
                if (idx === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            });
            ctx.stroke();
        };

        drawCurve(historyAlt, 40, "#38bdf8");
        drawCurve(historyVolt, 60, "#4ade80");
        drawCurve(historyAmps, 120, "#facc15");
        drawCurve(historyTemp, 90, "#f97316");

        chartImg.source = offCanvas.toDataURL();
    }

    // ================= 3. MODAL STEAM: LECCIONES, RÚBRICAS, BITÁCORA Y TUTORIAL =================
    const modal = new GUI.Rectangle("steamPlatformModal");
    modal.width = "760px";
    modal.height = "520px";
    modal.cornerRadius = 12;
    modal.thickness = 2;
    modal.color = "#00e5ff";
    modal.background = "rgba(6, 12, 26, 0.97)";
    modal.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
    modal.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
    modal.isVisible = false;
    modal.isPointerBlocker = true;
    ui.addControl(modal);

    const modalHeader = new GUI.TextBlock();
    modalHeader.text = "🎓 PLATAFORMA EDUCATIVA STEAM • CONTRATO, RÚBRICA Y BITÁCORA";
    modalHeader.color = "#00e5ff";
    modalHeader.fontSize = 13;
    modalHeader.fontStyle = "bold";
    modalHeader.top = "-232px";
    modal.addControl(modalHeader);

    const tabRow = new GUI.StackPanel();
    tabRow.isVertical = false;
    tabRow.height = "32px";
    tabRow.top = "-198px";
    modal.addControl(tabRow);

    const modalBody = new GUI.ScrollViewer("steamModalScroll");
    modalBody.width = "710px";
    modalBody.height = "370px";
    modalBody.top = "12px";
    modalBody.thickness = 1;
    modalBody.color = "rgba(0, 229, 255, 0.25)";
    modalBody.background = "rgba(10, 18, 36, 0.85)";
    modal.addControl(modalBody);

    const modalContentTxt = new GUI.TextBlock();
    modalContentTxt.text = "Cargando currículo STEAM...";
    modalContentTxt.color = "#e2e8f0";
    modalContentTxt.fontSize = 11.5;
    modalContentTxt.textWrapping = true;
    modalContentTxt.resizeToFit = true;
    modalContentTxt.width = "680px";
    modalContentTxt.paddingLeft = "14px";
    modalContentTxt.paddingRight = "14px";
    modalContentTxt.paddingTop = "12px";
    modalContentTxt.paddingBottom = "12px";
    modalContentTxt.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
    modalContentTxt.textVerticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
    modalBody.addControl(modalContentTxt);

    const modalFooterRow = new GUI.StackPanel();
    modalFooterRow.isVertical = false;
    modalFooterRow.height = "34px";
    modalFooterRow.top = "224px";
    modal.addControl(modalFooterRow);

    let lessonsData: any = null;
    let objectivesData: any = null;
    let rubricsData: any = null;
    let currentModuleIdx = 0;
    let currentQuestionIdx = 0;

    async function ensureContractsLoaded() {
        if (lessonsData && objectivesData && rubricsData) return;
        try {
            const [l, o, r] = await Promise.all([
                fetch("/lecciones.json").then(res => res.json()),
                fetch("/objectives.json").then(res => res.json()),
                fetch("/rubrics.json").then(res => res.json())
            ]);
            lessonsData = l;
            objectivesData = o;
            rubricsData = r;
        } catch (e) {
            console.warn("Error cargando contratos JSON:", e);
        }
    }

    const makeModalBtn = (parent: GUI.StackPanel, text: string, w: string, bg: string, onClick: () => void) => {
        const b = new GUI.Rectangle();
        b.width = w;
        b.height = "28px";
        b.cornerRadius = 6;
        b.thickness = 1;
        b.color = "rgba(255,255,255,0.28)";
        b.background = bg;
        b.left = "4px";
        b.hoverCursor = "pointer";
        const t = new GUI.TextBlock();
        t.text = text;
        t.color = "#ffffff";
        t.fontSize = 10;
        t.fontStyle = "bold";
        t.isHitTestVisible = false;
        b.addControl(t);
        b.onPointerClickObservable.add(onClick);
        parent.addControl(b);
        return b;
    };

    function clearFooter() {
        modalFooterRow.clearControls();
    }

    function renderLessonsTab() {
        clearFooter();
        if (!lessonsData || !Array.isArray(lessonsData.modules)) {
            modalContentTxt.text = "Cargando lecciones desde /lecciones.json...";
            return;
        }
        const mod = lessonsData.modules[currentModuleIdx] || lessonsData.modules[0];
        const q = (mod.questions && mod.questions[currentQuestionIdx]) || (mod.questions && mod.questions[0]);
        const pd = steam.state.phaseData[mod.phase];
        const phaseStatus = pd?.completed ? "✅ COMPLETADA" : (pd?.unlocked ? "🔓 DISPONIBLE" : "🔒 BLOQUEADA (Completa fase previa)");

        let text = `MÓDULO ${currentModuleIdx + 1}/${lessonsData.modules.length} • FASE ${mod.phase} (${phaseStatus})\n`;
        text += `📌 ${mod.title}\n\n`;
        text += `📖 TEORÍA:\n${mod.theory}\n\n`;
        if (q) {
            text += `📝 EVALUACIÓN RÁPIDA (Selecciona la opción correcta abajo):\n${q.question}\n\n`;
            q.options.forEach((opt: string, oi: number) => {
                text += `  [${String.fromCharCode(65 + oi)}] ${opt}\n`;
            });
        }
        modalContentTxt.text = text;

        makeModalBtn(modalFooterRow, "◀ Mód. Ant.", "90px", "#334155", () => {
            currentModuleIdx = (currentModuleIdx - 1 + lessonsData.modules.length) % lessonsData.modules.length;
            currentQuestionIdx = 0;
            renderLessonsTab();
        });
        makeModalBtn(modalFooterRow, "Mód. Sig. ▶", "90px", "#334155", () => {
            currentModuleIdx = (currentModuleIdx + 1) % lessonsData.modules.length;
            currentQuestionIdx = 0;
            renderLessonsTab();
        });

        if (q && Array.isArray(q.options)) {
            q.options.forEach((_: string, oi: number) => {
                const letter = String.fromCharCode(65 + oi);
                makeModalBtn(modalFooterRow, `Resp. ${letter}`, "68px", "#0284c7", () => {
                    const isCorrect = oi === q.correct_index;
                    const eventData = { moduleId: mod.id, questionId: q.id, chosen: oi, correct: isCorrect };
                    if (mod.phase === "M") steam.emitMatematicasIntento(eventData);
                    else if (mod.phase === "S") steam.emitCienciaIntento(eventData);
                    else if (mod.phase === "E") steam.emitObjetoColocado(eventData);
                    else steam.emitProgramaEjecutado(eventData);

                    if (isCorrect) {
                        steam.completePhase(mod.phase, 100);
                        updatePhasePills();
                        showToast("success", `✅ ¡Correcto! Fase ${mod.phase} aprobada. ${q.explanation}`);
                        if (mod.questions && currentQuestionIdx < mod.questions.length - 1) {
                            currentQuestionIdx++;
                        } else {
                            currentModuleIdx = (currentModuleIdx + 1) % lessonsData.modules.length;
                            currentQuestionIdx = 0;
                        }
                        renderLessonsTab();
                    } else {
                        showToast("warn", "❌ Respuesta incorrecta. Revisa la teoría e inténtalo de nuevo.");
                    }
                });
            });
        }
        makeModalBtn(modalFooterRow, "✖ Cerrar", "80px", "#991b1b", closeModal);
    }

    function renderRubricTab() {
        clearFooter();
        let text = "🎯 OBJETIVOS EVALUABLES & RÚBRICA ANALÍTICA STEAM\n\n";
        if (objectivesData && Array.isArray(objectivesData.competencies)) {
            objectivesData.competencies.forEach((c: any) => {
                text += `• [${c.phase}] ${c.code} — ${c.title} (${c.bloom_level})\n  ${c.description}\n`;
                if (Array.isArray(c.criteria)) {
                    c.criteria.forEach((cr: string) => { text += `    - ${cr}\n`; });
                }
                text += "\n";
            });
        }
        if (rubricsData && Array.isArray(rubricsData.rubric_items)) {
            text += "📊 CRITERIOS DE RÚBRICA:\n";
            rubricsData.rubric_items.forEach((r: any) => {
                text += `\n[Fase ${r.phase} - ${r.weight_pct}%] ${r.competency}:\n`;
                text += `  • Competente: ${r.descriptors?.competente || ""}\n`;
                text += `  • Sobresaliente: ${r.descriptors?.sobresaliente || ""}\n`;
            });
        }
        modalContentTxt.text = text;
        makeModalBtn(modalFooterRow, "🌐 Abrir Catálogo (/proyectos.html)", "210px", "#0369a1", () => {
            if (typeof window !== "undefined") window.open("/proyectos.html", "_blank");
        });
        makeModalBtn(modalFooterRow, "✖ Cerrar", "90px", "#991b1b", closeModal);
    }

    function renderBitacoraTab() {
        clearFooter();
        const logs: FlightLogRecord[] = steam.getFlightLogs();
        let text = `📋 BITÁCORA PERSISTENTE DE VUELOS • ALUMNO: ${steam.studentId}\n`;
        text += `Proyecto ID: ${steam.proyectoId}\n\n`;
        if (logs.length === 0) {
            text += "Aún no hay vuelos registrados en esta sesión.\nRealiza un vuelo en el simulador exterior y aterriza para registrar tu telemetría y puntaje.";
        } else {
            logs.slice(0, 15).forEach((l, i) => {
                text += `${i + 1}. [${l.date.slice(0, 19).replace("T", " ")}] Dron: ${l.droneModel}\n`;
                text += `   Duración: ${l.durationSeconds}s | Salud: ${l.finalHealth}% | Incendios apagados: ${l.firesExtinguished} | Score: ${l.score} pts (${l.success ? "ÉXITO" : "INCOMPLETO"})\n\n`;
            });
        }
        modalContentTxt.text = text;
        makeModalBtn(modalFooterRow, "⬇ Exportar JSON", "130px", "#047857", () => {
            if (typeof document === "undefined") return;
            const blob = new Blob([JSON.stringify(logs, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `bitacora_${steam.studentId}.json`;
            a.click();
            URL.revokeObjectURL(url);
            showToast("success", "✓ Bitácora exportada en formato JSON.");
        });
        makeModalBtn(modalFooterRow, "✖ Cerrar", "90px", "#991b1b", closeModal);
    }

    function renderTutorialTab() {
        clearFooter();
        modalContentTxt.text =
`❓ GUÍA RÁPIDA DEL SIMULADOR DE INGENIERÍA DE DRONES (STEAM)

1. RUTA STEAM SECUENCIAL (M → S → E → T → A):
   • [M] Matemáticas: Calcula Empuje/Peso (TWR ≥ 2.0) e inercias (Ixx, Iyy, Izz).
   • [S] Ciencias: Evalúa densidad del aire por temperatura, mapa térmico FLIR y curva Thevenin LiPo.
   • [E] Ingeniería: Arrastra las piezas compatibles desde la Mesa de Herramientas (32 piezas mixtas) hacia el tapete central. Las piezas de otro chasis mostrarán error de incompatibilidad.
   • [T] Tecnología: Ejecuta vuelo manual o autónomo (Waypoints / Loiter / RTL), activa el escáner LiDAR y descarga retardante sobre focos de incendio forestal.
   • [A] Arte & Diseño: Equipa la Carcasa Aerodinámica de Rescate Naranja (#FF3D00 PBR) para reducir el arrastre frontal (Cx = 0.12).

2. CONTROLES DE VUELO EXTERIOR (6-DOF):
   • [W / S] o Flechas ↑ ↓: Avanzar / retroceder (cabeceo)
   • [A / D] o Flechas ← →: Desplazamiento lateral (alabeo)
   • [Espacio / C]: Ascender / descender altitud
   • [Q / E]: Rotar dirección (guiñada)
   • [F] o botón 💦 Retardante: Descargar retardante químico sobre incendios
   • [T] o botón 🌡️ Térmica: Activar vista infrarroja FLIR Ironbow
   • [L] o botón 📡 LiDAR: Encender / apagar haz escáner LiDAR
   • [Esc]: Regresar al banco de taller`;
        makeModalBtn(modalFooterRow, "✖ Cerrar", "90px", "#991b1b", closeModal);
    }

    makeModalBtn(tabRow, "📖 Lecciones (M-A)", "145px", "#0284c7", () => openModal("lecciones"));
    makeModalBtn(tabRow, "🎯 Objetivos & Rúbrica", "155px", "#0f766e", () => openModal("rubrica"));
    makeModalBtn(tabRow, "📋 Bitácora Vuelos", "140px", "#4338ca", () => openModal("bitacora"));
    makeModalBtn(tabRow, "❓ Tutorial", "105px", "#475569", () => openModal("tutorial"));
    makeModalBtn(tabRow, "✕", "36px", "#991b1b", closeModal);

    async function openModal(tab: "lecciones" | "rubrica" | "bitacora" | "tutorial" = "lecciones") {
        modal.isVisible = true;
        await ensureContractsLoaded();
        if (tab === "lecciones") renderLessonsTab();
        else if (tab === "rubrica") renderRubricTab();
        else if (tab === "bitacora") renderBitacoraTab();
        else renderTutorialTab();
    }

    function closeModal() {
        modal.isVisible = false;
    }

    function setHudVisible(visible: boolean) {
        steamBar.isVisible = visible;
    }

    function toggleChartPanel() {
        chartPanel.isVisible = !chartPanel.isVisible;
    }

    function setChartVisible(visible: boolean) {
        chartPanel.isVisible = visible;
    }

    return {
        steam,
        updatePhasePills,
        openModal,
        closeModal,
        setHudVisible,
        pushTelemetrySample,
        toggleChartPanel,
        setChartVisible,
        showDebouncedAlert
    };
}
