import * as BABYLON from "@babylonjs/core";
import * as GUI from "@babylonjs/gui";
import { IScript } from "babylonjs-editor-tools";
import { createOutdoorFlightEnvironment, OutdoorFlightSystem } from "./OutdoorFlightEnv";
import { DronePhysicsEngine } from "./physics";
import { buildRescueCanopyMesh, createSteamPlatformUI, SteamPlatformController } from "./SteamPlatformUI";

/**
 * SIMULADOR DE INGENIERÍA Y TALLER DE ENSAMBLAJE 3D DE DRONES
 * - Visuales PBR y texturas procedurales de alta fidelidad (adiós aspecto Lego).
 * - Múltiples prototipos: DRL Racer4 Pro, DJI Matrice 350 RTK, Zipline / Milvus VTOL, Titan Agras Coaxial.
 * - Motor de detección de errores de vuelo y compatibilidad de ingeniería real.
 * - Modo de Inspección Aislada 3D individual por pieza con ficha técnica completa.
 */
export default class DronComponent implements IScript {
    public constructor(public mesh: any) { }

    public onStart(): void {
        const scene: BABYLON.Scene = this.mesh.getScene ? this.mesh.getScene() : this.mesh;
        const canvas = scene.getEngine().getRenderingCanvas();

        // Limpiar ambiente y evitar que se quemen los colores a blanco
        scene.clearColor = new BABYLON.Color4(0.10, 0.12, 0.16, 1.0);
        scene.ambientColor = new BABYLON.Color3(0.15, 0.16, 0.18);

        // Purgar inmediatamente cualquier cámara residual del template inicial (UniversalCamera a 500m)
        scene.cameras.slice().forEach(c => {
            if (c.name !== "dronWorkCam") {
                try {
                    c.detachControl();
                    c.dispose();
                } catch (e) {
                    console.warn("Camera cleanup:", e);
                }
            }
        });

        // Eliminar por completo el terreno de 102 km (Ground), cielo (sky) y sol (sun) del template
        const legacyGround = scene.getMeshByName("ground") || scene.getMeshByName("Ground");
        if (legacyGround) legacyGround.dispose();

        const legacySky = scene.getMeshByName("sky") || scene.getMeshByName("Sky");
        if (legacySky) legacySky.dispose();

        const legacySun = scene.getLightByName("sun") || scene.getLightByName("Sun");
        if (legacySun) legacySun.dispose();

        // Desactivar luces duplicadas que queman la mesa si existen
        scene.lights.forEach(l => {
            if (l.name !== "studioKey" && l.name !== "studioFill" && l.name !== "studioRim") {
                l.intensity = 0.25;
            }
        });

        // Escucha de redimensionado automático y pantalla completa para adaptarse al 100% del monitor
        window.addEventListener("resize", () => {
            scene.getEngine().resize();
        });
        document.addEventListener("fullscreenchange", () => {
            setTimeout(() => scene.getEngine().resize(), 100);
        });
        document.addEventListener("webkitfullscreenchange", () => {
            setTimeout(() => scene.getEngine().resize(), 100);
        });

        function toggleFullScreen() {
            try {
                const doc: any = document;
                const docEl: any = document.documentElement;
                if (!doc.fullscreenElement && !doc.webkitFullscreenElement && !doc.mozFullScreenElement && !doc.msFullscreenElement) {
                    if (docEl.requestFullscreen) docEl.requestFullscreen();
                    else if (docEl.webkitRequestFullscreen) docEl.webkitRequestFullscreen();
                    else if (docEl.mozRequestFullScreen) docEl.mozRequestFullScreen();
                    else if (docEl.msRequestFullscreen) docEl.msRequestFullscreen();
                } else {
                    if (doc.exitFullscreen) doc.exitFullscreen();
                    else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
                    else if (doc.mozCancelFullScreen) doc.mozCancelFullScreen();
                    else if (doc.msExitFullscreen) doc.msExitFullscreen();
                }
                setTimeout(() => scene.getEngine().resize(), 150);
            } catch (e) {
                console.warn("Fullscreen toggle error:", e);
            }
        }

        // ================= CÁMARA PRINCIPAL INTERACTIVA =================
        const camera = new BABYLON.ArcRotateCamera("dronWorkCam", -Math.PI / 2, Math.PI / 2.7, 2.10, new BABYLON.Vector3(-0.70, 0.14, 0.02), scene);
        if (canvas) {
            camera.attachControl(canvas, true);
        }
        camera.wheelPrecision = 60;
        camera.wheelDeltaPercentage = 0.025; // Zoom analógico progresivo ultra-suave sin saltos bruscos
        camera.inertia = 0.82;              // Amortiguación cinemática fluida (elimina tirones)
        camera.lowerRadiusLimit = 0.38;     // Permite acercarse a ver detalles de carbono sin entrar en la mesa
        camera.upperRadiusLimit = 3.2;      // Rango amplio de visualización
        camera.minZ = 0.005;                // 5 mm: NUNCA recorta piezas ni la plataforma al acercarse de frente
        camera.maxZ = 80.0;
        camera.lowerBetaLimit = 0.18;       // ~10°: Vista superior cenital sin invertir
        camera.upperBetaLimit = Math.PI / 2.05; // ~87°: Ángulo a ras de mesa sin atravesar la madera
        camera.panningSensibility = 1000;   // Permite paneo con clic derecho o dos dedos para navegar entre el dron y la mesa de herramientas
        scene.activeCamera = camera;
        scene.activeCameras = [camera];

        // ================= ILUMINACIÓN DE ESTUDIO / TALLER =================
        const studioKey = new BABYLON.DirectionalLight("studioKey", new BABYLON.Vector3(-1.2, -2.5, 1.0), scene);
        studioKey.position = new BABYLON.Vector3(3.5, 7.0, -3.5);
        studioKey.intensity = 1.1;

        const studioFill = new BABYLON.DirectionalLight("studioFill", new BABYLON.Vector3(1.5, -1.8, -1.2), scene);
        studioFill.position = new BABYLON.Vector3(-4.0, 5.0, 4.0);
        studioFill.intensity = 0.65;

        const studioRim = new BABYLON.HemisphericLight("studioRim", new BABYLON.Vector3(0, 1, 0), scene);
        studioRim.intensity = 0.65;
        studioRim.diffuse = new BABYLON.Color3(0.92, 0.94, 0.98);
        studioRim.groundColor = new BABYLON.Color3(0.18, 0.20, 0.24);

        const hl = new BABYLON.HighlightLayer("hl_dron", scene);

        // ================= GLOW LAYER & PIPELINE CINEMATOGRÁFICO NÍTIDO =================
        // GlowLayer sutil optimizado a 0.5 ratio (fluidez 60 FPS sin tirones)
        const glowLayer = new BABYLON.GlowLayer("glowLayer", scene, {
            mainTextureRatio: 0.5,
            blurKernelSize: 16
        });
        glowLayer.intensity = 0.40;

        // Pipeline de post-procesado DefaultRenderingPipeline con nitidez cristalina
        let pipeline: BABYLON.DefaultRenderingPipeline | null = null;
        try {
            pipeline = new BABYLON.DefaultRenderingPipeline("defaultPipeline", true, scene, [camera]);
            if (pipeline) {
                // Antialiasing MSAA 2x equilibrado para nitidez y 60 FPS estables
                pipeline.samples = 2;

                // ACES ToneMapping para contraste y rango dinámico profesional sin quemar colores
                scene.imageProcessingConfiguration.toneMappingEnabled = true;
                scene.imageProcessingConfiguration.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
                scene.imageProcessingConfiguration.contrast = 1.15;
                scene.imageProcessingConfiguration.exposure = 1.05;

                // Desactivar bloom a pantalla completa para evitar cualquier desenfoque o neblina (nitidez nativa 1:1)
                pipeline.bloomEnabled = false;

                // Viñeta muy suave en las esquinas
                pipeline.imageProcessing.vignetteEnabled = true;
                pipeline.imageProcessing.vignetteWeight = 0.8;
                pipeline.imageProcessing.vignetteStretch = 0.5;
                pipeline.imageProcessing.vignetteColor = new BABYLON.Color4(0.01, 0.02, 0.05, 0.0);

                // Desactivar aberración cromática (era la causa del efecto borroso y doble contorno)
                pipeline.chromaticAberrationEnabled = false;
            }
        } catch (e) {
            console.warn("Pipeline de post-procesado en modo fallback:", e);
        }

        // Generador de Sombras Suaves (Poisson Sampling - 60 FPS estables)
        let shadowGenerator: BABYLON.ShadowGenerator | null = null;
        try {
            shadowGenerator = new BABYLON.ShadowGenerator(512, studioKey);
            shadowGenerator.usePoissonSampling = true;
            shadowGenerator.bias = 0.002;
        } catch (e) {
            console.warn("Shadow generator no disponible:", e);
        }

        // ================= GENERACIÓN DE MATERIALES REALISTAS (PBR) =================
        // 1. Fibra de Carbono 3K Auténtica (Tejido 2x2 Twill con micro-filamentos y ClearCoat aeroespacial)
        const carbonMat = new BABYLON.PBRMaterial("carbonMat", scene);
        carbonMat.metallic = 0.45;
        carbonMat.roughness = 0.26;
        carbonMat.albedoColor = new BABYLON.Color3(0.06, 0.06, 0.07);
        if (carbonMat.clearCoat) {
            carbonMat.clearCoat.isEnabled = true;
            carbonMat.clearCoat.intensity = 0.92;
            carbonMat.clearCoat.roughness = 0.06;
        }
        const carbonTex = new BABYLON.DynamicTexture("carbonTex", 512, scene, false);
        const cCtx = carbonTex.getContext();
        // Generador procedural de sarga 2x2 (Twill Weave 3K) con micro-hilos anisotrópicos
        cCtx.fillStyle = "#111215";
        cCtx.fillRect(0, 0, 512, 512);
        const towSize = 16;
        for (let x = 0; x < 512; x += towSize) {
            for (let y = 0; y < 512; y += towSize) {
                const cellX = Math.floor(x / towSize);
                const cellY = Math.floor(y / towSize);
                const isHorizontal = ((cellX + cellY) % 4 < 2);
                const baseTone = isHorizontal ? 24 : 36;
                for (let f = 0; f < towSize; f += 2) {
                    const gradient = Math.sin((f / towSize) * Math.PI) * 12;
                    const val = Math.min(255, Math.max(0, Math.round(baseTone + gradient)));
                    cCtx.fillStyle = `rgb(${val}, ${val + 1}, ${val + 3})`;
                    if (isHorizontal) {
                        cCtx.fillRect(x, y + f, towSize, 2);
                    } else {
                        cCtx.fillRect(x + f, y, 2, towSize);
                    }
                }
                // Sutiles líneas de separación entre haces de fibra (tows)
                cCtx.fillStyle = "rgba(4, 5, 6, 0.75)";
                cCtx.fillRect(x, y, towSize, 1);
                cCtx.fillRect(x, y, 1, towSize);
            }
        }
        carbonTex.update();
        carbonMat.albedoTexture = carbonTex;

        // Placa de Circuito Impreso PDB / FC (FR-4 Negro Mate con Pistas Doradas ENIG y Serigrafía)
        const pcbMat = new BABYLON.PBRMaterial("pcbMat", scene);
        pcbMat.metallic = 0.20;
        pcbMat.roughness = 0.38;
        pcbMat.albedoColor = new BABYLON.Color3(0.08, 0.09, 0.10);
        const pcbTex = new BABYLON.DynamicTexture("pcbTex", 512, scene, false);
        const pCtx = pcbTex.getContext();
        pCtx.fillStyle = "#0c0e12";
        pCtx.fillRect(0, 0, 512, 512);
        // Trazado de pistas de cobre serigrafiadas doradas (ENIG Gold Traces)
        pCtx.strokeStyle = "#c89b3c";
        pCtx.lineWidth = 3;
        for (let i = 0; i < 18; i++) {
            pCtx.beginPath();
            const sx = 40 + (i * 24);
            pCtx.moveTo(sx, 40);
            pCtx.lineTo(sx + 30, 120);
            pCtx.lineTo(sx + 30, 390);
            pCtx.lineTo(sx, 470);
            pCtx.stroke();
        }
        // Pads dorados de soldadura para variadores y alimentación
        pCtx.fillStyle = "#d4af37";
        for (let px of [60, 120, 380, 440]) {
            for (let py of [60, 100, 400, 440]) {
                pCtx.fillRect(px, py, 26, 18);
            }
        }
        // Serigrafía técnica blanca
        pCtx.fillStyle = "rgba(240, 245, 255, 0.85)";
        pCtx.font = "bold 16px monospace";
        pCtx.fillText("BAT+ [6S 25.2V]", 80, 240);
        pCtx.fillText("GND [MAIN]", 80, 270);
        pCtx.fillText("STM32F722 • 8K/8K DSHOT1200", 180, 255);
        pcbTex.update();
        pcbMat.albedoTexture = pcbTex;

        // Contactos Chapados en Oro 24K (Pines XT60, Conectores SMA, Pads)
        const goldContactMat = new BABYLON.PBRMaterial("goldContactMat", scene);
        goldContactMat.metallic = 0.98;
        goldContactMat.roughness = 0.12;
        goldContactMat.albedoColor = new BABYLON.Color3(0.96, 0.82, 0.32);

        // Titanio Grado 5 / Hardware M3 con sutil brillo irisado
        const titaniumMat = new BABYLON.PBRMaterial("titaniumMat", scene);
        titaniumMat.metallic = 0.94;
        titaniumMat.roughness = 0.20;
        titaniumMat.albedoColor = new BABYLON.Color3(0.68, 0.70, 0.74);

        // TPU 95A Flexible Rojo (Protectores de brazo, Aleta dorsal, Canopia)
        const tpuRedMat = new BABYLON.PBRMaterial("tpuRedMat", scene);
        tpuRedMat.metallic = 0.04;
        tpuRedMat.roughness = 0.48;
        tpuRedMat.albedoColor = new BABYLON.Color3(0.88, 0.08, 0.12);

        // TPU 95A Flexible Negro (Soportes antivibración, Almohadillas)
        const tpuBlackMat = new BABYLON.PBRMaterial("tpuBlackMat", scene);
        tpuBlackMat.metallic = 0.04;
        tpuBlackMat.roughness = 0.52;
        tpuBlackMat.albedoColor = new BABYLON.Color3(0.10, 0.11, 0.13);

        // Cristal Óptico Multicapa de Lente FPV con reflejo verde esmeralda / cian
        const lensGlassMat = new BABYLON.PBRMaterial("lensGlassMat", scene);
        lensGlassMat.metallic = 0.10;
        lensGlassMat.roughness = 0.02;
        lensGlassMat.albedoColor = new BABYLON.Color3(0.02, 0.35, 0.45);
        if (lensGlassMat.clearCoat) {
            lensGlassMat.clearCoat.isEnabled = true;
            lensGlassMat.clearCoat.intensity = 1.0;
            lensGlassMat.clearCoat.roughness = 0.01;
        }

        // Materiales específicos para los nuevos drones realistas (DJI Matrice, Zipline VTOL, Titan Agras)
        const matriceGreyMat = new BABYLON.PBRMaterial("matriceGreyMat", scene);
        matriceGreyMat.metallic = 0.28;
        matriceGreyMat.roughness = 0.38;
        matriceGreyMat.albedoColor = new BABYLON.Color3(0.12, 0.13, 0.16); // Gris grafito mate industrial IP55
        if (matriceGreyMat.clearCoat) {
            matriceGreyMat.clearCoat.isEnabled = true;
            matriceGreyMat.clearCoat.intensity = 0.40;
            matriceGreyMat.clearCoat.roughness = 0.20;
        }

        const vtolWhiteCompositeMat = new BABYLON.PBRMaterial("vtolWhiteCompositeMat", scene);
        vtolWhiteCompositeMat.metallic = 0.06;
        vtolWhiteCompositeMat.roughness = 0.12;
        vtolWhiteCompositeMat.albedoColor = new BABYLON.Color3(0.96, 0.97, 0.99); // Blanco composite aeroespacial de alto brillo
        if (vtolWhiteCompositeMat.clearCoat) {
            vtolWhiteCompositeMat.clearCoat.isEnabled = true;
            vtolWhiteCompositeMat.clearCoat.intensity = 0.95;
            vtolWhiteCompositeMat.clearCoat.roughness = 0.03;
        }

        const vtolRedDecalMat = new BABYLON.PBRMaterial("vtolRedDecalMat", scene);
        vtolRedDecalMat.metallic = 0.15;
        vtolRedDecalMat.roughness = 0.20;
        vtolRedDecalMat.albedoColor = new BABYLON.Color3(0.88, 0.10, 0.12); // Rojo competición Zipline / Milvus

        const agrasRedCanopyMat = new BABYLON.PBRMaterial("agrasRedCanopyMat", scene);
        agrasRedCanopyMat.metallic = 0.35;
        agrasRedCanopyMat.roughness = 0.12;
        agrasRedCanopyMat.albedoColor = new BABYLON.Color3(0.92, 0.09, 0.12); // Rojo brillante deportivo de canopia Agras Titan
        if (agrasRedCanopyMat.clearCoat) {
            agrasRedCanopyMat.clearCoat.isEnabled = true;
            agrasRedCanopyMat.clearCoat.intensity = 1.0;
            agrasRedCanopyMat.clearCoat.roughness = 0.02;
        }

        const parachuteFabricMat = new BABYLON.PBRMaterial("parachuteFabricMat", scene);
        parachuteFabricMat.metallic = 0.02;
        parachuteFabricMat.roughness = 0.65;
        parachuteFabricMat.albedoColor = new BABYLON.Color3(0.94, 0.95, 0.98);
        parachuteFabricMat.alpha = 0.88;

        const cargoBoxRedMat = new BABYLON.PBRMaterial("cargoBoxRedMat", scene);
        cargoBoxRedMat.metallic = 0.05;
        cargoBoxRedMat.roughness = 0.55;
        cargoBoxRedMat.albedoColor = new BABYLON.Color3(0.85, 0.12, 0.14); // Caja roja de suministros médicos Zipline

        // Conector XT60H Amarillo Nylon de alta temperatura
        const xt60YellowMat = new BABYLON.PBRMaterial("xt60YellowMat", scene);
        xt60YellowMat.metallic = 0.08;
        xt60YellowMat.roughness = 0.32;
        xt60YellowMat.albedoColor = new BABYLON.Color3(0.95, 0.80, 0.08);

        // Batería LiPo 6S Graphene con Placas Laterales de Aluminio y Gráficos Tattu R-Line v5.0
        const lipoGrapheneMat = new BABYLON.PBRMaterial("lipoGrapheneMat", scene);
        lipoGrapheneMat.metallic = 0.15;
        lipoGrapheneMat.roughness = 0.32;
        const lipoTex = new BABYLON.DynamicTexture("lipoGrapheneTex", 512, scene, false);
        const lpCtx = lipoTex.getContext();
        lpCtx.fillStyle = "#0c0d10";
        lpCtx.fillRect(0, 0, 512, 512);
        // Franjas de aluminio cepillado de protección lateral
        lpCtx.fillStyle = "#8a929e";
        lpCtx.fillRect(10, 10, 492, 50);
        lpCtx.fillRect(10, 452, 492, 50);
        // Logotipo y especificaciones de alta competición
        lpCtx.fillStyle = "#d4af37";
        lpCtx.font = "bold 34px Arial";
        lpCtx.fillText("TATTU R-LINE • V5.0", 40, 140);
        lpCtx.fillStyle = "#ffffff";
        lpCtx.font = "bold 64px Arial";
        lpCtx.fillText("1400 mAh", 40, 220);
        lpCtx.fillStyle = "#ff3b30";
        lpCtx.font = "bold 44px Arial";
        lpCtx.fillText("6S1P • 22.2V • 150C", 40, 285);
        lpCtx.fillStyle = "#94a3b8";
        lpCtx.font = "bold 26px Arial";
        lpCtx.fillText("31.08 Wh • 300C BURST (420A)", 40, 340);
        lpCtx.fillText("GRAPHENE ULTRA-LOW IR CELL", 40, 385);
        lipoTex.update();
        lipoGrapheneMat.albedoTexture = lipoTex;

        // 2. Aluminio CNC Anodizado Rojo con Anisotropía de Torno CNC
        const redCncMat = new BABYLON.PBRMaterial("redCncMat", scene);
        redCncMat.metallic = 0.92;
        redCncMat.roughness = 0.18;
        redCncMat.albedoColor = new BABYLON.Color3(0.85, 0.08, 0.12);
        if (redCncMat.anisotropy) {
            redCncMat.anisotropy.isEnabled = true;
            redCncMat.anisotropy.intensity = 0.85;
            redCncMat.anisotropy.direction = new BABYLON.Vector2(1, 0);
        }

        // 3. Acero Inoxidable y Tornillería Allen M3 con Brillo Metálico
        const steelMat = new BABYLON.PBRMaterial("steelMat", scene);
        steelMat.metallic = 0.96;
        steelMat.roughness = 0.16;
        steelMat.albedoColor = new BABYLON.Color3(0.84, 0.86, 0.90);
        if (steelMat.anisotropy) {
            steelMat.anisotropy.isEnabled = true;
            steelMat.anisotropy.intensity = 0.6;
        }

        // 4. Cobre Puro OFC (Bobinados de motor)
        const copperMat = new BABYLON.PBRMaterial("copperMat", scene);
        copperMat.metallic = 0.90;
        copperMat.roughness = 0.28;
        copperMat.albedoColor = new BABYLON.Color3(0.92, 0.45, 0.15);

        // 5. Latón Naval (Boquillas y casquillos)
        const brassMat = new BABYLON.PBRMaterial("brassMat", scene);
        brassMat.metallic = 0.85;
        brassMat.roughness = 0.30;
        brassMat.albedoColor = new BABYLON.Color3(0.92, 0.78, 0.22);

        // 6. Polímero Pixhawk (Policarbonato negro mate anti-reflejo)
        const polymerMat = new BABYLON.PBRMaterial("polymerMat", scene);
        polymerMat.metallic = 0.05;
        polymerMat.roughness = 0.65;
        polymerMat.albedoColor = new BABYLON.Color3(0.12, 0.13, 0.15);

        // 7. Batería LiPo (Funda termorretráctil azul con etiqueta técnica dorada)
        const lipoMat = new BABYLON.PBRMaterial("lipoMat", scene);
        lipoMat.metallic = 0.10;
        lipoMat.roughness = 0.40;
        lipoMat.albedoColor = new BABYLON.Color3(0.08, 0.25, 0.68);

        const lipoLabelMat = new BABYLON.StandardMaterial("lipoLabelMat", scene);
        const lTex = new BABYLON.DynamicTexture("lTex", 512, scene, false);
        const lCtx = lTex.getContext();
        lCtx.fillStyle = "#ffb300";
        lCtx.fillRect(0, 0, 512, 512);
        lCtx.fillStyle = "#000000";
        lCtx.font = "bold 44px Arial";
        lCtx.fillText("LiPo 3S 11.1V", 40, 90);
        lCtx.font = "bold 70px Arial";
        lCtx.fillText("5000 mAh", 40, 180);
        lCtx.font = "bold 38px Arial";
        lCtx.fillText("35C DISCHARGE (175A)", 40, 250);
        lCtx.fillText("55.5 Wh • XT60", 40, 310);
        lTex.update();
        lipoLabelMat.diffuseTexture = lTex;

        // 8. Tanque Extintor Epóxico
        const tankMat = new BABYLON.PBRMaterial("tankMat", scene);
        tankMat.metallic = 0.30;
        tankMat.roughness = 0.25;
        tankMat.albedoColor = new BABYLON.Color3(0.85, 0.06, 0.08);

        // 9. Hélices de Fibra Compuesta CW y CCW
        const propCwMat = new BABYLON.PBRMaterial("propCwMat", scene);
        propCwMat.metallic = 0.50;
        propCwMat.roughness = 0.30;
        propCwMat.albedoColor = new BABYLON.Color3(0.98, 0.45, 0.05);

        const propCcwMat = new BABYLON.PBRMaterial("propCcwMat", scene);
        propCcwMat.metallic = 0.50;
        propCcwMat.roughness = 0.30;
        propCcwMat.albedoColor = new BABYLON.Color3(0.05, 0.65, 0.98);

        // Material Policarbonato Reforzado de Alto Brillo para Hélices FPV de Competición
        const propPolyMat = new BABYLON.PBRMaterial("propPolyMat", scene);
        propPolyMat.metallic = 0.08;
        propPolyMat.roughness = 0.12;
        propPolyMat.albedoColor = new BABYLON.Color3(0.07, 0.08, 0.10);
        if (propPolyMat.clearCoat) {
            propPolyMat.clearCoat.isEnabled = true;
            propPolyMat.clearCoat.intensity = 0.95;
            propPolyMat.clearCoat.roughness = 0.04;
        }

        // Franja metálica plateada de punta aerodinámica (Estilo DJI 9453F / Autel)
        const propSilverTipMat = new BABYLON.PBRMaterial("propSilverTipMat", scene);
        propSilverTipMat.metallic = 0.98;
        propSilverTipMat.roughness = 0.10;
        propSilverTipMat.albedoColor = new BABYLON.Color3(0.92, 0.94, 0.97);

        // Cables trifásicos de silicona de motor (AWG14 Negro / Rojo / Azul)
        const wireMatRed = new BABYLON.PBRMaterial("wireMatRed", scene);
        wireMatRed.metallic = 0.05;
        wireMatRed.roughness = 0.55;
        wireMatRed.albedoColor = new BABYLON.Color3(0.85, 0.10, 0.12);

        const wireMatBlack = new BABYLON.PBRMaterial("wireMatBlack", scene);
        wireMatBlack.metallic = 0.05;
        wireMatBlack.roughness = 0.55;
        wireMatBlack.albedoColor = new BABYLON.Color3(0.10, 0.11, 0.12);

        const wireMatBlue = new BABYLON.PBRMaterial("wireMatBlue", scene);
        wireMatBlue.metallic = 0.05;
        wireMatBlue.roughness = 0.55;
        wireMatBlue.albedoColor = new BABYLON.Color3(0.08, 0.35, 0.85);

        // Aluminio CNC Anodizado Negro Satinado para abrazaderas
        const cncAnodizedBlackMat = new BABYLON.PBRMaterial("cncAnodizedBlackMat", scene);
        cncAnodizedBlackMat.metallic = 0.88;
        cncAnodizedBlackMat.roughness = 0.22;
        cncAnodizedBlackMat.albedoColor = new BABYLON.Color3(0.14, 0.15, 0.18);

        // ================= MATERIALES EMISIVOS CON BLOOM (LEDS & VECTORES) =================
        const ledGreenMat = new BABYLON.StandardMaterial("ledGreenMat", scene);
        ledGreenMat.emissiveColor = new BABYLON.Color3(0.0, 1.0, 0.25);
        ledGreenMat.diffuseColor = new BABYLON.Color3(0.0, 0.8, 0.2);

        const ledRedMat = new BABYLON.StandardMaterial("ledRedMat", scene);
        ledRedMat.emissiveColor = new BABYLON.Color3(1.0, 0.05, 0.1);
        ledRedMat.diffuseColor = new BABYLON.Color3(0.8, 0.05, 0.1);

        const ledStrobeWhiteMat = new BABYLON.StandardMaterial("ledStrobeWhiteMat", scene);
        ledStrobeWhiteMat.emissiveColor = new BABYLON.Color3(1.0, 1.0, 1.0);
        ledStrobeWhiteMat.diffuseColor = new BABYLON.Color3(1.0, 1.0, 1.0);

        const aeroVectorMat = new BABYLON.StandardMaterial("aeroVectorMat", scene);
        aeroVectorMat.emissiveColor = new BABYLON.Color3(0.0, 0.9, 1.0);
        aeroVectorMat.diffuseColor = new BABYLON.Color3(0.0, 0.7, 0.9);

        const aeroVortexMat = new BABYLON.StandardMaterial("aeroVortexMat", scene);
        aeroVortexMat.emissiveColor = new BABYLON.Color3(0.08, 0.65, 1.0);
        aeroVortexMat.diffuseColor = new BABYLON.Color3(0.0, 0.4, 0.8);
        aeroVortexMat.alpha = 0.75;

        const propWhiteMat = new BABYLON.PBRMaterial("propWhiteMat", scene);
        propWhiteMat.metallic = 0.15;
        propWhiteMat.roughness = 0.20;
        propWhiteMat.albedoColor = new BABYLON.Color3(0.96, 0.97, 0.99);

        const ledDotMat = new BABYLON.StandardMaterial("ledDotMat", scene);
        ledDotMat.emissiveColor = new BABYLON.Color3(0.95, 0.98, 1.0);
        ledDotMat.diffuseColor = new BABYLON.Color3(1.0, 1.0, 1.0);

        // ================= BANCO DE TRABAJO DE MADERA REALISTA ESTILO DRL =================
        const workbenchRoot = new BABYLON.TransformNode("workbenchRoot", scene);
        const tableTop = BABYLON.MeshBuilder.CreateBox("tableTop", { width: 2.7, height: 0.05, depth: 1.7 }, scene);
        tableTop.position.set(0, -0.025, 0);
        tableTop.parent = workbenchRoot;

        const woodMat = new BABYLON.PBRMaterial("woodMat", scene);
        woodMat.metallic = 0.04;
        woodMat.roughness = 0.36;
        const woodTex = new BABYLON.DynamicTexture("woodTex", 1024, scene, false);
        const wCtx = woodTex.getContext();
        wCtx.fillStyle = "#8a5d3b";
        wCtx.fillRect(0, 0, 1024, 1024);
        for (let i = 0; i < 1024; i += 4) {
            const alpha = 0.05 + 0.08 * Math.sin(i * 0.04) * Math.cos(i * 0.015);
            wCtx.fillStyle = `rgba(55, 32, 14, ${alpha})`;
            wCtx.fillRect(0, i, 1024, 3);
        }
        wCtx.fillStyle = "rgba(40, 22, 10, 0.12)";
        (wCtx as any).beginPath();
        if ((wCtx as any).ellipse) {
            (wCtx as any).ellipse(320, 240, 120, 18, 0.08, 0, Math.PI * 2);
            (wCtx as any).fill();
            (wCtx as any).beginPath();
            (wCtx as any).ellipse(780, 680, 140, 22, -0.05, 0, Math.PI * 2);
            (wCtx as any).fill();
        }
        woodTex.update();
        woodMat.albedoTexture = woodTex;
        tableTop.material = woodMat;
        tableTop.receiveShadows = true;

        // Alfombrilla de corte de modelismo azul autocurable estilo DRL (Cutting Mat)
        const cuttingMat = BABYLON.MeshBuilder.CreateBox("cuttingMat", { width: 1.25, height: 0.008, depth: 0.88 }, scene);
        cuttingMat.position.set(0, 0.004, 0.02);
        cuttingMat.parent = workbenchRoot;
        cuttingMat.receiveShadows = true;

        const cutTex = new BABYLON.DynamicTexture("cutTex", 1024, scene, false);
        const cCtxMat = cutTex.getContext();
        cCtxMat.fillStyle = "#0284c7";
        cCtxMat.fillRect(0, 0, 1024, 1024);

        // Cuadrícula milimétrica blanca fina
        cCtxMat.strokeStyle = "rgba(255, 255, 255, 0.28)";
        cCtxMat.lineWidth = 1;
        for (let g = 0; g <= 1024; g += 32) {
            cCtxMat.beginPath();
            cCtxMat.moveTo(g, 0); cCtxMat.lineTo(g, 1024);
            cCtxMat.moveTo(0, g); cCtxMat.lineTo(1024, g);
            cCtxMat.stroke();
        }

        // Cuadrícula mayor cada 50mm
        cCtxMat.strokeStyle = "rgba(255, 255, 255, 0.70)";
        cCtxMat.lineWidth = 2.5;
        for (let g = 0; g <= 1024; g += 160) {
            cCtxMat.beginPath();
            cCtxMat.moveTo(g, 0); cCtxMat.lineTo(g, 1024);
            cCtxMat.moveTo(0, g); cCtxMat.lineTo(1024, g);
            cCtxMat.stroke();
        }

        // Guías angulares 45°
        cCtxMat.strokeStyle = "rgba(255, 255, 255, 0.50)";
        cCtxMat.lineWidth = 1.5;
        cCtxMat.beginPath();
        cCtxMat.moveTo(0, 0); cCtxMat.lineTo(1024, 1024);
        cCtxMat.moveTo(1024, 0); cCtxMat.lineTo(0, 1024);
        cCtxMat.stroke();

        // Círculos concéntricos de alineación de centro
        cCtxMat.strokeStyle = "rgba(255, 255, 255, 0.40)";
        cCtxMat.setLineDash([8, 6]);
        [120, 240, 360].forEach(r => {
            cCtxMat.beginPath();
            cCtxMat.arc(512, 512, r, 0, Math.PI * 2);
            cCtxMat.stroke();
        });
        cCtxMat.setLineDash([]);

        // Reglas perimetrales numeradas
        cCtxMat.fillStyle = "#ffffff";
        cCtxMat.font = "bold 14px Arial";
        for (let cm = 1; cm <= 16; cm++) {
            cCtxMat.fillText(String(cm * 5), cm * 60 - 8, 22);
            cCtxMat.fillText(String(cm * 5), cm * 60 - 8, 1016);
        }
        for (let cm = 1; cm <= 10; cm++) {
            cCtxMat.fillText(String(cm * 5), 8, cm * 96);
            cCtxMat.fillText(String(cm * 5), 988, cm * 96);
        }

        cCtxMat.font = "bold 22px Arial";
        cCtxMat.fillText("DRL RACER • MODEL CUTTING MAT • SELF HEALING", 40, 60);
        cCtxMat.font = "bold 14px monospace";
        cCtxMat.fillText("ENGINEERING WORKBENCH • METRIC 10mm GRID", 40, 960);
        cutTex.update();

        const cutMat = new BABYLON.PBRMaterial("cutMat", scene);
        cutMat.metallic = 0.05;
        cutMat.roughness = 0.40;
        cutMat.albedoTexture = cutTex;
        cuttingMat.material = cutMat;
        tableTop.freezeWorldMatrix();
        cuttingMat.freezeWorldMatrix();

        // ================= MESA DE HERRAMIENTAS Y REPUESTOS MIXTOS =================
        // Mesa extendida lateral izquierda conectada para banco de componentes
        const toolTable = BABYLON.MeshBuilder.CreateBox("toolTable", { width: 1.65, height: 0.05, depth: 1.70 }, scene);
        toolTable.position.set(-1.60, -0.025, 0);
        toolTable.parent = workbenchRoot;
        toolTable.material = woodMat;
        toolTable.receiveShadows = true;

        // Alfombrilla ESD industrial de alta resistencia para herramientas y repuestos
        const toolMat = BABYLON.MeshBuilder.CreateBox("toolMat", { width: 1.55, height: 0.008, depth: 1.55 }, scene);
        toolMat.position.set(-1.60, 0.004, 0.02);
        toolMat.parent = workbenchRoot;
        toolMat.receiveShadows = true;

        const toolTex = new BABYLON.DynamicTexture("toolTex", 1024, scene, false);
        const tCtxMat = toolTex.getContext();
        // Fondo pizarra ESD
        tCtxMat.fillStyle = "#1e293b";
        tCtxMat.fillRect(0, 0, 1024, 1024);

        // Bordes perimetrales con franjas diagonales de advertencia aeronáutica (amarillo y negro)
        for (let b = 0; b < 1024; b += 40) {
            tCtxMat.fillStyle = "#eab308";
            tCtxMat.fillRect(b, 0, 20, 26);
            tCtxMat.fillRect(b, 998, 20, 26);
            tCtxMat.fillRect(0, b, 26, 20);
            tCtxMat.fillRect(998, b, 26, 20);
        }

        // Rejilla de compartimentos milimétricos grabada en la mesa
        tCtxMat.strokeStyle = "rgba(148, 163, 184, 0.22)";
        tCtxMat.lineWidth = 1;
        for (let gx = 35; gx < 1000; gx += 40) {
            tCtxMat.beginPath();
            tCtxMat.moveTo(gx, 26); tCtxMat.lineTo(gx, 998);
            tCtxMat.stroke();
        }
        for (let gy = 35; gy < 1000; gy += 40) {
            tCtxMat.beginPath();
            tCtxMat.moveTo(26, gy); tCtxMat.lineTo(998, gy);
            tCtxMat.stroke();
        }

        // Señalización técnica en la superficie de la mesa
        tCtxMat.fillStyle = "#38bdf8";
        tCtxMat.font = "bold 24px sans-serif";
        tCtxMat.fillText("MESA DE HERRAMIENTAS • BANCO DE PIEZAS MIXTAS", 50, 60);
        tCtxMat.fillStyle = "#94a3b8";
        tCtxMat.font = "15px sans-serif";
        tCtxMat.fillText("SELECCIONA Y ARRASTRA LAS PIEZAS COMPATIBLES AL CHASIS CENTRAL", 50, 85);

        // 4 Zonas marcadas para propulsión, aviónica, estructura y energía
        tCtxMat.strokeStyle = "rgba(0, 229, 255, 0.45)";
        tCtxMat.lineWidth = 1.5;
        tCtxMat.strokeRect(45, 110, 440, 410);
        tCtxMat.strokeRect(520, 110, 450, 410);
        tCtxMat.strokeRect(45, 545, 440, 425);
        tCtxMat.strokeRect(520, 545, 450, 425);

        tCtxMat.fillStyle = "rgba(0, 229, 255, 0.65)";
        tCtxMat.font = "bold 13px sans-serif";
        tCtxMat.fillText("ZONA 1: PROPULSIÓN & HÉLICES", 60, 135);
        tCtxMat.fillText("ZONA 2: MOTORES & ESCs", 535, 135);
        tCtxMat.fillText("ZONA 3: FUSELAJES & ESTRUCTURA", 60, 570);
        tCtxMat.fillText("ZONA 4: ENERGÍA & AVIONICA", 535, 570);

        toolTex.update();

        const toolMatPbr = new BABYLON.PBRMaterial("toolMatPbr", scene);
        toolMatPbr.metallic = 0.08;
        toolMatPbr.roughness = 0.38;
        toolMatPbr.albedoTexture = toolTex;
        toolMat.material = toolMatPbr;

        toolTable.alwaysSelectAsActiveMesh = true;
        toolMat.alwaysSelectAsActiveMesh = true;
        toolTable.freezeWorldMatrix();
        toolMat.freezeWorldMatrix();

        // Accesorios reales en la mesa de herramientas: Multímetro, estación de soldar y regleta
        const dmmBody = BABYLON.MeshBuilder.CreateBox("dmmBody", { width: 0.09, height: 0.026, depth: 0.14 }, scene);
        dmmBody.position.set(-2.15, 0.020, 0.52);
        dmmBody.rotation.y = -0.22;
        dmmBody.parent = workbenchRoot;
        const dmmMat = new BABYLON.PBRMaterial("dmmMat", scene);
        dmmMat.albedoColor = new BABYLON.Color3(0.92, 0.60, 0.08); // Amarillo Fluke industrial
        dmmBody.material = dmmMat;

        const solderBase = BABYLON.MeshBuilder.CreateBox("solderBase", { width: 0.10, height: 0.032, depth: 0.11 }, scene);
        solderBase.position.set(-2.20, 0.022, -0.55);
        solderBase.rotation.y = 0.15;
        solderBase.parent = workbenchRoot;
        const solderMat = new BABYLON.PBRMaterial("solderMat", scene);
        solderMat.albedoColor = new BABYLON.Color3(0.10, 0.35, 0.65); // Azul Hakko
        solderBase.material = solderMat;

        // ================= ACCESORIOS REALISTAS DE TALLER (COMO REFERENCIA DRL) =================
        // 1. Emisora de Radio Control FPV (Transmisor estilo Radiomaster / Taranis) sobre la mesa
        const radioGroup = new BABYLON.TransformNode("radioGroup", scene);
        radioGroup.parent = workbenchRoot;
        radioGroup.position.set(-0.62, 0.024, 0.42);
        radioGroup.rotation.y = 0.18;

        const radioBody = BABYLON.MeshBuilder.CreateBox("radioBody", { width: 0.16, height: 0.038, depth: 0.18 }, scene);
        radioBody.material = polymerMat;
        radioBody.parent = radioGroup;

        const radioScreen = BABYLON.MeshBuilder.CreatePlane("radioScreen", { width: 0.075, height: 0.045 }, scene);
        radioScreen.rotation.x = Math.PI / 2;
        radioScreen.position.set(0, 0.020, -0.01);
        const radioScreenMat = new BABYLON.StandardMaterial("radioScreenMat", scene);
        radioScreenMat.emissiveColor = new BABYLON.Color3(0.0, 0.7, 0.9);
        radioScreenMat.diffuseColor = new BABYLON.Color3(0.0, 0.2, 0.4);
        radioScreen.material = radioScreenMat;
        radioScreen.parent = radioGroup;

        [-0.042, 0.042].forEach((gx, gi) => {
            const gimbalRing = BABYLON.MeshBuilder.CreateTorus("gRing_" + gi, { diameter: 0.034, thickness: 0.005 }, scene);
            gimbalRing.position.set(gx, 0.021, 0.045);
            gimbalRing.material = redCncMat;
            gimbalRing.parent = radioGroup;

            const stick = BABYLON.MeshBuilder.CreateCylinder("stick_" + gi, { diameter: 0.004, height: 0.024 }, scene);
            stick.position.set(gx, 0.032, 0.045);
            stick.material = steelMat;
            stick.parent = radioGroup;
        });

        const radioAnt = BABYLON.MeshBuilder.CreateCylinder("radioAnt", { diameter: 0.007, height: 0.12 }, scene);
        radioAnt.rotation.z = Math.PI / 2;
        radioAnt.position.set(0, 0.020, 0.10);
        radioAnt.material = polymerMat;
        radioAnt.parent = radioGroup;

        // 2. Gafas FPV (FPV Goggles) con diadema sobre la mesa
        const goggleGroup = new BABYLON.TransformNode("goggleGroup", scene);
        goggleGroup.parent = workbenchRoot;
        goggleGroup.position.set(-0.28, 0.028, 0.46);
        goggleGroup.rotation.y = -0.15;

        const goggleBody = BABYLON.MeshBuilder.CreateBox("goggleBody", { width: 0.14, height: 0.048, depth: 0.075 }, scene);
        const goggleMat = new BABYLON.PBRMaterial("goggleMat", scene);
        goggleMat.metallic = 0.2;
        goggleMat.roughness = 0.25;
        goggleMat.albedoColor = new BABYLON.Color3(0.92, 0.93, 0.95);
        goggleBody.material = goggleMat;
        goggleBody.parent = goggleGroup;

        [-0.045, 0.045].forEach((ax, ai) => {
            const antStem = BABYLON.MeshBuilder.CreateCylinder("gAntStem_" + ai, { diameter: 0.004, height: 0.045 }, scene);
            antStem.position.set(ax, 0.045, 0.015);
            antStem.material = polymerMat;
            antStem.parent = goggleGroup;

            const antCap = BABYLON.MeshBuilder.CreateSphere("gAntCap_" + ai, { diameter: 0.018 }, scene);
            antCap.position.set(ax, 0.068, 0.015);
            antCap.material = polymerMat;
            antCap.parent = goggleGroup;
        });

        const goggleStrap = BABYLON.MeshBuilder.CreateTorus("gStrap", { diameter: 0.13, thickness: 0.016, tessellation: 32 }, scene);
        goggleStrap.position.set(0, 0.005, -0.035);
        goggleStrap.scaling.z = 1.4;
        const strapMat = new BABYLON.StandardMaterial("strapMat", scene);
        strapMat.diffuseColor = new BABYLON.Color3(0.12, 0.15, 0.22);
        goggleStrap.material = strapMat;
        goggleStrap.parent = goggleGroup;

        // 3. Fondo de Taller de Modelismo (Pared, estantería y cajones de herramientas)
        const workshopBackdrop = new BABYLON.TransformNode("workshopBackdrop", scene);
        workshopBackdrop.parent = workbenchRoot;
        workshopBackdrop.position.set(0, 0.5, 1.35);

        const backWall = BABYLON.MeshBuilder.CreatePlane("backWall", { width: 3.4, height: 1.8 }, scene);
        const wallMat = new BABYLON.PBRMaterial("wallMat", scene);
        wallMat.metallic = 0.05;
        wallMat.roughness = 0.85;
        wallMat.albedoColor = new BABYLON.Color3(0.16, 0.18, 0.24);
        backWall.material = wallMat;
        backWall.parent = workshopBackdrop;

        const shelf = BABYLON.MeshBuilder.CreateBox("shelf", { width: 2.4, height: 0.025, depth: 0.22 }, scene);
        shelf.position.set(0, 0.22, -0.10);
        shelf.material = steelMat;
        shelf.parent = workshopBackdrop;
        backWall.freezeWorldMatrix();
        shelf.freezeWorldMatrix();

        for (let bx = -1.0; bx <= 1.0; bx += 0.22) {
            const bin = BABYLON.MeshBuilder.CreateBox("bin_" + bx.toFixed(1), { width: 0.18, height: 0.09, depth: 0.15 }, scene);
            bin.position.set(bx, 0.28, -0.10);
            const binMat = new BABYLON.StandardMaterial("binMat_" + bx, scene);
            binMat.diffuseColor = (Math.sin(bx * 4) > 0) ? new BABYLON.Color3(0.8, 0.15, 0.15) : new BABYLON.Color3(0.15, 0.45, 0.85);
            bin.material = binMat;
            bin.parent = workshopBackdrop;
            bin.freezeWorldMatrix();
        }

        // Bandejas organizadoras metálicas cepilladas
        function makeTray(x: number, z: number, w: number, d: number) {
            const tray = BABYLON.MeshBuilder.CreateBox("tray", { width: w, height: 0.016, depth: d }, scene);
            tray.position.set(x, 0.008, z);
            tray.parent = workbenchRoot;
            tray.material = steelMat;
            return tray;
        }
        // Bandejas en el extremo derecho del taller
        makeTray(0.95, -0.32, 0.40, 0.32);
        makeTray(0.95, 0.32, 0.40, 0.32);

        // Hangar / Estudio de Ingeniería 360° continuo (evita que el fondo se corte o se vea el vacío)
        const studioRoom = BABYLON.MeshBuilder.CreateCylinder("studioRoom", {
            diameter: 16.0,
            height: 6.0,
            tessellation: 48,
            sideOrientation: BABYLON.Mesh.BACKSIDE
        }, scene);
        studioRoom.position.set(0, 2.5, 0);
        const studioRoomMat = new BABYLON.PBRMaterial("studioRoomMat", scene);
        studioRoomMat.metallic = 0.05;
        studioRoomMat.roughness = 0.88;
        studioRoomMat.albedoColor = new BABYLON.Color3(0.09, 0.11, 0.15); // Gris pizarra técnico sereno
        studioRoom.material = studioRoomMat;
        studioRoom.parent = workbenchRoot;

        // Suelo del taller circundante pulido de resina epóxica gris
        const workshopFloor = BABYLON.MeshBuilder.CreateGround("workshopFloor", { width: 18, height: 18 }, scene);
        workshopFloor.position.set(0, -0.052, 0);
        const floorPbr = new BABYLON.PBRMaterial("floorPbr", scene);
        floorPbr.metallic = 0.15;
        floorPbr.roughness = 0.35;
        floorPbr.albedoColor = new BABYLON.Color3(0.12, 0.14, 0.18);
        workshopFloor.material = floorPbr;
        workshopFloor.receiveShadows = true;
        workshopFloor.parent = workbenchRoot;

        // Congelar matrices y FORZAR visibilidad permanente para que NUNCA desaparezcan por frustum culling
        workbenchRoot.getChildMeshes().forEach((m: any) => {
            m.alwaysSelectAsActiveMesh = true; // Nunca desaparece con el giro de cámara
            m.freezeWorldMatrix();
        });
        tableTop.alwaysSelectAsActiveMesh = true;
        cuttingMat.alwaysSelectAsActiveMesh = true;

        // ================= PODIO / PEANA DE EXHIBICIÓN EN ESTUDIO =================
        // Peana circular compacta de grafito mate que enmarca a escala perfecta cada pieza
        const showroomPedestal = BABYLON.MeshBuilder.CreateCylinder("showroomPedestal", { diameter: 0.46, height: 0.014, tessellation: 64 }, scene);
        showroomPedestal.position.set(0, 0.007, 0.02);
        const pedestalMat = new BABYLON.PBRMaterial("pedestalMat", scene);
        pedestalMat.metallic = 0.65;
        pedestalMat.roughness = 0.35;
        pedestalMat.albedoColor = new BABYLON.Color3(0.12, 0.14, 0.18); // Titanio/grafito oscuro sereno
        showroomPedestal.material = pedestalMat;
        showroomPedestal.receiveShadows = true;
        showroomPedestal.setEnabled(false);
        showroomPedestal.isVisible = false;

        // Anillo biselado luminoso que delimita con elegancia el borde de la plataforma
        const pedestalRing = BABYLON.MeshBuilder.CreateTorus("pedestalRing", { diameter: 0.46, thickness: 0.005, tessellation: 64 }, scene);
        pedestalRing.position.set(0, 0.014, 0.02);
        const ringMat = new BABYLON.StandardMaterial("ringMat", scene);
        ringMat.emissiveColor = new BABYLON.Color3(0.0, 0.75, 0.95);
        ringMat.diffuseColor = new BABYLON.Color3(0.0, 0.5, 0.8);
        pedestalRing.material = ringMat;
        pedestalRing.setEnabled(false);
        pedestalRing.isVisible = false;

        // ================= OBJETIVO HOLOGRÁFICO DE ENSAMBLAJE 3D (SNAP TARGET) =================
        const snapTargetRoot = new BABYLON.TransformNode("snapTargetRoot", scene);
        snapTargetRoot.position.set(0, 0.012, 0.02);

        const snapRing = BABYLON.MeshBuilder.CreateTorus("snapRing", { diameter: 0.38, thickness: 0.007, tessellation: 48 }, scene);
        snapRing.parent = snapTargetRoot;
        const snapRingMat = new BABYLON.StandardMaterial("snapRingMat", scene);
        snapRingMat.emissiveColor = new BABYLON.Color3(0.0, 0.85, 1.0);
        snapRingMat.diffuseColor = new BABYLON.Color3(0.0, 0.5, 0.8);
        snapRing.material = snapRingMat;
        snapRing.isVisible = false;

        const snapDisc = BABYLON.MeshBuilder.CreateDisc("snapDisc", { radius: 0.19, tessellation: 36 }, scene);
        snapDisc.rotation.x = Math.PI / 2;
        snapDisc.parent = snapTargetRoot;
        const snapDiscMat = new BABYLON.StandardMaterial("snapDiscMat", scene);
        snapDiscMat.emissiveColor = new BABYLON.Color3(0.0, 0.6, 1.0);
        snapDiscMat.diffuseColor = new BABYLON.Color3(0.0, 0.2, 0.5);
        snapDiscMat.alpha = 0.25;
        snapDisc.material = snapDiscMat;
        snapDisc.isVisible = false;

        // ================= INTERFAZ DE USUARIO PRINCIPAL (GUI) =================
        const ui = GUI.AdvancedDynamicTexture.CreateFullscreenUI("UI");

        let topNavRibbon: GUI.Rectangle | null = null;
        let btnFullScreen: GUI.Rectangle | null = null;
        let telemetryCard: GUI.Rectangle | null = null;
        let frameDrawer: GUI.Rectangle | null = null;
        let bottomBar: GUI.Rectangle | null = null;
        let partsDrawer: GUI.Rectangle | null = null;
        let workbenchDossier: GUI.Rectangle | null = null;
        let camViewRow: GUI.StackPanel | null = null;
        let steamCtrl: SteamPlatformController | null = null;
        let buildPartsDrawerCards = () => {};
        let updatePartsDrawer = () => {};
        let showWorkbenchDossier = (p: any) => {};

        function setWorkshopUIVisibility(visible: boolean) {
            if (topNavRibbon) topNavRibbon.isVisible = visible;
            if (btnFullScreen) btnFullScreen.isVisible = visible;
            if (telemetryCard) telemetryCard.isVisible = visible;
            if (frameDrawer) frameDrawer.isVisible = visible;
            if (bottomBar) bottomBar.isVisible = visible;
            if (partsDrawer) partsDrawer.isVisible = visible;
            if (camViewRow) camViewRow.isVisible = visible;
            if (steamCtrl) steamCtrl.setHudVisible(visible);
            if (!visible && workbenchDossier) workbenchDossier.isVisible = false;
        }

        // ================= MODELADO PROCEDURAL DETALLADO DEL DRON =================
        const droneRoot = new BABYLON.TransformNode("droneRoot", scene);
        droneRoot.position.set(0, 0.045, 0.02);

        let activePrototypeId = "drl_racer"; // "drl_racer" | "dji_matrice" | "zipline_vtol" | "agras_titan"
        let PARTS: any[] = [];
        let ALL_WORKSHOP_PARTS: any[] = [];
        let isWorkshopInitialized = false;
        let showIncompatibilityError: (part: any) => void = () => {};
        let showToastMessage: (type: "success" | "info" | "warn", msg: string) => void = () => {};
        let propNodes: BABYLON.TransformNode[] = [];
        let aeroSystemRoot: BABYLON.TransformNode | null = null;
        let isAeroVisible = false; // Desactivado por defecto en banco para ahorrar 15+ FPS (activable con botón o en vuelo)
        let thrustVectorMeshes: { shaft: BABYLON.Mesh; tip: BABYLON.Mesh; label: GUI.Rectangle; baseHeight: number }[] = [];
        let downwashVortices: BABYLON.LinesMesh[] = [];
        let navLeds: { mesh: BABYLON.Mesh; type: "green" | "red" | "strobe" }[] = [];

        let isFlightMode = false;
        let isLanding = false;
        let flightTargetY = 4.5;
        let propSpinSpeed = 0;
        let keyState: { [key: string]: boolean } = {};
        let flightStartTime = 0;

        // Entorno Exterior Realista de Pruebas de Vuelo (Bosque, Torres Alta Tensión, Incendios, FLIR, LiDAR)
        const outdoorEnv: OutdoorFlightSystem = createOutdoorFlightEnvironment(scene, droneRoot);
        const physicsEngine = new DronePhysicsEngine(droneRoot);
        const rescueCanopyRoot = buildRescueCanopyMesh(scene, droneRoot);
        let isRescueCanopyEquipped = false;
        let isLidarActive = false;
        let isThermalActive = false;
        let isSprayToggleActive = false;
        let isAutoMission = false;
        let missionWpIdx = 0;
        let flightCamMode: "chase" | "free" | "fpv" = "chase";
        let isFlightCamDragging = false;
        let flightScore = 5000;
        let extinguishedFiresCount = 0;
        const visitedCheckpoints = new Set<number>();

        function registerShadowCasters(node: BABYLON.TransformNode) {
            if (!shadowGenerator) return;
            node.getChildMeshes().forEach((m: any) => {
                shadowGenerator.addShadowCaster(m, true);
                m.receiveShadows = true;
            });
        }

        function buildDronePartsForModel(protoType: string): any[] {
            const isRacer = (protoType === "drl_racer");
            const isMatrice = (protoType === "dji_matrice");
            const isVtol = (protoType === "zipline_vtol");
            const isTitan = (protoType === "agras_titan");
            const isHexa = isTitan;

            const armCount = isTitan ? 4 : (isVtol ? 2 : 4);
            const armRadius = isRacer ? 0.165 : (isMatrice ? 0.35 : (isVtol ? 0.36 : 0.42));
            const droneName = isRacer ? "DRL Racer4 Pro" : (isMatrice ? "DJI Matrice 350 RTK" : (isVtol ? "Zipline / Milvus VTOL" : "Titan Agras Coaxial"));
            const modelParts: any[] = [];

            // --- 1. Chasis Inferior + PDB / Fuselaje Principal ---
            const bottomGroup = new BABYLON.TransformNode(protoType + "_bottomGroup", scene);
            bottomGroup.parent = workbenchRoot;

            if (isRacer) {
                // Fuselaje central de carreras en carbono 3K (3.0mm) biselado
                const mainPlank = BABYLON.MeshBuilder.CreateBox("fpvBottomPlank", { width: 0.054, height: 0.0035, depth: 0.20 }, scene);
                mainPlank.material = carbonMat;
                mainPlank.parent = bottomGroup;

                // Protectores frontales de cámara (Horns)
                const hornL = BABYLON.MeshBuilder.CreateBox("camHornL", { width: 0.008, height: 0.0035, depth: 0.035 }, scene);
                hornL.position.set(-0.022, 0, 0.105);
                hornL.material = carbonMat;
                hornL.parent = bottomGroup;

                const hornR = BABYLON.MeshBuilder.CreateBox("camHornR", { width: 0.008, height: 0.0035, depth: 0.035 }, scene);
                hornR.position.set(0.022, 0, 0.105);
                hornR.material = carbonMat;
                hornR.parent = bottomGroup;

                // PDB Intermedia con pistas doradas ENIG
                const pcbBoard = BABYLON.MeshBuilder.CreateBox("pcbBoard", { width: 0.046, height: 0.0018, depth: 0.12 }, scene);
                pcbBoard.position.set(0, 0.005, -0.01);
                pcbBoard.material = pcbMat;
                pcbBoard.parent = bottomGroup;

                // Condensador electrolítico Low-ESR 35V 1000µF
                const pwrCap = BABYLON.MeshBuilder.CreateCylinder("pwrCap", { diameter: 0.0125, height: 0.024, tessellation: 20 }, scene);
                pwrCap.rotation.z = Math.PI / 2;
                pwrCap.position.set(0, 0.012, -0.065);
                pwrCap.material = steelMat;
                pwrCap.parent = bottomGroup;

                // Conector XT60H amarillo de nylon
                const xt60Body = BABYLON.MeshBuilder.CreateBox("xt60Body", { width: 0.016, height: 0.009, depth: 0.020 }, scene);
                xt60Body.position.set(0, 0.008, -0.120);
                xt60Body.material = xt60YellowMat;
                xt60Body.parent = bottomGroup;

                // 8 Separadores CNC de Aluminio Anodizado Rojo (Standoffs)
                const standoffCoords = [
                    { x: -0.020, z: 0.075 }, { x: 0.020, z: 0.075 },
                    { x: -0.020, z: 0.025 }, { x: 0.020, z: 0.025 },
                    { x: -0.020, z: -0.025 }, { x: 0.020, z: -0.025 },
                    { x: -0.020, z: -0.075 }, { x: 0.020, z: -0.075 }
                ];
                standoffCoords.forEach((so, idx) => {
                    const post = BABYLON.MeshBuilder.CreateCylinder(`soPost_${idx}`, { diameter: 0.0055, height: 0.028, tessellation: 16 }, scene);
                    post.position.set(so.x, 0.016, so.z);
                    post.material = redCncMat;
                    post.parent = bottomGroup;
                });
            } else if (isMatrice) {
                // Fuselaje Industrial Blindado IP55 DJI Matrice 350 RTK en gris grafito mate
                const mainBody = BABYLON.MeshBuilder.CreateBox("matriceBody", { width: 0.13, height: 0.09, depth: 0.24 }, scene);
                mainBody.position.set(0, 0.05, 0);
                mainBody.material = matriceGreyMat;
                mainBody.parent = bottomGroup;

                // Rejillas de disipación térmica activa talladas en el lomo
                const ventTop = BABYLON.MeshBuilder.CreateBox("matriceVent", { width: 0.08, height: 0.004, depth: 0.14 }, scene);
                ventTop.position.set(0, 0.096, 0.01);
                ventTop.material = cncAnodizedBlackMat;
                ventTop.parent = bottomGroup;

                // Módulo de Visión Artificial Binocular Estéreo en el morro (Cámaras duales de evasión)
                const noseSensorPod = BABYLON.MeshBuilder.CreateBox("noseSensorPod", { width: 0.10, height: 0.045, depth: 0.04 }, scene);
                noseSensorPod.position.set(0, 0.055, 0.13);
                noseSensorPod.material = matriceGreyMat;
                noseSensorPod.parent = bottomGroup;

                [-0.035, 0.035].forEach((sx, si) => {
                    const stereoEye = BABYLON.MeshBuilder.CreateCylinder(`stereoEye_${si}`, { diameter: 0.018, height: 0.008, tessellation: 20 }, scene);
                    stereoEye.rotation.x = Math.PI / 2;
                    stereoEye.position.set(sx, 0.055, 0.152);
                    stereoEye.material = lensGlassMat;
                    stereoEye.parent = bottomGroup;
                });

                // Sensor infrarrojo ToF central
                const tofSensor = BABYLON.MeshBuilder.CreateCylinder("tofSensor", { diameter: 0.012, height: 0.008, tessellation: 16 }, scene);
                tofSensor.rotation.x = Math.PI / 2;
                tofSensor.position.set(0, 0.042, 0.152);
                tofSensor.material = cncAnodizedBlackMat;
                tofSensor.parent = bottomGroup;

                // Cámara FPV superior de pilotaje
                const pilotCam = BABYLON.MeshBuilder.CreateCylinder("pilotCam", { diameter: 0.014, height: 0.008, tessellation: 16 }, scene);
                pilotCam.rotation.x = Math.PI / 2;
                pilotCam.position.set(0, 0.078, 0.145);
                pilotCam.material = lensGlassMat;
                pilotCam.parent = bottomGroup;

                // 4 Articulaciones cilíndricas macizas de brazos con pernos de bloqueo
                [
                    { x: -0.065, z: 0.08 }, { x: 0.065, z: 0.08 },
                    { x: -0.065, z: -0.08 }, { x: 0.065, z: -0.08 }
                ].forEach((hp, hi) => {
                    const hinge = BABYLON.MeshBuilder.CreateCylinder(`armHinge_${hi}`, { diameter: 0.036, height: 0.040, tessellation: 24 }, scene);
                    hinge.position.set(hp.x, 0.05, hp.z);
                    hinge.material = cncAnodizedBlackMat;
                    hinge.parent = bottomGroup;
                });
            } else if (isVtol) {
                // Fuselaje Aerodinámico de Ala Fija Zipline / Milvus en Composite Blanco
                const fuselage = BABYLON.MeshBuilder.CreateCylinder("vtolFuselage", { diameterTop: 0.04, diameterBottom: 0.11, height: 0.44, tessellation: 32 }, scene);
                fuselage.rotation.x = Math.PI / 2;
                fuselage.position.set(0, 0.045, -0.02);
                fuselage.material = vtolWhiteCompositeMat;
                fuselage.parent = bottomGroup;

                // Morro aerodinámico en perfil gota de agua
                const noseCone = BABYLON.MeshBuilder.CreateSphere("vtolNose", { diameter: 0.085, segments: 24 }, scene);
                noseCone.position.set(0, 0.045, 0.20);
                noseCone.scaling.set(1.0, 0.85, 1.4);
                noseCone.material = vtolWhiteCompositeMat;
                noseCone.parent = bottomGroup;

                // Tubo Pitot frontal de acero pulido para anemometría de velocidad aérea
                const pitotTube = BABYLON.MeshBuilder.CreateCylinder("pitotTube", { diameter: 0.003, height: 0.075 }, scene);
                pitotTube.rotation.x = Math.PI / 2;
                pitotTube.position.set(0, 0.045, 0.27);
                pitotTube.material = steelMat;
                pitotTube.parent = bottomGroup;

                // Franja roja distintiva y escotilla de compartimento de carga inferior
                const bayHatch = BABYLON.MeshBuilder.CreateBox("bayHatch", { width: 0.075, height: 0.004, depth: 0.13 }, scene);
                bayHatch.position.set(0, 0.015, -0.02);
                bayHatch.material = vtolRedDecalMat;
                bayHatch.parent = bottomGroup;
            } else {
                // Chasis Titan Agras Coaxial con Bastidor para 3 Baterías Verticales
                const mainPlatform = BABYLON.MeshBuilder.CreateCylinder("agrasPlatform", { diameter: 0.28, height: 0.008, tessellation: 8 }, scene);
                mainPlatform.position.set(0, 0.045, 0);
                mainPlatform.material = carbonMat;
                mainPlatform.parent = bottomGroup;

                // Bastidor inferior de aluminio CNC para alojamiento de las 3 baterías verticales
                const battRack = BABYLON.MeshBuilder.CreateBox("battRack", { width: 0.18, height: 0.09, depth: 0.14 }, scene);
                battRack.position.set(0, -0.015, 0);
                battRack.material = cncAnodizedBlackMat;
                battRack.parent = bottomGroup;

                // 4 Bisagras macizas de plegado de brazos en aluminio aeronáutico 7075-T6
                for (let b = 0; b < 4; b++) {
                    const angH = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    const bHinge = BABYLON.MeshBuilder.CreateBox(`titanHinge_${b}`, { width: 0.045, height: 0.038, depth: 0.042 }, scene);
                    bHinge.position.set(Math.cos(angH) * 0.13, 0.045, Math.sin(angH) * 0.13);
                    bHinge.rotation.y = -angH;
                    bHinge.material = redCncMat;
                    bHinge.parent = bottomGroup;
                }
            }

            modelParts.push({
                droneId: protoType,
                droneName: droneName,
                id: 1,
                key: "chasis_inf",
                category: "ESTRUCTURA Y FUSELAJE PRINCIPAL",
                shortTag: isRacer ? "📐 CHASIS FPV 3K + PDB" : (isMatrice ? "🏢 FUSELAJE IP55 MATRICE" : (isVtol ? "✈️ FUSELAJE VTOL COMPOSITE" : "🏗️ BASTIDOR TITAN COAXIAL")),
                name: isRacer ? "Placa Inferior FPV Carbono 3K 3mm + PDB ENIG + 8 Standoffs CNC" : (isMatrice ? "Fuselaje Industrial DJI Matrice 350 RTK IP55 + Evasión Estéreo" : (isVtol ? "Fuselaje Aerodinámico Monocasco Composite + Tubo Pitot" : "Bastidor Portante Titan Coaxial en Aleación Aeronáutica 7075")),
                material: isRacer ? "Carbono 3K Twill + PDB FR-4 ENIG Oro" : (isMatrice ? "Aleación de Magnesio y Polímero IP55 Resistente a Lluvia y Polvo" : (isVtol ? "Composite de Fibra de Vidrio/Carbono de Alta Resistencia" : "Aluminio Aeronáutico 7075-T6 Mecanizado + Carbono 5mm")),
                specs: isRacer ? { geometria: "True-X 220mm", espesor: "3.0mm Carbono 3K", standoffs: "8x CNC Rojo 28mm" } : (isMatrice ? { proteccion: "IP55 (Todo clima)", sensores: "Visión Estéreo Binocular 6 Direcciones + ToF", peso: "1350g" } : (isVtol ? { longitud: "1150 mm", crucero: "128 km/h", anemometro: "Tubo Pitot Acero" } : { resistencia: "Carga Útil hasta 40 kg", articulaciones: "Plegado Rápido CNC" })),
                desc: isRacer ? "Placa inferior ultraligera con jaula de separadores CNC." : (isMatrice ? "Célula de supervivencia industrial con blindaje climático y visión binocular." : (isVtol ? "Fuselaje con perfil laminar de bajísima resistencia al avance y escotilla de carga." : "Estructura portante de máxima tenacidad con rack para triple batería vertical.")),
                errorReal: "Cualquier micro-fisura o deformación estructural introducirá resonancia armónica destructiva en los giróscopos durante el vuelo.",
                group: bottomGroup,
                benchPos: new BABYLON.Vector3(-0.95, 0.025, -0.32),
                assembledPos: new BABYLON.Vector3(0, 0, 0),
                inspectPos: new BABYLON.Vector3(-0.15, 0.25, -0.20),
                isAssembled: false
            });

            // --- 2. Brazos y Superficies Aerodinámicas ---
            const armGroup = new BABYLON.TransformNode(protoType + "_armGroup", scene);
            armGroup.parent = workbenchRoot;

            if (isRacer) {
                // 4 Brazos independientes de carbono 3K macizo de 5mm con perfil cónico
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4;
                    const aNode = new BABYLON.TransformNode("armNode_" + b, scene);
                    aNode.parent = armGroup;

                    const armLength = 0.155;
                    const armStrut = BABYLON.MeshBuilder.CreateBox("armStrut_" + b, { width: armLength, height: 0.005, depth: 0.022 }, scene);
                    armStrut.position.x = armLength / 2 + 0.015;
                    armStrut.material = carbonMat;
                    armStrut.parent = aNode;

                    // Cabeza de motor circular con orificio de 9mm
                    const motorPad = BABYLON.MeshBuilder.CreateCylinder("motorPad_" + b, { diameter: 0.034, height: 0.005, tessellation: 24 }, scene);
                    motorPad.position.set(armRadius, 0, 0);
                    motorPad.material = carbonMat;
                    motorPad.parent = aNode;

                    const centerShaftHole = BABYLON.MeshBuilder.CreateCylinder("shaftHole_" + b, { diameter: 0.009, height: 0.006, tessellation: 16 }, scene);
                    centerShaftHole.position.set(armRadius, 0, 0);
                    centerShaftHole.material = polymerMat;
                    centerShaftHole.parent = aNode;

                    // Protector de punta TPU (Arm Bumper)
                    const bumper = BABYLON.MeshBuilder.CreateCylinder("armBumper_" + b, { diameter: 0.037, height: 0.007, tessellation: 24 }, scene);
                    bumper.position.set(armRadius, -0.003, 0);
                    bumper.material = tpuRedMat;
                    bumper.parent = aNode;

                    // Micro-LEDs DRL en el lomo
                    for (let ld = 0; ld < 5; ld++) {
                        const dot = BABYLON.MeshBuilder.CreateBox(`ledDot_${b}_${ld}`, { width: 0.003, height: 0.002, depth: 0.003 }, scene);
                        dot.position.set(0.052 + ld * 0.018, 0.0045, 0);
                        dot.material = ledDotMat;
                        dot.parent = aNode;
                    }

                    aNode.rotation.y = -ang + Math.PI / 4;
                }
            } else if (isMatrice) {
                // 4 Brazos de tubo de carbono 3K Ø30mm con collares de plegado rápido giratorios
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    const aNode = new BABYLON.TransformNode("armNode_" + b, scene);
                    aNode.parent = armGroup;

                    const armLen = 0.28;
                    const armTube = BABYLON.MeshBuilder.CreateCylinder("matriceTube_" + b, { height: armLen, diameter: 0.026, tessellation: 28 }, scene);
                    armTube.rotation.z = Math.PI / 2;
                    armTube.position.x = armLen / 2 + 0.06;
                    armTube.material = carbonMat;
                    armTube.parent = aNode;

                    // Collar giratorio de bloqueo rápido de brazo (Twist-lock collar)
                    const lockRing = BABYLON.MeshBuilder.CreateCylinder("lockRing_" + b, { height: 0.024, diameter: 0.034, tessellation: 24 }, scene);
                    lockRing.rotation.z = Math.PI / 2;
                    lockRing.position.x = 0.095;
                    lockRing.material = cncAnodizedBlackMat;
                    lockRing.parent = aNode;

                    // Indicador de bloqueo seguro en el collar
                    const lockMark = BABYLON.MeshBuilder.CreateBox("lockMark_" + b, { width: 0.008, height: 0.004, depth: 0.008 }, scene);
                    lockMark.position.set(0.095, 0.018, 0);
                    lockMark.material = (b % 2 === 0) ? ledGreenMat : ledRedMat;
                    lockMark.parent = aNode;

                    // Carcasa de motor extrema en aleación de magnesio con balizas de navegación
                    const endCap = BABYLON.MeshBuilder.CreateBox("endCap_" + b, { width: 0.044, height: 0.040, depth: 0.038 }, scene);
                    endCap.position.set(armRadius, 0.01, 0);
                    endCap.material = matriceGreyMat;
                    endCap.parent = aNode;

                    // Luz de navegación en la punta
                    const navLight = BABYLON.MeshBuilder.CreateBox("navLight_" + b, { width: 0.006, height: 0.014, depth: 0.012 }, scene);
                    navLight.position.set(armRadius + 0.022, 0.01, 0);
                    navLight.material = (b < 2) ? ledGreenMat : ledRedMat;
                    navLight.parent = aNode;

                    aNode.rotation.y = -ang + Math.PI / 2;
                }
            } else if (isVtol) {
                // Alas Delta Swept-Wing con perfil alar aerodinámico continuo NACA + Botalones VTOL
                const leftWing = BABYLON.MeshBuilder.CreateBox("leftWing", { width: 0.38, height: 0.012, depth: 0.28 }, scene);
                leftWing.position.set(-0.24, 0.045, -0.04);
                leftWing.rotation.y = 0.28;
                leftWing.rotation.z = 0.03;
                leftWing.material = vtolWhiteCompositeMat;
                leftWing.parent = armGroup;

                const rightWing = BABYLON.MeshBuilder.CreateBox("rightWing", { width: 0.38, height: 0.012, depth: 0.28 }, scene);
                rightWing.position.set(0.24, 0.045, -0.04);
                rightWing.rotation.y = -0.28;
                rightWing.rotation.z = -0.03;
                rightWing.material = vtolWhiteCompositeMat;
                rightWing.parent = armGroup;

                // Dos Botalones longitudinales de carbono (Nacelas VTOL) que atraviesan las alas
                [-0.20, 0.20].forEach((nx, ni) => {
                    const boom = BABYLON.MeshBuilder.CreateCylinder(`vtolBoom_${ni}`, { diameter: 0.024, height: 0.46, tessellation: 24 }, scene);
                    boom.rotation.x = Math.PI / 2;
                    boom.position.set(nx, 0.05, 0);
                    boom.material = (ni === 0) ? vtolRedDecalMat : vtolWhiteCompositeMat;
                    boom.parent = armGroup;

                    // Puntas aerodinámicas en los extremos de los botalones
                    [-0.23, 0.23].forEach((pz, pi) => {
                        const podCap = BABYLON.MeshBuilder.CreateSphere(`podCap_${ni}_${pi}`, { diameter: 0.026, segments: 16 }, scene);
                        podCap.position.set(nx, 0.05, pz);
                        podCap.material = vtolRedDecalMat;
                        podCap.parent = armGroup;
                    });
                });
            } else {
                // 4 Brazos tubulares Ø40mm plegables Titan Agras Coaxial
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    const aNode = new BABYLON.TransformNode("armNode_" + b, scene);
                    aNode.parent = armGroup;

                    const armLen = 0.34;
                    const armTube = BABYLON.MeshBuilder.CreateCylinder("titanTube_" + b, { height: armLen, diameter: 0.036, tessellation: 28 }, scene);
                    armTube.rotation.z = Math.PI / 2;
                    armTube.position.x = armLen / 2 + 0.10;
                    armTube.material = carbonMat;
                    armTube.parent = aNode;

                    // Soporte extremo de doble piso para motores coaxiales (superior e inferior)
                    const coaxialMount = BABYLON.MeshBuilder.CreateBox("coaxialMount_" + b, { width: 0.052, height: 0.095, depth: 0.048 }, scene);
                    coaxialMount.position.set(armRadius, 0, 0);
                    coaxialMount.material = cncAnodizedBlackMat;
                    coaxialMount.parent = aNode;

                    // Baliza luminosa cilíndrica de alta visibilidad
                    const beacon = BABYLON.MeshBuilder.CreateCylinder("beacon_" + b, { diameter: 0.022, height: 0.024 }, scene);
                    beacon.position.set(armRadius + 0.028, 0, 0);
                    beacon.material = ledStrobeWhiteMat;
                    beacon.parent = aNode;

                    aNode.rotation.y = -ang + Math.PI / 2;
                }
            }

            modelParts.push({
                droneId: protoType,
                droneName: droneName,
                id: 2,
                key: "brazos_tubulares",
                category: "PROPULSIÓN Y ESTRUCTURAS DE SUSTENTACIÓN",
                shortTag: isRacer ? "💪 4 BRAZOS 5mm 3K + LEDS" : (isMatrice ? "💪 4 BRAZOS CARBONO Ø30mm" : (isVtol ? "🦅 ALAS DELTA + BOTALONES" : "💪 4 BRAZOS COAXIALES Ø40mm")),
                name: isRacer ? "4 Brazos Rígidos 5.0mm Carbono 3K Biselado + Bumpers TPU" : (isMatrice ? "4 Brazos Fibra de Carbono Ø30mm + Collares de Bloqueo Rápido" : (isVtol ? "Alas Delta en Composite de Fibra + Nacelas VTOL Longitudinales" : "4 Brazos Plegables Ø40mm + Soportes de Motor Coaxial Doble")),
                material: isRacer ? "Carbono 3K 5mm Macizo + TPU 95A" : (isMatrice ? "Tubo Carbono 3K Tejido Twill Ø30mm + Magnesio Aeronáutico" : (isVtol ? "Composite Aeroespacial Epóxico + Botalones Carbono" : "Tubo Carbono 3K Ø40mm + Bisagras 7075-T6 CNC")),
                specs: isRacer ? { espesor: "5.0mm Carbono", leds: "20x Micro-LEDs DRL" } : (isMatrice ? { diametro: "Ø30mm", mecanismo: "Twist-Locking Rotatorio de Seguridad", luces: "Balizas LED FAA Integradas" } : (isVtol ? { envergadura: "1400 mm", perfil: "NACA 2412", botalones: "2x 460mm" } : { diametro: "Ø40mm Plegable", capacidadPar: "8 Motores Coaxiales" })),
                desc: isRacer ? "Brazos independientes ultrarrígidos." : (isMatrice ? "Brazos de carbono de gran calibre con sistema de plegado industrial hermético." : (isVtol ? "Alas aerodinámicas de alta sustentación para planeo eficiente y velocidad de crucero." : "Brazos de gran resistencia para soportar la torsión de motores contrarrotativos gemelos.")),
                errorReal: "Si el mecanismo de bloqueo del brazo o la bisagra sufre holgura, la aeronave experimentará vibraciones críticas e inestabilidad de actitud.",
                group: armGroup,
                benchPos: new BABYLON.Vector3(-0.95, 0.025, 0.32),
                assembledPos: new BABYLON.Vector3(0, 0, 0),
                inspectPos: new BABYLON.Vector3(-0.10, 0.25, -0.18),
                isAssembled: false
            });

            // --- 3. Planta Motriz / Motores ---
            const motorGroup = new BABYLON.TransformNode(protoType + "_motorGroup", scene);
            motorGroup.parent = workbenchRoot;

            if (isRacer) {
                // 4 Motores 2207 1950KV Unibell CNC con 12 aspas de turbina
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    const mNode = new BABYLON.TransformNode("mNode_" + b, scene);
                    mNode.parent = motorGroup;
                    mNode.position.set(Math.cos(ang) * armRadius, 0.015, Math.sin(ang) * armRadius);

                    const base = BABYLON.MeshBuilder.CreateCylinder("mBase_" + b, { diameter: 0.028, height: 0.004, tessellation: 24 }, scene);
                    base.material = cncAnodizedBlackMat;
                    base.parent = mNode;

                    for (let c = 0; c < 12; c++) {
                        const ca = (c * Math.PI * 2) / 12;
                        const coil = BABYLON.MeshBuilder.CreateCylinder("coil_" + b + "_" + c, { diameter: 0.0055, height: 0.010, tessellation: 12 }, scene);
                        coil.position.set(Math.cos(ca) * 0.009, 0.006, Math.sin(ca) * 0.009);
                        coil.material = copperMat;
                        coil.parent = mNode;
                    }

                    const bell = BABYLON.MeshBuilder.CreateCylinder("bell_" + b, { diameter: 0.027, height: 0.012, tessellation: 32 }, scene);
                    bell.position.y = 0.008;
                    bell.material = redCncMat;
                    bell.parent = mNode;

                    const shaft = BABYLON.MeshBuilder.CreateCylinder("shaft_" + b, { diameter: 0.005, height: 0.024, tessellation: 16 }, scene);
                    shaft.position.y = 0.016;
                    shaft.material = titaniumMat;
                    shaft.parent = mNode;
                }
            } else if (isMatrice) {
                // 4 Motores Industriales de Alto Par MONTADOS EN CONFIGURACIÓN INVERTIDA (hacia abajo)
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    const mNode = new BABYLON.TransformNode("mNode_" + b, scene);
                    mNode.parent = motorGroup;
                    mNode.position.set(Math.cos(ang) * armRadius, 0.035, Math.sin(ang) * armRadius);

                    // Base superior del motor fijada bajo el brazo
                    const mTopBase = BABYLON.MeshBuilder.CreateCylinder("mTopBase_" + b, { diameter: 0.048, height: 0.008, tessellation: 28 }, scene);
                    mTopBase.position.y = 0.005;
                    mTopBase.material = cncAnodizedBlackMat;
                    mTopBase.parent = mNode;

                    // Campana del motor invertida (apunta hacia abajo para no obstruir sensores superiores)
                    const bell = BABYLON.MeshBuilder.CreateCylinder("matriceBell_" + b, { diameter: 0.046, height: 0.024, tessellation: 32 }, scene);
                    bell.position.y = -0.012;
                    bell.material = matriceGreyMat;
                    bell.parent = mNode;

                    // Ranuras radiales de enfriamiento forzado
                    for (let f = 0; f < 8; f++) {
                        const fa = (f * Math.PI * 2) / 8;
                        const fin = BABYLON.MeshBuilder.CreateBox(`mFin_${b}_${f}`, { width: 0.003, height: 0.022, depth: 0.004 }, scene);
                        fin.position.set(Math.cos(fa) * 0.023, -0.012, Math.sin(fa) * 0.023);
                        fin.material = steelMat;
                        fin.parent = mNode;
                    }

                    // Eje inferior con seguro de liberación rápida de hélice
                    const qLock = BABYLON.MeshBuilder.CreateCylinder("qLock_" + b, { diameter: 0.018, height: 0.012, tessellation: 16 }, scene);
                    qLock.position.y = -0.028;
                    qLock.material = (b % 2 === 0) ? steelMat : cncAnodizedBlackMat;
                    qLock.parent = mNode;
                }
            } else if (isVtol) {
                // 4 Motores VTOL en los botalones + 1 Motor Pusher Trasero de crucero
                const vtolPos = [
                    { x: -0.20, z: 0.20 }, { x: 0.20, z: 0.20 },
                    { x: -0.20, z: -0.20 }, { x: 0.20, z: -0.20 }
                ];
                vtolPos.forEach((vp, vi) => {
                    const mNode = new BABYLON.TransformNode("vtolMNode_" + vi, scene);
                    mNode.parent = motorGroup;
                    mNode.position.set(vp.x, 0.065, vp.z);

                    const bell = BABYLON.MeshBuilder.CreateCylinder(`vtolBell_${vi}`, { diameter: 0.038, height: 0.016, tessellation: 24 }, scene);
                    bell.position.y = 0.008;
                    bell.material = redCncMat;
                    bell.parent = mNode;

                    const shaft = BABYLON.MeshBuilder.CreateCylinder(`vShaft_${vi}`, { diameter: 0.005, height: 0.022 }, scene);
                    shaft.position.y = 0.018;
                    shaft.material = steelMat;
                    shaft.parent = mNode;
                });

                // Motor Central de Crucero Trasero (Pusher Motor)
                const pusherNode = new BABYLON.TransformNode("pusherNode", scene);
                pusherNode.parent = motorGroup;
                pusherNode.position.set(0, 0.045, -0.24);

                const pusherBell = BABYLON.MeshBuilder.CreateCylinder("pusherBell", { diameter: 0.035, height: 0.022, tessellation: 24 }, scene);
                pusherBell.rotation.x = Math.PI / 2;
                pusherBell.material = goldContactMat;
                pusherBell.parent = pusherNode;

                const pusherShaft = BABYLON.MeshBuilder.CreateCylinder("pusherShaft", { diameter: 0.005, height: 0.020 }, scene);
                pusherShaft.rotation.x = Math.PI / 2;
                pusherShaft.position.z = -0.016;
                pusherShaft.material = steelMat;
                pusherShaft.parent = pusherNode;
            } else {
                // 8 Motores Coaxiales Titan Agras (4 pares coaxiales superior/inferior contrarrotativos)
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    const mNode = new BABYLON.TransformNode("titanCoaxNode_" + b, scene);
                    mNode.parent = motorGroup;
                    mNode.position.set(Math.cos(ang) * armRadius, 0.045, Math.sin(ang) * armRadius);

                    // Motor Superior
                    const bellTop = BABYLON.MeshBuilder.CreateCylinder("coaxBellTop_" + b, { diameter: 0.058, height: 0.022, tessellation: 32 }, scene);
                    bellTop.position.y = 0.030;
                    bellTop.material = cncAnodizedBlackMat;
                    bellTop.parent = mNode;

                    // Bobinas visibles motor superior
                    const coilRingTop = BABYLON.MeshBuilder.CreateCylinder("coilRingTop_" + b, { diameter: 0.046, height: 0.012 }, scene);
                    coilRingTop.position.y = 0.020;
                    coilRingTop.material = copperMat;
                    coilRingTop.parent = mNode;

                    // Motor Inferior Coaxial
                    const bellBottom = BABYLON.MeshBuilder.CreateCylinder("coaxBellBottom_" + b, { diameter: 0.058, height: 0.022, tessellation: 32 }, scene);
                    bellBottom.position.y = -0.030;
                    bellBottom.material = cncAnodizedBlackMat;
                    bellBottom.parent = mNode;

                    const coilRingBottom = BABYLON.MeshBuilder.CreateCylinder("coilRingBottom_" + b, { diameter: 0.046, height: 0.012 }, scene);
                    coilRingBottom.position.y = -0.020;
                    coilRingBottom.material = copperMat;
                    coilRingBottom.parent = mNode;
                }
            }

            modelParts.push({
                droneId: protoType,
                droneName: droneName,
                id: 3,
                key: "motores_brushless",
                category: "PLANTA MOTRIZ Y PROPULSIÓN",
                shortTag: isRacer ? "⚙️ MOTORES 2207 1950KV" : (isMatrice ? "⚙️ 4 MOTORES INVERTIDOS CNC" : (isVtol ? "⚙️ 4 VTOL + 1 PUSHER" : "⚙️ 8 MOTORES COAXIALES")),
                name: isRacer ? "4 Motores Brushless 2207 1950KV Unibell CNC 6S" : (isMatrice ? "4 Motores Industriales de Alto Par Invertidos IP55 (Montaje Inferior)" : (isVtol ? "Sistema Híbrido: 4 Motores VTOL de Sustentación + 1 Motor Pusher Trasero" : "8 Motores Brushless Coaxiales de Par Masivo (Pares Contrarrotativos)")),
                material: isRacer ? "Aluminio 7075-T6 CNC + Cobre OFC 220°C" : (isMatrice ? "Aleación Magnesio/Aluminio + Eje Acero Endurecido" : (isVtol ? "Aluminio Mecanizado CNC Rojo + Imanes Neodimio N52" : "Aluminio Industrial CNC + Rodamientos Cerámicos Híbridos")),
                specs: isRacer ? { kv: "1950 KV", empuje: "7560 g Total" } : (isMatrice ? { configuracion: "Invertida (Bajo brazo)", empuje: "16.8 kg Total", proteccion: "Hermético Polvo y Lluvia" } : (isVtol ? { vtol: "4x 3200g Empuje", pusher: "Motor Crucero 1400KV", velocidadCrucero: "128 km/h" } : { empujeTotal: "42.0 kg", configuracion: "Coaxial Contrarrotativa", motores: "8x 90KV" })),
                desc: isRacer ? "Motores Unibell de carreras ultra-rápidos." : (isMatrice ? "Motores invertidos de alta eficiencia que despejan el campo de visión de la cámara superior y sensores." : (isVtol ? "Propulsión dual para despegar verticalmente como dron y volar veloz como avión." : "Ocho motores gemelos que generan empuje gigantesco para carga pesada.")),
                errorReal: "Si un motor pierde sincronización en el variador o sufre recalentamiento de devanado, la aeronave perderá sustentación simétrica.",
                group: motorGroup,
                benchPos: new BABYLON.Vector3(-0.95, 0.025, 0.0),
                assembledPos: new BABYLON.Vector3(0, 0, 0),
                inspectPos: new BABYLON.Vector3(0.0, 0.25, -0.15),
                isAssembled: false
            });

            // --- 4. Aviónica / Sensores / Carga Óptica ---
            const fcGroup = new BABYLON.TransformNode(protoType + "_fcGroup", scene);
            fcGroup.parent = workbenchRoot;

            if (isRacer) {
                // Cámara RunCam Phoenix 2 + FC F7 + Antena Foxeer Lollipop
                const camNode = new BABYLON.TransformNode("camNode", scene);
                camNode.position.set(0, 0.026, 0.078);
                camNode.rotation.x = -0.42;
                camNode.parent = fcGroup;

                const camCase = BABYLON.MeshBuilder.CreateBox("camCase", { width: 0.021, height: 0.021, depth: 0.021 }, scene);
                camCase.material = redCncMat;
                camCase.parent = camNode;

                const opticalLens = BABYLON.MeshBuilder.CreateSphere("opticalLens", { diameter: 0.012, segments: 16 }, scene);
                opticalLens.position.set(0, 0, 0.018);
                opticalLens.material = lensGlassMat;
                opticalLens.parent = camNode;

                // FC Board
                const fcBoard = BABYLON.MeshBuilder.CreateBox("fcBoard", { width: 0.036, height: 0.0018, depth: 0.036 }, scene);
                fcBoard.position.set(0, 0.016, 0.005);
                fcBoard.material = pcbMat;
                fcBoard.parent = fcGroup;

                // Antena Lollipop 45°
                const antNode = new BABYLON.TransformNode("vtxAntNode", scene);
                antNode.position.set(0, 0.038, -0.075);
                antNode.rotation.x = -0.75;
                antNode.parent = fcGroup;

                const antDome = BABYLON.MeshBuilder.CreateCylinder("antDome", { diameter: 0.020, height: 0.016, tessellation: 24 }, scene);
                antDome.position.y = 0.082;
                antDome.material = tpuRedMat;
                antDome.parent = antNode;
            } else if (isMatrice) {
                // GIMBAL ZENMUSE H20T DE 3 EJES + CÁMARA CUÁDRUPLE (FLIR Térmica + Zoom 23x + Gran Angular + LRF)
                const gimbalRoot = new BABYLON.TransformNode("gimbalRoot", scene);
                gimbalRoot.position.set(0, -0.02, 0.06);
                gimbalRoot.parent = fcGroup;

                // Soporte de amortiguación del gimbal
                const gimbalMount = BABYLON.MeshBuilder.CreateBox("gimbalMount", { width: 0.045, height: 0.012, depth: 0.045 }, scene);
                gimbalMount.material = cncAnodizedBlackMat;
                gimbalMount.parent = gimbalRoot;

                // Brazo de guiñada (Yaw arm)
                const yawArm = BABYLON.MeshBuilder.CreateCylinder("yawArm", { diameter: 0.018, height: 0.024 }, scene);
                yawArm.position.y = -0.015;
                yawArm.material = cncAnodizedBlackMat;
                yawArm.parent = gimbalRoot;

                // Bloque sensor cuádruple H20T
                const sensorPod = BABYLON.MeshBuilder.CreateBox("sensorPod", { width: 0.052, height: 0.045, depth: 0.048 }, scene);
                sensorPod.position.set(0, -0.045, 0.005);
                sensorPod.material = matriceGreyMat;
                sensorPod.parent = gimbalRoot;

                // Lente FLIR Térmica (ojo superior izquierdo)
                const flirLens = BABYLON.MeshBuilder.CreateCylinder("flirLens", { diameter: 0.014, height: 0.006, tessellation: 20 }, scene);
                flirLens.rotation.x = Math.PI / 2;
                flirLens.position.set(-0.014, -0.038, 0.030);
                flirLens.material = goldContactMat;
                flirLens.parent = gimbalRoot;

                // Lente Zoom Óptico 23x (ojo inferior derecho grande)
                const zoomLens = BABYLON.MeshBuilder.CreateCylinder("zoomLens", { diameter: 0.022, height: 0.010, tessellation: 24 }, scene);
                zoomLens.rotation.x = Math.PI / 2;
                zoomLens.position.set(0.012, -0.048, 0.032);
                zoomLens.material = lensGlassMat;
                zoomLens.parent = gimbalRoot;

                // Telémetro Láser (LRF 1200m)
                const lrfLens = BABYLON.MeshBuilder.CreateCylinder("lrfLens", { diameter: 0.009, height: 0.006, tessellation: 16 }, scene);
                lrfLens.rotation.x = Math.PI / 2;
                lrfLens.position.set(-0.014, -0.054, 0.030);
                lrfLens.material = lensGlassMat;
                lrfLens.parent = gimbalRoot;

                // DOBLE DOMO DE ANTENA D-RTK 2 GNSS en la popa para posicionamiento centimétrico
                [-0.035, 0.035].forEach((rx, ri) => {
                    const rtkPost = BABYLON.MeshBuilder.CreateCylinder(`rtkPost_${ri}`, { diameter: 0.008, height: 0.035 }, scene);
                    rtkPost.position.set(rx, 0.11, -0.08);
                    rtkPost.material = cncAnodizedBlackMat;
                    rtkPost.parent = fcGroup;

                    const rtkDome = BABYLON.MeshBuilder.CreateCylinder(`rtkDome_${ri}`, { diameterTop: 0.024, diameterBottom: 0.020, height: 0.024, tessellation: 20 }, scene);
                    rtkDome.position.set(rx, 0.13, -0.08);
                    rtkDome.material = matriceGreyMat;
                    rtkDome.parent = fcGroup;
                });
            } else if (isVtol) {
                // Aviónica de Navegación Aérea VTOL + Antenas SatCom
                const avionicsPod = BABYLON.MeshBuilder.CreateBox("vtolAvionics", { width: 0.055, height: 0.022, depth: 0.095 }, scene);
                avionicsPod.position.set(0, 0.065, 0.05);
                avionicsPod.material = pcbMat;
                avionicsPod.parent = fcGroup;

                // Antena aerodinámica de aleta dorsal de enlace de datos
                const satFin = BABYLON.MeshBuilder.CreateCylinder("satFin", { diameterTop: 0.002, diameterBottom: 0.045, height: 0.038, tessellation: 3 }, scene);
                satFin.rotation.z = Math.PI / 2;
                satFin.rotation.x = Math.PI / 2;
                satFin.position.set(0, 0.095, -0.04);
                satFin.material = vtolRedDecalMat;
                satFin.parent = fcGroup;
            } else {
                // Radar de Matriz en Fase Esférico Frontal Titan Agras + Mástil GNSS Doble
                const radarSphere = BABYLON.MeshBuilder.CreateSphere("agrasRadar", { diameter: 0.065, segments: 24 }, scene);
                radarSphere.position.set(0, 0.045, 0.15);
                radarSphere.scaling.z = 0.7;
                radarSphere.material = matriceGreyMat;
                radarSphere.parent = fcGroup;

                // Mástiles dobles GNSS RTK
                [-0.06, 0.06].forEach((mx, mi) => {
                    const mast = BABYLON.MeshBuilder.CreateCylinder(`agrasMast_${mi}`, { diameter: 0.007, height: 0.14 }, scene);
                    mast.position.set(mx, 0.12, -0.09);
                    mast.material = carbonMat;
                    mast.parent = fcGroup;

                    const puck = BABYLON.MeshBuilder.CreateCylinder(`agrasPuck_${mi}`, { diameter: 0.038, height: 0.016, tessellation: 20 }, scene);
                    puck.position.set(mx, 0.19, -0.09);
                    puck.material = propWhiteMat;
                    puck.parent = fcGroup;
                });
            }

            modelParts.push({
                droneId: protoType,
                droneName: droneName,
                id: 4,
                key: "pixhawk_gps",
                category: "AVIÓNICA, SENSORES Y CARGA ÓPTICA",
                shortTag: isRacer ? "📷 CÁMARA FPV + FC F7" : (isMatrice ? "🎯 GIMBAL ZENMUSE H20T + RTK" : (isVtol ? "🛰️ AUTOPILOTO VTOL + SATCOM" : "📡 RADAR ESFÉRICO + DOBLE RTK")),
                name: isRacer ? "Cámara FPV 1200TVL RunCam + Stack FC STM32F722 + Antena Lollipop" : (isMatrice ? "Gimbal Zenmuse H20T 3 Ejes (Térmica FLIR + Zoom 23x + LRF) + Doble Antena RTK" : (isVtol ? "Autopiloto de Navegación Aérea VTOL + Enlace de Datos Satelital" : "Radar de Matriz en Fase Omnidireccional + Posicionamiento RTK Centimétrico")),
                material: isRacer ? "Aluminio CNC 6061-T6 + Lente Cristal Multicapa" : (isMatrice ? "Aleación de Magnesio Aeronáutico + Lente Radiométrica Óptica + Antenas GNSS" : (isVtol ? "Sensores MEMS de Estado Sólido + Aleta SatCom" : "Carcasa Compuesta Hermética + Cristales RF")),
                specs: isRacer ? { camara: "1200TVL 165° FOV", fc: "STM32F722 216MHz" } : (isMatrice ? { termica: "640x512 Radiométrica FLIR", zoom: "23x Óptico Híbrido", telemetro: "Laser 1200m", rtk: "Precisión 1cm + 1ppm" } : (isVtol ? { transicion: "Automática VTOL a Crucero", enlace: "Telemetría 4G/LTE + RF 20km" } : { deteccion: "360° Evasión Activa", precision: "Seguimiento de Terreno 10cm" })),
                desc: isRacer ? "Control de vuelo FPV analógico/digital." : (isMatrice ? "Módulo óptico técnico de búsqueda y rescate con visión infrarroja nocturna y medición láser." : (isVtol ? "Navegación autónoma para misiones de transporte médico más allá de la línea de vista (BVLOS)." : "Sistema de detección radar para vuelo seguro a ras de vegetación.")),
                errorReal: "La pérdida de enlace GNSS RTK o la descalibración del cardán óptico provocará ceguera situacional en rescates críticos.",
                group: fcGroup,
                benchPos: new BABYLON.Vector3(0.95, 0.025, 0.32),
                assembledPos: new BABYLON.Vector3(0, 0, 0),
                inspectPos: new BABYLON.Vector3(0.15, 0.28, -0.15),
                isAssembled: false
            });

            // --- 5. Estructura Superior / Canopia / Tren de Aterrizaje ---
            const structGroup = new BABYLON.TransformNode(protoType + "_structGroup", scene);
            structGroup.parent = workbenchRoot;

            if (isRacer) {
                // Top Plate de carbono con recortes en diamante y aleta dorsal de tiburón TPU
                const topPlate = BABYLON.MeshBuilder.CreateBox("fpvTopPlate", { width: 0.048, height: 0.0022, depth: 0.185 }, scene);
                topPlate.position.set(0, 0.030, -0.005);
                topPlate.material = carbonMat;
                topPlate.parent = structGroup;

                const sharkFin = BABYLON.MeshBuilder.CreateCylinder("sharkFin", { diameterTop: 0.002, diameterBottom: 0.065, height: 0.058, tessellation: 4 }, scene);
                sharkFin.rotation.z = Math.PI / 2;
                sharkFin.rotation.x = Math.PI / 2;
                sharkFin.position.set(0, 0.062, -0.045);
                sharkFin.material = tpuRedMat;
                sharkFin.parent = structGroup;
            } else if (isMatrice) {
                // TREN DE ATERRIZAJE INDUSTRIAL T-BAR DE CARBONO (Idéntico a las fotos 2 y 4!)
                // Dos patas inclinadas hacia afuera con travesaños horizontales en T
                [-0.09, 0.09].forEach((px, pi) => {
                    const leg = BABYLON.MeshBuilder.CreateCylinder(`matriceLeg_${pi}`, { diameter: 0.016, height: 0.25, tessellation: 20 }, scene);
                    leg.position.set(px * 1.55, -0.055, 0);
                    leg.rotation.z = px < 0 ? 0.38 : -0.38;
                    leg.material = carbonMat;
                    leg.parent = structGroup;

                    // Travesaño horizontal en T de contacto con el suelo
                    const footBar = BABYLON.MeshBuilder.CreateCylinder(`footBar_${pi}`, { diameter: 0.018, height: 0.22, tessellation: 20 }, scene);
                    footBar.rotation.x = Math.PI / 2;
                    footBar.position.set(px * 2.1, -0.165, 0);
                    footBar.material = carbonMat;
                    footBar.parent = structGroup;

                    // Tapas de amortiguación de goma en los extremos del travesaño
                    [-0.105, 0.105].forEach((fz, fi) => {
                        const rubberCap = BABYLON.MeshBuilder.CreateSphere(`rubberCap_${pi}_${fi}`, { diameter: 0.022, segments: 12 }, scene);
                        rubberCap.position.set(px * 2.1, -0.165, fz);
                        rubberCap.material = polymerMat;
                        rubberCap.parent = structGroup;
                    });
                });

                // Sensores superiores ToF cenitales en la tapa superior
                const topSensorLid = BABYLON.MeshBuilder.CreateBox("topSensorLid", { width: 0.065, height: 0.008, depth: 0.085 }, scene);
                topSensorLid.position.set(0, 0.098, -0.03);
                topSensorLid.material = matriceGreyMat;
                topSensorLid.parent = structGroup;
            } else if (isVtol) {
                // Dos Estabilizadores Verticales (Colas Gemelas) en Composite Blanco con timones
                [-0.20, 0.20].forEach((vx, vi) => {
                    const vFin = BABYLON.MeshBuilder.CreateBox(`vFin_${vi}`, { width: 0.006, height: 0.11, depth: 0.10 }, scene);
                    vFin.position.set(vx, 0.105, -0.21);
                    vFin.rotation.x = -0.15;
                    vFin.material = vtolWhiteCompositeMat;
                    vFin.parent = structGroup;

                    const vRudder = BABYLON.MeshBuilder.CreateBox(`vRudder_${vi}`, { width: 0.005, height: 0.095, depth: 0.035 }, scene);
                    vRudder.position.set(vx, 0.10, -0.26);
                    vRudder.material = vtolRedDecalMat;
                    vRudder.parent = structGroup;
                });
            } else {
                // CANOPIA CENTRAL ROJO BRILLANTE DEPORTIVA + TREN ALTO EN A TITAN AGRAS (Foto 5!)
                const redCanopy = BABYLON.MeshBuilder.CreateSphere("agrasRedCanopy", { diameter: 0.26, segments: 24 }, scene);
                redCanopy.position.set(0, 0.085, 0.01);
                redCanopy.scaling.set(1.1, 0.65, 1.25);
                redCanopy.material = agrasRedCanopyMat;
                redCanopy.parent = structGroup;

                // Tren de aterrizaje alto en A con patas de carbono reforzadas de 25mm
                [-0.12, 0.12].forEach((tx, ti) => {
                    const tLeg = BABYLON.MeshBuilder.CreateCylinder(`titanLeg_${ti}`, { diameter: 0.022, height: 0.35, tessellation: 20 }, scene);
                    tLeg.position.set(tx * 1.8, -0.10, 0);
                    tLeg.rotation.z = tx < 0 ? 0.35 : -0.35;
                    tLeg.material = carbonMat;
                    tLeg.parent = structGroup;

                    const tFoot = BABYLON.MeshBuilder.CreateCylinder(`titanFoot_${ti}`, { diameter: 0.025, height: 0.26 }, scene);
                    tFoot.rotation.x = Math.PI / 2;
                    tFoot.position.set(tx * 2.3, -0.25, 0);
                    tFoot.material = cncAnodizedBlackMat;
                    tFoot.parent = structGroup;
                });
            }

            modelParts.push({
                droneId: protoType,
                droneName: droneName,
                id: 5,
                key: "chasis_sup",
                category: "ESTRUCTURA SUPERIOR, CANOPIA Y TREN",
                shortTag: isRacer ? "🦈 TOP PLATE + ALETA TPU" : (isMatrice ? "🛬 TREN T-BAR MATRICE" : (isVtol ? "🦈 COLAS GEMELAS VTOL" : "🔴 CANOPIA ROJA + TREN A")),
                name: isRacer ? "Placa Superior Carbono 3K 2mm + Aleta Turtle Mode TPU" : (isMatrice ? "Tren de Aterrizaje T-Bar en Carbono Reforzado con Amortiguadores de Goma" : (isVtol ? "Estabilizadores Verticales Gemelos con Timones de Dirección" : "Cúpula Central Aerodinámica Rojo Brillante + Tren Alto en A")),
                material: isRacer ? "Carbono 3K + TPU 95A" : (isMatrice ? "Tubos de Carbono 3K Ø20mm + Conectores CNC + Pies de Goma" : (isVtol ? "Composite de Fibra de Vidrio Blanco con Aletas Rojas" : "Fibra de Vidrio Termoformada Rojo Rescate + Carbono Ø25mm")),
                specs: isRacer ? { funcion: "Turtle Mode (Auto-enderezamiento)" } : (isMatrice ? { tipo: "Travesaños T-Bar", despeje: "250 mm", absorcion: "Pies Amortiguadores" } : (isVtol ? { alturaAletas: "110 mm", timones: "Doble Compensador" } : { color: "Rojo Brillante Deportivo", alturaDespeje: "350 mm" })),
                desc: isRacer ? "Placa superior protectora de carreras." : (isMatrice ? "Robusto tren de aterrizaje T-Bar que mantiene los sensores ópticos y térmicos aislados del suelo." : (isVtol ? "Estabilizadores que garantizan estabilidad direccional en crucero horizontal a alta velocidad." : "Canopia deportiva roja aerodinámica con despeje elevado para terreno irregular.")),
                errorReal: "Un impacto violento o fractura en el tren de aterrizaje dañará irreversiblemente el gimbal de cámaras o las hélices contra el suelo.",
                group: structGroup,
                benchPos: new BABYLON.Vector3(0.95, 0.025, -0.32),
                assembledPos: new BABYLON.Vector3(0, 0, 0),
                inspectPos: new BABYLON.Vector3(0.12, 0.25, -0.18),
                isAssembled: false
            });

            // --- 6. Sistema de Almacenamiento de Energía / Baterías ---
            const battGroup = new BABYLON.TransformNode(protoType + "_battGroup", scene);
            battGroup.parent = workbenchRoot;

            if (isRacer) {
                // Pack LiPo 6S Graphene Tattu R-Line v5.0
                const battPack = BABYLON.MeshBuilder.CreateBox("fpvBattPack", { width: 0.038, height: 0.040, depth: 0.078 }, scene);
                battPack.position.set(0, 0.054, -0.015);
                battPack.material = lipoGrapheneMat;
                battPack.parent = battGroup;

                const battXt60 = BABYLON.MeshBuilder.CreateBox("battXt60", { width: 0.015, height: 0.008, depth: 0.016 }, scene);
                battXt60.position.set(0, 0.065, 0.045);
                battXt60.material = xt60YellowMat;
                battXt60.parent = battGroup;
            } else if (isMatrice) {
                // SISTEMA DUAL DE BATERÍAS INTELIGENTES TB65 EN PARALELO (Extracción trasera caliente)
                [-0.032, 0.032].forEach((bx, bi) => {
                    const tb65 = BABYLON.MeshBuilder.CreateBox(`matriceTB65_${bi}`, { width: 0.056, height: 0.068, depth: 0.125 }, scene);
                    tb65.position.set(bx, 0.055, -0.075);
                    tb65.material = cncAnodizedBlackMat;
                    tb65.parent = battGroup;

                    // Botón circular de encendido con indicador LED de 4 barras verdes
                    const pwrBtn = BABYLON.MeshBuilder.CreateCylinder(`tbBtn_${bi}`, { diameter: 0.014, height: 0.003 }, scene);
                    pwrBtn.position.set(bx, 0.075, -0.138);
                    pwrBtn.rotation.x = Math.PI / 2;
                    pwrBtn.material = ledGreenMat;
                    pwrBtn.parent = battGroup;

                    // Asas ergonómicas de liberación rápida
                    const latch = BABYLON.MeshBuilder.CreateBox(`tbLatch_${bi}`, { width: 0.024, height: 0.010, depth: 0.006 }, scene);
                    latch.position.set(bx, 0.042, -0.140);
                    latch.material = redCncMat;
                    latch.parent = battGroup;
                });
            } else if (isVtol) {
                // Batería LiPo 6S Semi-Sólida de Alta Capacidad 22000mAh para 90 min de crucero
                const vtolBatt = BABYLON.MeshBuilder.CreateBox("vtolBatt", { width: 0.065, height: 0.055, depth: 0.145 }, scene);
                vtolBatt.position.set(0, 0.045, -0.01);
                vtolBatt.material = lipoGrapheneMat;
                vtolBatt.parent = battGroup;

                const asCon = BABYLON.MeshBuilder.CreateBox("asCon", { width: 0.022, height: 0.012, depth: 0.024 }, scene);
                asCon.position.set(0, 0.075, 0.065);
                asCon.material = redCncMat;
                asCon.parent = battGroup;
            } else {
                // BATERÍA INTELIGENTE VERTICAL TRIPLE TITAN AGRAS (3 grandes módulos verticales en rack - Foto 5!)
                [-0.048, 0, 0.048].forEach((vx, vi) => {
                    const vertPack = BABYLON.MeshBuilder.CreateBox(`vertPack_${vi}`, { width: 0.042, height: 0.125, depth: 0.088 }, scene);
                    vertPack.position.set(vx, -0.020, 0);
                    vertPack.material = cncAnodizedBlackMat;
                    vertPack.parent = battGroup;

                    // Asa superior de aluminio de extracción rápida
                    const handle = BABYLON.MeshBuilder.CreateTorus(`packHandle_${vi}`, { diameter: 0.026, thickness: 0.004 }, scene);
                    handle.position.set(vx, 0.045, 0);
                    handle.material = steelMat;
                    handle.parent = battGroup;

                    // Indicador de nivel de carga frontal
                    const gauge = BABYLON.MeshBuilder.CreateBox(`gauge_${vi}`, { width: 0.012, height: 0.035, depth: 0.003 }, scene);
                    gauge.position.set(vx, -0.015, 0.045);
                    gauge.material = ledGreenMat;
                    gauge.parent = battGroup;
                });
            }

            modelParts.push({
                droneId: protoType,
                droneName: droneName,
                id: 6,
                key: "bateria_pila",
                category: "ALMACENAMIENTO DE ENERGÍA Y POTENCIA",
                shortTag: isRacer ? "🔋 LIPO 6S GRAPHENE" : (isMatrice ? "🔋 DUAL BATERÍAS TB65" : (isVtol ? "🔋 LIPO SEMI-SÓLIDA 22Ah" : "🔋 TRIPLE BATERÍA VERTICAL")),
                name: isRacer ? "Batería LiPo 6S Graphene 22.2V 1400mAh 150C XT60" : (isMatrice ? "Sistema Dual de Baterías Inteligentes TB65 (44.76V 5880mAh en Paralelo)" : (isVtol ? "Pack de Batería de Estado Semi-Sólido 6S 22.2V 22000mAh (90 min Crucero)" : "Sistema de Batería Inteligente Vertical Triple (3 Packs de Extracción Rápida)")),
                material: isRacer ? "LiPo Grafeno + Blindaje Aluminio" : (isMatrice ? "Células Li-ion de Alta Densidad + Carcasa Ignífuga con Calentamiento Automático" : (isVtol ? "Litio Semi-Sólido de Ultra-Alta Densidad Energética" : "3x Packs LiFePO4 de Gran Capacidad en Rack Vertical Reforzado")),
                specs: isRacer ? { voltaje: "22.2V (6S)", capacidad: "1400 mAh", descarga: "150C" } : (isMatrice ? { voltaje: "44.76V Nominal", capacidad: "2x 5880 mAh (263 Wh)", hotswap: "Reemplazo en Caliente sin apagar" } : (isVtol ? { capacidad: "22000 mAh (488 Wh)", autonomia: "90 min Crucero" } : { packs: "3x Baterías Verticales en Fila", energiaTotal: "1200 Wh", cargaRapida: "10 min 20-90%" })),
                desc: isRacer ? "Batería de competición de descarga explosiva." : (isMatrice ? "Doble batería redundante con calentamiento automático para operar hasta a -20°C y reemplazo en caliente." : (isVtol ? "Batería de larga duración optimizada para misiones de largo alcance y reparto de suministros." : "Triple banco de baterías verticales con extracción rápida para faenas continuas.")),
                errorReal: "La degradación de celdas o un desbalance en el voltaje provocará aterrizaje forzoso inmediato por corte de protección de potencia.",
                group: battGroup,
                benchPos: new BABYLON.Vector3(0.48, 0.025, 0.42),
                assembledPos: new BABYLON.Vector3(0, 0, 0),
                inspectPos: new BABYLON.Vector3(0.12, 0.28, -0.15),
                isAssembled: false
            });

            // --- 7. Carga Útil Especializada / Payload ---
            const payloadGroup = new BABYLON.TransformNode(protoType + "_payloadGroup", scene);
            payloadGroup.parent = workbenchRoot;

            if (isRacer) {
                // VTX HD 1000mW aletado CNC + Transponder DRL
                const vtxCase = BABYLON.MeshBuilder.CreateBox("vtxCase", { width: 0.034, height: 0.012, depth: 0.038 }, scene);
                vtxCase.position.set(0, 0.012, -0.040);
                vtxCase.material = cncAnodizedBlackMat;
                vtxCase.parent = payloadGroup;

                const irLed = BABYLON.MeshBuilder.CreateSphere("irLed", { diameter: 0.007 }, scene);
                irLed.position.set(0, 0.004, -0.040);
                irLed.material = ledDotMat;
                irLed.parent = payloadGroup;
            } else if (isMatrice) {
                // MÓDULO COMBINADO DE RESCATE: Foco de Búsqueda LED 12000 Lúmenes + Megáfono de Rescate
                const payloadBar = BABYLON.MeshBuilder.CreateBox("payloadBar", { width: 0.095, height: 0.015, depth: 0.024 }, scene);
                payloadBar.position.set(0, 0.095, 0.08);
                payloadBar.material = cncAnodizedBlackMat;
                payloadBar.parent = payloadGroup;

                // Doble Proyector Foco LED de 12000 lúmenes de alta penetración
                [-0.032, 0.032].forEach((sx, si) => {
                    const spotlight = BABYLON.MeshBuilder.CreateCylinder(`spotlight_${si}`, { diameter: 0.026, height: 0.028, tessellation: 20 }, scene);
                    spotlight.rotation.x = Math.PI / 2;
                    spotlight.position.set(sx, 0.095, 0.10);
                    spotlight.material = matriceGreyMat;
                    spotlight.parent = payloadGroup;

                    const spotGlass = BABYLON.MeshBuilder.CreateDisc(`spotGlass_${si}`, { radius: 0.012 }, scene);
                    spotGlass.position.set(sx, 0.095, 0.115);
                    spotGlass.material = ledStrobeWhiteMat;
                    spotGlass.parent = payloadGroup;
                });

                // Megáfono / Altavoz de comunicación remota policial
                const speaker = BABYLON.MeshBuilder.CreateCylinder("speakerHorn", { diameterTop: 0.032, diameterBottom: 0.014, height: 0.030, tessellation: 20 }, scene);
                speaker.rotation.x = Math.PI / 2;
                speaker.position.set(0, 0.095, 0.098);
                speaker.material = cncAnodizedBlackMat;
                speaker.parent = payloadGroup;
            } else if (isVtol) {
                // CAJA ROJA DE SUMINISTROS MÉDICOS ZIPLINE CON PARACAÍDAS DESPLEGADO (Foto 3!)
                const cargoBox = BABYLON.MeshBuilder.CreateBox("cargoBox", { width: 0.065, height: 0.055, depth: 0.065 }, scene);
                cargoBox.position.set(0, -0.065, -0.04);
                cargoBox.material = cargoBoxRedMat;
                cargoBox.parent = payloadGroup;

                // Logotipo blanco circular de suministros médicos
                const medLogo = BABYLON.MeshBuilder.CreateCylinder("medLogo", { diameter: 0.032, height: 0.002 }, scene);
                medLogo.rotation.x = Math.PI / 2;
                medLogo.position.set(0, -0.065, -0.006);
                medLogo.material = propWhiteMat;
                medLogo.parent = payloadGroup;

                // Dosel de paracaídas de tela translúcida desplegado
                const parachuteDome = BABYLON.MeshBuilder.CreateSphere("parachuteDome", { diameter: 0.18, segments: 16, slice: 0.5 }, scene);
                parachuteDome.rotation.x = Math.PI;
                parachuteDome.position.set(0, 0.08, -0.04);
                parachuteDome.material = parachuteFabricMat;
                parachuteDome.parent = payloadGroup;

                // Cuerdas de suspensión del paracaídas hacia la caja
                [-0.045, 0.045].forEach((rx, ri) => {
                    const line = BABYLON.MeshBuilder.CreateCylinder(`chuteLine_${ri}`, { diameter: 0.0015, height: 0.12 }, scene);
                    line.position.set(rx * 0.7, 0.01, -0.04);
                    line.rotation.z = rx < 0 ? 0.35 : -0.35;
                    line.material = propWhiteMat;
                    line.parent = payloadGroup;
                });
            } else {
                // Depósito Agrícola / Extintor Presurizado Titan Agras con Bomba Centrífuga
                const tank = BABYLON.MeshBuilder.CreateCylinder("agrasTank", { diameter: 0.16, height: 0.22, tessellation: 24 }, scene);
                tank.rotation.z = Math.PI / 2;
                tank.position.set(0, -0.075, 0);
                tank.material = cncAnodizedBlackMat;
                tank.parent = payloadGroup;

                // Colectores de atomización con boquillas centrífugas
                [-0.14, 0.14].forEach((nz, idx) => {
                    const noz = BABYLON.MeshBuilder.CreateCylinder("noz_" + idx, { diameterTop: 0.010, diameterBottom: 0.018, height: 0.038 }, scene);
                    noz.position.set(0, -0.15, nz);
                    noz.material = brassMat;
                    noz.parent = payloadGroup;
                });
            }

            modelParts.push({
                droneId: protoType,
                droneName: droneName,
                id: 7,
                key: "tanque_extintor",
                category: "CARGA ÚTIL Y SISTEMAS DE MISIÓN",
                shortTag: isRacer ? "📡 VTX HD 1W + DRL IR" : (isMatrice ? "🚨 FOCO 12000lm + MEGÁFONO" : (isVtol ? "📦 CAJA ZIPLINE + PARACAÍDAS" : "💦 DEPÓSITO + ATOMIZADORES")),
                name: isRacer ? "Transmisor de Video HD 1000mW CNC + Transponder DRL IR" : (isMatrice ? "Foco LED de Búsqueda 12000 Lúmenes + Altavoz Megáfono de Rescate" : (isVtol ? "Caja de Suministros Médicos Zipline con Paracaídas Desplegable" : "Sistema Presurizado de Gran Capacidad + Bombas Atomizadoras Centrífugas")),
                material: isRacer ? "Aluminio CNC + Pantalla OLED" : (isMatrice ? "Doble Proyector LED Cree XHP70.2 + Carcasa Hermética IP54" : (isVtol ? "Contenedor Térmico de Vacunas/Sangre + Paracaídas Ripstop" : "Tanque de Polietileno Reticulado + Boquillas de Latón Naval")),
                specs: isRacer ? { potencia: "1000mW", diodoIR: "940nm" } : (isMatrice ? { luminosidad: "12,000 Lúmenes", alcanceLuz: "150 metros", presionAcustica: "125 dB @ 1m" } : (isVtol ? { cargaMedica: "1.8 kg (Sangre/Vacunas)", paracaidas: "Apertura Automática por Cuerda Estática" } : { capacidad: "30 Litros", caudal: "12 L/min" })),
                desc: isRacer ? "Transmisión de video FPV y cronometraje." : (isMatrice ? "Módulo de iluminación de alta intensidad para búsqueda nocturna de sobrevivientes y comunicación sonora." : (isVtol ? "Paquete de entrega de medicamentos con paracaídas para entregas de precisión en zonas remotas." : "Sistema de dispersión presurizada para extinción y agricultura de precisión.")),
                errorReal: "La obstrucción en la compuerta de carga o un fallo en el foco dejará a la misión sin capacidad operativa.",
                group: payloadGroup,
                benchPos: new BABYLON.Vector3(-0.48, 0.025, -0.45),
                assembledPos: new BABYLON.Vector3(0, 0, 0),
                inspectPos: new BABYLON.Vector3(0.0, 0.25, -0.18),
                isAssembled: false
            });

            // --- 8. Hélices y Rotores de Sustentación ---
            const propGroup = new BABYLON.TransformNode(protoType + "_propGroup", scene);
            propGroup.parent = workbenchRoot;

            function createAerodynamicBladeMesh(name: string, isCw: boolean, radius: number, isTriBlade: boolean, isFoldingDji: boolean) {
                const node = new BABYLON.TransformNode(name, scene);
                const bladeCount = isTriBlade ? 3 : 2;

                const hubDia = isTriBlade ? 0.022 : (isFoldingDji ? 0.028 : 0.024);
                const hub = BABYLON.MeshBuilder.CreateCylinder(name + "_hub", { diameter: hubDia, height: 0.009, tessellation: 32 }, scene);
                hub.material = propPolyMat;
                hub.parent = node;

                const radialSteps = 14;
                const chordSteps = 8;
                const rRoot = hubDia * 0.48;
                const rTip = radius;

                for (let b = 0; b < bladeCount; b++) {
                    const bladeBaseAngle = (b * Math.PI * 2) / bladeCount;
                    const pathArray: BABYLON.Vector3[][] = [];

                    for (let c = 0; c <= chordSteps; c++) {
                        const chordFrac = c / chordSteps;
                        const path: BABYLON.Vector3[] = [];

                        for (let r = 0; r <= radialSteps; r++) {
                            const rFrac = r / radialSteps;
                            const curR = rRoot + (rTip - rRoot) * rFrac;

                            const maxChord = isTriBlade ? 0.016 : 0.022;
                            const chordLength = maxChord * (0.35 + 0.65 * Math.sin(rFrac * Math.PI * 0.85 + 0.15));
                            const twistPitch = (28 - rFrac * 14) * (Math.PI / 180) * (isCw ? 1 : -1);
                            const camber = Math.sin(chordFrac * Math.PI) * (chordLength * 0.14);
                            const chordOffset = (chordFrac - 0.35) * chordLength;

                            const localX = curR;
                            const localY = chordOffset * Math.sin(twistPitch) + camber;
                            const localZ = chordOffset * Math.cos(twistPitch);

                            const cosB = Math.cos(bladeBaseAngle);
                            const sinB = Math.sin(bladeBaseAngle);
                            const worldX = localX * cosB - localZ * sinB;
                            const worldZ = localX * sinB + localZ * cosB;

                            path.push(new BABYLON.Vector3(worldX, localY, worldZ));
                        }
                        pathArray.push(path);
                    }

                    const bladeMesh = BABYLON.MeshBuilder.CreateRibbon(name + "_blade_" + b, { pathArray: pathArray, sideOrientation: BABYLON.Mesh.DOUBLESIDE, updatable: false }, scene);
                    bladeMesh.material = isTriBlade ? propPolyMat : (isCw ? propCwMat : propCcwMat);
                    bladeMesh.parent = node;

                    if (isFoldingDji) {
                        const tipStripe = BABYLON.MeshBuilder.CreateCylinder(name + "_stripe_" + b, { diameter: 0.010, height: 0.0015, tessellation: 12 }, scene);
                        tipStripe.position.set(Math.cos(bladeBaseAngle) * (rTip - 0.008), 0.004, Math.sin(bladeBaseAngle) * (rTip - 0.008));
                        tipStripe.material = propSilverTipMat;
                        tipStripe.parent = node;
                    }
                }

                return node;
            }

            const modelSpinNodes: BABYLON.TransformNode[] = [];

            if (isRacer) {
                // 4 Hélices Tri-pala 51466 Makrolon
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    const pNode = new BABYLON.TransformNode("spinProp_racer_" + b, scene);
                    pNode.parent = propGroup;
                    pNode.position.set(Math.cos(ang) * armRadius, 0.038, Math.sin(ang) * armRadius);

                    const isCw = (b % 2 === 0);
                    const propMesh = createAerodynamicBladeMesh(`blade_${b}`, isCw, 0.065, true, false);
                    propMesh.parent = pNode;
                    modelSpinNodes.push(pNode);
                }
            } else if (isMatrice) {
                // 4 Hélices Plegables 2110 Invertidas DJI con Franjas Plateadas (Montadas bajo el motor)
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    const pNode = new BABYLON.TransformNode("spinProp_matrice_" + b, scene);
                    pNode.parent = propGroup;
                    pNode.position.set(Math.cos(ang) * armRadius, 0.005, Math.sin(ang) * armRadius); // Invertidas bajo el brazo!

                    const isCw = (b % 2 === 0);
                    const propMesh = createAerodynamicBladeMesh(`blade_${b}`, isCw, 0.135, false, true);
                    propMesh.parent = pNode;
                    modelSpinNodes.push(pNode);
                }
            } else if (isVtol) {
                // 4 Hélices VTOL de Sustentación en botalones + 1 Hélice Pusher de Crucero
                const vtolProps = [
                    { x: -0.20, z: 0.20 }, { x: 0.20, z: 0.20 },
                    { x: -0.20, z: -0.20 }, { x: 0.20, z: -0.20 }
                ];
                vtolProps.forEach((vp, vi) => {
                    const pNode = new BABYLON.TransformNode("spinProp_vtol_" + vi, scene);
                    pNode.parent = propGroup;
                    pNode.position.set(vp.x, 0.085, vp.z);

                    const isCw = (vi % 2 === 0);
                    const propMesh = createAerodynamicBladeMesh(`vtolBlade_${vi}`, isCw, 0.095, false, false);
                    propMesh.parent = pNode;
                    modelSpinNodes.push(pNode);
                });

                // Hélice de crucero Pusher trasera (nodo de inclinación separado del nodo de giro)
                const pusherPropNode = new BABYLON.TransformNode("pusherPropMount", scene);
                pusherPropNode.parent = propGroup;
                pusherPropNode.position.set(0, 0.045, -0.26);
                pusherPropNode.rotation.x = Math.PI / 2;

                const pusherSpinNode = new BABYLON.TransformNode("spinProp_vtol_pusher", scene);
                pusherSpinNode.parent = pusherPropNode;

                const pusherBlade = createAerodynamicBladeMesh("pusherBlade", true, 0.075, false, false);
                pusherBlade.parent = pusherSpinNode;
                modelSpinNodes.push(pusherSpinNode);
            } else {
                // 8 Hélices Coaxiales Titan Agras (4 superiores y 4 inferiores contrarrotativas)
                for (let b = 0; b < 4; b++) {
                    const ang = (b * Math.PI * 2) / 4 + Math.PI / 4;
                    // Hélice Superior
                    const pNodeTop = new BABYLON.TransformNode(`spinProp_titanTop_${b}`, scene);
                    pNodeTop.parent = propGroup;
                    pNodeTop.position.set(Math.cos(ang) * armRadius, 0.080, Math.sin(ang) * armRadius);
                    const propTop = createAerodynamicBladeMesh(`tPropTop_${b}`, true, 0.165, false, true);
                    propTop.parent = pNodeTop;
                    modelSpinNodes.push(pNodeTop);

                    // Hélice Inferior Coaxial Contrarrotativa
                    const pNodeBottom = new BABYLON.TransformNode(`spinProp_titanBottom_${b}`, scene);
                    pNodeBottom.parent = propGroup;
                    pNodeBottom.position.set(Math.cos(ang) * armRadius, 0.010, Math.sin(ang) * armRadius);
                    const propBottom = createAerodynamicBladeMesh(`tPropBottom_${b}`, false, 0.165, false, true);
                    propBottom.parent = pNodeBottom;
                    modelSpinNodes.push(pNodeBottom);
                }
            }

            modelParts.push({
                droneId: protoType,
                droneName: droneName,
                spinNodes: modelSpinNodes,
                id: 8,
                key: "helices_prop",
                category: "AERODINÁMICA Y VECTOR DE SUSTENTACIÓN",
                shortTag: isRacer ? "🌀 HÉLICES TRI-PALA 5146" : (isMatrice ? "🌀 HÉLICES INVERTIDAS 2110" : (isVtol ? "🌀 4 VTOL + 1 PUSHER" : "🌀 8 HÉLICES COAXIALES 38 Pulgadas")),
                name: isRacer ? "4 Hélices Tri-Pala 51466 Makrolon" : (isMatrice ? "4 Hélices Plegables 2110 de Fibra Compuesta con Franja Plateada DJI (Invertidas)" : (isVtol ? "Conjunto Híbrido: 4 Hélices VTOL de Sustentación + 1 Hélice Pusher de Crucero" : "8 Hélices Coaxiales de Fibra de Carbono 38 Pulgadas Contrarrotativas")),
                material: isRacer ? "Policarbonato Makrolon High-Gloss" : (isMatrice ? "Compuesto de Carbono + Resina Epóxica + Borde de Ataque Pulido" : (isVtol ? "Fibra de Carbono Ultra-Rígida Toray" : "Fibra de Carbono 3K Continuo de Alta Rigidez")),
                specs: isRacer ? { geometria: "Tri-Pala 5.1 x 4.66", perfil: "Clark-Y Curvado" } : (isMatrice ? { diametro: "21 x 10 Pulgadas", tipo: "Plegables Invertidas", nivelRuido: "Bajo Impacto Acústico" } : (isVtol ? { vtolProps: "4x 9.5 Pulgadas", pusherProp: "1x 7.5 Pulgadas" } : { tamano: "38 x 12 Pulgadas", pares: "4x Pares Coaxiales" })),
                desc: isRacer ? "Palas de aceleración instantánea." : (isMatrice ? "Hélices plegables montadas hacia abajo para maximizar eficiencia aerodinámica y eliminar turbulencia sobre sensores." : (isVtol ? "Hélices dedicadas a cada fase de vuelo (despegue vertical y avance horizontal)." : "Hélices gigantes de sustentación masiva para carga pesada.")),
                errorReal: "Cualquier desbalance dinámico o rotura de pala provocará vibraciones de alta energía que destruirán los rodamientos en segundos.",
                group: propGroup,
                benchPos: new BABYLON.Vector3(0.0, 0.025, 0.45),
                assembledPos: new BABYLON.Vector3(0, 0, 0),
                inspectPos: new BABYLON.Vector3(0.0, 0.28, -0.15),
                isAssembled: false
            });

            // Registrar proyectores de sombras suaves
            [bottomGroup, armGroup, motorGroup, fcGroup, structGroup, battGroup, payloadGroup, propGroup].forEach(registerShadowCasters);

            return modelParts;
        }

        // ================= INICIALIZACIÓN MAESTRA DE LAS 32 PIEZAS DEL TALLER =================
        function initAllWorkshopParts() {
            ALL_WORKSHOP_PARTS = [];
            const models = ["drl_racer", "dji_matrice", "zipline_vtol", "agras_titan"];
            models.forEach(m => {
                const mParts = buildDronePartsForModel(m);
                ALL_WORKSHOP_PARTS.push(...mParts);
            });

            // 32 Ranuras en la Mesa de Herramientas extendida (4 columnas x 8 filas)
            const toolSlots: BABYLON.Vector3[] = [];
            for (let c = 0; c < 4; c++) {
                const sx = -1.02 - (c * 0.35); // -1.02, -1.37, -1.72, -2.07
                for (let r = 0; r < 8; r++) {
                    const sz = -0.58 + (r * 0.165); // -0.58 a +0.58
                    toolSlots.push(new BABYLON.Vector3(sx, 0.024, sz));
                }
            }

            // Permutación fija pseudoaleatoria (distribución mixta de todas las piezas sin importar el orden)
            const perm = [
                18, 3, 27, 8, 19, 0, 31, 5,
                22, 11, 2, 29, 16, 7, 24, 13,
                1, 20, 9, 30, 17, 4, 25, 12,
                6, 23, 10, 28, 15, 21, 14, 26
            ];

            ALL_WORKSHOP_PARTS.forEach((p: any, idx: number) => {
                const slotIdx = perm[idx % perm.length];
                p.benchPos = toolSlots[slotIdx].clone();
                p.group.parent = workbenchRoot;
                p.group.position.copyFrom(p.benchPos);
                p.group.rotation.set(0, 0, 0);
                p.isAssembled = false;
                p.group.getChildMeshes().forEach((m: any) => {
                    m.alwaysSelectAsActiveMesh = true;
                });
            });
        }

        function refreshPropNodes() {
            propNodes = [];
            const propPart = PARTS.find((p: any) => p.id === 8);
            if (propPart && Array.isArray(propPart.spinNodes)) {
                propNodes = [...propPart.spinNodes];
            }
        }

        function buildDroneComponents(protoType: string) {
            if (!isWorkshopInitialized) {
                initAllWorkshopParts();
                isWorkshopInitialized = true;
            }

            activePrototypeId = protoType;
            const isRacer = (protoType === "drl_racer");
            const isMatrice = (protoType === "dji_matrice");
            const isVtol = (protoType === "zipline_vtol");
            const isTitan = (protoType === "agras_titan");

            const armCount = isTitan ? 4 : (isVtol ? 2 : 4);
            const armRadius = isRacer ? 0.165 : (isMatrice ? 0.35 : (isVtol ? 0.36 : 0.42));
            const droneRestY = isRacer ? 0.045 : (isMatrice ? 0.235 : (isVtol ? 0.065 : 0.310));

            droneRoot.position.set(0, droneRestY, 0.02);

            // Centrar cámara mostrando el taller completo
            if (!isFlightMode && !isIsolatedInspection) {
                camera.setTarget(new BABYLON.Vector3(-0.65, 0.14, 0.02));
                camera.radius = 2.35;
            }

            // Seleccionar las 8 piezas correspondientes al modelo activo
            PARTS = ALL_WORKSHOP_PARTS.filter((p: any) => p.droneId === protoType);

            // Restaurar progreso autoguardado de ensamblaje si existe
            if (steamCtrl && steamCtrl.steam.state.assembledPartKeys.length > 0) {
                const savedSet = new Set(steamCtrl.steam.state.assembledPartKeys);
                ALL_WORKSHOP_PARTS.forEach((p: any) => {
                    if (savedSet.has(`${p.droneId}:${p.id}`)) {
                        p.isAssembled = true;
                    }
                });
            }

            // Mantener acopladas al dron las piezas ya armadas, y dejar el resto en la mesa de herramientas
            ALL_WORKSHOP_PARTS.forEach((p: any) => {
                if (p.droneId === protoType && p.isAssembled) {
                    p.group.parent = droneRoot;
                    p.group.position.set(0, 0, 0);
                    p.group.rotation.set(0, 0, 0);
                } else {
                    p.group.parent = workbenchRoot;
                    p.group.position.copyFrom(p.benchPos);
                    p.group.rotation.set(0, 0, 0);
                }
                p.group.setEnabled(true);
            });

            // Registrar nodos de hélices del modelo activo para la simulación de giro
            refreshPropNodes();

            // Construir sistema de Vectores Aerodinámicos & Envolvente Espacial (Referencia Tierra)
            buildAeroVisualizationSystem(armCount, armRadius);

            create3DLabels();
            updateLabelsVisibility();
            updateHUD();
            buildPartsDrawerCards();
            updatePartsDrawer();
        }

        // ================= SISTEMA DE VECTORES AERODINÁMICOS Y ENVOLVENTE ESPACIAL =================
        function buildAeroVisualizationSystem(armCount: number, armRadius: number) {
            if (aeroSystemRoot) {
                aeroSystemRoot.dispose();
                aeroSystemRoot = null;
            }
            thrustVectorMeshes = [];
            downwashVortices = [];

            aeroSystemRoot = new BABYLON.TransformNode("aeroSystemRoot", scene);
            aeroSystemRoot.parent = droneRoot;

            // --- 1. Centro de Gravedad (CoG) 3D Gimbal y Ejes Cartesianos ---
            const cogRoot = new BABYLON.TransformNode("cogRoot", scene);
            cogRoot.parent = aeroSystemRoot;
            cogRoot.position.set(0, 0.015, 0);

            // Esfera central de masa CoG
            const cogCore = BABYLON.MeshBuilder.CreateSphere("cogCore", { diameter: 0.024, segments: 16 }, scene);
            cogCore.material = aeroVectorMat;
            cogCore.parent = cogRoot;

            // Ejes X, Y, Z con líneas luminosas
            const axisLength = 0.16;
            // Eje X (Alabeo / Roll - Rojo)
            const axisXLines = BABYLON.MeshBuilder.CreateLines("axisXLines", {
                points: [new BABYLON.Vector3(-axisLength, 0, 0), new BABYLON.Vector3(axisLength, 0, 0)]
            }, scene);
            axisXLines.color = new BABYLON.Color3(1.0, 0.2, 0.2);
            axisXLines.parent = cogRoot;

            // Eje Y (Guiñada / Yaw - Verde)
            const axisYLines = BABYLON.MeshBuilder.CreateLines("axisYLines", {
                points: [new BABYLON.Vector3(0, -0.08, 0), new BABYLON.Vector3(0, axisLength, 0)]
            }, scene);
            axisYLines.color = new BABYLON.Color3(0.2, 1.0, 0.3);
            axisYLines.parent = cogRoot;

            // Eje Z (Cabeceo / Pitch - Azul)
            const axisZLines = BABYLON.MeshBuilder.CreateLines("axisZLines", {
                points: [new BABYLON.Vector3(0, 0, -axisLength), new BABYLON.Vector3(0, 0, axisLength)]
            }, scene);
            axisZLines.color = new BABYLON.Color3(0.2, 0.5, 1.0);
            axisZLines.parent = cogRoot;

            // Anillos dobles de orientación inercial (Gimbal rings)
            const ringPoints1: BABYLON.Vector3[] = [];
            const ringPoints2: BABYLON.Vector3[] = [];
            for (let i = 0; i <= 48; i++) {
                const theta = (i / 48) * Math.PI * 2;
                ringPoints1.push(new BABYLON.Vector3(Math.cos(theta) * 0.085, 0, Math.sin(theta) * 0.085));
                ringPoints2.push(new BABYLON.Vector3(Math.cos(theta) * 0.065, Math.sin(theta) * 0.065, 0));
            }
            const cogRing1 = BABYLON.MeshBuilder.CreateDashedLines("cogRing1", { points: ringPoints1, dashSize: 3, gapSize: 2 }, scene);
            cogRing1.color = new BABYLON.Color3(0.0, 0.85, 1.0);
            cogRing1.parent = cogRoot;

            const cogRing2 = BABYLON.MeshBuilder.CreateDashedLines("cogRing2", { points: ringPoints2, dashSize: 3, gapSize: 2 }, scene);
            cogRing2.color = new BABYLON.Color3(0.0, 0.85, 1.0);
            cogRing2.parent = cogRoot;

            // --- 2. Vectores de Empuje Vertical & Streamlines de Downwash ---
            const isTitan = (activePrototypeId === "agras_titan");
            const isMatrice = (activePrototypeId === "dji_matrice");
            const isVtol = (activePrototypeId === "zipline_vtol");
            for (let b = 0; b < armCount; b++) {
                const ang = (b * Math.PI * 2) / armCount;
                const px = Math.cos(ang) * armRadius;
                const pz = Math.sin(ang) * armRadius;

                // Vector vertical de empuje hacia arriba (Cilindro luminoso + Cono)
                const vNode = new BABYLON.TransformNode("thrustNode_" + b, scene);
                vNode.position.set(px, 0.05, pz);
                vNode.parent = aeroSystemRoot;

                const shaft = BABYLON.MeshBuilder.CreateCylinder("thrustShaft_" + b, { diameter: 0.005, height: 0.14 }, scene);
                shaft.position.y = 0.07;
                shaft.material = aeroVectorMat;
                shaft.parent = vNode;

                const tip = BABYLON.MeshBuilder.CreateCylinder("thrustTip_" + b, { diameterTop: 0.0, diameterBottom: 0.022, height: 0.035 }, scene);
                tip.position.y = 0.155;
                tip.material = aeroVectorMat;
                tip.parent = vNode;

                // Etiqueta flotante con el empuje en Newtons
                const thrustLabelAnchor = new BABYLON.TransformNode("thrustLabelAnchor_" + b, scene);
                thrustLabelAnchor.parent = vNode;
                thrustLabelAnchor.position.y = 0.19;

                const tRect = new GUI.Rectangle("thrustTag_" + b);
                tRect.width = "82px";
                tRect.height = "22px";
                tRect.cornerRadius = 4;
                tRect.thickness = 1;
                tRect.color = "#00e5ff";
                tRect.background = "rgba(4, 14, 30, 0.88)";
                tRect.isHitTestVisible = false;

                const tTxt = new GUI.TextBlock();
                const newtonsBase = isTitan ? "52.5 N" : (isMatrice ? "41.2 N" : (isVtol ? "31.2 N" : "18.5 N"));
                tTxt.text = `↑ ${newtonsBase}`;
                tTxt.color = "#00e5ff";
                tTxt.fontSize = 10;
                tTxt.fontStyle = "bold";
                tRect.addControl(tTxt);

                ui.addControl(tRect);
                tRect.linkWithMesh(thrustLabelAnchor);
                thrustVectorMeshes.push({ shaft, tip, label: tRect, baseHeight: 0.14 });

                // Vórtices de flujo helicoidales (Downwash Streamlines)
                const vortexGroup = new BABYLON.TransformNode("vortexGroup_" + b, scene);
                vortexGroup.position.set(px, 0.04, pz);
                vortexGroup.parent = aeroSystemRoot;

                for (let v = 0; v < 3; v++) {
                    const startAngle = (v * Math.PI * 2) / 3;
                    const spiralPoints: BABYLON.Vector3[] = [];
                    const steps = 36;
                    for (let s = 0; s <= steps; s++) {
                        const ratio = s / steps;
                        const y = -ratio * 0.38; // desciende 38cm hacia el suelo
                        const r = (0.13 * (1.0 - ratio * 0.28));
                        const theta = startAngle + (ratio * Math.PI * 4.5);
                        spiralPoints.push(new BABYLON.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r));
                    }
                    const vortexLine = BABYLON.MeshBuilder.CreateLines("vortex_" + b + "_" + v, { points: spiralPoints }, scene);
                    vortexLine.color = new BABYLON.Color3(0.0, 0.75, 1.0);
                    vortexLine.alpha = 0.65;
                    vortexLine.parent = vortexGroup;
                    downwashVortices.push(vortexLine);
                }
            }

            // --- 3. Jaula Bounding Box Holográfica y Vectores Espaciales (Referencia Estilo Tierra) ---
            const ringCount = isTitan ? 12 : 8;
            const cagePointsTop: BABYLON.Vector3[] = [];
            const cagePointsBottom: BABYLON.Vector3[] = [];
            for (let i = 0; i <= ringCount; i++) {
                const theta = (i / ringCount) * Math.PI * 2;
                const r = armRadius * 1.25;
                cagePointsTop.push(new BABYLON.Vector3(Math.cos(theta) * r, 0.22, Math.sin(theta) * r));
                cagePointsBottom.push(new BABYLON.Vector3(Math.cos(theta) * r, -0.22, Math.sin(theta) * r));
            }
            const cageRingTop = BABYLON.MeshBuilder.CreateDashedLines("cageRingTop", { points: cagePointsTop, dashSize: 4, gapSize: 2 }, scene);
            cageRingTop.color = new BABYLON.Color3(0.3, 0.6, 1.0);
            cageRingTop.parent = aeroSystemRoot;

            const cageRingBottom = BABYLON.MeshBuilder.CreateDashedLines("cageRingBottom", { points: cagePointsBottom, dashSize: 4, gapSize: 2 }, scene);
            cageRingBottom.color = new BABYLON.Color3(0.3, 0.6, 1.0);
            cageRingBottom.parent = aeroSystemRoot;

            // Líneas de envolvente poligonal constelación cruzando los motores
            for (let b = 0; b < armCount; b++) {
                const ang1 = (b * Math.PI * 2) / armCount;
                const ang2 = (((b + 1) % armCount) * Math.PI * 2) / armCount;
                const p1 = new BABYLON.Vector3(Math.cos(ang1) * armRadius, 0.04, Math.sin(ang1) * armRadius);
                const p2 = new BABYLON.Vector3(Math.cos(ang2) * armRadius, 0.04, Math.sin(ang2) * armRadius);
                const pCenter = new BABYLON.Vector3(0, 0.08, 0);

                const polyLine = BABYLON.MeshBuilder.CreateLines("constelPoly_" + b, {
                    points: [p1, pCenter, p2, p1]
                }, scene);
                polyLine.color = new BABYLON.Color3(0.4, 0.75, 1.0);
                polyLine.alpha = 0.5;
                polyLine.parent = aeroSystemRoot;

                // Nodos geométricos en los vértices (pequeños diamantes holográficos)
                const nodeMarker = BABYLON.MeshBuilder.CreateBox("nodeMarker_" + b, { size: 0.012 }, scene);
                nodeMarker.position.copyFrom(p1);
                nodeMarker.rotation.y = Math.PI / 4;
                nodeMarker.material = aeroVectorMat;
                nodeMarker.parent = aeroSystemRoot;
            }

            // --- 4. Retícula de Escaneo LiDAR en el Suelo (Tierra / Banco) ---
            const lidarRingPoints: BABYLON.Vector3[] = [];
            for (let i = 0; i <= 48; i++) {
                const theta = (i / 48) * Math.PI * 2;
                lidarRingPoints.push(new BABYLON.Vector3(Math.cos(theta) * 0.32, -0.16, Math.sin(theta) * 0.32));
            }
            const lidarRing = BABYLON.MeshBuilder.CreateDashedLines("lidarRing", { points: lidarRingPoints, dashSize: 4, gapSize: 2 }, scene);
            lidarRing.color = new BABYLON.Color3(0.0, 0.9, 0.5);
            lidarRing.parent = aeroSystemRoot;

            const lidarLaser = BABYLON.MeshBuilder.CreateLines("lidarLaser", {
                points: [new BABYLON.Vector3(0, -0.08, 0), new BABYLON.Vector3(0, -0.16, 0)]
            }, scene);
            lidarLaser.color = new BABYLON.Color3(0.0, 1.0, 0.5);
            lidarLaser.parent = aeroSystemRoot;

            aeroSystemRoot.setEnabled(false); // Solo se activa cuando el dron está completamente armado o volando
        }

        // ================= ETIQUETAS 3D FLOTANTES =================
        let labelControls: any[] = [];

        function create3DLabels() {
            labelControls.forEach(l => l.rect.dispose());
            labelControls = [];

            PARTS.forEach(part => {
                const labelAnchor = new BABYLON.TransformNode("labelAnchor_" + part.id, scene);
                labelAnchor.parent = part.group;
                labelAnchor.position.set(0, 0.14, 0);

                const tagRect = new GUI.Rectangle("tag_" + part.id);
                tagRect.width = "210px";
                tagRect.height = "28px";
                tagRect.cornerRadius = 6;
                tagRect.thickness = 1.5;
                tagRect.color = "#00e5ff";
                tagRect.background = "rgba(6, 14, 30, 0.94)";
                tagRect.isPointerBlocker = true;
                tagRect.hoverCursor = "pointer";

                const tagText = new GUI.TextBlock();
                tagText.text = part.shortTag;
                tagText.color = "#ffffff";
                tagText.fontSize = 11;
                tagText.fontStyle = "bold";
                tagRect.addControl(tagText);

                tagRect.onPointerEnterObservable.add(() => {
                    tagRect.background = "rgba(0, 160, 220, 0.98)";
                });
                tagRect.onPointerOutObservable.add(() => {
                    tagRect.background = "rgba(6, 14, 30, 0.94)";
                });
                // CLIC EN LETRERO = Abre pantalla de inspección dedicada de esa pieza
                tagRect.onPointerClickObservable.add(() => {
                    openPartInspectionScreen(part);
                });

                ui.addControl(tagRect);
                tagRect.linkWithMesh(labelAnchor);
                labelControls.push({ rect: tagRect, part: part });
            });
        }

        // ================= FÍSICA Y ANIMACIÓN EN BANCO =================
        let isMoving = false;

        function showAssemblyCelebrationToast() {
            try {
                const toast = new GUI.Rectangle("toastAssemble");
                toast.width = "480px";
                toast.height = "54px";
                toast.cornerRadius = 8;
                toast.background = "rgba(4, 78, 56, 0.95)";
                toast.color = "#34d399";
                toast.thickness = 1.5;
                toast.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
                toast.top = "62px";
                toast.isPointerBlocker = false;

                const txt = new GUI.TextBlock();
                txt.text = "🏆 ¡DRON 100% ENSAMBLADO CON ÉXITO!\nTodos los componentes conectados y listos para volar";
                txt.color = "#ffffff";
                txt.fontSize = 11;
                txt.fontStyle = "bold";
                toast.addControl(txt);
                ui.addControl(toast);

                setTimeout(() => {
                    ui.removeControl(toast);
                    toast.dispose();
                }, 4000);
            } catch (e) {
                console.warn(e);
            }
        }

        function returnPartToBench(part: any) {
            if (!part) return;
            const startPos = part.group.position.clone();
            const endPos = part.benchPos.clone();
            const startTime = performance.now();
            const duration = 320;

            part.group.parent = workbenchRoot;

            const obs = scene.onBeforeRenderObservable.add(() => {
                const elapsed = performance.now() - startTime;
                const t = Math.min(elapsed / duration, 1.0);
                const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
                part.group.position = BABYLON.Vector3.Lerp(startPos, endPos, ease);

                if (t >= 1.0) {
                    part.group.position.copyFrom(endPos);
                    part.group.rotation.set(0, 0, 0);
                    scene.onBeforeRenderObservable.remove(obs);
                }
            });
        }

        function snapPartToAssembled(part: any, onComplete?: () => void) {
            if (!part) return;
            const startPos = part.group.position.clone();
            const endPos = new BABYLON.Vector3(0, 0, 0);
            const startTime = performance.now();
            const duration = 280;

            part.group.parent = droneRoot;

            hl.removeAllMeshes();
            part.group.getChildMeshes().forEach((m: any) => hl.addMesh(m, BABYLON.Color3.FromHexString("#10b981")));

            const obs = scene.onBeforeRenderObservable.add(() => {
                const elapsed = performance.now() - startTime;
                const t = Math.min(elapsed / duration, 1.0);
                const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
                part.group.position = BABYLON.Vector3.Lerp(startPos, endPos, ease);

                if (t >= 1.0) {
                    part.group.position.set(0, 0, 0);
                    part.group.rotation.set(0, 0, 0);
                    part.isAssembled = true;
                    refreshPropNodes();
                    scene.onBeforeRenderObservable.remove(obs);
                    setTimeout(() => hl.removeAllMeshes(), 350);
                    updateLabelsVisibility();
                    updateHUD();
                    updatePartsDrawer();

                    const assembledCount = PARTS.filter(p => p.isAssembled).length;
                    if (steamCtrl) {
                        const keys = ALL_WORKSHOP_PARTS.filter((p: any) => p.isAssembled).map((p: any) => `${p.droneId}:${p.id}`);
                        steamCtrl.steam.saveAssemblyProgress(keys);
                        steamCtrl.steam.emitObjetoColocado({
                            droneId: activePrototypeId,
                            partId: part.id,
                            partName: part.name,
                            assembledCount
                        });
                        if (assembledCount === PARTS.length) {
                            steamCtrl.steam.completePhase("E", 100);
                            steamCtrl.updatePhasePills();
                        }
                    }

                    if (assembledCount === PARTS.length && !isFlightMode) {
                        showToastMessage("success", "🏆 ¡DRON 100% ENSAMBLADO! Certificación de vuelo aprobada (Fase E completada).");
                    }
                    if (onComplete) onComplete();
                }
            });
        }

        const animateHandAssemble = snapPartToAssembled;

        function disassemblePart(part: any) {
            if (!part || !part.isAssembled) return;
            part.isAssembled = false;
            returnPartToBench(part);
            updateLabelsVisibility();
            updateHUD();
            updatePartsDrawer();
        }

        function resetWorkbench() {
            PARTS.forEach(p => {
                p.isAssembled = false;
                returnPartToBench(p);
            });
            if (steamCtrl) {
                const keys = ALL_WORKSHOP_PARTS.filter((p: any) => p.isAssembled).map((p: any) => `${p.droneId}:${p.id}`);
                steamCtrl.steam.saveAssemblyProgress(keys);
            }
            hl.removeAllMeshes();
            updateLabelsVisibility();
            updateHUD();
            buildPartsDrawerCards();
            updatePartsDrawer();
            showToastMessage("info", "↩ Dron desmontado: todas las piezas devueltas a la mesa.");
        }

        function shuffleBenchParts() {
            const toolSlots: BABYLON.Vector3[] = [];
            for (let c = 0; c < 4; c++) {
                const sx = -1.02 - (c * 0.35);
                for (let r = 0; r < 8; r++) {
                    const sz = -0.58 + (r * 0.165);
                    toolSlots.push(new BABYLON.Vector3(sx, 0.024, sz));
                }
            }
            // Shuffle
            const indices = toolSlots.map((_, i) => i);
            for (let i = indices.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [indices[i], indices[j]] = [indices[j], indices[i]];
            }

            ALL_WORKSHOP_PARTS.forEach((p: any, idx: number) => {
                const slot = toolSlots[indices[idx % toolSlots.length]];
                p.benchPos = slot.clone();
                if (!p.isAssembled) {
                    returnPartToBench(p);
                }
            });
            showToastMessage("info", "🎲 Mesa de herramientas reordenada con piezas mixtas.");
        }

        function updateLabelsVisibility() {
            labelControls.forEach(item => {
                item.rect.isVisible = !item.part.isAssembled;
            });
        }

        // ================= APARTADO EXCLUSIVO POR PIEZA (STUDIO 3D DEDICADO) =================
        let isIsolatedInspection = false;
        let currentInspectIndex = 0;
        let lastWorkshopCamTarget = new BABYLON.Vector3(0, 0.18, 0);
        let lastWorkshopCamRadius = 1.35;
        let lastWorkshopCamAlpha = -Math.PI / 2;
        let lastWorkshopCamBeta = Math.PI / 2.7;

        // Contenedor principal de la interfaz dedicada tipo showroom
        const showroomRoot = new GUI.Rectangle("showroomRoot");
        showroomRoot.width = "100%";
        showroomRoot.height = "100%";
        showroomRoot.thickness = 0;
        showroomRoot.background = "transparent";
        showroomRoot.isPointerBlocker = false;
        showroomRoot.isVisible = false;
        ui.addControl(showroomRoot);

        // 1. Barra Superior con botón volver, ruta y título (bajado 48px para no taparse con la barra de Babylon Editor)
        const topBanner = new GUI.Rectangle("topBanner");
        topBanner.width = "100%";
        topBanner.height = "48px";
        topBanner.top = "46px";
        topBanner.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        topBanner.background = "rgba(4, 8, 20, 0.94)";
        topBanner.thickness = 0;
        topBanner.isPointerBlocker = false;
        showroomRoot.addControl(topBanner);

        const btnBackToWorkshop = new GUI.Rectangle("btnBackToWorkshop");
        btnBackToWorkshop.width = "220px";
        btnBackToWorkshop.height = "36px";
        btnBackToWorkshop.cornerRadius = 6;
        btnBackToWorkshop.background = "#059669";
        btnBackToWorkshop.color = "#34d399";
        btnBackToWorkshop.thickness = 1.5;
        btnBackToWorkshop.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        btnBackToWorkshop.left = "20px";
        btnBackToWorkshop.isPointerBlocker = true;
        btnBackToWorkshop.hoverCursor = "pointer";
        const txtBack = new GUI.TextBlock();
        txtBack.text = "← Volver a la Mesa (Taller)";
        txtBack.color = "white";
        txtBack.fontSize = 11;
        txtBack.fontStyle = "bold";
        txtBack.isHitTestVisible = false;
        btnBackToWorkshop.addControl(txtBack);
        topBanner.addControl(btnBackToWorkshop);

        const txtBreadcrumb = new GUI.TextBlock();
        txtBreadcrumb.text = "ESTUDIO DEDICADO DE COMPONENTE 3D";
        txtBreadcrumb.color = "#00e5ff";
        txtBreadcrumb.fontSize = 12;
        txtBreadcrumb.fontStyle = "bold";
        txtBreadcrumb.isHitTestVisible = false;
        txtBreadcrumb.isPointerBlocker = false;
        topBanner.addControl(txtBreadcrumb);

        let isLightBg = false;
        const btnToggleBg = new GUI.Rectangle("btnToggleBg");
        btnToggleBg.width = "180px";
        btnToggleBg.height = "32px";
        btnToggleBg.cornerRadius = 6;
        btnToggleBg.background = "#1e293b";
        btnToggleBg.color = "#00e5ff";
        btnToggleBg.thickness = 1.5;
        btnToggleBg.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        btnToggleBg.left = "-175px";
        btnToggleBg.isPointerBlocker = true;
        btnToggleBg.hoverCursor = "pointer";
        const txtToggleBg = new GUI.TextBlock();
        txtToggleBg.text = "🌙 Fondo Estudio Grafito";
        txtToggleBg.color = "#ffffff";
        txtToggleBg.fontSize = 10.5;
        txtToggleBg.fontStyle = "bold";
        btnToggleBg.addControl(txtToggleBg);
        topBanner.addControl(btnToggleBg);

        const btnFullScreenShowroom = new GUI.Rectangle("btnFullScreenShowroom");
        btnFullScreenShowroom.width = "145px";
        btnFullScreenShowroom.height = "32px";
        btnFullScreenShowroom.cornerRadius = 6;
        btnFullScreenShowroom.background = "#0f172a";
        btnFullScreenShowroom.color = "#38bdf8";
        btnFullScreenShowroom.thickness = 1.5;
        btnFullScreenShowroom.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        btnFullScreenShowroom.left = "-20px";
        btnFullScreenShowroom.isPointerBlocker = true;
        btnFullScreenShowroom.hoverCursor = "pointer";
        const txtFSS = new GUI.TextBlock();
        txtFSS.text = "⛶ Pantalla Completa";
        txtFSS.color = "#38bdf8";
        txtFSS.fontSize = 10.5;
        txtFSS.fontStyle = "bold";
        btnFullScreenShowroom.addControl(txtFSS);
        btnFullScreenShowroom.onPointerClickObservable.add(toggleFullScreen);
        topBanner.addControl(btnFullScreenShowroom);

        btnToggleBg.onPointerClickObservable.add(() => {
            isLightBg = !isLightBg;
            if (isLightBg) {
                scene.clearColor = new BABYLON.Color4(0.22, 0.25, 0.30, 1.0);
                txtToggleBg.text = "🏙️ Gris Pizarra Neutro";
                txtToggleBg.color = "#ffffff";
                btnToggleBg.background = "#334155";
                pedestalMat.albedoColor = new BABYLON.Color3(0.24, 0.28, 0.34);
            } else {
                scene.clearColor = new BABYLON.Color4(0.08, 0.10, 0.14, 1.0);
                txtToggleBg.text = "🌙 Fondo Estudio Grafito";
                txtToggleBg.color = "#ffffff";
                btnToggleBg.background = "#1e293b";
                pedestalMat.albedoColor = new BABYLON.Color3(0.12, 0.14, 0.18);
            }
        });

        // 2. Flechas de Navegación Lateral (estilo catálogo 3D como imagen de referencia)
        const btnNavPrev = new GUI.Rectangle("btnNavPrev");
        btnNavPrev.width = "54px";
        btnNavPrev.height = "80px";
        btnNavPrev.cornerRadius = 10;
        btnNavPrev.background = "rgba(6, 14, 30, 0.88)";
        btnNavPrev.color = "#00e5ff";
        btnNavPrev.thickness = 1.5;
        btnNavPrev.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        btnNavPrev.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
        btnNavPrev.left = "24px";
        btnNavPrev.isPointerBlocker = true;
        btnNavPrev.hoverCursor = "pointer";
        const txtNavPrev = new GUI.TextBlock();
        txtNavPrev.text = "❮";
        txtNavPrev.color = "#00e5ff";
        txtNavPrev.fontSize = 28;
        btnNavPrev.addControl(txtNavPrev);
        showroomRoot.addControl(btnNavPrev);

        const btnNavNext = new GUI.Rectangle("btnNavNext");
        btnNavNext.width = "54px";
        btnNavNext.height = "80px";
        btnNavNext.cornerRadius = 10;
        btnNavNext.background = "rgba(6, 14, 30, 0.88)";
        btnNavNext.color = "#00e5ff";
        btnNavNext.thickness = 1.5;
        btnNavNext.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        btnNavNext.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
        btnNavNext.left = "-480px"; // Desplazado para no tapar el panel de ficha técnica
        btnNavNext.isPointerBlocker = true;
        btnNavNext.hoverCursor = "pointer";
        const txtNavNext = new GUI.TextBlock();
        txtNavNext.text = "❯";
        txtNavNext.color = "#00e5ff";
        txtNavNext.fontSize = 28;
        btnNavNext.addControl(txtNavNext);
        showroomRoot.addControl(btnNavNext);

        // 3. Panel Lateral Completo con Ficha Técnica (Derecha)
        const sideDossier = new GUI.Rectangle("sideDossier");
        sideDossier.width = "460px";
        sideDossier.height = "100%";
        sideDossier.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        sideDossier.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        sideDossier.background = "rgba(4, 9, 22, 0.96)";
        sideDossier.thickness = 1.5;
        sideDossier.color = "#00e5ff";
        sideDossier.isPointerBlocker = true;
        showroomRoot.addControl(sideDossier);

        const dossierContent = new GUI.StackPanel();
        dossierContent.width = "420px";
        dossierContent.top = "52px";
        dossierContent.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        sideDossier.addControl(dossierContent);

        // BOTÓN PRINCIPAL PARA VOLVER A LA MESA (100% VISIBLE EN LA ESQUINA SUPERIOR DERECHA)
        const btnExitShowroom = new GUI.Rectangle("btnExitShowroom");
        btnExitShowroom.width = "420px";
        btnExitShowroom.height = "42px";
        btnExitShowroom.cornerRadius = 8;
        btnExitShowroom.background = "#059669";
        btnExitShowroom.color = "#34d399";
        btnExitShowroom.thickness = 1.5;
        btnExitShowroom.isPointerBlocker = true;
        btnExitShowroom.hoverCursor = "pointer";
        const txtExit = new GUI.TextBlock();
        txtExit.text = "✕ VOLVER AL TALLER (MESA DE ARMADO)";
        txtExit.color = "#ffffff";
        txtExit.fontSize = 12;
        txtExit.fontStyle = "bold";
        txtExit.isHitTestVisible = false;
        btnExitShowroom.addControl(txtExit);
        dossierContent.addControl(btnExitShowroom);

        // Separador espaciador
        const sep0 = new GUI.Rectangle();
        sep0.height = "10px";
        sep0.thickness = 0;
        dossierContent.addControl(sep0);

        // Categoría Badge
        const badgeCategory = new GUI.TextBlock();
        badgeCategory.text = "CATEGORÍA: ALMACENAMIENTO DE ENERGÍA";
        badgeCategory.color = "#38bdf8";
        badgeCategory.fontSize = 10;
        badgeCategory.fontStyle = "bold";
        badgeCategory.height = "20px";
        badgeCategory.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        dossierContent.addControl(badgeCategory);

        // Nombre de la pieza
        const txtPartName = new GUI.TextBlock();
        txtPartName.text = "BATERÍA LIPO 3S 5000MAH (PILA PRINCIPAL)";
        txtPartName.color = "#ffffff";
        txtPartName.fontSize = 14;
        txtPartName.fontStyle = "bold";
        txtPartName.textWrapping = true;
        txtPartName.height = "42px";
        txtPartName.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        dossierContent.addControl(txtPartName);

        // Material
        const txtMaterial = new GUI.TextBlock();
        txtMaterial.text = "🔬 Material: ...";
        txtMaterial.color = "#00e5ff";
        txtMaterial.fontSize = 11;
        txtMaterial.textWrapping = true;
        txtMaterial.height = "36px";
        txtMaterial.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        dossierContent.addControl(txtMaterial);

        // Separador
        const sep1 = new GUI.Rectangle();
        sep1.height = "1px";
        sep1.background = "rgba(0, 229, 255, 0.25)";
        sep1.thickness = 0;
        sep1.top = "4px";
        dossierContent.addControl(sep1);

        // Ficha Técnica (Especificaciones)
        const lblSpecs = new GUI.TextBlock();
        lblSpecs.text = "⚙️ ESPECIFICACIONES TÉCNICAS (VIDA REAL):";
        lblSpecs.color = "#e2e8f0";
        lblSpecs.fontSize = 11;
        lblSpecs.fontStyle = "bold";
        lblSpecs.height = "26px";
        lblSpecs.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        dossierContent.addControl(lblSpecs);

        const txtSpecsList = new GUI.TextBlock();
        txtSpecsList.text = "";
        txtSpecsList.color = "#94a3b8";
        txtSpecsList.fontSize = 11;
        txtSpecsList.textWrapping = true;
        txtSpecsList.height = "95px";
        txtSpecsList.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        dossierContent.addControl(txtSpecsList);

        // Función
        const lblDesc = new GUI.TextBlock();
        lblDesc.text = "📋 FUNCIÓN EN EL PROTOTIPO:";
        lblDesc.color = "#e2e8f0";
        lblDesc.fontSize = 11;
        lblDesc.fontStyle = "bold";
        lblDesc.height = "22px";
        lblDesc.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        dossierContent.addControl(lblDesc);

        const txtDesc = new GUI.TextBlock();
        txtDesc.text = "";
        txtDesc.color = "#94a3b8";
        txtDesc.fontSize = 11;
        txtDesc.textWrapping = true;
        txtDesc.height = "40px";
        txtDesc.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        dossierContent.addControl(txtDesc);

        // Alerta de Detección de Errores y Consecuencias Reales
        const errorCard = new GUI.Rectangle("errorCard");
        errorCard.width = "420px";
        errorCard.height = "115px";
        errorCard.cornerRadius = 8;
        errorCard.thickness = 1.5;
        errorCard.color = "#f59e0b";
        errorCard.background = "rgba(40, 22, 5, 0.85)";
        dossierContent.addControl(errorCard);

        const errorStack = new GUI.StackPanel();
        errorStack.width = "400px";
        errorStack.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        errorStack.top = "6px";
        errorCard.addControl(errorStack);

        const txtErrorTitle = new GUI.TextBlock();
        txtErrorTitle.text = "⚠️ DIAGNÓSTICO: ¿QUÉ PASA SI ESTA PIEZA FALLA O ES INCORRECTA?";
        txtErrorTitle.color = "#fbbf24";
        txtErrorTitle.fontSize = 10;
        txtErrorTitle.fontStyle = "bold";
        txtErrorTitle.height = "18px";
        txtErrorTitle.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        errorStack.addControl(txtErrorTitle);

        const txtErrorBody = new GUI.TextBlock();
        txtErrorBody.text = "";
        txtErrorBody.color = "#fed7aa";
        txtErrorBody.fontSize = 10;
        txtErrorBody.textWrapping = true;
        txtErrorBody.height = "85px";
        txtErrorBody.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        errorStack.addControl(txtErrorBody);

        // Estado y botón de montaje/desmontaje
        const actionBox = new GUI.Rectangle();
        actionBox.height = "55px";
        actionBox.thickness = 0;
        dossierContent.addControl(actionBox);

        const badgeAssemblyState = new GUI.Rectangle();
        badgeAssemblyState.width = "180px";
        badgeAssemblyState.height = "34px";
        badgeAssemblyState.cornerRadius = 6;
        badgeAssemblyState.thickness = 1;
        badgeAssemblyState.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        const txtAssemblyState = new GUI.TextBlock();
        txtAssemblyState.fontSize = 10;
        txtAssemblyState.fontStyle = "bold";
        badgeAssemblyState.addControl(txtAssemblyState);
        actionBox.addControl(badgeAssemblyState);

        const btnTogglePartMount = new GUI.Rectangle();
        btnTogglePartMount.width = "210px";
        btnTogglePartMount.height = "34px";
        btnTogglePartMount.cornerRadius = 6;
        btnTogglePartMount.thickness = 1;
        btnTogglePartMount.color = "#ffffff";
        btnTogglePartMount.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        btnTogglePartMount.isPointerBlocker = true;
        btnTogglePartMount.hoverCursor = "pointer";
        const txtTogglePartMount = new GUI.TextBlock();
        txtTogglePartMount.fontSize = 10;
        txtTogglePartMount.fontStyle = "bold";
        txtTogglePartMount.color = "#ffffff";
        btnTogglePartMount.addControl(txtTogglePartMount);
        actionBox.addControl(btnTogglePartMount);

        // 4. Barra Inferior tipo Galería de Selección Rápida (8 piezas)
        const bottomCarousel = new GUI.Rectangle("bottomCarousel");
        bottomCarousel.width = "calc(100% - 500px)";
        bottomCarousel.height = "52px";
        bottomCarousel.cornerRadius = 8;
        bottomCarousel.thickness = 1;
        bottomCarousel.color = "rgba(0, 229, 255, 0.4)";
        bottomCarousel.background = "rgba(4, 9, 22, 0.94)";
        bottomCarousel.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        bottomCarousel.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_BOTTOM;
        bottomCarousel.left = "20px";
        bottomCarousel.top = "-14px";
        bottomCarousel.isPointerBlocker = true;
        showroomRoot.addControl(bottomCarousel);

        const carouselGrid = new GUI.StackPanel();
        carouselGrid.isVertical = false;
        carouselGrid.height = "100%";
        bottomCarousel.addControl(carouselGrid);

        let carouselButtons: any[] = [];

        function buildCarouselButtons() {
            carouselGrid.clearControls();
            carouselButtons = [];

            PARTS.forEach((part, idx) => {
                const cBtn = new GUI.Rectangle("cBtn_" + part.id);
                cBtn.width = "90px";
                cBtn.height = "38px";
                cBtn.cornerRadius = 6;
                cBtn.thickness = 1;
                cBtn.color = "rgba(0, 229, 255, 0.3)";
                cBtn.background = "rgba(10, 20, 38, 0.9)";
                cBtn.left = "3px";
                cBtn.isPointerBlocker = true;
                cBtn.hoverCursor = "pointer";

                const cText = new GUI.TextBlock();
                const shortNames = [
                    "📐 Chasis Inf",
                    "🥢 Brazos/ESC",
                    "⚙️ Motores",
                    "🧠 Pixhawk",
                    "🦾 Tren/Patas",
                    "🔋 Pila LiPo",
                    "🧯 Tanque",
                    "🌀 Hélices"
                ];
                cText.text = shortNames[idx] || part.shortTag;
                cText.fontSize = 10;
                cText.fontStyle = "bold";
                cText.color = "#e2e8f0";
                cBtn.addControl(cText);

                cBtn.onPointerClickObservable.add(() => {
                    showPartInShowroom(part);
                });

                carouselGrid.addControl(cBtn);
                carouselButtons.push({ btn: cBtn, text: cText, part: part });
            });
        }

        function updateCarouselButtons(activeIdx: number) {
            carouselButtons.forEach((item, idx) => {
                if (idx === activeIdx) {
                    item.btn.thickness = 2;
                    item.btn.color = "#00e5ff";
                    item.btn.background = "rgba(0, 160, 220, 0.45)";
                    item.text.color = "#ffffff";
                } else {
                    item.btn.thickness = 1;
                    item.btn.color = item.part.isAssembled ? "rgba(52, 211, 153, 0.6)" : "rgba(148, 163, 184, 0.3)";
                    item.btn.background = "rgba(10, 20, 38, 0.9)";
                    item.text.color = item.part.isAssembled ? "#34d399" : "#94a3b8";
                }
            });
        }

        function updateShowroomMountButton(part: any) {
            if (part.isAssembled) {
                txtAssemblyState.text = "✓ MONTADA EN DRON";
                txtAssemblyState.color = "#34d399";
                badgeAssemblyState.color = "#34d399";
                badgeAssemblyState.background = "rgba(6, 78, 59, 0.6)";

                txtTogglePartMount.text = "✖ Desmontar a Banco";
                btnTogglePartMount.background = "#7f1d1d";
                btnTogglePartMount.color = "#f87171";
            } else {
                txtAssemblyState.text = "⚪ EN BANCO DE TRABAJO";
                txtAssemblyState.color = "#94a3b8";
                badgeAssemblyState.color = "#64748b";
                badgeAssemblyState.background = "rgba(30, 41, 59, 0.6)";

                txtTogglePartMount.text = "🔧 Montar en el Dron";
                btnTogglePartMount.background = "#059669";
                btnTogglePartMount.color = "#34d399";
            }
        }

        function showPartInShowroom(part: any) {
            currentInspectIndex = PARTS.indexOf(part);
            if (currentInspectIndex < 0) currentInspectIndex = 0;

            // 0. Fondo de estudio calmo y relajante (grafito oscuro sereno que resalta al 100% cada material)
            scene.clearColor = isLightBg ? new BABYLON.Color4(0.20, 0.23, 0.28, 1.0) : new BABYLON.Color4(0.08, 0.10, 0.14, 1.0);
            studioRim.intensity = 0.85;
            studioRim.diffuse = new BABYLON.Color3(0.65, 0.80, 1.0);
            studioKey.intensity = 1.30;
            studioFill.intensity = 0.70;

            // 1. Asegurar que TODOS los transformNodes estén habilitados (elimina bloqueo de ancestros)
            scene.transformNodes.forEach((tn: any) => {
                if (tn.setEnabled) tn.setEnabled(true);
            });
            droneRoot.setEnabled(true);

            // 2. Obtener la lista exacta de mallas de la pieza seleccionada
            const targetMeshes = new Set(part.group.getChildMeshes());

            // 3. Filtrar todas las mallas de la escena: desactivar mesa, bandejas, suelo y otras partes
            // y activar ÚNICAMENTE las mallas del componente seleccionado + peana de estudio
            scene.meshes.forEach((m: any) => {
                if (m.name.startsWith("tag_") || m.name.startsWith("labelAnchor") || m.name.startsWith("thrustTag")) {
                    m.setEnabled(false);
                    m.isVisible = false;
                    return;
                }
                if (m === showroomPedestal || m === pedestalRing) {
                    m.setEnabled(true);
                    m.isVisible = true;
                    return;
                }
                const isTarget = targetMeshes.has(m);
                m.setEnabled(isTarget);
                m.isVisible = isTarget;
            });

            // 4. Colocar la pieza examinada sobre la peana sin traspasarla (alturas milimétricas por pieza)
            const isCurrentRacer = (activePrototypeId === "drl_racer");
            const isCurrentMatrice = (activePrototypeId === "dji_matrice");
            const isCurrentVtol = (activePrototypeId === "zipline_vtol");
            const showroomYOffsets: { [id: number]: number } = isCurrentRacer ? {
                1: 0.014,   // Chasis inf + PDB
                2: 0.016,   // 4 Brazos FPV
                3: 0.022,   // 4 Motores 2207
                4: 0.028,   // Cámara FPV + Stack
                5: 0.022,   // Top plate + Aleta dorsal
                6: 0.030,   // Batería LiPo 6S
                7: 0.024,   // Transmisor VTX HD
                8: 0.022    // Hélices Tri-pala
            } : (isCurrentMatrice ? {
                1: 0.024,   // Fuselaje IP55 Matrice
                2: 0.028,   // 4 Brazos Ø30mm twist-lock
                3: 0.024,   // 4 Motores invertidos
                4: 0.045,   // Gimbal Zenmuse H20T + RTK
                5: 0.040,   // Tren T-bar Matrice
                6: 0.035,   // Doble batería TB65
                7: 0.030,   // Foco 12000lm + megáfono
                8: 0.022    // Hélices 2110 invertidas
            } : (isCurrentVtol ? {
                1: 0.016,   // Fuselaje monocasco composite VTOL
                2: 0.020,   // Alas Delta + botalones
                3: 0.024,   // 4 motores VTOL + pusher
                4: 0.025,   // Piloto automático VTOL
                5: 0.028,   // Estabilizadores gemelos de cola
                6: 0.028,   // Batería semi-sólida 22Ah
                7: 0.035,   // Caja Zipline médica + paracaídas
                8: 0.020    // Hélices VTOL + hélice pusher
            } : {
                1: 0.026,   // Bastidor Titan 7075
                2: 0.030,   // 4 brazos plegables Ø40mm coaxiales
                3: 0.032,   // 8 motores coaxiales contrarrotativos
                4: 0.035,   // Radar omnidireccional phased array
                5: 0.045,   // Canopia deportiva roja + tren en A
                6: 0.045,   // Triple batería vertical en rack
                7: 0.035,   // Depósito presurizado + atomizadores
                8: 0.025    // 8 hélices coaxiales 38"
            }));

            const targetY = showroomYOffsets[part.id] !== undefined ? showroomYOffsets[part.id] : 0.025;

            PARTS.forEach((p, idx) => {
                if (idx === currentInspectIndex) {
                    p.group.setEnabled(true);
                    p.group.position.set(0, targetY, 0);
                    p.group.rotation.set(0, 0, 0);
                } else {
                    p.group.setEnabled(false);
                }
            });

            // 5. Configurar la cámara para enfocar directamente en la pieza (enmarcado perfecto)
            const targetPos = (part.id === 5)
                ? new BABYLON.Vector3(-0.06, 0.14, 0.02)
                : (part.id === 4 || part.id === 7)
                ? new BABYLON.Vector3(-0.06, 0.08, 0.02)
                : new BABYLON.Vector3(-0.06, 0.04, 0.02);

            const targetRadius = (part.id === 5) ? 0.60 : (part.id === 1 || part.id === 2) ? 0.48 : 0.28;

            scene.cameras.forEach(cam => {
                if (cam instanceof BABYLON.ArcRotateCamera) {
                    cam.setTarget(targetPos);
                    cam.alpha = -Math.PI / 2;
                    cam.beta = 1.18;
                    cam.radius = targetRadius;
                    cam.minZ = 0.005; // Evita que la plataforma o la pieza desaparezcan al acercarse
                    cam.maxZ = 150.0;
                    cam.lowerRadiusLimit = 0.08;
                }
            });
            camera.setTarget(targetPos);
            camera.alpha = -Math.PI / 2;
            camera.beta = 1.18;
            camera.radius = targetRadius;
            camera.minZ = 0.005;
            camera.maxZ = 150.0;
            camera.lowerRadiusLimit = 0.08;
            scene.activeCamera = camera;
            scene.activeCameras = [camera];

            // 6. Actualizar datos de la ficha técnica
            txtBreadcrumb.text = `PROTOTIPO: ${activePrototypeId.toUpperCase()} > PIEZA ${currentInspectIndex + 1} DE ${PARTS.length}: ${part.shortTag}`;
            badgeCategory.text = `CATEGORÍA: ${part.category || "COMPONENTE PRINCIPAL"}`;
            txtPartName.text = part.name;
            txtMaterial.text = `🔬 Material: ${part.material}`;

            let specStr = "";
            for (const [k, v] of Object.entries(part.specs || {})) {
                specStr += `• ${k.toUpperCase()}: ${v}\n`;
            }
            txtSpecsList.text = specStr;
            txtDesc.text = part.desc;
            txtErrorBody.text = part.errorReal || "Revisar compatibilidad y tolerancias mecánicas.";

            updateShowroomMountButton(part);
            updateCarouselButtons(currentInspectIndex);
        }

        function closePartShowroom() {
            try {
                isIsolatedInspection = false;
                showroomRoot.isVisible = false;

                // Restaurar fondo oscuro del taller general y luces
                scene.clearColor = new BABYLON.Color4(0.10, 0.12, 0.16, 1.0);
                studioRim.intensity = 0.65;
                studioKey.intensity = 1.10;
                showroomPedestal.setEnabled(false);
                showroomPedestal.isVisible = false;
                pedestalRing.setEnabled(false);
                pedestalRing.isVisible = false;

                // Reactivar todos los transformNodes y todas las mallas de la escena (mesa, accesorios, dron)
                scene.transformNodes.forEach((tn: any) => {
                    if (tn && tn.setEnabled) tn.setEnabled(true);
                });
                scene.meshes.forEach((m: any) => {
                    if (m === showroomPedestal || m === pedestalRing) {
                        m.setEnabled(false);
                        m.isVisible = false;
                        return;
                    }
                    if (m.name === "ground" || m.name === "Ground" || m.name === "sky" || m.name === "Sky") {
                        m.setEnabled(false);
                        m.isVisible = false;
                        return;
                    }
                    m.setEnabled(true);
                    m.isVisible = true;
                });

                // Restaurar la posición de cada pieza a su estado de banco o ensamblado
                PARTS.forEach(p => {
                    if (p && p.group) {
                        p.group.setEnabled(true);
                        p.group.position.copyFrom(p.isAssembled ? p.assembledPos : p.benchPos);
                        p.group.rotation.set(0, 0, 0);
                    }
                });

                // Restaurar cámara del taller general centrada en el dron activo
                const isRacer = (activePrototypeId === "drl_racer");
                const isMatrice = (activePrototypeId === "dji_matrice");
                const isVtol = (activePrototypeId === "zipline_vtol");
                const targetY = isRacer ? 0.08 : (isMatrice ? 0.22 : (isVtol ? 0.12 : 0.28));
                const returnTarget = new BABYLON.Vector3(0, targetY, 0.02);
                const returnRadius = (lastWorkshopCamRadius && lastWorkshopCamRadius > 0.8 && lastWorkshopCamRadius < 2.5) ? lastWorkshopCamRadius : (isRacer ? 1.25 : (isMatrice ? 1.65 : (isVtol ? 1.75 : 1.95)));
                const returnAlpha = lastWorkshopCamAlpha || -Math.PI / 2;
                const returnBeta = lastWorkshopCamBeta || Math.PI / 2.8;

                scene.cameras.forEach(cam => {
                    if (cam.name === "dronWorkCam" && cam instanceof BABYLON.ArcRotateCamera) {
                        cam.setTarget(returnTarget);
                        cam.alpha = returnAlpha;
                        cam.beta = returnBeta;
                        cam.radius = returnRadius;
                        cam.minZ = 0.005;
                    }
                });
                camera.setTarget(returnTarget);
                camera.alpha = returnAlpha;
                camera.beta = returnBeta;
                camera.radius = returnRadius;
                camera.minZ = 0.005;
                scene.activeCamera = camera;
                scene.activeCameras = [camera];

                // Mostrar HUD y barra del taller
                setWorkshopUIVisibility(true);
                updateLabelsVisibility();
                updateHUD();
                thrustVectorMeshes.forEach(tv => tv.label.isVisible = isAeroVisible && PARTS.every(p => p.isAssembled));
            } catch (err) {
                console.error("Error al salir de showroom:", err);
            }
        }

        btnNavPrev.onPointerClickObservable.add(() => {
            currentInspectIndex = (currentInspectIndex - 1 + PARTS.length) % PARTS.length;
            showPartInShowroom(PARTS[currentInspectIndex]);
        });
        btnNavPrev.onPointerUpObservable.add(() => {
            currentInspectIndex = (currentInspectIndex - 1 + PARTS.length) % PARTS.length;
            showPartInShowroom(PARTS[currentInspectIndex]);
        });

        btnNavNext.onPointerClickObservable.add(() => {
            currentInspectIndex = (currentInspectIndex + 1) % PARTS.length;
            showPartInShowroom(PARTS[currentInspectIndex]);
        });
        btnNavNext.onPointerUpObservable.add(() => {
            currentInspectIndex = (currentInspectIndex + 1) % PARTS.length;
            showPartInShowroom(PARTS[currentInspectIndex]);
        });

        btnBackToWorkshop.onPointerClickObservable.add(() => closePartShowroom());
        btnBackToWorkshop.onPointerUpObservable.add(() => closePartShowroom());
        btnExitShowroom.onPointerClickObservable.add(() => closePartShowroom());
        btnExitShowroom.onPointerUpObservable.add(() => closePartShowroom());

        // Tecla Escape para salir al instante
        scene.onKeyboardObservable.add((kbInfo) => {
            if (kbInfo.type === BABYLON.KeyboardEventTypes.KEYDOWN && (kbInfo.event.key === "Escape" || kbInfo.event.key === "Esc" || kbInfo.event.key === "Backspace")) {
                if (isIsolatedInspection) {
                    closePartShowroom();
                }
            }
        });

        btnTogglePartMount.onPointerClickObservable.add(() => {
            const currentPart = PARTS[currentInspectIndex];
            if (!currentPart) return;
            currentPart.isAssembled = !currentPart.isAssembled;
            updateShowroomMountButton(currentPart);
            updateCarouselButtons(currentInspectIndex);
            updateHUD();
        });

        // Giro turntable continuo mientras se inspecciona la pieza en 3D
        scene.onBeforeRenderObservable.add(() => {
            if (isIsolatedInspection && PARTS[currentInspectIndex] && PARTS[currentInspectIndex].group) {
                PARTS[currentInspectIndex].group.rotation.y += 0.006;
            }
        });

        function openPartInspectionScreen(part: any) {
            if (isFlightMode) {
                isFlightMode = false;
                isLanding = false;
                droneRoot.position.set(0, 0.16, 0.02);
                droneRoot.rotation.set(0, 0, 0);
                propSpinSpeed = 0;
                flightHud.isVisible = false;
            }
            if (aeroSystemRoot) aeroSystemRoot.setEnabled(false);
            thrustVectorMeshes.forEach(tv => tv.label.isVisible = false);

            isIsolatedInspection = true;
            lastWorkshopCamTarget = camera.target.clone();
            lastWorkshopCamRadius = camera.radius;
            lastWorkshopCamAlpha = camera.alpha;
            lastWorkshopCamBeta = camera.beta;

            workbenchRoot.getChildMeshes().forEach((m: any) => {
                m.setEnabled(false);
                m.isVisible = false;
            });
            setWorkshopUIVisibility(false);
            labelControls.forEach(l => l.rect.isVisible = false);

            showroomRoot.isVisible = true;
            buildCarouselButtons();
            showPartInShowroom(part);
        }

        const openIsolatedInspection = openPartInspectionScreen;

        // ================= MODAL DE INCOMPATIBILIDAD MECÁNICA =================
        const incompatModal = new GUI.Rectangle("incompatModal");
        incompatModal.width = "520px";
        incompatModal.height = "240px";
        incompatModal.cornerRadius = 10;
        incompatModal.thickness = 2;
        incompatModal.color = "#ef4444";
        incompatModal.background = "rgba(24, 10, 16, 0.96)";
        incompatModal.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
        incompatModal.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
        incompatModal.isVisible = false;
        incompatModal.isPointerBlocker = true;
        ui.addControl(incompatModal);

        const incompatHeader = new GUI.TextBlock();
        incompatHeader.text = "⚠️ ERROR DE COMPATIBILIDAD DE INGENIERÍA";
        incompatHeader.color = "#ef4444";
        incompatHeader.fontSize = 12;
        incompatHeader.fontStyle = "bold";
        incompatHeader.top = "-88px";
        incompatModal.addControl(incompatHeader);

        const incompatMainMsg = new GUI.TextBlock();
        incompatMainMsg.text = "no es posible colocar la pieza en su lugar";
        incompatMainMsg.color = "#ffffff";
        incompatMainMsg.fontSize = 17;
        incompatMainMsg.fontStyle = "bold";
        incompatMainMsg.top = "-55px";
        incompatModal.addControl(incompatMainMsg);

        const incompatDetails = new GUI.TextBlock();
        incompatDetails.text = "";
        incompatDetails.color = "#cbd5e1";
        incompatDetails.fontSize = 11;
        incompatDetails.textWrapping = true;
        incompatDetails.width = "460px";
        incompatDetails.height = "90px";
        incompatDetails.top = "10px";
        incompatDetails.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        incompatModal.addControl(incompatDetails);

        const btnCloseIncompat = new GUI.Rectangle("btnCloseIncompat");
        btnCloseIncompat.width = "180px";
        btnCloseIncompat.height = "32px";
        btnCloseIncompat.cornerRadius = 6;
        btnCloseIncompat.background = "#dc2626";
        btnCloseIncompat.color = "#ffffff";
        btnCloseIncompat.thickness = 1;
        btnCloseIncompat.top = "85px";
        btnCloseIncompat.hoverCursor = "pointer";
        const txtCloseIncompat = new GUI.TextBlock();
        txtCloseIncompat.text = "Entendido / Devolver a Mesa";
        txtCloseIncompat.color = "#ffffff";
        txtCloseIncompat.fontSize = 11;
        txtCloseIncompat.fontStyle = "bold";
        btnCloseIncompat.addControl(txtCloseIncompat);
        btnCloseIncompat.onPointerClickObservable.add(() => {
            incompatModal.isVisible = false;
        });
        incompatModal.addControl(btnCloseIncompat);

        let incompatDismissTimer: any = null;
        showIncompatibilityError = (part: any) => {
            const activeModel = frameModels.find(m => m.id === activePrototypeId);
            const activeTitle = activeModel ? activeModel.title : activePrototypeId;
            incompatModal.isVisible = true;
            incompatDetails.text = `• Pieza seleccionada: ${part.name}\n• Diseñada para: ${part.droneName}\n• Chasis en montaje: ${activeTitle}\n\n❌ Causa de rechazo:\nLos anclajes mecánicos, geometría de encaje y especificaciones de alimentación de esta pieza no coinciden con el chasis actual. La pieza ha sido devuelta a la mesa de herramientas.`;
            if (incompatDismissTimer) clearTimeout(incompatDismissTimer);
            incompatDismissTimer = setTimeout(() => {
                incompatModal.isVisible = false;
            }, 5000);
        };

        // Banner flotante de notificación de éxito / información
        const toastBanner = new GUI.Rectangle("toastBanner");
        toastBanner.width = "480px";
        toastBanner.height = "42px";
        toastBanner.cornerRadius = 8;
        toastBanner.thickness = 1.5;
        toastBanner.color = "#10b981";
        toastBanner.background = "rgba(6, 28, 18, 0.94)";
        toastBanner.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
        toastBanner.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        toastBanner.top = "52px";
        toastBanner.isVisible = false;
        ui.addControl(toastBanner);

        const toastTxt = new GUI.TextBlock();
        toastTxt.text = "";
        toastTxt.color = "#34d399";
        toastTxt.fontSize = 11.5;
        toastTxt.fontStyle = "bold";
        toastBanner.addControl(toastTxt);

        let toastTimer: any = null;
        showToastMessage = (type: "success" | "info" | "warn", msg: string) => {
            if (isFlightMode) {
                toastBanner.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
                toastBanner.left = "-20px";
                toastBanner.top = "56px";
            } else {
                toastBanner.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
                toastBanner.left = "0px";
                toastBanner.top = "52px";
            }
            toastBanner.color = (type === "success") ? "#10b981" : ((type === "warn") ? "#f59e0b" : "#38bdf8");
            toastBanner.background = (type === "success") ? "rgba(6, 28, 18, 0.94)" : "rgba(15, 23, 42, 0.94)";
            toastTxt.color = (type === "success") ? "#34d399" : ((type === "warn") ? "#fbbf24" : "#38bdf8");
            toastTxt.text = msg;
            toastBanner.isVisible = true;
            if (toastTimer) clearTimeout(toastTimer);
            toastTimer = setTimeout(() => { toastBanner.isVisible = false; }, 3400);
        };

        // Botones superiores de acceso rápido de cámara (Centrar Dron / Mesa Herramientas / Vista General)
        steamCtrl = createSteamPlatformUI(ui, showToastMessage);
        if (steamCtrl.steam.state.rescueCanopyEquipped) {
            isRescueCanopyEquipped = true;
            rescueCanopyRoot.setEnabled(true);
            physicsEngine.setRescueCanopy(true);
        }

        physicsEngine.onDamageCallback = (health, amount, reason) => {
            if (steamCtrl) {
                steamCtrl.showDebouncedAlert("dmg", "warn", `⚠️ ${reason} (-${Math.round(amount)}% integridad • Salud: ${Math.round(health)}%)`);
            }
            flightScore = Math.max(0, flightScore - Math.round(amount * 15));
        };
        physicsEngine.onForcedLandingCallback = (reason) => {
            if (steamCtrl) {
                steamCtrl.showDebouncedAlert("forced", "warn", `🚨 ${reason}`);
            }
            isAutoMission = false;
            isLanding = true;
        };

        camViewRow = new GUI.StackPanel();
        camViewRow.isVertical = false;
        camViewRow.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
        camViewRow.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        camViewRow.top = "60px";
        camViewRow.height = "34px";
        ui.addControl(camViewRow);

        const makeCamViewBtn = (label: string, targetPos: BABYLON.Vector3, radius: number) => {
            const b = new GUI.Rectangle();
            b.width = "145px";
            b.height = "28px";
            b.cornerRadius = 6;
            b.background = "rgba(10, 20, 38, 0.88)";
            b.color = "rgba(0, 229, 255, 0.4)";
            b.thickness = 1;
            b.left = "4px";
            b.hoverCursor = "pointer";
            const bt = new GUI.TextBlock();
            bt.text = label;
            bt.color = "#38bdf8";
            bt.fontSize = 10;
            bt.fontStyle = "bold";
            b.addControl(bt);
            b.onPointerClickObservable.add(() => {
                camera.setTarget(targetPos);
                camera.radius = radius;
            });
            camViewRow.addControl(b);
            return b;
        };

        makeCamViewBtn("🎯 Dron Central", new BABYLON.Vector3(0, 0.14, 0.02), 1.45);
        makeCamViewBtn("🔧 Mesa Herramientas", new BABYLON.Vector3(-1.60, 0.14, 0.02), 1.55);
        makeCamViewBtn("👁️ Vista Panorámica", new BABYLON.Vector3(-0.65, 0.14, 0.02), 2.35);

        // ================= MOTOR DE DETECCIÓN DE ERRORES DE VUELO =================
        const diagnosticModal = new GUI.Rectangle("diagnosticModal");
        diagnosticModal.width = "480px";
        diagnosticModal.height = "320px";
        diagnosticModal.cornerRadius = 10;
        diagnosticModal.thickness = 2;
        diagnosticModal.color = "#00e5ff";
        diagnosticModal.background = "rgba(4, 10, 24, 0.96)";
        diagnosticModal.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
        diagnosticModal.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
        diagnosticModal.isVisible = false;
        ui.addControl(diagnosticModal);

        const diagTitle = new GUI.TextBlock();
        diagTitle.text = "DIAGNÓSTICO AERONÁUTICO Y TEST DE VUELO";
        diagTitle.color = "#00e5ff";
        diagTitle.fontSize = 12;
        diagTitle.fontStyle = "bold";
        diagTitle.top = "-125px";
        diagnosticModal.addControl(diagTitle);

        const diagResult = new GUI.TextBlock();
        diagResult.text = "";
        diagResult.color = "#ffffff";
        diagResult.fontSize = 11;
        diagResult.textWrapping = true;
        diagResult.width = "430px";
        diagResult.top = "-5px";
        diagnosticModal.addControl(diagResult);

        const btnCloseDiag = new GUI.Rectangle("btnCloseDiag");
        btnCloseDiag.width = "160px";
        btnCloseDiag.height = "34px";
        btnCloseDiag.cornerRadius = 6;
        btnCloseDiag.background = "#162846";
        btnCloseDiag.color = "white";
        btnCloseDiag.top = "120px";
        btnCloseDiag.left = "-115px";
        btnCloseDiag.isPointerBlocker = true;
        btnCloseDiag.hoverCursor = "pointer";
        const bdText = new GUI.TextBlock();
        bdText.text = "Cerrar Diagnóstico";
        bdText.color = "white";
        bdText.fontSize = 11;
        bdText.isHitTestVisible = false;
        btnCloseDiag.addControl(bdText);
        diagnosticModal.addControl(btnCloseDiag);

        const btnStartLiveFlight = new GUI.Rectangle("btnStartLiveFlight");
        btnStartLiveFlight.width = "215px";
        btnStartLiveFlight.height = "34px";
        btnStartLiveFlight.cornerRadius = 6;
        btnStartLiveFlight.background = "#15803d";
        btnStartLiveFlight.color = "#86efac";
        btnStartLiveFlight.thickness = 1.5;
        btnStartLiveFlight.top = "120px";
        btnStartLiveFlight.left = "105px";
        btnStartLiveFlight.isPointerBlocker = true;
        btnStartLiveFlight.hoverCursor = "pointer";
        const bslfText = new GUI.TextBlock();
        bslfText.text = "🚀 Iniciar Vuelo en Vivo";
        bslfText.color = "white";
        bslfText.fontSize = 11;
        bslfText.fontStyle = "bold";
        bslfText.isHitTestVisible = false;
        btnStartLiveFlight.addControl(bslfText);
        diagnosticModal.addControl(btnStartLiveFlight);

        btnCloseDiag.onPointerClickObservable.add(() => {
            diagnosticModal.isVisible = false;
        });

        btnStartLiveFlight.onPointerClickObservable.add(() => {
            startLiveFlight();
        });

        function runFlightDiagnostic() {
            diagnosticModal.isVisible = true;
            const assembledCount = PARTS.filter(p => p.isAssembled).length;

            if (assembledCount < 8) {
                diagTitle.text = "❌ FALLO CRÍTICO: PROTOTIPO INCOMPLETO";
                diagTitle.color = "#ff334b";
                diagnosticModal.color = "#ff334b";
                btnStartLiveFlight.isVisible = false;
                btnCloseDiag.left = "0px";
                const faltantes = PARTS.filter(p => !p.isAssembled).map(p => p.shortTag).join(", ");
                diagResult.text = `El dron no puede encender ni probarse en banco porque faltan piezas críticas:\n\n• Piezas sin montar: ${faltantes}\n\n⚠️ Consecuencia en la vida real: Si intentas arrancar sin todas las conexiones montadas, el controlador Pixhawk entrará en error de 'PreArm Check' por circuito abierto o falta de alimentación.`;
                return;
            }

            btnStartLiveFlight.isVisible = true;
            btnCloseDiag.left = "-115px";

            // Cálculo físico real
            const isRacer = (activePrototypeId === "drl_racer");
            const isMatrice = (activePrototypeId === "dji_matrice");
            const isVtol = (activePrototypeId === "zipline_vtol");
            const isTitan = (activePrototypeId === "agras_titan");

            const numMotores = isTitan ? 8 : (isVtol ? 5 : 4);
            const pesoDron = isRacer ? 0.748 : (isMatrice ? 6.47 : (isVtol ? 4.80 : 18.50)); // kg
            const empujeMax = isRacer ? 7.566 : (isMatrice ? 16.80 : (isVtol ? 12.50 : 42.00)); // kg
            const twr = empujeMax / pesoDron; // Thrust-to-Weight Ratio
            const corrienteHover = isRacer ? 22 : (isMatrice ? 48 : (isVtol ? 32 : 110)); // Amperios
            const batInfo = isRacer 
                ? "LiPo 6S 1300mAh: 6.5 Minutos" 
                : (isMatrice 
                    ? "Doble LiPo TB65 5880mAh: 42 Minutos" 
                    : (isVtol 
                        ? "LiPo Semi-Sólida 22Ah: 75 Minutos" 
                        : "Triple LiPo 14S 30Ah: 24 Minutos"));

            if (twr < 1.4) {
                diagTitle.text = "⚠️ ADVERTENCIA: RELACIÓN EMPUJE/PESO DEFICIENTE";
                diagTitle.color = "#ff9900";
                diagnosticModal.color = "#ff9900";
                diagResult.text = `• Peso Total (TOW): ${pesoDron.toFixed(2)} kg | Empuje Máximo: ${empujeMax.toFixed(2)} kg\n• Ratio Thrust-to-Weight: ${twr.toFixed(2)}:1 (Mínimo recomendado: 1.80:1)\n\n❌ Consecuencia: El dron es demasiado pesado para sus motores/hélices. Se sobrecalentarán los ESC y perderá altura al acelerar contra ráfagas de viento.`;
            } else {
                if (steamCtrl) {
                    steamCtrl.steam.emitMatematicasIntento({
                        droneId: activePrototypeId,
                        twr: Number(twr.toFixed(2)),
                        massKg: pesoDron,
                        maxThrustKg: empujeMax,
                        Ixx: physicsEngine.Ixx,
                        Iyy: physicsEngine.Iyy,
                        Izz: physicsEngine.Izz,
                        passed: true
                    });
                    steamCtrl.steam.emitCienciaIntento({
                        droneId: activePrototypeId,
                        battery: batInfo,
                        hoverCurrentA: corrienteHover,
                        theveninRCellOhm: physicsEngine.rCellNominal,
                        passed: true
                    });
                }
                diagTitle.text = "✅ CERTIFICACIÓN DE VUELO: APROBADO (REALISMO 100%)";
                diagTitle.color = "#00e5ff";
                diagnosticModal.color = "#00e5ff";
                diagResult.text = `✓ Parámetros Dinámicos de Ingeniería Real:\n• Peso Total Operativo (TOW): ${pesoDron.toFixed(2)} kg\n• Empuje Máximo (${numMotores} Motores): ${empujeMax.toFixed(2)} kg\n• Relación Empuje/Peso (TWR): ${twr.toFixed(2)}:1 (Excelente margen de maniobra y estabilidad)\n• Consumo en Vuelo Estacionario (Hover): ${corrienteHover}A\n• Autonomía Estimada con ${batInfo}\n• Margen de Seguridad de Variadores (ESCs): 40% de holgura térmica.\n\n🏆 ¡Este prototipo es aerodinámicamente viable para vuelo real! Pulsa 'Iniciar Vuelo en Vivo'.`;
            }
        }

        // ================= PANEL DE TELEMETRÍA DE VUELO EN VIVO 6-DOF (HUD EXTERIOR) =================
        const flightHud = new GUI.Rectangle("flightHud");
        flightHud.width = "500px";
        flightHud.height = "284px";
        flightHud.cornerRadius = 10;
        flightHud.thickness = 1.5;
        flightHud.color = "#00e5ff";
        flightHud.background = "rgba(4, 12, 28, 0.92)";
        flightHud.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        flightHud.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        flightHud.left = "18px";
        flightHud.top = "18px";
        flightHud.isVisible = false;
        ui.addControl(flightHud);

        const txtFlightTitle = new GUI.TextBlock();
        txtFlightTitle.text = "🛰️ TELEMETRÍA 6-DOF NEWTON-EULER • MISIÓN FORESTAL";
        txtFlightTitle.color = "#00e5ff";
        txtFlightTitle.fontSize = 11.5;
        txtFlightTitle.fontStyle = "bold";
        txtFlightTitle.top = "-120px";
        flightHud.addControl(txtFlightTitle);

        const txtFlightAgl = new GUI.TextBlock();
        txtFlightAgl.text = "AGL: 0.0 m | VEL: 0.0 km/h | HOME: 0.0 m";
        txtFlightAgl.color = "#ffffff";
        txtFlightAgl.fontSize = 11;
        txtFlightAgl.fontStyle = "bold";
        txtFlightAgl.top = "-96px";
        flightHud.addControl(txtFlightAgl);

        const txtFlightThrust = new GUI.TextBlock();
        txtFlightThrust.text = "EMPUJE (b_eff): 0.0 N (0 RPM) | TÉRMICA: 0.0 m/s";
        txtFlightThrust.color = "#38bdf8";
        txtFlightThrust.fontSize = 10.5;
        txtFlightThrust.top = "-73px";
        flightHud.addControl(txtFlightThrust);

        const txtFlightBattery = new GUI.TextBlock();
        txtFlightBattery.text = "THEVENIN: 25.2 V (100%) • 0 A • T_bat: 28°C";
        txtFlightBattery.color = "#4ade80";
        txtFlightBattery.fontSize = 10.5;
        txtFlightBattery.top = "-51px";
        flightHud.addControl(txtFlightBattery);

        const txtFlightAttitude = new GUI.TextBlock();
        txtFlightAttitude.text = "SALUD: 100% | RETARDANTE: 100% | INCENDIOS: 0/3";
        txtFlightAttitude.color = "#facc15";
        txtFlightAttitude.fontSize = 10;
        txtFlightAttitude.top = "-30px";
        flightHud.addControl(txtFlightAttitude);

        const txtControlsHint = new GUI.TextBlock();
        txtControlsHint.text = "⌨️ [WASD] Vuelo | [ESP/R] Subir | [C/X/Shift] Bajar | [Q/E] Giro | [F] Retardante";
        txtControlsHint.color = "#94a3b8";
        txtControlsHint.fontSize = 8.6;
        txtControlsHint.top = "-8px";
        flightHud.addControl(txtControlsHint);

        const flightBtnRow1 = new GUI.StackPanel();
        flightBtnRow1.isVertical = false;
        flightBtnRow1.height = "28px";
        flightBtnRow1.top = "20px";
        flightHud.addControl(flightBtnRow1);

        const flightBtnRow2 = new GUI.StackPanel();
        flightBtnRow2.isVertical = false;
        flightBtnRow2.height = "28px";
        flightBtnRow2.top = "54px";
        flightHud.addControl(flightBtnRow2);

        const flightBtnRow3 = new GUI.StackPanel();
        flightBtnRow3.isVertical = false;
        flightBtnRow3.height = "28px";
        flightBtnRow3.top = "90px";
        flightHud.addControl(flightBtnRow3);

        const makeFlightHudBtn = (row: GUI.StackPanel, txt: string, bg: string, border: string, w: string) => {
            const b = new GUI.Rectangle();
            b.width = w;
            b.height = "25px";
            b.cornerRadius = 5;
            b.background = bg;
            b.color = border;
            b.thickness = 1;
            b.left = "3px";
            b.isPointerBlocker = true;
            b.hoverCursor = "pointer";
            const bt = new GUI.TextBlock();
            bt.text = txt;
            bt.color = "#ffffff";
            bt.fontSize = 9.2;
            bt.fontStyle = "bold";
            bt.isHitTestVisible = false;
            b.addControl(bt);
            row.addControl(b);
            return { rect: b, txt: bt };
        };

        const btnToggleLidar = makeFlightHudBtn(flightBtnRow1, "📡 LiDAR: OFF", "#334155", "#38bdf8", "105px");
        const btnToggleMission = makeFlightHudBtn(flightBtnRow1, "🗺️ Ruta Auto: OFF", "#334155", "#f59e0b", "122px");
        const btnToggleCamMode = makeFlightHudBtn(flightBtnRow1, "📷 Cám: Seguir", "#1e3a8a", "#60a5fa", "112px");
        const btnLand = makeFlightHudBtn(flightBtnRow1, "🛬 Volver Taller", "#991b1b", "#fca5a5", "115px");

        const btnSpray = makeFlightHudBtn(flightBtnRow2, "💦 Retardante: OFF", "#334155", "#fb7185", "122px");
        const btnThermal = makeFlightHudBtn(flightBtnRow2, "🌡️ Térmica: OFF", "#334155", "#c084fc", "115px");
        const btnChart = makeFlightHudBtn(flightBtnRow2, "📈 Gráficas", "#0f766e", "#2dd4bf", "98px");
        const btnRTL = makeFlightHudBtn(flightBtnRow2, "🏠 RTL Casa", "#b45309", "#fcd34d", "118px");

        const btnClimbHold = makeFlightHudBtn(flightBtnRow3, "⬆️ Subir (Mantener)", "#0284c7", "#7dd3fc", "150px");
        const btnDescendHold = makeFlightHudBtn(flightBtnRow3, "⬇️ Bajar (Mantener)", "#0369a1", "#38bdf8", "150px");
        const btnHoverZero = makeFlightHudBtn(flightBtnRow3, "⏸ Mantener Altura", "#334155", "#94a3b8", "145px");

        let btnClimbPressed = false;
        let btnDescendPressed = false;

        btnClimbHold.rect.onPointerDownObservable.add(() => { btnClimbPressed = true; });
        btnClimbHold.rect.onPointerUpObservable.add(() => { btnClimbPressed = false; });
        btnClimbHold.rect.onPointerOutObservable.add(() => { btnClimbPressed = false; });

        btnDescendHold.rect.onPointerDownObservable.add(() => { btnDescendPressed = true; });
        btnDescendHold.rect.onPointerUpObservable.add(() => { btnDescendPressed = false; });
        btnDescendHold.rect.onPointerOutObservable.add(() => { btnDescendPressed = false; });

        btnHoverZero.rect.onPointerClickObservable.add(() => {
            keyState = {};
            btnClimbPressed = false;
            btnDescendPressed = false;
            physicsEngine.setFlightMode("LOITER");
            physicsEngine.targetPosition.copyFrom(physicsEngine.position);
            physicsEngine.targetAltitude = physicsEngine.position.y;
            showToastMessage("info", `⏸ Estabilizado en Loiter a ${physicsEngine.position.y.toFixed(1)} m`);
        });

        btnToggleLidar.rect.onPointerClickObservable.add(() => {
            isLidarActive = !isLidarActive;
            outdoorEnv.setLidarEnabled(isLidarActive);
            btnToggleLidar.txt.text = isLidarActive ? "📡 LiDAR: ON" : "📡 LiDAR: OFF";
            btnToggleLidar.rect.background = isLidarActive ? "#0369a1" : "#334155";
        });

        btnToggleMission.rect.onPointerClickObservable.add(() => {
            isAutoMission = !isAutoMission;
            if (isAutoMission) {
                missionWpIdx = 0;
                isLidarActive = true;
                outdoorEnv.setLidarEnabled(true);
                physicsEngine.setFlightMode("WAYPOINT");
                if (steamCtrl) steamCtrl.steam.emitProgramaEjecutado({ mode: "WAYPOINT", droneId: activePrototypeId });
                btnToggleLidar.txt.text = "📡 LiDAR: ON";
                btnToggleLidar.rect.background = "#0369a1";
                showToastMessage("info", "🗺️ Autopiloto PID (WAYPOINT) activado sobre bosque, incendios y torres.");
            } else {
                physicsEngine.setFlightMode("MANUAL");
            }
            btnToggleMission.txt.text = isAutoMission ? "🗺️ Ruta Auto: ON" : "🗺️ Ruta Auto: OFF";
            btnToggleMission.rect.background = isAutoMission ? "#b45309" : "#334155";
        });

        btnToggleCamMode.rect.onPointerClickObservable.add(() => {
            if (flightCamMode === "chase") {
                flightCamMode = "free";
                btnToggleCamMode.txt.text = "📷 Cám: Libre";
            } else if (flightCamMode === "free") {
                flightCamMode = "fpv";
                btnToggleCamMode.txt.text = "📷 Cám: FPV";
                camera.radius = 0.72;
                camera.beta = 1.38;
            } else {
                flightCamMode = "chase";
                btnToggleCamMode.txt.text = "📷 Cám: Seguir";
                const r = activePrototypeId === "drl_racer" ? 1.05 : (activePrototypeId === "agras_titan" ? 2.15 : 1.75);
                camera.radius = r;
                camera.beta = 1.32;
            }
        });

        btnSpray.rect.onPointerClickObservable.add(() => {
            isSprayToggleActive = !isSprayToggleActive;
            btnSpray.txt.text = isSprayToggleActive ? "💦 Retardante: ON" : "💦 Retardante: OFF";
            btnSpray.rect.background = isSprayToggleActive ? "#be123c" : "#334155";
        });

        btnThermal.rect.onPointerClickObservable.add(() => {
            isThermalActive = !isThermalActive;
            outdoorEnv.setThermalMode(isThermalActive);
            btnThermal.txt.text = isThermalActive ? "🌡️ Térmica: ON" : "🌡️ Térmica: OFF";
            btnThermal.rect.background = isThermalActive ? "#7e22ce" : "#334155";
        });

        btnChart.rect.onPointerClickObservable.add(() => {
            if (steamCtrl) steamCtrl.toggleChartPanel();
        });

        btnRTL.rect.onPointerClickObservable.add(() => {
            isAutoMission = false;
            btnToggleMission.txt.text = "🗺️ Ruta Auto: OFF";
            btnToggleMission.rect.background = "#334155";
            physicsEngine.setFlightMode("RTL");
            if (steamCtrl) steamCtrl.steam.emitProgramaEjecutado({ mode: "RTL", droneId: activePrototypeId });
            showToastMessage("info", "🏠 Retorno a Casa (RTL) activado hacia el helipuerto base.");
        });

        btnLand.rect.onPointerClickObservable.add(() => landDrone());

        function startLiveFlight() {
            const assembledCount = PARTS.filter(p => p.isAssembled).length;
            if (assembledCount < PARTS.length) {
                PARTS.forEach(p => {
                    p.group.parent = droneRoot;
                    p.group.position.set(0, 0, 0);
                    p.group.rotation.set(0, 0, 0);
                    p.isAssembled = true;
                });
                updateLabelsVisibility();
                updateHUD();
            }
            refreshPropNodes();

            diagnosticModal.isVisible = false;
            if (steamCtrl) steamCtrl.closeModal();
            setWorkshopUIVisibility(false);
            labelControls.forEach(l => l.rect.isVisible = false);

            workbenchRoot.setEnabled(false);
            outdoorEnv.setActive(true);
            outdoorEnv.setLidarEnabled(isLidarActive);
            outdoorEnv.setRouteVisible(true);
            outdoorEnv.resetCheckpoints();
            outdoorEnv.resetFires();
            outdoorEnv.setThermalMode(false);
            studioKey.intensity = 0.12;
            studioFill.intensity = 0.08;
            studioRim.intensity = 0.08;

            const isRacer = (activePrototypeId === "drl_racer");
            const isMatrice = (activePrototypeId === "dji_matrice");
            const isVtol = (activePrototypeId === "zipline_vtol");
            const restY = isRacer ? 0.045 : (isMatrice ? 0.235 : (isVtol ? 0.065 : 0.310));
            const startPos = new BABYLON.Vector3(0, restY + 0.04, 0.02);
            droneRoot.position.copyFrom(startPos);
            droneRoot.rotation.set(0, 0, 0);

            physicsEngine.setDroneProfile(activePrototypeId);
            physicsEngine.setRescueCanopy(isRescueCanopyEquipped);
            physicsEngine.resetForFlight(startPos);
            physicsEngine.setFlightMode("MANUAL");
            physicsEngine.targetAltitude = 6.5;

            isFlightMode = true;
            isLanding = false;
            isAutoMission = false;
            isThermalActive = false;
            isSprayToggleActive = false;
            keyState = {};
            btnClimbPressed = false;
            btnDescendPressed = false;
            missionWpIdx = 0;
            flightScore = 5000;
            extinguishedFiresCount = 0;
            visitedCheckpoints.clear();
            flightStartTime = performance.now();
            flightTargetY = 6.5;

            btnToggleMission.txt.text = "🗺️ Ruta Auto: OFF";
            btnToggleMission.rect.background = "#334155";
            btnToggleLidar.txt.text = isLidarActive ? "📡 LiDAR: ON" : "📡 LiDAR: OFF";
            btnToggleLidar.rect.background = isLidarActive ? "#0369a1" : "#334155";
            btnSpray.txt.text = "💦 Retardante: OFF";
            btnSpray.rect.background = "#334155";
            btnThermal.txt.text = "🌡️ Térmica: OFF";
            btnThermal.rect.background = "#334155";
            flightCamMode = "chase";
            btnToggleCamMode.txt.text = "📷 Cám: Seguir";

            if (aeroSystemRoot) aeroSystemRoot.setEnabled(isAeroVisible);
            thrustVectorMeshes.forEach(tv => tv.label.isVisible = isAeroVisible);

            const idealRadius = isRacer ? 1.05 : (activePrototypeId === "agras_titan" ? 2.15 : 1.75);
            camera.minZ = 0.05;
            camera.maxZ = 600.0;
            camera.upperRadiusLimit = 45.0;
            camera.lowerRadiusLimit = 0.55;
            camera.lowerBetaLimit = 0.35;
            camera.upperBetaLimit = Math.PI / 2.02;
            camera.target.copyFrom(droneRoot.position);
            camera.radius = idealRadius;
            camera.alpha = -Math.PI / 2;
            camera.beta = 1.32;

            flightHud.isVisible = true;
            if (steamCtrl) {
                steamCtrl.steam.emitProgramaEjecutado({ action: "takeoff", droneId: activePrototypeId });
            }
            showToastMessage("success", "🌍 Entorno exterior 6-DOF cargado • Usa WASD, [F] Retardante, [T] Térmica o [🗺️ Ruta Auto].");
        }

        function exitFlightToWorkshop() {
            const isRacer = (activePrototypeId === "drl_racer");
            const isMatrice = (activePrototypeId === "dji_matrice");
            const isVtol = (activePrototypeId === "zipline_vtol");
            const restY = isRacer ? 0.045 : (isMatrice ? 0.235 : (isVtol ? 0.065 : 0.310));

            const durationSec = Math.max(1, Math.round((performance.now() - flightStartTime) / 1000));
            if (steamCtrl) {
                steamCtrl.setChartVisible(false);
                steamCtrl.steam.saveFlightLog({
                    flightId: `FLT-${Date.now()}`,
                    droneModel: activePrototypeId,
                    date: new Date().toISOString(),
                    durationSeconds: durationSec,
                    finalHealth: Math.round(physicsEngine.health),
                    score: flightScore + extinguishedFiresCount * 500 + visitedCheckpoints.size * 150,
                    firesExtinguished: extinguishedFiresCount,
                    waypointsVisited: visitedCheckpoints.size,
                    success: extinguishedFiresCount > 0 || visitedCheckpoints.size >= 2 || durationSec >= 5
                });
                if (extinguishedFiresCount > 0 || visitedCheckpoints.size >= 2) {
                    steamCtrl.steam.completePhase("T", 100);
                    steamCtrl.updatePhasePills();
                }
            }

            outdoorEnv.setThermalMode(false);
            outdoorEnv.setSpraying(false);
            outdoorEnv.setActive(false);
            workbenchRoot.setEnabled(true);
            studioKey.intensity = 1.1;
            studioFill.intensity = 0.65;
            studioRim.intensity = 0.65;

            physicsEngine.disarm();
            droneRoot.rotationQuaternion = null;
            droneRoot.position.set(0, restY, 0.02);
            droneRoot.rotation.set(0, 0, 0);
            isFlightMode = false;
            isLanding = false;
            isAutoMission = false;
            propSpinSpeed = 0;

            flightHud.isVisible = false;
            setWorkshopUIVisibility(true);
            updateLabelsVisibility();

            camera.minZ = 0.005;
            camera.maxZ = 80.0;
            camera.lowerRadiusLimit = 0.38;
            camera.upperRadiusLimit = 3.2;
            camera.lowerBetaLimit = 0.18;
            camera.upperBetaLimit = Math.PI / 2.05;
            camera.setTarget(new BABYLON.Vector3(-0.65, 0.14, 0.02));
            camera.radius = 2.35;
        }

        function landDrone() {
            if (!isFlightMode || isLanding) return;
            isAutoMission = false;
            physicsEngine.setFlightMode("RTL");
            isLanding = true;
        }

        // ================= BARRA SUPERIOR DE CATEGORÍAS (ESTILO DRL SIMULATOR) =================
        topNavRibbon = new GUI.Rectangle("topNavRibbon");
        topNavRibbon.width = "820px";
        topNavRibbon.height = "42px";
        topNavRibbon.cornerRadius = 8;
        topNavRibbon.thickness = 1;
        topNavRibbon.color = "rgba(0, 229, 255, 0.4)";
        topNavRibbon.background = "rgba(6, 12, 28, 0.94)";
        topNavRibbon.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
        topNavRibbon.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        topNavRibbon.top = "12px";
        ui.addControl(topNavRibbon);

        const navStack = new GUI.StackPanel();
        navStack.isVertical = false;
        navStack.height = "100%";
        topNavRibbon.addControl(navStack);

        const navCategories = [
            { label: "📐 FRAMES", partId: 1 },
            { label: "⚙️ MOTORS", partId: 3 },
            { label: "🌀 PROPS", partId: 8 },
            { label: "🔋 LIPOS", partId: 6 },
            { label: "🧠 EXTRAS", partId: 4 },
            { label: "🎨 COLOR", partId: 5 },
            { label: "💾 GUARDAR", partId: -1 }
        ];

        navCategories.forEach((cat, ci) => {
            const btnCat = new GUI.Rectangle("navCat_" + ci);
            btnCat.width = "112px";
            btnCat.height = "32px";
            btnCat.cornerRadius = 6;
            btnCat.thickness = 1;
            btnCat.color = (ci === 0) ? "#00e5ff" : "rgba(255,255,255,0.2)";
            btnCat.background = (ci === 0) ? "rgba(0, 160, 220, 0.4)" : "rgba(15, 23, 42, 0.8)";
            btnCat.left = "2px";
            btnCat.isPointerBlocker = true;
            btnCat.hoverCursor = "pointer";

            const txtCat = new GUI.TextBlock();
            txtCat.text = cat.label;
            txtCat.color = (ci === 0) ? "#ffffff" : "#94a3b8";
            txtCat.fontSize = 10.5;
            txtCat.fontStyle = "bold";
            btnCat.addControl(txtCat);

            btnCat.onPointerClickObservable.add(() => {
                if (cat.partId > 0) {
                    const p = PARTS.find(x => x.id === cat.partId);
                    if (p) openPartInspectionScreen(p);
                } else if (cat.label.includes("GUARDAR")) {
                    txtCat.text = "✓ GUARDADO";
                    setTimeout(() => txtCat.text = cat.label, 1200);
                }
            });

            navStack.addControl(btnCat);
        });

        // Botón Recentrar Cámara en la esquina superior derecha
        const btnRecenter = new GUI.Rectangle("btnRecenter");
        btnRecenter.width = "150px";
        btnRecenter.height = "38px";
        btnRecenter.cornerRadius = 8;
        btnRecenter.background = "rgba(10, 20, 38, 0.92)";
        btnRecenter.color = "#38bdf8";
        btnRecenter.thickness = 1.5;
        btnRecenter.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        btnRecenter.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        btnRecenter.left = "-195px";
        btnRecenter.top = "12px";
        btnRecenter.isPointerBlocker = true;
        btnRecenter.hoverCursor = "pointer";
        const txtRecenter = new GUI.TextBlock();
        txtRecenter.text = "🎯 Recentrar Dron";
        txtRecenter.color = "#38bdf8";
        txtRecenter.fontSize = 10.5;
        txtRecenter.fontStyle = "bold";
        btnRecenter.addControl(txtRecenter);
        ui.addControl(btnRecenter);

        const resetCameraToDrone = () => {
            if (isFlightMode) {
                const idealR = activePrototypeId === "drl_racer" ? 1.05 : (activePrototypeId === "agras_titan" ? 2.15 : 1.75);
                camera.target.copyFrom(droneRoot.position);
                camera.radius = idealR;
                camera.alpha = -droneRoot.rotation.y - Math.PI / 2;
                camera.beta = 1.32;
                return;
            }
            if (!isIsolatedInspection) {
                const isRacer = (activePrototypeId === "drl_racer");
                const isMatrice = (activePrototypeId === "dji_matrice");
                const isVtol = (activePrototypeId === "zipline_vtol");
                const targetY = isRacer ? 0.08 : (isMatrice ? 0.22 : (isVtol ? 0.12 : 0.28));
                camera.setTarget(new BABYLON.Vector3(0, targetY, 0.02));
                camera.radius = isRacer ? 1.25 : (isMatrice ? 1.65 : (isVtol ? 1.75 : 1.95));
                camera.alpha = -Math.PI / 2;
                camera.beta = Math.PI / 2.8;
            }
        };

        btnRecenter.onPointerClickObservable.add(resetCameraToDrone);

        // Doble clic en cualquier lugar del lienzo para recentrar automáticamente
        scene.onPointerObservable.add((pointerInfo) => {
            if (pointerInfo.type === BABYLON.PointerEventTypes.POINTERDOUBLETAP) {
                resetCameraToDrone();
            }
        });

        // Botón de Pantalla Completa en la esquina superior derecha del taller
        btnFullScreen = new GUI.Rectangle("btnFullScreen");
        btnFullScreen.width = "165px";
        btnFullScreen.height = "38px";
        btnFullScreen.cornerRadius = 8;
        btnFullScreen.background = "rgba(10, 20, 38, 0.92)";
        btnFullScreen.color = "#00e5ff";
        btnFullScreen.thickness = 1.5;
        btnFullScreen.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        btnFullScreen.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        btnFullScreen.left = "-20px";
        btnFullScreen.top = "12px";
        btnFullScreen.isPointerBlocker = true;
        btnFullScreen.hoverCursor = "pointer";
        const txtFullScreen = new GUI.TextBlock();
        txtFullScreen.text = "⛶ Pantalla Completa (F11)";
        txtFullScreen.color = "#38bdf8";
        txtFullScreen.fontSize = 10.5;
        txtFullScreen.fontStyle = "bold";
        btnFullScreen.addControl(txtFullScreen);
        btnFullScreen.onPointerClickObservable.add(toggleFullScreen);
        ui.addControl(btnFullScreen);

        // ================= TARJETA IZQUIERDA DE TELEMETRÍA (ESTILO DRL SIMULATOR) =================
        telemetryCard = new GUI.Rectangle("telemetryCard");
        telemetryCard.width = "250px";
        telemetryCard.height = "420px";
        telemetryCard.cornerRadius = 10;
        telemetryCard.thickness = 1.5;
        telemetryCard.color = "#00e5ff";
        telemetryCard.background = "rgba(6, 12, 28, 0.94)";
        telemetryCard.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        telemetryCard.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
        telemetryCard.left = "20px";
        telemetryCard.isPointerBlocker = true;
        ui.addControl(telemetryCard);

        const tStack = new GUI.StackPanel();
        tStack.width = "225px";
        tStack.top = "10px";
        tStack.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        telemetryCard.addControl(tStack);

        const tTitle = new GUI.TextBlock();
        tTitle.text = "DRL RACER4 • PRO FPV";
        tTitle.color = "#00e5ff";
        tTitle.fontSize = 12;
        tTitle.fontStyle = "bold";
        tTitle.height = "22px";
        tTitle.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        tStack.addControl(tTitle);

        const tMode = new GUI.TextBlock();
        tMode.text = "● SIMULADOR DE INGENIERÍA 3D";
        tMode.color = "#34d399";
        tMode.fontSize = 9.5;
        tMode.fontStyle = "bold";
        tMode.height = "16px";
        tMode.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        tStack.addControl(tMode);

        const rowSpecs: { [key: string]: GUI.TextBlock } = {};
        const specKeys = [
            { label: "THRUST (EMPUJE)", key: "thrust", defaultVal: "7566 g" },
            { label: "WEIGHT (PESO)", key: "weight", defaultVal: "1286 g" },
            { label: "TOP SPEED", key: "speed", defaultVal: "123 kph" },
            { label: "TORQUE", key: "torque", defaultVal: "1.05 Nm" },
            { label: "DRAG MODEL", key: "drag", defaultVal: "0.10 Ns/m" },
            { label: "MAX RPM", key: "rpm", defaultVal: "17794" },
            { label: "PEAK TEMP", key: "temp", defaultVal: "32 °C" }
        ];

        specKeys.forEach(s => {
            const row = new GUI.Rectangle();
            row.height = "24px";
            row.thickness = 0;

            const lbl = new GUI.TextBlock();
            lbl.text = s.label;
            lbl.color = "#94a3b8";
            lbl.fontSize = 10;
            lbl.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
            row.addControl(lbl);

            const val = new GUI.TextBlock();
            val.text = s.defaultVal;
            val.color = "#ffffff";
            val.fontSize = 10.5;
            val.fontStyle = "bold";
            val.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
            row.addControl(val);
            rowSpecs[s.key] = val;

            tStack.addControl(row);
        });

        // Banner amarillo de aerodinámica DRL
        const aeroTag = new GUI.Rectangle("aeroTag");
        aeroTag.width = "225px";
        aeroTag.height = "28px";
        aeroTag.cornerRadius = 4;
        aeroTag.thickness = 0;
        aeroTag.background = "#eab308";
        aeroTag.top = "8px";
        const txtAeroTag = new GUI.TextBlock();
        txtAeroTag.text = "UNSTEADY DRAG MODEL ≋ DRL";
        txtAeroTag.color = "#000000";
        txtAeroTag.fontSize = 10;
        txtAeroTag.fontStyle = "bold";
        aeroTag.addControl(txtAeroTag);
        tStack.addControl(aeroTag);

        // Botones de acción inferior en la tarjeta izquierda
        const tActionRow = new GUI.StackPanel();
        tActionRow.isVertical = false;
        tActionRow.height = "38px";
        tActionRow.top = "16px";
        tStack.addControl(tActionRow);

        function makeMiniAction(txt: string, bg: string, color: string) {
            const btn = new GUI.Rectangle();
            btn.width = "72px";
            btn.height = "32px";
            btn.cornerRadius = 6;
            btn.thickness = 1;
            btn.color = color;
            btn.background = bg;
            btn.left = "2px";
            btn.isPointerBlocker = true;
            btn.hoverCursor = "pointer";
            const bTxt = new GUI.TextBlock();
            bTxt.text = txt;
            bTxt.color = "white";
            bTxt.fontSize = 9.5;
            bTxt.fontStyle = "bold";
            btn.addControl(bTxt);
            tActionRow.addControl(btn);
            return btn;
        }

        const btnLeftAssemble = makeMiniAction("⚡ Armar", "#047857", "#34d399");
        const btnLeftFly = makeMiniAction("🚀 Volar", "#15803d", "#4ade80");
        const btnLeftAero = makeMiniAction("🌐 Vectores", "#0284c7", "#38bdf8");

        btnLeftAssemble.onPointerClickObservable.add(() => {
            PARTS.forEach(p => {
                p.group.parent = droneRoot;
                p.group.position.set(0, 0, 0);
                p.group.rotation.set(0, 0, 0);
                p.isAssembled = true;
            });
            refreshPropNodes();
            updateLabelsVisibility();
            updateHUD();
            buildPartsDrawerCards();
            updatePartsDrawer();
        });
        btnLeftFly.onPointerClickObservable.add(startLiveFlight);
        btnLeftAero.onPointerClickObservable.add(() => {
            isAeroVisible = !isAeroVisible;
            const isFullyAssembled = PARTS.every(p => p.isAssembled);
            if (aeroSystemRoot) aeroSystemRoot.setEnabled((isFullyAssembled || isFlightMode) && isAeroVisible);
            thrustVectorMeshes.forEach(tv => tv.label.isVisible = (isFullyAssembled || isFlightMode) && isAeroVisible);
        });

        // ================= SELECTOR DERECHO DE MODELOS (ESTILO DRL DRAWER) =================
        frameDrawer = new GUI.Rectangle("frameDrawer");
        frameDrawer.width = "255px";
        frameDrawer.height = "420px";
        frameDrawer.cornerRadius = 10;
        frameDrawer.thickness = 1.5;
        frameDrawer.color = "#00e5ff";
        frameDrawer.background = "rgba(6, 12, 28, 0.94)";
        frameDrawer.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        frameDrawer.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
        frameDrawer.left = "-20px";
        frameDrawer.isPointerBlocker = true;
        ui.addControl(frameDrawer);

        const fStack = new GUI.StackPanel();
        fStack.width = "230px";
        fStack.top = "10px";
        fStack.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        frameDrawer.addControl(fStack);

        const fTitle = new GUI.TextBlock();
        fTitle.text = "SELECCIÓN DE CHASIS (FRAME)";
        fTitle.color = "#00e5ff";
        fTitle.fontSize = 11;
        fTitle.fontStyle = "bold";
        fTitle.height = "22px";
        fTitle.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        fStack.addControl(fTitle);

        const frameModels = [
            { id: "drl_racer", title: "DRL Racer4 Pro", desc: "FPV Competición • 220mm • 748g", thrust: "7566 g", speed: "145 kph", weight: "748 g" },
            { id: "dji_matrice", title: "DJI Matrice 350 RTK", desc: "Inspección & Rescate • 895mm • 6.47 kg", thrust: "16800 g", speed: "82 kph", weight: "6470 g" },
            { id: "zipline_vtol", title: "Zipline / Milvus VTOL", desc: "Ala Fija Híbrida Carga • 1400mm • 4.8 kg", thrust: "12500 g", speed: "128 kph", weight: "4800 g" },
            { id: "agras_titan", title: "Titan Agras Coaxial", desc: "Octocóptero Carga Pesada • 1380mm • 18.5 kg", thrust: "42000 g", speed: "54 kph", weight: "18500 g" }
        ];

        const modelCardBtns: GUI.Rectangle[] = [];

        frameModels.forEach(m => {
            const card = new GUI.Rectangle("card_" + m.id);
            card.height = "64px";
            card.width = "225px";
            card.cornerRadius = 6;
            card.thickness = (m.id === activePrototypeId) ? 2 : 1;
            card.color = (m.id === activePrototypeId) ? "#00e5ff" : "rgba(148, 163, 184, 0.3)";
            card.background = (m.id === activePrototypeId) ? "rgba(0, 160, 220, 0.25)" : "rgba(15, 23, 42, 0.8)";
            card.top = "4px";
            card.isPointerBlocker = true;
            card.hoverCursor = "pointer";

            const cStack = new GUI.StackPanel();
            cStack.left = "8px";
            cStack.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
            cStack.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
            card.addControl(cStack);

            const cHead = new GUI.TextBlock();
            cHead.text = m.title;
            cHead.color = (m.id === activePrototypeId) ? "#38bdf8" : "#ffffff";
            cHead.fontSize = 11;
            cHead.fontStyle = "bold";
            cHead.height = "18px";
            cHead.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
            cStack.addControl(cHead);

            const cDesc = new GUI.TextBlock();
            cDesc.text = m.desc;
            cDesc.color = "#94a3b8";
            cDesc.fontSize = 9.5;
            cDesc.height = "16px";
            cDesc.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
            cStack.addControl(cDesc);

            card.onPointerClickObservable.add(() => {
                activePrototypeId = m.id;
                buildDroneComponents(activePrototypeId);
                modelCardBtns.forEach((cb, cbi) => {
                    const isSelected = (frameModels[cbi].id === activePrototypeId);
                    cb.thickness = isSelected ? 2 : 1;
                    cb.color = isSelected ? "#00e5ff" : "rgba(148, 163, 184, 0.3)";
                    cb.background = isSelected ? "rgba(0, 160, 220, 0.25)" : "rgba(15, 23, 42, 0.8)";
                });
                tTitle.text = `${m.title.toUpperCase()} • SIMULADOR`;
                if (rowSpecs["thrust"]) rowSpecs["thrust"].text = m.thrust;
                if (rowSpecs["weight"]) rowSpecs["weight"].text = m.weight;
                if (rowSpecs["speed"]) rowSpecs["speed"].text = m.speed;

                if (m.id === "drl_racer") {
                    txtDBadge.text = "DRL RACER 4 • SIZE: 220mm\n*Advanced Unsteady Drag Physics";
                } else if (m.id === "dji_matrice") {
                    txtDBadge.text = "DJI MATRICE 350 RTK • SIZE: 895mm\n*IP55 Industrial Inspection & Rescue";
                } else if (m.id === "zipline_vtol") {
                    txtDBadge.text = "ZIPLINE / MILVUS VTOL • WING: 1400mm\n*Hybrid Fixed-Wing & Medical Delivery";
                } else {
                    txtDBadge.text = "TITAN AGRAS COAXIAL • SIZE: 1380mm\n*Heavy-Lift Coaxial 8-Motor Agrosystem";
                }
            });

            fStack.addControl(card);
            modelCardBtns.push(card);
        });

        // Badge técnico inferior del drawer
        const dBadge = new GUI.Rectangle("dBadge");
        dBadge.width = "225px";
        dBadge.height = "42px";
        dBadge.cornerRadius = 6;
        dBadge.thickness = 1;
        dBadge.color = "rgba(0, 229, 255, 0.3)";
        dBadge.background = "rgba(10, 20, 38, 0.85)";
        dBadge.top = "10px";
        const txtDBadge = new GUI.TextBlock();
        txtDBadge.text = "DRL RACER 4 • SIZE: 220mm\n*Advanced Unsteady Drag Physics";
        txtDBadge.color = "#38bdf8";
        txtDBadge.fontSize = 9.5;
        txtDBadge.fontStyle = "bold";
        dBadge.addControl(txtDBadge);
        fStack.addControl(dBadge);

        // ================= APARTADO DE COMPONENTES DEL DRON (ESTILO LIFTOFF) =================
        partsDrawer = new GUI.Rectangle("partsDrawer");
        partsDrawer.width = "890px";
        partsDrawer.height = "104px";
        partsDrawer.cornerRadius = 8;
        partsDrawer.thickness = 1.5;
        partsDrawer.color = "#00e5ff";
        partsDrawer.background = "rgba(6, 12, 28, 0.95)";
        partsDrawer.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
        partsDrawer.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_BOTTOM;
        partsDrawer.top = "-72px";
        partsDrawer.isPointerBlocker = true;
        ui.addControl(partsDrawer);

        const drawerStack = new GUI.StackPanel();
        drawerStack.width = "100%";
        drawerStack.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        partsDrawer.addControl(drawerStack);

        const drawerHeader = new GUI.Rectangle("drawerHeader");
        drawerHeader.height = "26px";
        drawerHeader.width = "100%";
        drawerHeader.thickness = 0;
        drawerHeader.background = "rgba(10, 25, 48, 0.9)";
        drawerStack.addControl(drawerHeader);

        const txtDrawerTitle = new GUI.TextBlock();
        txtDrawerTitle.text = "📦 CATÁLOGO DE PIEZAS DEL DRON (LIFTOFF) • ARRASTRA EN LA MESA O TOCA PARA MONTAR";
        txtDrawerTitle.color = "#38bdf8";
        txtDrawerTitle.fontSize = 10;
        txtDrawerTitle.fontStyle = "bold";
        txtDrawerTitle.left = "14px";
        txtDrawerTitle.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        drawerHeader.addControl(txtDrawerTitle);

        const txtDrawerProgress = new GUI.TextBlock();
        txtDrawerProgress.text = "ENSAMBLAJE: 8/8 (100%)";
        txtDrawerProgress.color = "#34d399";
        txtDrawerProgress.fontSize = 10;
        txtDrawerProgress.fontStyle = "bold";
        txtDrawerProgress.left = "-14px";
        txtDrawerProgress.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        drawerHeader.addControl(txtDrawerProgress);

        const partsCardsRow = new GUI.StackPanel("partsCardsRow");
        partsCardsRow.isVertical = false;
        partsCardsRow.height = "76px";
        partsCardsRow.width = "100%";
        partsCardsRow.top = "2px";
        drawerStack.addControl(partsCardsRow);

        let partCardElements: { card: GUI.Rectangle; badgeText: GUI.TextBlock; badgeRect: GUI.Rectangle; part: any }[] = [];

        buildPartsDrawerCards = function() {
            partsCardsRow.clearControls();
            partCardElements = [];

            PARTS.forEach((p) => {
                const card = new GUI.Rectangle("pCard_" + p.id);
                card.width = "104px";
                card.height = "68px";
                card.cornerRadius = 6;
                card.thickness = p.isAssembled ? 1 : 1.5;
                card.color = p.isAssembled ? "rgba(52, 211, 153, 0.4)" : "#00e5ff";
                card.background = p.isAssembled ? "rgba(6, 78, 59, 0.3)" : "rgba(15, 23, 42, 0.85)";
                card.left = "3px";
                card.isPointerBlocker = true;
                card.hoverCursor = "pointer";

                const cStack = new GUI.StackPanel();
                cStack.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
                card.addControl(cStack);

                const cTitle = new GUI.TextBlock();
                cTitle.text = p.shortTag;
                cTitle.color = "#ffffff";
                cTitle.fontSize = 8.8;
                cTitle.fontStyle = "bold";
                cTitle.height = "16px";
                cStack.addControl(cTitle);

                const cSub = new GUI.TextBlock();
                cSub.text = p.category ? p.category.split(" ")[0] : "COMPONENTE";
                cSub.color = "#94a3b8";
                cSub.fontSize = 7.5;
                cSub.height = "14px";
                cStack.addControl(cSub);

                const badgeRect = new GUI.Rectangle();
                badgeRect.width = "92px";
                badgeRect.height = "18px";
                badgeRect.cornerRadius = 4;
                badgeRect.thickness = 0;
                badgeRect.background = p.isAssembled ? "#059669" : "#0284c7";

                const badgeText = new GUI.TextBlock();
                badgeText.text = p.isAssembled ? "✓ MONTADA" : "🖐️ EN MESA";
                badgeText.color = "#ffffff";
                badgeText.fontSize = 8.5;
                badgeText.fontStyle = "bold";
                badgeRect.addControl(badgeText);
                cStack.addControl(badgeRect);

                card.onPointerClickObservable.add(() => {
                    if (p.isAssembled) {
                        disassemblePart(p);
                    } else {
                        snapPartToAssembled(p);
                    }
                    showWorkbenchDossier(p);
                });

                partsCardsRow.addControl(card);
                partCardElements.push({ card, badgeText, badgeRect, part: p });
            });
            updatePartsDrawer();
        };
        buildPartsDrawerCards();

        updatePartsDrawer = function() {
            const assembledCount = PARTS.filter(p => p.isAssembled).length;
            txtDrawerProgress.text = `ENSAMBLAJE: ${assembledCount} / ${PARTS.length} (${Math.round((assembledCount / PARTS.length) * 100)}%)`;
            txtDrawerProgress.color = (assembledCount === PARTS.length) ? "#34d399" : "#fbbf24";

            partCardElements.forEach(item => {
                const isAss = item.part.isAssembled;
                item.badgeText.text = isAss ? "✓ MONTADA" : "🖐️ EN MESA";
                item.badgeRect.background = isAss ? "#059669" : "#0284c7";
                item.card.thickness = isAss ? 1 : 1.5;
                item.card.color = isAss ? "rgba(52, 211, 153, 0.4)" : "#00e5ff";
                item.card.background = isAss ? "rgba(6, 78, 59, 0.3)" : "rgba(15, 23, 42, 0.85)";
            });
        };

        // ================= FICHA TÉCNICA DEDICADA DE PIEZA EN BANCO (ESTILO LIFTOFF) =================
        workbenchDossier = new GUI.Rectangle("workbenchDossier");
        workbenchDossier.width = "300px";
        workbenchDossier.height = "380px";
        workbenchDossier.cornerRadius = 10;
        workbenchDossier.thickness = 1.5;
        workbenchDossier.color = "#00e5ff";
        workbenchDossier.background = "rgba(4, 10, 24, 0.96)";
        workbenchDossier.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        workbenchDossier.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_CENTER;
        workbenchDossier.left = "-20px";
        workbenchDossier.isPointerBlocker = true;
        workbenchDossier.isVisible = false;
        ui.addControl(workbenchDossier);

        const wStack = new GUI.StackPanel();
        wStack.width = "270px";
        wStack.top = "10px";
        wStack.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_TOP;
        workbenchDossier.addControl(wStack);

        const wHeaderRow = new GUI.Rectangle();
        wHeaderRow.height = "24px";
        wHeaderRow.thickness = 0;
        wStack.addControl(wHeaderRow);

        const txtWCat = new GUI.TextBlock();
        txtWCat.text = "FICHA TÉCNICA";
        txtWCat.color = "#38bdf8";
        txtWCat.fontSize = 10;
        txtWCat.fontStyle = "bold";
        txtWCat.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        wHeaderRow.addControl(txtWCat);

        const btnWClose = new GUI.Rectangle();
        btnWClose.width = "24px";
        btnWClose.height = "24px";
        btnWClose.cornerRadius = 4;
        btnWClose.background = "rgba(239, 68, 68, 0.2)";
        btnWClose.color = "#ef4444";
        btnWClose.thickness = 1;
        btnWClose.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
        btnWClose.hoverCursor = "pointer";
        const txtWClose = new GUI.TextBlock();
        txtWClose.text = "✕";
        txtWClose.color = "#ef4444";
        txtWClose.fontSize = 12;
        txtWClose.fontStyle = "bold";
        btnWClose.addControl(txtWClose);
        btnWClose.onPointerClickObservable.add(() => {
            workbenchDossier!.isVisible = false;
            hl.removeAllMeshes();
        });
        wHeaderRow.addControl(btnWClose);

        const txtWTitle = new GUI.TextBlock();
        txtWTitle.text = "COMPONENTE";
        txtWTitle.color = "#ffffff";
        txtWTitle.fontSize = 12.5;
        txtWTitle.fontStyle = "bold";
        txtWTitle.textWrapping = true;
        txtWTitle.height = "36px";
        txtWTitle.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        wStack.addControl(txtWTitle);

        const txtWMat = new GUI.TextBlock();
        txtWMat.text = "Material: ...";
        txtWMat.color = "#00e5ff";
        txtWMat.fontSize = 10;
        txtWMat.textWrapping = true;
        txtWMat.height = "28px";
        txtWMat.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        wStack.addControl(txtWMat);

        const txtWSpecs = new GUI.TextBlock();
        txtWSpecs.text = "...";
        txtWSpecs.color = "#cbd5e1";
        txtWSpecs.fontSize = 9.5;
        txtWSpecs.textWrapping = true;
        txtWSpecs.height = "90px";
        txtWSpecs.textHorizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_LEFT;
        wStack.addControl(txtWSpecs);

        const wAlertBox = new GUI.Rectangle();
        wAlertBox.height = "52px";
        wAlertBox.width = "270px";
        wAlertBox.cornerRadius = 6;
        wAlertBox.background = "rgba(180, 83, 9, 0.25)";
        wAlertBox.color = "#f59e0b";
        wAlertBox.thickness = 1;
        wStack.addControl(wAlertBox);

        const txtWAlert = new GUI.TextBlock();
        txtWAlert.text = "⚠️ Regla de Ingeniería: ...";
        txtWAlert.color = "#fde68a";
        txtWAlert.fontSize = 8.5;
        txtWAlert.textWrapping = true;
        txtWAlert.paddingLeft = "6px";
        txtWAlert.paddingRight = "6px";
        wAlertBox.addControl(txtWAlert);

        const wActionRow = new GUI.StackPanel();
        wActionRow.isVertical = false;
        wActionRow.height = "36px";
        wActionRow.top = "10px";
        wStack.addControl(wActionRow);

        let activeDossierPart: any = null;

        const btnWMount = new GUI.Rectangle();
        btnWMount.width = "130px";
        btnWMount.height = "30px";
        btnWMount.cornerRadius = 6;
        btnWMount.background = "#059669";
        btnWMount.color = "#34d399";
        btnWMount.thickness = 1;
        btnWMount.hoverCursor = "pointer";
        const txtWMount = new GUI.TextBlock();
        txtWMount.text = "🔧 Montar / Quitar";
        txtWMount.color = "#ffffff";
        txtWMount.fontSize = 10;
        txtWMount.fontStyle = "bold";
        btnWMount.addControl(txtWMount);
        btnWMount.onPointerClickObservable.add(() => {
            if (!activeDossierPart) return;
            if (activeDossierPart.isAssembled) {
                disassemblePart(activeDossierPart);
            } else {
                snapPartToAssembled(activeDossierPart);
            }
            updateWorkbenchDossier(activeDossierPart);
        });
        wActionRow.addControl(btnWMount);

        const btnWShowroom = new GUI.Rectangle();
        btnWShowroom.width = "130px";
        btnWShowroom.height = "30px";
        btnWShowroom.cornerRadius = 6;
        btnWShowroom.background = "#1d4ed8";
        btnWShowroom.color = "#60a5fa";
        btnWShowroom.thickness = 1;
        btnWShowroom.left = "8px";
        btnWShowroom.hoverCursor = "pointer";
        const txtWShowroom = new GUI.TextBlock();
        txtWShowroom.text = "🔍 Estudio 360°";
        txtWShowroom.color = "#ffffff";
        txtWShowroom.fontSize = 10;
        txtWShowroom.fontStyle = "bold";
        btnWShowroom.addControl(txtWShowroom);
        btnWShowroom.onPointerClickObservable.add(() => {
            if (activeDossierPart) openPartInspectionScreen(activeDossierPart);
        });
        wActionRow.addControl(btnWShowroom);

        function updateWorkbenchDossier(p: any) {
            activeDossierPart = p;
            txtWCat.text = `FICHA • ${p.category ? p.category.split(" ")[0] : "COMPONENTE"}`;
            txtWTitle.text = p.name;
            txtWMat.text = `🔬 ${p.material}`;

            let s = "";
            for (const [k, v] of Object.entries(p.specs || {})) {
                s += `• ${k.toUpperCase()}: ${v}\n`;
            }
            txtWSpecs.text = s || p.desc;
            txtWAlert.text = `⚠️ Ingeniería: ${p.errorReal || "Verificar calibración y tolerancias."}`;

            txtWMount.text = p.isAssembled ? "✖ Desmontar a Mesa" : "🔧 Montar en Dron";
            btnWMount.background = p.isAssembled ? "#991b1b" : "#059669";
            btnWMount.color = p.isAssembled ? "#f87171" : "#34d399";
        }

        showWorkbenchDossier = function(p: any) {
            if (!workbenchDossier) return;
            workbenchDossier.isVisible = true;
            updateWorkbenchDossier(p);
        };

        // Barra inferior de mandos (diseño moderno Liftoff sin botón paso a paso)
        bottomBar = new GUI.Rectangle("bottomBar");
        bottomBar.width = "1000px";
        bottomBar.height = "52px";
        bottomBar.cornerRadius = 8;
        bottomBar.thickness = 1;
        bottomBar.color = "rgba(0, 229, 255, 0.4)";
        bottomBar.background = "rgba(4, 10, 24, 0.94)";
        bottomBar.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
        bottomBar.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_BOTTOM;
        bottomBar.top = "-14px";
        ui.addControl(bottomBar);

        function makeBtn(txt: string, bg: string, leftPx: string, w = "120px") {
            const btn = new GUI.Rectangle();
            btn.width = w;
            btn.height = "34px";
            btn.cornerRadius = 6;
            btn.thickness = 1;
            btn.color = "rgba(255,255,255,0.25)";
            btn.background = bg;
            btn.left = leftPx;
            btn.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_CENTER;
            btn.isPointerBlocker = true;
            btn.hoverCursor = "pointer";

            const t = new GUI.TextBlock();
            t.text = txt;
            t.color = "white";
            t.fontSize = 10;
            t.fontStyle = "bold";
            t.isHitTestVisible = false;
            btn.addControl(t);
            if (bottomBar) bottomBar.addControl(btn);
            return { rect: btn, text: t };
        }

        const btnToggleCatalog = makeBtn("📦 Catálogo Piezas", "#0284c7", "-400px", "130px");
        // El botón 'Armar 100%' fue eliminado según la instrucción del usuario.
        const btnFlight = makeBtn("🚀 Probar Vuelo", "#15803d", "-262px", "120px");
        const btnDiag = makeBtn("🧪 Diagnóstico", "#b45309", "-134px", "116px");
        const btnIsolate = makeBtn("🔍 Ficha Técnica", "#1d4ed8", "-8px", "118px");
        const btnCanopy = makeBtn("🟧 Carcasa Fase A", "#ea580c", "122px", "124px");
        const btnReset = makeBtn("↩ Desarmar Mesa", "#991b1b", "256px", "126px");
        const btnShuffle = makeBtn("🎲 Mezclar Mesa", "#7c3aed", "388px", "118px");

        btnCanopy.rect.onPointerClickObservable.add(() => {
            isRescueCanopyEquipped = !isRescueCanopyEquipped;
            rescueCanopyRoot.setEnabled(isRescueCanopyEquipped);
            physicsEngine.setRescueCanopy(isRescueCanopyEquipped);
            btnCanopy.text.text = isRescueCanopyEquipped ? "✅ Carcasa Naranja" : "🟧 Carcasa Fase A";
            if (steamCtrl) {
                steamCtrl.steam.state.rescueCanopyEquipped = isRescueCanopyEquipped;
                if (isRescueCanopyEquipped) {
                    steamCtrl.steam.completePhase("A", 100);
                    steamCtrl.updatePhasePills();
                    showToastMessage("success", "🟧 Carcasa de Rescate PBR (#FF3D00) equipada • Arrastre Cx reducido a 0.12 (Fase A completada).");
                } else {
                    steamCtrl.steam.saveState();
                    showToastMessage("info", "Carcasa de Rescate desmontada (Cx = 0.42).");
                }
            }
        });

        btnToggleCatalog.rect.onPointerClickObservable.add(() => {
            if (partsDrawer) {
                partsDrawer.isVisible = !partsDrawer.isVisible;
                if (partsDrawer.isVisible) updatePartsDrawer();
            }
        });

        btnDiag.rect.onPointerClickObservable.add(runFlightDiagnostic);
        btnFlight.rect.onPointerClickObservable.add(startLiveFlight);

        btnIsolate.rect.onPointerClickObservable.add(() => {
            const target = PARTS.find(p => !p.isAssembled) || PARTS[0];
            showWorkbenchDossier(target);
        });

        btnReset.rect.onPointerClickObservable.add(resetWorkbench);
        btnShuffle.rect.onPointerClickObservable.add(shuffleBenchParts);

        function updateHUD() {
            const assembledCount = PARTS.filter(p => p.isAssembled).length;
            const isFullyAssembled = assembledCount === PARTS.length;

            if (aeroSystemRoot) {
                aeroSystemRoot.setEnabled((isFullyAssembled || isFlightMode) && isAeroVisible);
            }
            thrustVectorMeshes.forEach(tv => {
                tv.label.isVisible = (isFullyAssembled || isFlightMode) && isAeroVisible;
            });
        }

        if (typeof window !== "undefined") {
            window.addEventListener("blur", () => {
                keyState = {};
                btnClimbPressed = false;
                btnDescendPressed = false;
            });
        }

        // ================= CONTROLES DE TECLADO Y FÍSICA DE VUELO =================
        scene.onKeyboardObservable.add((kbInfo) => {
            const key = kbInfo.event.key.toLowerCase();
            const code = kbInfo.event.code ? kbInfo.event.code.toLowerCase() : "";

            if (kbInfo.type === BABYLON.KeyboardEventTypes.KEYDOWN) {
                keyState[key] = true;
                if (code) keyState[code] = true;

                if (key === "escape" || key === "esc" || key === "backspace") {
                    if (isIsolatedInspection) {
                        closePartShowroom();
                    } else if (isFlightMode) {
                        landDrone();
                    }
                }
                if (isFlightMode && key === "l") {
                    isLidarActive = !isLidarActive;
                    outdoorEnv.setLidarEnabled(isLidarActive);
                    btnToggleLidar.txt.text = isLidarActive ? "📡 LiDAR: ON" : "📡 LiDAR: OFF";
                    btnToggleLidar.rect.background = isLidarActive ? "#0369a1" : "#334155";
                }
                if (isFlightMode && key === "t") {
                    isThermalActive = !isThermalActive;
                    outdoorEnv.setThermalMode(isThermalActive);
                    btnThermal.txt.text = isThermalActive ? "🌡️ Térmica: ON" : "🌡️ Térmica: OFF";
                    btnThermal.rect.background = isThermalActive ? "#7e22ce" : "#334155";
                }
            } else if (kbInfo.type === BABYLON.KeyboardEventTypes.KEYUP) {
                keyState[key] = false;
                if (code) keyState[code] = false;
            }
        });

        // Bucle de renderizado continuo (Física de Vuelo, Giro de Hélices y Luces Estroboscópicas FAA)
        scene.onBeforeRenderObservable.add(() => {
            const now = performance.now();
            const dt = Math.min(scene.getEngine().getDeltaTime() / 1000, 0.045);

            // 1. Destello estroboscópico doble FAA (cada 1200ms)
            const cycle = (now % 1200) / 1200;
            const isFlash = (cycle > 0.0 && cycle < 0.04) || (cycle > 0.12 && cycle < 0.16);
            if (ledStrobeWhiteMat) {
                const intens = isFlash ? 3.0 : 0.08;
                ledStrobeWhiteMat.emissiveColor.set(intens, intens, intens);
            }

            // Pulso suave continuo de navegación verde (estribor) y rojo (babor)
            const pulse = 0.8 + 0.2 * Math.sin(now * 0.006);
            if (ledGreenMat) ledGreenMat.emissiveColor.set(0, pulse * 1.2, 0.25 * pulse);
            if (ledRedMat) ledRedMat.emissiveColor.set(pulse * 1.2, 0.05 * pulse, 0.1 * pulse);

            // Giro dinámico de los vórtices de flujo helicoidales
            if (isAeroVisible && downwashVortices.length > 0) {
                downwashVortices.forEach(vl => {
                    vl.rotation.y += (isFlightMode ? 0.08 : 0.02);
                });
            }

            // 2. Simulación de Vuelo Activa
            if (isFlightMode) {
                const elapsedFlightSec = Math.floor((now - flightStartTime) / 1000);

                // Spool-up / Spool-down de hélices (normalizado a deltaTime)
                const targetSpin = isLanding ? 0.0 : 0.48;
                propSpinSpeed = BABYLON.Scalar.Lerp(propSpinSpeed, targetSpin, Math.min(dt * 4.5, 0.35));
                const spinStep = propSpinSpeed * BABYLON.Scalar.Clamp(dt * 60, 0.25, 2.2);

                propNodes.forEach((pn, idx) => {
                    const dir = (idx % 2 === 0) ? 1 : -1;
                    pn.rotation.y += spinStep * dir;
                });

                const isRacer = (activePrototypeId === "drl_racer");
                const isMatrice = (activePrototypeId === "dji_matrice");
                const isVtol = (activePrototypeId === "zipline_vtol");
                const restY = isRacer ? 0.045 : (isMatrice ? 0.235 : (isVtol ? 0.065 : 0.310));

                if (isLanding) {
                    physicsEngine.setFlightMode("RTL");
                    physicsEngine.isSpraying = false;
                    physicsEngine.update(dt, outdoorEnv.getTerrainHeight, outdoorEnv.fireHotspots, outdoorEnv.colliders);
                    BABYLON.Vector3.LerpToRef(camera.target, droneRoot.position, Math.min(dt * 6.0, 0.45), camera.target);
                    outdoorEnv.updateFrame(now, dt, droneRoot.position, false, false);

                    const distHome = Math.hypot(droneRoot.position.x, droneRoot.position.z - 0.02);
                    if (distHome < 1.6 && Math.abs(droneRoot.position.y - restY) < 0.35) {
                        exitFlightToWorkshop();
                    }
                    return;
                }

                // Lectura de controles manuales (WASD, Espacio/R subir, C/X/Shift bajar, QE giro, F retardante)
                let throttleInput = 0;
                if (keyState[" "] || keyState["space"] || keyState["r"] || btnClimbPressed) throttleInput += 1;
                if (keyState["c"] || keyState["x"] || keyState["shift"] || keyState["shiftleft"] || keyState["shiftright"] || keyState["control"] || btnDescendPressed) throttleInput -= 1;

                let pitchInput = 0;
                if (keyState["w"] || keyState["arrowup"]) pitchInput += 1;
                if (keyState["s"] || keyState["arrowdown"]) pitchInput -= 1;

                let rollInput = 0;
                if (keyState["d"] || keyState["arrowright"]) rollInput += 1;
                if (keyState["a"] || keyState["arrowleft"]) rollInput -= 1;

                let yawInput = 0;
                if (keyState["e"]) yawInput += 1;
                if (keyState["q"]) yawInput -= 1;

                const hasManualInput = (throttleInput !== 0 || pitchInput !== 0 || rollInput !== 0 || yawInput !== 0);
                if (hasManualInput && (isAutoMission || physicsEngine.flightMode === "RTL")) {
                    isAutoMission = false;
                    physicsEngine.setFlightMode("MANUAL");
                    btnToggleMission.txt.text = "🗺️ Ruta Auto: OFF";
                    btnToggleMission.rect.background = "#334155";
                }

                physicsEngine.inputThrottle = throttleInput;
                physicsEngine.inputPitch = pitchInput;
                physicsEngine.inputRoll = rollInput;
                physicsEngine.inputYaw = yawInput;

                const wantSpray = Boolean((keyState["f"] || isSprayToggleActive) && physicsEngine.retardantLevel > 0.01);
                physicsEngine.isSpraying = wantSpray;

                let activeWpLabel = physicsEngine.flightMode;
                if (isAutoMission && outdoorEnv.waypoints.length > 0) {
                    const wp = outdoorEnv.waypoints[missionWpIdx];
                    activeWpLabel = wp.label;
                    physicsEngine.setFlightMode("WAYPOINT");
                    physicsEngine.targetPosition.copyFrom(wp.pos);
                    physicsEngine.targetAltitude = wp.pos.y;
                    const distToWp = BABYLON.Vector3.Distance(physicsEngine.position, wp.pos);
                    if (distToWp < 2.2) {
                        missionWpIdx = (missionWpIdx + 1) % outdoorEnv.waypoints.length;
                    }
                    // Activar descarga automática de retardante al pasar sobre focos de incendio en Ruta Auto
                    for (const hs of outdoorEnv.fireHotspots) {
                        if (!hs.extinguished && Math.hypot(physicsEngine.position.x - hs.position.x, physicsEngine.position.z - hs.position.z) < 9.5) {
                            physicsEngine.isSpraying = physicsEngine.retardantLevel > 0.01;
                            break;
                        }
                    }
                }

                // Actualizar motor físico 6-DOF Newton-Euler + Batería Thevenin + Colisiones árboles/terreno
                physicsEngine.update(dt, outdoorEnv.getTerrainHeight, outdoorEnv.fireHotspots, outdoorEnv.colliders);

                // Actualizar entorno exterior, propagación/extinción de incendios y haz LiDAR
                const fireRes = outdoorEnv.updateFrame(now, dt, droneRoot.position, isLidarActive, physicsEngine.isSpraying);
                extinguishedFiresCount = fireRes.extinguishedCount;
                if (fireRes.newlyExtinguished > 0) {
                    flightScore += 600 * fireRes.newlyExtinguished;
                    showToastMessage("success", `💦 ¡Foco de incendio extinguido! (${extinguishedFiresCount}/${outdoorEnv.fireHotspots.length})`);
                }

                // Detectar cruce de aros de inspección en el circuito aéreo
                outdoorEnv.waypoints.forEach((wp, wi) => {
                    if (!visitedCheckpoints.has(wi)) {
                        const distToWp = BABYLON.Vector3.Distance(droneRoot.position, wp.pos);
                        if (distToWp < 2.8) {
                            visitedCheckpoints.add(wi);
                            if (outdoorEnv.checkpointMats[wi]) {
                                outdoorEnv.checkpointMats[wi].emissiveColor.set(0.1, 1.0, 0.4);
                            }
                            showToastMessage("success", `✓ Punto superado (${visitedCheckpoints.size}/${outdoorEnv.waypoints.length}): ${wp.label}`);
                        }
                    }
                });

                // Seguimiento cinematográfico de cámara (manteniendo radius cerrado sin estirar)
                if (flightCamMode === "fpv") {
                    const lookAhead = new BABYLON.Vector3(
                        droneRoot.position.x + Math.sin(physicsEngine.yaw) * 1.4,
                        droneRoot.position.y - 0.12,
                        droneRoot.position.z + Math.cos(physicsEngine.yaw) * 1.4
                    );
                    BABYLON.Vector3.LerpToRef(camera.target, lookAhead, Math.min(dt * 10.0, 0.65), camera.target);
                    const targetAlpha = -physicsEngine.yaw - Math.PI / 2;
                    let aDiff = targetAlpha - camera.alpha;
                    while (aDiff > Math.PI) aDiff -= Math.PI * 2;
                    while (aDiff < -Math.PI) aDiff += Math.PI * 2;
                    camera.alpha += aDiff * Math.min(dt * 5.0, 0.40);
                } else {
                    camera.target.copyFrom(droneRoot.position);
                    if (flightCamMode === "chase" && !isFlightCamDragging) {
                        const targetAlpha = -physicsEngine.yaw - Math.PI / 2;
                        let aDiff = targetAlpha - camera.alpha;
                        while (aDiff > Math.PI) aDiff -= Math.PI * 2;
                        while (aDiff < -Math.PI) aDiff += Math.PI * 2;
                        camera.alpha += aDiff * Math.min(dt * 3.0, 0.25);
                    }
                }

                // Telemetría 6-DOF real usando effectiveB y modelo Thevenin
                const tel = physicsEngine.getTelemetry();
                const terrainBelow = outdoorEnv.getTerrainHeight(droneRoot.position.x, droneRoot.position.z);
                const agl = Math.max(0, droneRoot.position.y - terrainBelow - restY);
                const distFromHome = Math.hypot(droneRoot.position.x, droneRoot.position.z);
                const avgRpm = tel.rotorRpm.length > 0 ? Math.round(tel.rotorRpm.reduce((a, b) => a + b, 0) / tel.rotorRpm.length) : 0;

                if (steamCtrl) {
                    steamCtrl.pushTelemetrySample({ ...tel, altitude: agl });
                    if (tel.soc < 20) {
                        steamCtrl.showDebouncedAlert("low_bat", "warn", `🔋 Batería LiPo Thevenin baja (${tel.soc.toFixed(0)}%) — Regresa a base (RTL)`);
                    }
                    if (tel.ambientTemp > 75) {
                        steamCtrl.showDebouncedAlert("high_temp", "warn", `🔥 Alerta térmica (${tel.ambientTemp.toFixed(0)}°C) — Rarefacción reduce b_eff`);
                    }
                }

                txtFlightAgl.text = `AGL: ${agl.toFixed(1)} m | VEL: ${tel.speedKmh.toFixed(1)} km/h | HOME: ${distFromHome.toFixed(1)} m | ASL: ${tel.asl.toFixed(1)} m`;
                txtFlightThrust.text = `EMPUJE (b_eff): ${tel.totalThrust.toFixed(1)} N (${avgRpm} RPM) | TÉRMICA: ${tel.thermalUpdraft.toFixed(1)} m/s`;
                txtFlightBattery.text = `THEVENIN: ${tel.voltage.toFixed(1)}V (${tel.soc.toFixed(0)}%) • ${tel.current.toFixed(1)}A • T: ${tel.batteryTemp.toFixed(0)}°C | ${isAutoMission ? activeWpLabel : tel.flightMode}`;
                txtFlightAttitude.text = `SALUD: ${tel.health}% | RETARDANTE: ${tel.retardant.toFixed(0)}% | INCENDIOS: ${extinguishedFiresCount}/${outdoorEnv.fireHotspots.length} | T_amb: ${tel.ambientTemp.toFixed(0)}°C`;

                // Escalar dinámicamente los vectores de empuje según el acelerador
                thrustVectorMeshes.forEach((tv) => {
                    const scaleY = 1.0 + (throttleInput * 0.35);
                    tv.shaft.scaling.y = scaleY;
                    tv.shaft.position.y = (tv.baseHeight * scaleY) / 2;
                    tv.tip.position.y = (tv.baseHeight * scaleY) + 0.015;
                });
            }
        });

        // ================= SISTEMA DE ARRASTRE Y ENSAMBLAJE 3D (DRAG & DROP EN MESA) =================
        let candidatePart: any = null;
        let isDragging = false;
        let dragPointerStart = { x: scene.pointerX, y: scene.pointerY };
        let dragOffset = new BABYLON.Vector3(0, 0, 0);
        const dragPlane = BABYLON.Plane.FromPositionAndNormal(new BABYLON.Vector3(0, 0.025, 0), BABYLON.Vector3.Up());

        scene.onPointerDown = function (evt, pick) {
            if (isFlightMode) {
                isFlightCamDragging = true;
                return;
            }
            if (isIsolatedInspection) return;
            if (evt.button === 0 && pick.hit && pick.pickedMesh) {
                const m = pick.pickedMesh;
                // Buscar entre TODAS las 32 piezas de la mesa de herramientas
                for (let i = 0; i < ALL_WORKSHOP_PARTS.length; i++) {
                    const part = ALL_WORKSHOP_PARTS[i];
                    if (part.group === m || part.group.getChildren().includes(m) || m.isDescendantOf(part.group)) {
                        candidatePart = part;
                        dragPointerStart = { x: scene.pointerX, y: scene.pointerY };
                        break;
                    }
                }
            }
        };

        scene.onPointerMove = function (evt, pick) {
            if (isIsolatedInspection || isFlightMode) return;

            // Iniciar arrastre si el ratón se movió > 10px
            if (candidatePart && !isDragging) {
                const moveDist = Math.hypot(scene.pointerX - dragPointerStart.x, scene.pointerY - dragPointerStart.y);
                if (moveDist > 10) {
                    isDragging = true;
                    camera.detachControl();

                    const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, BABYLON.Matrix.Identity(), camera);
                    const dist = ray.intersectsPlane(dragPlane);
                    if (dist !== null) {
                        const hit = ray.origin.add(ray.direction.scale(dist));
                        dragOffset = candidatePart.group.position.subtract(hit);
                    } else {
                        dragOffset = BABYLON.Vector3.Zero();
                    }
                }
            }

            if (isDragging && candidatePart) {
                const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, BABYLON.Matrix.Identity(), camera);
                const dist = ray.intersectsPlane(dragPlane);
                if (dist !== null) {
                    const hit = ray.origin.add(ray.direction.scale(dist));
                    const targetPos = hit.add(dragOffset);

                    // Delimitar dentro del taller completo (Mesa Central + Mesa de Herramientas lateral)
                    targetPos.x = BABYLON.Scalar.Clamp(targetPos.x, -2.40, 0.75);
                    targetPos.z = BABYLON.Scalar.Clamp(targetPos.z, -0.80, 0.80);
                    targetPos.y = 0.058; // altura suspendida durante el transporte

                    candidatePart.group.position.copyFrom(targetPos);

                    snapRing.isVisible = true;
                    snapDisc.isVisible = true;

                    const distToSnap = Math.hypot(targetPos.x, targetPos.z - 0.02);
                    if (distToSnap < 0.28) {
                        if (candidatePart.droneId === activePrototypeId) {
                            // Compatible: anillo y disco verde brillante
                            snapRingMat.emissiveColor.set(0.1, 1.0, 0.4);
                            snapDiscMat.emissiveColor.set(0.1, 1.0, 0.4);
                            snapDiscMat.alpha = 0.60;
                            hl.removeAllMeshes();
                            candidatePart.group.getChildMeshes().forEach((cm: any) => hl.addMesh(cm, BABYLON.Color3.FromHexString("#10b981")));
                        } else {
                            // Incompatible: anillo y disco rojo de alerta
                            snapRingMat.emissiveColor.set(1.0, 0.15, 0.15);
                            snapDiscMat.emissiveColor.set(1.0, 0.15, 0.15);
                            snapDiscMat.alpha = 0.60;
                            hl.removeAllMeshes();
                            candidatePart.group.getChildMeshes().forEach((cm: any) => hl.addMesh(cm, BABYLON.Color3.FromHexString("#ef4444")));
                        }
                    } else {
                        snapRingMat.emissiveColor.set(0.0, 0.85, 1.0);
                        snapDiscMat.emissiveColor.set(0.0, 0.6, 1.0);
                        snapDiscMat.alpha = 0.25;
                        hl.removeAllMeshes();
                        candidatePart.group.getChildMeshes().forEach((cm: any) => hl.addMesh(cm, BABYLON.Color3.FromHexString("#00e5ff")));
                    }
                }
                return;
            }

            // Resaltado Hover sobre cualquier pieza
            if (pick.hit && pick.pickedMesh) {
                const m = pick.pickedMesh;
                let found = false;
                for (let i = 0; i < ALL_WORKSHOP_PARTS.length; i++) {
                    const part = ALL_WORKSHOP_PARTS[i];
                    if (part.group === m || part.group.getChildren().includes(m) || m.isDescendantOf(part.group)) {
                        hl.removeAllMeshes();
                        const col = (part.droneId === activePrototypeId) ? "#00e5ff" : "#f59e0b";
                        part.group.getChildMeshes().forEach((cm: any) => hl.addMesh(cm, BABYLON.Color3.FromHexString(col)));
                        found = true;
                        break;
                    }
                }
                if (!found && hl) hl.removeAllMeshes();
            } else if (hl) {
                hl.removeAllMeshes();
            }
        };

        scene.onPointerUp = function (evt, pick) {
            const canvas = scene.getEngine().getRenderingCanvas();
            if (canvas) camera.attachControl(canvas, true);

            if (isFlightMode) {
                isFlightCamDragging = false;
                candidatePart = null;
                isDragging = false;
                return;
            }
            if (isIsolatedInspection) {
                candidatePart = null;
                isDragging = false;
                return;
            }

            if (candidatePart) {
                snapRing.isVisible = false;
                snapDisc.isVisible = false;

                if (isDragging) {
                    const distToSnap = Math.hypot(candidatePart.group.position.x, candidatePart.group.position.z - 0.02);
                    if (distToSnap < 0.28) {
                        // Soltado sobre el área de ensamble central
                        if (candidatePart.droneId === activePrototypeId) {
                            // COMPATIBLE: Encaja en el chasis
                            snapPartToAssembled(candidatePart);
                            showWorkbenchDossier(candidatePart);
                            showToastMessage("success", `✓ ¡Pieza montada! ${candidatePart.shortTag} acoplada con éxito.`);
                        } else {
                            // INCOMPATIBLE: Falla con el mensaje explícito solicitado
                            showIncompatibilityError(candidatePart);
                            returnPartToBench(candidatePart);
                        }
                    } else {
                        // Soltado fuera de la zona de ensamble
                        if (candidatePart.isAssembled) {
                            // Estaba montada y el usuario la arrastró hacia afuera: Desarmar
                            candidatePart.isAssembled = false;
                            returnPartToBench(candidatePart);
                            updateLabelsVisibility();
                            updateHUD();
                            updatePartsDrawer();
                            showWorkbenchDossier(candidatePart);
                            showToastMessage("info", `↩ ${candidatePart.shortTag} desmontada y devuelta a la mesa.`);
                        } else {
                            // Soltada en la mesa de herramientas
                            candidatePart.group.position.y = candidatePart.benchPos.y;
                            showWorkbenchDossier(candidatePart);
                        }
                    }
                } else {
                    // Clic sin arrastrar: abre la ficha técnica del componente
                    const clickDist = Math.hypot(scene.pointerX - dragPointerStart.x, scene.pointerY - dragPointerStart.y);
                    if (clickDist < 8) {
                        showWorkbenchDossier(candidatePart);
                    }
                }

                candidatePart = null;
                isDragging = false;
                hl.removeAllMeshes();
            }
        };

        // Iniciar con prototipo DRL Racer4 100% armado en el centro
        buildDroneComponents(activePrototypeId);
    }
}
