import * as BABYLON from "@babylonjs/core";
import type { ObstacleCollider, FireHotspotState } from "./physics";

export interface WaypointNode {
    pos: BABYLON.Vector3;
    label: string;
}

export interface OutdoorFlightSystem {
    root: BABYLON.TransformNode;
    sunLight: BABYLON.DirectionalLight;
    skyLight: BABYLON.HemisphericLight;
    windsockPivot: BABYLON.TransformNode;
    lidarCone: BABYLON.Mesh;
    lidarGroundRing: BABYLON.Mesh;
    routeRoot: BABYLON.TransformNode;
    waypoints: WaypointNode[];
    checkpointRings: BABYLON.Mesh[];
    checkpointMats: BABYLON.StandardMaterial[];
    colliders: ObstacleCollider[];
    fireHotspots: FireHotspotState[];
    getTerrainHeight: (x: number, z: number) => number;
    setActive: (active: boolean) => void;
    setLidarEnabled: (enabled: boolean) => void;
    setRouteVisible: (visible: boolean) => void;
    setThermalMode: (enabled: boolean) => void;
    setSpraying: (spraying: boolean) => void;
    resetCheckpoints: () => void;
    resetFires: () => void;
    updateFrame: (
        nowMs: number,
        dt: number,
        dronePos: BABYLON.Vector3,
        lidarOn: boolean,
        spraying?: boolean
    ) => { newlyExtinguished: number; extinguishedCount: number };
}

/**
 * Deterministic pseudo-random helper so terrain, trees, and skyline generate consistently.
 */
function seededRand(seed: number): () => number {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
    };
}

/**
 * Standard GLSL-style smoothstep(edge0, edge1, x) clamped strictly to [0, 1].
 */
function smoothstep(edge0: number, edge1: number, x: number): number {
    if (edge1 === edge0) return x >= edge1 ? 1 : 0;
    const t = BABYLON.Scalar.Clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
}

/**
 * Computes continuous terrain elevation (meters) across the 280m x 280m flight proving ground.
 */
export function getOutdoorTerrainHeight(x: number, z: number): number {
    const distFromHome = Math.hypot(x, z);
    const padBlend = smoothstep(10.0, 28.0, distFromHome);

    const ridge1 = Math.sin(x * 0.030 + 0.4) * Math.cos(z * 0.026 - 0.3) * 6.5;
    const ridge2 = Math.sin(x * 0.065 - z * 0.050) * 2.8;
    const ridge3 = Math.cos(x * 0.12 + z * 0.10) * 0.85;

    const valleyDist = Math.abs(z - (24 + Math.sin(x * 0.024) * 5.0));
    const valleyDip = Math.exp(-(valleyDist * valleyDist) / 420) * 3.2;

    const lakeDist = Math.hypot(x - 36, z + 26);
    const lakeDip = (1 - smoothstep(8.0, 24.0, lakeDist)) * 3.6;

    const outerRise = Math.min(18.0, Math.max(0, (distFromHome - 68) * 0.16));

    const rawHeight = 2.8 + ridge1 + ridge2 + ridge3 - valleyDip - lakeDip + outerRise;
    return Math.max(-2.2, rawHeight * padBlend - lakeDip * padBlend * 0.5);
}

function getRoadCenterX(z: number): number {
    return -5.5 + Math.sin(z * 0.042) * 7.0 + Math.cos(z * 0.020) * 2.8;
}

/**
 * Generates an offline soft-circle radial glow texture for fire, smoke, and retardant particles.
 */
function createOfflineParticleTexture(scene: BABYLON.Scene, name: string): BABYLON.DynamicTexture {
    const tex = new BABYLON.DynamicTexture(name, 128, scene, false);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.45, "rgba(255, 255, 255, 0.72)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    tex.hasAlpha = true;
    tex.update();
    return tex;
}

export function createOutdoorFlightEnvironment(
    scene: BABYLON.Scene,
    droneRoot: BABYLON.TransformNode
): OutdoorFlightSystem {
    const root = new BABYLON.TransformNode("outdoorFlightRoot", scene);
    root.setEnabled(false);

    // ================= 1. BRIGHT DAYLIGHT SUN & ATMOSPHERIC HEMISPHERE =================
    const sunLight = new BABYLON.DirectionalLight("outdoorSun", new BABYLON.Vector3(-0.48, -0.84, 0.36), scene);
    sunLight.position = new BABYLON.Vector3(60, 110, -50);
    sunLight.intensity = 2.45;
    sunLight.diffuse = new BABYLON.Color3(1.0, 0.98, 0.94);
    sunLight.specular = new BABYLON.Color3(0.85, 0.88, 0.90);
    sunLight.setEnabled(false);

    const skyLight = new BABYLON.HemisphericLight("outdoorSky", new BABYLON.Vector3(0, 1, 0), scene);
    skyLight.intensity = 1.25;
    skyLight.diffuse = new BABYLON.Color3(0.88, 0.93, 1.0);
    skyLight.groundColor = new BABYLON.Color3(0.28, 0.34, 0.24);
    skyLight.setEnabled(false);

    // ================= 2. DAYLIGHT MOUNTAIN SKY DOME =================
    const skyDome = BABYLON.MeshBuilder.CreateSphere(
        "outdoorSkyDome",
        { diameter: 540, segments: 24, sideOrientation: BABYLON.Mesh.BACKSIDE },
        scene
    );
    skyDome.parent = root;
    skyDome.alwaysSelectAsActiveMesh = true;
    skyDome.isPickable = false;

    const skyTex = new BABYLON.DynamicTexture("outdoorSkyTex", { width: 512, height: 512 }, scene, false);
    const sCtx = skyTex.getContext() as unknown as CanvasRenderingContext2D;
    const skyGrad = sCtx.createLinearGradient(0, 0, 0, 512);
    skyGrad.addColorStop(0.0, "#4f81bd");
    skyGrad.addColorStop(0.28, "#7da8d4");
    skyGrad.addColorStop(0.47, "#cad9e8");
    skyGrad.addColorStop(0.55, "#d8e3ed");
    skyGrad.addColorStop(1.0, "#9ab0a2");
    sCtx.fillStyle = skyGrad;
    sCtx.fillRect(0, 0, 512, 512);

    const cloudRand = seededRand(404);
    for (let c = 0; c < 55; c++) {
        const cx = cloudRand() * 512;
        const cy = 115 + cloudRand() * 125;
        const rw = 36 + cloudRand() * 95;
        const rh = 7 + cloudRand() * 16;
        sCtx.fillStyle = `rgba(250, 252, 255, ${(0.08 + cloudRand() * 0.14).toFixed(2)})`;
        sCtx.beginPath();
        sCtx.ellipse(cx, cy, rw, rh, 0, 0, Math.PI * 2);
        sCtx.fill();
    }
    skyTex.update();

    const skyMat = new BABYLON.StandardMaterial("outdoorSkyMat", scene);
    skyMat.emissiveTexture = skyTex;
    skyMat.disableLighting = true;
    skyMat.fogEnabled = false;
    skyDome.material = skyMat;

    // ================= 3. 280m x 280m CONTOURED TERRAIN & BIOME + THERMAL TEXTURES =================
    const terrainSize = 280;
    const terrainSubdiv = 128;
    const terrainMesh = BABYLON.MeshBuilder.CreateGround(
        "outdoorTerrain",
        { width: terrainSize, height: terrainSize, subdivisions: terrainSubdiv, updatable: true },
        scene
    );
    terrainMesh.parent = root;
    terrainMesh.receiveShadows = true;
    terrainMesh.alwaysSelectAsActiveMesh = true;

    const positions = terrainMesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
    const indices = terrainMesh.getIndices();
    const normals = terrainMesh.getVerticesData(BABYLON.VertexBuffer.NormalKind);
    if (positions && indices && normals) {
        for (let i = 0; i < positions.length; i += 3) {
            const vx = positions[i];
            const vz = positions[i + 2];
            positions[i + 1] = getOutdoorTerrainHeight(vx, vz);
        }
        BABYLON.VertexData.ComputeNormals(positions, indices, normals);
        terrainMesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, positions);
        terrainMesh.updateVerticesData(BABYLON.VertexBuffer.NormalKind, normals);
    }

    // Fire hotspot world coordinates (visible clearings along forest valley)
    const fireSpecs = [
        { id: 1, x: -28, z: 34, radius: 9.0 },
        { id: 2, x: 26, z: 36, radius: 9.5 },
        { id: 3, x: -42, z: -16, radius: 8.5 }
    ];

    const fireHotspots: FireHotspotState[] = fireSpecs.map(fs => ({
        id: fs.id,
        position: new BABYLON.Vector3(fs.x, getOutdoorTerrainHeight(fs.x, fs.z), fs.z),
        radius: fs.radius,
        intensity: 1.0,
        extinguished: false
    }));

    const texRes = 1024;
    const terrainTex = new BABYLON.DynamicTexture("outdoorTerrainTex", texRes, scene, false);
    const tCtx = terrainTex.getContext() as unknown as CanvasRenderingContext2D;
    const imgData = tCtx.createImageData(texRes, texRes);
    const data = imgData.data;

    // FLIR Ironbow Thermal Terrain Texture (Mapa térmico del terreno para evaluación Sobresaliente)
    const thermalTex = new BABYLON.DynamicTexture("outdoorThermalTex", 512, scene, false);
    const thCtx = thermalTex.getContext() as unknown as CanvasRenderingContext2D;
    const thImg = thCtx.createImageData(512, 512);
    const thData = thImg.data;

    for (let py = 0; py < texRes; py++) {
        const worldZ = (0.5 - py / (texRes - 1)) * terrainSize;
        for (let px = 0; px < texRes; px++) {
            const worldX = (px / (texRes - 1) - 0.5) * terrainSize;
            const h = getOutdoorTerrainHeight(worldX, worldZ);
            const hDx = getOutdoorTerrainHeight(worldX + 1.2, worldZ) - h;
            const hDz = getOutdoorTerrainHeight(worldX, worldZ + 1.2) - h;
            const slope = Math.hypot(hDx, hDz) / 1.2;

            const n1 = Math.sin(worldX * 0.42) * Math.cos(worldZ * 0.39);
            const n2 = Math.sin(worldX * 1.6 + worldZ * 1.3) * 0.5;
            const patch = 0.5 + 0.35 * n1 + 0.15 * n2;

            let r = 68 + patch * 42;
            let g = 118 + patch * 54;
            let b = 46 + patch * 22;

            const homeDist = Math.hypot(worldX, worldZ);
            if (homeDist < 13) {
                const clearBlend = 1 - smoothstep(5.5, 13.0, homeDist);
                r = BABYLON.Scalar.Lerp(r, 98 + patch * 26, clearBlend);
                g = BABYLON.Scalar.Lerp(g, 136 + patch * 28, clearBlend);
                b = BABYLON.Scalar.Lerp(b, 64 + patch * 16, clearBlend);
            }

            if (h < 0.25 && Math.hypot(worldX - 36, worldZ + 26) < 26) {
                const sandBlend = 1 - smoothstep(-0.3, 0.25, h);
                r = BABYLON.Scalar.Lerp(r, 148 + patch * 20, sandBlend);
                g = BABYLON.Scalar.Lerp(g, 140 + patch * 18, sandBlend);
                b = BABYLON.Scalar.Lerp(b, 112 + patch * 14, sandBlend);
            }

            if (slope > 0.32) {
                const rockBlend = BABYLON.Scalar.Clamp((slope - 0.32) * 2.3, 0, 1);
                r = BABYLON.Scalar.Lerp(r, 124 + patch * 26, rockBlend);
                g = BABYLON.Scalar.Lerp(g, 118 + patch * 22, rockBlend);
                b = BABYLON.Scalar.Lerp(b, 102 + patch * 18, rockBlend);
            }

            const roadX = getRoadCenterX(worldZ);
            const roadDist = Math.abs(worldX - roadX);
            if (roadDist < 2.4 && worldZ > -78 && worldZ < 85) {
                const roadEdge = 1 - smoothstep(1.3, 2.4, roadDist);
                const tireTrack = Math.exp(-Math.pow(Math.abs(roadDist - 0.65), 2) / 0.08) * 16;
                r = BABYLON.Scalar.Lerp(r, 152 - tireTrack + n2 * 14, roadEdge);
                g = BABYLON.Scalar.Lerp(g, 144 - tireTrack + n2 * 12, roadEdge);
                b = BABYLON.Scalar.Lerp(b, 128 - tireTrack + n2 * 10, roadEdge);
            }

            // Charred ember soil around wildfire hotspots
            for (const fs of fireSpecs) {
                const fd = Math.hypot(worldX - fs.x, worldZ - fs.z);
                if (fd < fs.radius * 1.1) {
                    const burn = 1 - smoothstep(fs.radius * 0.25, fs.radius * 1.1, fd);
                    r = BABYLON.Scalar.Lerp(r, 38 + patch * 20, burn);
                    g = BABYLON.Scalar.Lerp(g, 28 + patch * 12, burn);
                    b = BABYLON.Scalar.Lerp(b, 22 + patch * 10, burn);
                }
            }

            const idx = (py * texRes + px) * 4;
            data[idx] = Math.max(0, Math.min(255, Math.round(r)));
            data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
            data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
            data[idx + 3] = 255;

            // Populate 512x512 FLIR Ironbow thermal heatmap simultaneously
            if (px % 2 === 0 && py % 2 === 0) {
                let heat = 0.14 + patch * 0.08;
                if (roadDist < 2.2) heat = Math.max(heat, 0.30);
                if (homeDist < 4.5) heat = Math.max(heat, 0.34);
                for (const fs of fireSpecs) {
                    const fd = Math.hypot(worldX - fs.x, worldZ - fs.z);
                    if (fd < 26) {
                        heat = Math.max(heat, Math.exp(-(fd * fd) / (2 * fs.radius * fs.radius)) * 1.0);
                    }
                }
                // Ironbow palette: Indigo -> Violet -> Magenta -> Orange -> Yellow-White
                let tr = 18, tg = 10, tb = 62;
                if (heat < 0.35) {
                    const u = heat / 0.35;
                    tr = 18 + u * 95;
                    tg = 10 + u * 16;
                    tb = 62 + u * 75;
                } else if (heat < 0.7) {
                    const u = (heat - 0.35) / 0.35;
                    tr = 113 + u * 135;
                    tg = 26 + u * 78;
                    tb = 137 - u * 105;
                } else {
                    const u = (heat - 0.7) / 0.3;
                    tr = 248 + u * 7;
                    tg = 104 + u * 146;
                    tb = 32 + u * 190;
                }
                const tidx = ((py >> 1) * 512 + (px >> 1)) * 4;
                thData[tidx] = Math.min(255, Math.round(tr));
                thData[tidx + 1] = Math.min(255, Math.round(tg));
                thData[tidx + 2] = Math.min(255, Math.round(tb));
                thData[tidx + 3] = 255;
            }
        }
    }
    tCtx.putImageData(imgData, 0, 0);
    terrainTex.update();
    thCtx.putImageData(thImg, 0, 0);
    thermalTex.update();

    const terrainMat = new BABYLON.PBRMaterial("outdoorTerrainMat", scene);
    terrainMat.albedoTexture = terrainTex;
    terrainMat.metallic = 0.02;
    terrainMat.roughness = 0.88;
    terrainMesh.material = terrainMat;

    const thermalTerrainMat = new BABYLON.StandardMaterial("outdoorThermalTerrainMat", scene);
    thermalTerrainMat.emissiveTexture = thermalTex;
    thermalTerrainMat.disableLighting = true;

    const lakeDisc = BABYLON.MeshBuilder.CreateDisc("outdoorLake", { radius: 22, tessellation: 40 }, scene);
    lakeDisc.rotation.x = Math.PI / 2;
    lakeDisc.position.set(36, -0.35, -26);
    lakeDisc.parent = root;
    const lakeMat = new BABYLON.PBRMaterial("outdoorLakeMat", scene);
    lakeMat.albedoColor = new BABYLON.Color3(0.08, 0.28, 0.36);
    lakeMat.metallic = 0.35;
    lakeMat.roughness = 0.12;
    lakeMat.alpha = 0.88;
    lakeDisc.material = lakeMat;

    // ================= 4. HELIPAD & FIELD GROUND STATION =================
    const helipadGroup = new BABYLON.TransformNode("helipadGroup", scene);
    helipadGroup.parent = root;

    const padDisc = BABYLON.MeshBuilder.CreateCylinder("helipadConcrete", { diameter: 4.8, height: 0.05, tessellation: 32 }, scene);
    padDisc.position.set(0, 0.02, 0.02);
    padDisc.parent = helipadGroup;

    const padTex = new BABYLON.DynamicTexture("helipadTex", 512, scene, false);
    const pCtx = padTex.getContext() as unknown as CanvasRenderingContext2D;
    pCtx.fillStyle = "#626970";
    pCtx.fillRect(0, 0, 512, 512);
    const padRand = seededRand(99);
    for (let i = 0; i < 650; i++) {
        const shade = Math.round(78 + padRand() * 45);
        pCtx.fillStyle = `rgba(${shade}, ${shade + 2}, ${shade + 4}, 0.35)`;
        pCtx.fillRect(padRand() * 512, padRand() * 512, 4 + padRand() * 8, 4 + padRand() * 8);
    }
    pCtx.strokeStyle = "#facc15";
    pCtx.lineWidth = 18;
    pCtx.beginPath();
    pCtx.arc(256, 256, 200, 0, Math.PI * 2);
    pCtx.stroke();

    pCtx.fillStyle = "#f8fafc";
    pCtx.fillRect(172, 146, 32, 220);
    pCtx.fillRect(308, 146, 32, 220);
    pCtx.fillRect(172, 240, 168, 34);
    padTex.update();

    const padMat = new BABYLON.PBRMaterial("helipadMat", scene);
    padMat.albedoTexture = padTex;
    padMat.metallic = 0.05;
    padMat.roughness = 0.82;
    padDisc.material = padMat;
    padDisc.receiveShadows = true;

    const beaconMat = new BABYLON.StandardMaterial("helipadBeaconMat", scene);
    beaconMat.emissiveColor = new BABYLON.Color3(1.0, 0.65, 0.05);
    for (let b = 0; b < 8; b++) {
        const a = (b * Math.PI * 2) / 8;
        const marker = BABYLON.MeshBuilder.CreateCylinder("padMarker_" + b, { diameter: 0.15, height: 0.06, tessellation: 12 }, scene);
        marker.position.set(Math.cos(a) * 2.25, 0.045, 0.02 + Math.sin(a) * 2.25);
        marker.material = beaconMat;
        marker.parent = helipadGroup;
    }

    const poleMat = new BABYLON.PBRMaterial("poleMat", scene);
    poleMat.metallic = 0.75;
    poleMat.roughness = 0.35;
    poleMat.albedoColor = new BABYLON.Color3(0.75, 0.78, 0.82);

    const windsockPole = BABYLON.MeshBuilder.CreateCylinder("windsockPole", { diameter: 0.08, height: 3.0, tessellation: 12 }, scene);
    windsockPole.position.set(3.5, 1.5, 2.3);
    windsockPole.material = poleMat;
    windsockPole.parent = helipadGroup;

    const windsockPivot = new BABYLON.TransformNode("windsockPivot", scene);
    windsockPivot.position.set(3.5, 2.95, 2.3);
    windsockPivot.parent = helipadGroup;

    const sockMat = new BABYLON.StandardMaterial("sockMat", scene);
    sockMat.diffuseColor = new BABYLON.Color3(0.98, 0.42, 0.06);
    sockMat.emissiveColor = new BABYLON.Color3(0.24, 0.08, 0.0);
    const sockBody = BABYLON.MeshBuilder.CreateCylinder(
        "windsockCone",
        { diameterTop: 0.14, diameterBottom: 0.34, height: 1.05, tessellation: 14 },
        scene
    );
    sockBody.rotation.z = Math.PI / 2;
    sockBody.position.set(0.52, -0.08, 0);
    sockBody.material = sockMat;
    sockBody.parent = windsockPivot;

    // ================= 5. DENSE FOREST CANOPY & REAL COLLIDERS =================
    const rand = seededRand(2026);
    const trunkMat = new BABYLON.PBRMaterial("forestTrunkMat", scene);
    trunkMat.metallic = 0.0;
    trunkMat.roughness = 0.92;
    trunkMat.albedoColor = new BABYLON.Color3(0.32, 0.21, 0.14);

    const foliageMat = new BABYLON.PBRMaterial("forestFoliageMat", scene);
    foliageMat.metallic = 0.0;
    foliageMat.roughness = 0.82;
    foliageMat.albedoColor = new BABYLON.Color3(0.24, 0.52, 0.18);

    const thermalFoliageMat = new BABYLON.StandardMaterial("thermalFoliageMat", scene);
    thermalFoliageMat.diffuseColor = new BABYLON.Color3(0.18, 0.06, 0.38);
    thermalFoliageMat.emissiveColor = new BABYLON.Color3(0.10, 0.04, 0.26);

    const pineTrunk = BABYLON.MeshBuilder.CreateCylinder("pineTrunkProto", { diameterTop: 0.20, diameterBottom: 0.42, height: 3.6, tessellation: 7 }, scene);
    pineTrunk.position.y = 1.8;
    pineTrunk.bakeCurrentTransformIntoVertices();
    pineTrunk.parent = root;
    pineTrunk.material = trunkMat;
    pineTrunk.alwaysSelectAsActiveMesh = true;

    const cone1 = BABYLON.MeshBuilder.CreateCylinder("c1", { diameterTop: 0.25, diameterBottom: 3.6, height: 3.2, tessellation: 8 }, scene);
    cone1.position.y = 3.4;
    const cone2 = BABYLON.MeshBuilder.CreateCylinder("c2", { diameterTop: 0.18, diameterBottom: 2.7, height: 2.8, tessellation: 8 }, scene);
    cone2.position.y = 5.1;
    const cone3 = BABYLON.MeshBuilder.CreateCylinder("c3", { diameterTop: 0.06, diameterBottom: 1.8, height: 2.3, tessellation: 8 }, scene);
    cone3.position.y = 6.7;
    const pineCrown = BABYLON.Mesh.MergeMeshes([cone1, cone2, cone3], true, true);
    if (pineCrown) {
        pineCrown.name = "pineCrownProto";
        pineCrown.parent = root;
        pineCrown.material = foliageMat;
        pineCrown.alwaysSelectAsActiveMesh = true;
    }

    const broadTrunk = BABYLON.MeshBuilder.CreateCylinder("broadTrunkProto", { diameterTop: 0.24, diameterBottom: 0.48, height: 3.2, tessellation: 7 }, scene);
    broadTrunk.position.y = 1.6;
    broadTrunk.bakeCurrentTransformIntoVertices();
    broadTrunk.parent = root;
    broadTrunk.material = trunkMat;
    broadTrunk.alwaysSelectAsActiveMesh = true;

    const bSphere1 = BABYLON.MeshBuilder.CreateSphere("bs1", { diameter: 3.8, segments: 5 }, scene);
    bSphere1.position.set(0, 4.4, 0);
    bSphere1.scaling.y = 0.78;
    const bSphere2 = BABYLON.MeshBuilder.CreateSphere("bs2", { diameter: 2.9, segments: 5 }, scene);
    bSphere2.position.set(1.15, 4.0, 0.7);
    const bSphere3 = BABYLON.MeshBuilder.CreateSphere("bs3", { diameter: 2.8, segments: 5 }, scene);
    bSphere3.position.set(-1.05, 4.1, -0.6);
    const broadCrown = BABYLON.Mesh.MergeMeshes([bSphere1, bSphere2, bSphere3], true, true);
    if (broadCrown) {
        broadCrown.name = "broadCrownProto";
        broadCrown.parent = root;
        broadCrown.material = foliageMat;
        broadCrown.alwaysSelectAsActiveMesh = true;
    }

    const towerCoords = [
        { x: -58, z: 22 },
        { x: -18, z: 26 },
        { x: 22, z: 20 },
        { x: 62, z: 14 }
    ];

    const colliders: ObstacleCollider[] = [];
    const pineMatrices: number[] = [];
    const pineColors: number[] = [];
    const broadMatrices: number[] = [];
    const broadColors: number[] = [];

    const tmpMatrix = new BABYLON.Matrix();
    const tmpQuat = new BABYLON.Quaternion();
    const tmpScale = new BABYLON.Vector3();
    const tmpPos = new BABYLON.Vector3();

    for (let t = 0; t < 820; t++) {
        const tx = (rand() - 0.5) * 240;
        const tz = (rand() - 0.5) * 240;

        if (Math.hypot(tx, tz) < 11.5) continue;
        if (Math.hypot(tx - 36, tz + 26) < 23.0) continue;
        if (Math.abs(tx - getRoadCenterX(tz)) < 4.5 && tz > -80 && tz < 90) continue;

        let nearSpecial = false;
        for (const tc of towerCoords) {
            if (Math.hypot(tx - tc.x, tz - tc.z) < 6.5) { nearSpecial = true; break; }
        }
        for (const fs of fireSpecs) {
            if (Math.hypot(tx - fs.x, tz - fs.z) < 4.2) { nearSpecial = true; break; }
        }
        if (nearSpecial) continue;

        const ty = getOutdoorTerrainHeight(tx, tz) - 0.25;
        const sc = 0.80 + rand() * 0.72;
        const yaw = rand() * Math.PI * 2;
        BABYLON.Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, tmpQuat);
        tmpScale.set(sc * (0.9 + rand() * 0.25), sc, sc * (0.9 + rand() * 0.25));
        tmpPos.set(tx, ty, tz);
        BABYLON.Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, tmpMatrix);

        const tintR = 0.75 + rand() * 0.45;
        const tintG = 0.82 + rand() * 0.42;
        const tintB = 0.72 + rand() * 0.34;

        if (rand() < 0.46) {
            tmpMatrix.copyToArray(pineMatrices, pineMatrices.length);
            pineColors.push(tintR, tintG, tintB, 1.0);
            colliders.push({ x: tx, z: tz, yBase: ty, radius: 0.35 * sc, height: 3.4 * sc, type: "trunk" });
            colliders.push({ x: tx, z: tz, yBase: ty + 3.0 * sc, radius: 1.55 * sc, height: 4.5 * sc, type: "canopy" });
        } else {
            tmpMatrix.copyToArray(broadMatrices, broadMatrices.length);
            broadColors.push(tintR, tintG, tintB, 1.0);
            colliders.push({ x: tx, z: tz, yBase: ty, radius: 0.40 * sc, height: 3.0 * sc, type: "trunk" });
            colliders.push({ x: tx, z: tz, yBase: ty + 2.8 * sc, radius: 1.85 * sc, height: 3.5 * sc, type: "canopy" });
        }
    }

    if (pineMatrices.length > 0) {
        const pineBuf = new Float32Array(pineMatrices);
        const pineColBuf = new Float32Array(pineColors);
        pineTrunk.thinInstanceSetBuffer("matrix", pineBuf, 16, true);
        if (pineCrown) {
            pineCrown.thinInstanceSetBuffer("matrix", pineBuf, 16, true);
            pineCrown.thinInstanceSetBuffer("color", pineColBuf, 4, true);
        }
    }
    if (broadMatrices.length > 0) {
        const broadBuf = new Float32Array(broadMatrices);
        const broadColBuf = new Float32Array(broadColors);
        broadTrunk.thinInstanceSetBuffer("matrix", broadBuf, 16, true);
        if (broadCrown) {
            broadCrown.thinInstanceSetBuffer("matrix", broadBuf, 16, true);
            broadCrown.thinInstanceSetBuffer("color", broadColBuf, 4, true);
        }
    }

    // ================= 6. HIGH-VOLTAGE LATTICE TOWERS & POWER LINES =================
    const steelTowerMat = new BABYLON.PBRMaterial("steelTowerMat", scene);
    steelTowerMat.metallic = 0.72;
    steelTowerMat.roughness = 0.38;
    steelTowerMat.albedoColor = new BABYLON.Color3(0.68, 0.72, 0.76);

    const thermalTowerMat = new BABYLON.StandardMaterial("thermalTowerMat", scene);
    thermalTowerMat.diffuseColor = new BABYLON.Color3(0.95, 0.55, 0.15);
    thermalTowerMat.emissiveColor = new BABYLON.Color3(0.45, 0.18, 0.05);

    const concreteMat = new BABYLON.PBRMaterial("towerConcreteMat", scene);
    concreteMat.metallic = 0.05;
    concreteMat.roughness = 0.88;
    concreteMat.albedoColor = new BABYLON.Color3(0.60, 0.61, 0.58);

    const insulatorMat = new BABYLON.PBRMaterial("insulatorMat", scene);
    insulatorMat.metallic = 0.15;
    insulatorMat.roughness = 0.18;
    insulatorMat.albedoColor = new BABYLON.Color3(0.24, 0.52, 0.76);

    const towerMeshes: BABYLON.Mesh[] = [];
    const towerAttachWorld: {
        leftLow: BABYLON.Vector3;
        rightLow: BABYLON.Vector3;
        leftHigh: BABYLON.Vector3;
        rightHigh: BABYLON.Vector3;
        peak: BABYLON.Vector3;
    }[] = [];

    towerCoords.forEach((tc, ti) => {
        const baseY = getOutdoorTerrainHeight(tc.x, tc.z);
        const towerNode = new BABYLON.TransformNode("hvTower_" + ti, scene);
        towerNode.position.set(tc.x, baseY, tc.z);
        const nextTc = towerCoords[Math.min(ti + 1, towerCoords.length - 1)];
        const prevTc = towerCoords[Math.max(ti - 1, 0)];
        const dirAngle = Math.atan2(nextTc.z - prevTc.z, nextTc.x - prevTc.x);
        towerNode.rotation.y = -dirAngle;
        towerNode.parent = root;

        colliders.push({ x: tc.x, z: tc.z, yBase: baseY, radius: 1.8, height: 21.0, type: "tower" });

        const towerParts: BABYLON.Mesh[] = [];
        const baseHalf = 2.1;
        const waistHalf = 0.75;
        const totalH = 21.0;

        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
            const pier = BABYLON.MeshBuilder.CreateBox("pier", { width: 0.75, height: 0.9, depth: 0.75 }, scene);
            pier.position.set(sx * baseHalf, 0.25, sz * baseHalf);
            pier.material = concreteMat;
            pier.parent = towerNode;
        });

        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        const legPts = (h: number) => {
            const half = h < 14 ? BABYLON.Scalar.Lerp(baseHalf, waistHalf, h / 14) : BABYLON.Scalar.Lerp(waistHalf, 0.28, (h - 14) / (totalH - 14));
            return corners.map(([sx, sz]) => new BABYLON.Vector3(sx * half, h, sz * half));
        };

        const levels = [0, 3.5, 7.0, 10.5, 14.0, 17.5, 21.0];
        for (let li = 0; li < levels.length - 1; li++) {
            const bot = legPts(levels[li]);
            const top = legPts(levels[li + 1]);
            for (let c = 0; c < 4; c++) {
                const nc = (c + 1) % 4;
                const leg = BABYLON.MeshBuilder.CreateTube("leg", { path: [bot[c], top[c]], radius: 0.085, tessellation: 5 }, scene);
                towerParts.push(leg);
                const ring = BABYLON.MeshBuilder.CreateTube("ring", { path: [top[c], top[nc]], radius: 0.045, tessellation: 4 }, scene);
                towerParts.push(ring);
                const d1 = BABYLON.MeshBuilder.CreateTube("d1", { path: [bot[c], top[nc]], radius: 0.036, tessellation: 4 }, scene);
                const d2 = BABYLON.MeshBuilder.CreateTube("d2", { path: [bot[nc], top[c]], radius: 0.036, tessellation: 4 }, scene);
                towerParts.push(d1, d2);
            }
        }

        const armSpecs = [
            { y: 14.2, span: 4.2 },
            { y: 17.6, span: 3.4 }
        ];
        armSpecs.forEach((arm) => {
            const beam = BABYLON.MeshBuilder.CreateBox("armBeam", { width: 0.45, height: 0.35, depth: arm.span * 2 }, scene);
            beam.position.set(0, arm.y, 0);
            towerParts.push(beam);

            [-1, 1].forEach((side) => {
                const tie = BABYLON.MeshBuilder.CreateTube("armTie", {
                    path: [new BABYLON.Vector3(0, arm.y + 1.4, side * 0.55), new BABYLON.Vector3(0, arm.y, side * (arm.span - 0.2))],
                    radius: 0.045,
                    tessellation: 4
                }, scene);
                towerParts.push(tie);

                const ins = BABYLON.MeshBuilder.CreateCylinder("ins", { diameter: 0.22, height: 1.05, tessellation: 8 }, scene);
                ins.position.set(0, arm.y - 0.55, side * (arm.span - 0.25));
                ins.material = insulatorMat;
                ins.parent = towerNode;
            });
        });

        const mergedTower = BABYLON.Mesh.MergeMeshes(towerParts, true, true);
        if (mergedTower) {
            mergedTower.name = "hvTowerLattice_" + ti;
            mergedTower.material = steelTowerMat;
            mergedTower.parent = towerNode;
            mergedTower.alwaysSelectAsActiveMesh = true;
            towerMeshes.push(mergedTower);
        }

        towerNode.computeWorldMatrix(true);
        const wm = towerNode.getWorldMatrix();
        towerAttachWorld.push({
            leftLow: BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0, 13.15, -3.95), wm),
            rightLow: BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0, 13.15, 3.95), wm),
            leftHigh: BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0, 16.55, -3.15), wm),
            rightHigh: BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0, 16.55, 3.15), wm),
            peak: BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(0, 21.05, 0), wm)
        });
    });

    const cableMat = new BABYLON.StandardMaterial("cableMat", scene);
    cableMat.diffuseColor = new BABYLON.Color3(0.14, 0.16, 0.18);
    cableMat.emissiveColor = new BABYLON.Color3(0.06, 0.07, 0.09);

    for (let i = 0; i < towerAttachWorld.length - 1; i++) {
        const a = towerAttachWorld[i];
        const b = towerAttachWorld[i + 1];
        const pairs: [BABYLON.Vector3, BABYLON.Vector3, number][] = [
            [a.leftLow, b.leftLow, 3.1],
            [a.rightLow, b.rightLow, 3.1],
            [a.leftHigh, b.leftHigh, 2.8],
            [a.rightHigh, b.rightHigh, 2.8],
            [a.peak, b.peak, 2.2]
        ];
        pairs.forEach(([p0, p1, sag], pi) => {
            const pts: BABYLON.Vector3[] = [];
            const steps = 16;
            for (let s = 0; s <= steps; s++) {
                const t = s / steps;
                const pt = BABYLON.Vector3.Lerp(p0, p1, t);
                pt.y -= 4 * sag * t * (1 - t);
                pts.push(pt);
            }
            const cable = BABYLON.MeshBuilder.CreateTube(`powerCable_${i}_${pi}`, { path: pts, radius: 0.032, tessellation: 4 }, scene);
            cable.material = cableMat;
            cable.parent = root;
            cable.alwaysSelectAsActiveMesh = true;
        });
    }

    // ================= 7. WILDFIRE HOTSPOTS (PARTICLES + RETARDANT EXTINCTION) =================
    const particleTex = createOfflineParticleTexture(scene, "outdoorParticleTex");
    const fireVisuals: {
        hotspot: FireHotspotState;
        flamePS: BABYLON.ParticleSystem;
        smokePS: BABYLON.ParticleSystem;
        glowCore: BABYLON.Mesh;
        beaconRing: BABYLON.Mesh;
    }[] = [];

    fireHotspots.forEach((hs, idx) => {
        const fireAnchor = new BABYLON.TransformNode("fireHotspot_" + idx, scene);
        fireAnchor.position.copyFrom(hs.position);
        fireAnchor.parent = root;

        const glowCore = BABYLON.MeshBuilder.CreateSphere("fireCore_" + idx, { diameter: 2.2, segments: 10 }, scene);
        glowCore.position.y = 0.6;
        glowCore.scaling.y = 0.5;
        const coreMat = new BABYLON.StandardMaterial("fireCoreMat_" + idx, scene);
        coreMat.emissiveColor = new BABYLON.Color3(1.0, 0.35, 0.05);
        coreMat.alpha = 0.72;
        glowCore.material = coreMat;
        glowCore.parent = fireAnchor;

        const beaconRing = BABYLON.MeshBuilder.CreateTorus("fireZoneRing_" + idx, { diameter: 9.0, thickness: 0.14, tessellation: 28 }, scene);
        beaconRing.position.y = 0.25;
        const brMat = new BABYLON.StandardMaterial("fireRingMat_" + idx, scene);
        brMat.emissiveColor = new BABYLON.Color3(1.0, 0.22, 0.05);
        brMat.alpha = 0.65;
        beaconRing.material = brMat;
        beaconRing.parent = fireAnchor;

        const flamePS = new BABYLON.ParticleSystem("fireFlamePS_" + idx, 160, scene);
        flamePS.particleTexture = particleTex;
        flamePS.emitter = new BABYLON.Vector3(hs.position.x, hs.position.y + 0.4, hs.position.z);
        flamePS.minEmitBox = new BABYLON.Vector3(-2.4, 0, -2.4);
        flamePS.maxEmitBox = new BABYLON.Vector3(2.4, 0.5, 2.4);
        flamePS.color1 = new BABYLON.Color4(1.0, 0.85, 0.2, 1.0);
        flamePS.color2 = new BABYLON.Color4(1.0, 0.32, 0.05, 0.9);
        flamePS.colorDead = new BABYLON.Color4(0.4, 0.05, 0.0, 0.0);
        flamePS.minSize = 1.2;
        flamePS.maxSize = 3.2;
        flamePS.minLifeTime = 0.5;
        flamePS.maxLifeTime = 1.3;
        flamePS.emitRate = 75;
        flamePS.direction1 = new BABYLON.Vector3(-0.6, 4.2, -0.6);
        flamePS.direction2 = new BABYLON.Vector3(0.6, 7.5, 0.6);
        flamePS.blendMode = BABYLON.ParticleSystem.BLENDMODE_ADD;

        const smokePS = new BABYLON.ParticleSystem("fireSmokePS_" + idx, 120, scene);
        smokePS.particleTexture = particleTex;
        smokePS.emitter = new BABYLON.Vector3(hs.position.x, hs.position.y + 2.2, hs.position.z);
        smokePS.minEmitBox = new BABYLON.Vector3(-2.2, 0, -2.2);
        smokePS.maxEmitBox = new BABYLON.Vector3(2.2, 1.0, 2.2);
        smokePS.color1 = new BABYLON.Color4(0.28, 0.28, 0.30, 0.48);
        smokePS.color2 = new BABYLON.Color4(0.18, 0.18, 0.20, 0.35);
        smokePS.colorDead = new BABYLON.Color4(0.15, 0.15, 0.15, 0.0);
        smokePS.minSize = 2.6;
        smokePS.maxSize = 6.2;
        smokePS.minLifeTime = 1.8;
        smokePS.maxLifeTime = 3.8;
        smokePS.emitRate = 28;
        smokePS.direction1 = new BABYLON.Vector3(-1.0, 4.5, -1.0);
        smokePS.direction2 = new BABYLON.Vector3(1.5, 8.0, 1.5);
        smokePS.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;

        fireVisuals.push({ hotspot: hs, flamePS, smokePS, glowCore, beaconRing });
    });

    // Chemical Retardant Spray Particle System attached beneath drone nozzles
    const sprayNozzle = BABYLON.MeshBuilder.CreateBox("sprayNozzleMesh", { size: 0.04 }, scene);
    sprayNozzle.isVisible = false;
    sprayNozzle.isPickable = false;
    sprayNozzle.parent = droneRoot;

    const sprayPS = new BABYLON.ParticleSystem("retardantSprayPS", 220, scene);
    sprayPS.particleTexture = particleTex;
    sprayPS.emitter = sprayNozzle;
    sprayPS.minEmitBox = new BABYLON.Vector3(-0.18, -0.15, -0.18);
    sprayPS.maxEmitBox = new BABYLON.Vector3(0.18, -0.05, 0.18);
    sprayPS.color1 = new BABYLON.Color4(0.95, 0.30, 0.38, 0.92);
    sprayPS.color2 = new BABYLON.Color4(1.0, 0.65, 0.72, 0.85);
    sprayPS.colorDead = new BABYLON.Color4(0.95, 0.55, 0.60, 0.0);
    sprayPS.minSize = 0.28;
    sprayPS.maxSize = 0.85;
    sprayPS.minLifeTime = 0.45;
    sprayPS.maxLifeTime = 1.1;
    sprayPS.emitRate = 180;
    sprayPS.direction1 = new BABYLON.Vector3(-1.4, -7.5, -1.4);
    sprayPS.direction2 = new BABYLON.Vector3(1.4, -10.5, 1.4);
    sprayPS.gravity = new BABYLON.Vector3(0, -6.5, 0);
    sprayPS.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;

    // ================= 8. DISTANT CITY SKYLINE =================
    const cityProto = BABYLON.MeshBuilder.CreateBox("citySkylineProto", { width: 1, height: 1, depth: 1 }, scene);
    cityProto.parent = root;
    cityProto.alwaysSelectAsActiveMesh = true;
    const cityMat = new BABYLON.PBRMaterial("citySkylineMat", scene);
    cityMat.metallic = 0.50;
    cityMat.roughness = 0.35;
    cityMat.albedoColor = new BABYLON.Color3(0.58, 0.64, 0.72);
    cityProto.material = cityMat;

    const cityMatrices: number[] = [];
    const cityRand = seededRand(888);
    for (let b = 0; b < 95; b++) {
        const angle = -0.35 + cityRand() * 2.5;
        const rad = 115 + cityRand() * 28;
        const bx = Math.cos(angle) * rad;
        const bz = Math.sin(angle) * rad;
        const bw = 4.2 + cityRand() * 7.5;
        const bd = 4.2 + cityRand() * 7.5;
        const bh = 16 + cityRand() * 40;
        const by = getOutdoorTerrainHeight(bx, bz) + bh * 0.5 - 2.0;

        BABYLON.Quaternion.RotationYawPitchRollToRef(cityRand() * 0.6, 0, 0, tmpQuat);
        tmpScale.set(bw, bh, bd);
        tmpPos.set(bx, by, bz);
        BABYLON.Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, tmpMatrix);
        tmpMatrix.copyToArray(cityMatrices, cityMatrices.length);
    }
    cityProto.thinInstanceSetBuffer("matrix", new Float32Array(cityMatrices), 16, true);

    // ================= 9. SUBTLE LIDAR BEAM & INSPECTION CHECKPOINT ROUTE =================
    const lidarCone = BABYLON.MeshBuilder.CreateCylinder(
        "lidarScanCone",
        { diameterTop: 0.10, diameterBottom: 4.2, height: 12.0, tessellation: 28, cap: BABYLON.Mesh.NO_CAP, sideOrientation: BABYLON.Mesh.DOUBLESIDE },
        scene
    );
    lidarCone.parent = droneRoot;
    lidarCone.position.set(0, -6.05, 0);
    lidarCone.isPickable = false;

    const lidarMat = new BABYLON.StandardMaterial("lidarConeMat", scene);
    lidarMat.emissiveColor = new BABYLON.Color3(0.0, 0.85, 1.0);
    lidarMat.diffuseColor = new BABYLON.Color3(0.0, 0.65, 0.95);
    lidarMat.alpha = 0.12;
    lidarMat.backFaceCulling = false;
    lidarCone.material = lidarMat;
    lidarCone.isVisible = false;

    const lidarGroundRing = BABYLON.MeshBuilder.CreateTorus(
        "lidarGroundRing",
        { diameter: 3.6, thickness: 0.10, tessellation: 36 },
        scene
    );
    lidarGroundRing.parent = root;
    lidarGroundRing.isPickable = false;
    const lidarRingMat = new BABYLON.StandardMaterial("lidarRingMat", scene);
    lidarRingMat.emissiveColor = new BABYLON.Color3(0.0, 0.95, 1.0);
    lidarGroundRing.material = lidarRingMat;
    lidarGroundRing.isVisible = false;

    const routeRoot = new BABYLON.TransformNode("flightRouteRoot", scene);
    routeRoot.parent = root;

    const rawWps = [
        { x: 0, z: 8, altAboveGround: 6.5, label: "WP1 • Despegue Valle" },
        { x: -16, z: 20, altAboveGround: 15.0, label: "WP2 • Torre Alta Tensión 2" },
        { x: -28, z: 34, altAboveGround: 12.5, label: "WP3 • Foco Térmico Bosque 1" },
        { x: -54, z: 16, altAboveGround: 16.5, label: "WP4 • Torre Alta Tensión 1" },
        { x: 20, z: 14, altAboveGround: 16.0, label: "WP5 • Torre Alta Tensión 3" },
        { x: 26, z: 36, altAboveGround: 12.5, label: "WP6 • Foco Térmico Bosque 2" },
        { x: 56, z: 8, altAboveGround: 15.5, label: "WP7 • Torre Alta Tensión 4" },
        { x: 0, z: 0.02, altAboveGround: 4.5, label: "WP8 • Retorno Helipuerto" }
    ];

    const waypoints: WaypointNode[] = rawWps.map(w => ({
        pos: new BABYLON.Vector3(w.x, getOutdoorTerrainHeight(w.x, w.z) + w.altAboveGround, w.z),
        label: w.label
    }));

    const routePathPts = [new BABYLON.Vector3(0, 1.2, 0.02), ...waypoints.map(w => w.pos), waypoints[0].pos];
    const routeRibbon = BABYLON.MeshBuilder.CreateDashedLines(
        "flightRouteLine",
        { points: routePathPts, dashSize: 1.6, gapSize: 1.0, dashNb: 180 },
        scene
    );
    routeRibbon.color = new BABYLON.Color3(1.0, 0.62, 0.12);
    routeRibbon.parent = routeRoot;
    routeRibbon.alwaysSelectAsActiveMesh = true;

    const checkpointRings: BABYLON.Mesh[] = [];
    const checkpointMats: BABYLON.StandardMaterial[] = [];

    waypoints.forEach((wp, wi) => {
        const ring = BABYLON.MeshBuilder.CreateTorus("wpRing_" + wi, { diameter: 3.4, thickness: 0.10, tessellation: 28 }, scene);
        ring.position.copyFrom(wp.pos);
        const nextWp = waypoints[(wi + 1) % waypoints.length];
        const yawAngle = Math.atan2(nextWp.pos.x - wp.pos.x, nextWp.pos.z - wp.pos.z);
        ring.rotation.x = Math.PI / 2;
        ring.rotation.z = -yawAngle;

        const rMat = new BABYLON.StandardMaterial("wpRingMat_" + wi, scene);
        rMat.emissiveColor = new BABYLON.Color3(1.0, 0.55, 0.05);
        rMat.diffuseColor = new BABYLON.Color3(1.0, 0.5, 0.0);
        rMat.alpha = 0.62;
        ring.material = rMat;
        ring.parent = routeRoot;

        checkpointRings.push(ring);
        checkpointMats.push(rMat);
    });

    // ================= 10. SYSTEM CONTROLS & PER-FRAME UPDATE =================
    let isLidarVisible = false;
    let isRouteVisible = true;
    let isThermalActive = false;
    let isSprayActive = false;

    return {
        root,
        sunLight,
        skyLight,
        windsockPivot,
        lidarCone,
        lidarGroundRing,
        routeRoot,
        waypoints,
        checkpointRings,
        checkpointMats,
        colliders,
        fireHotspots,
        getTerrainHeight: getOutdoorTerrainHeight,
        setActive: (active: boolean) => {
            root.setEnabled(active);
            sunLight.setEnabled(active);
            skyLight.setEnabled(active);
            if (active) {
                scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
                scene.fogColor = isThermalActive ? new BABYLON.Color3(0.08, 0.03, 0.18) : new BABYLON.Color3(0.76, 0.83, 0.90);
                scene.fogDensity = 0.0028;
                scene.clearColor = isThermalActive ? new BABYLON.Color4(0.06, 0.02, 0.14, 1.0) : new BABYLON.Color4(0.72, 0.80, 0.88, 1.0);
                routeRoot.setEnabled(isRouteVisible);
                lidarCone.isVisible = isLidarVisible;
                lidarGroundRing.isVisible = isLidarVisible;
                fireVisuals.forEach(fv => {
                    if (!fv.hotspot.extinguished) {
                        fv.flamePS.start();
                        fv.smokePS.start();
                    }
                });
            } else {
                scene.fogMode = BABYLON.Scene.FOGMODE_NONE;
                scene.clearColor = new BABYLON.Color4(0.10, 0.12, 0.16, 1.0);
                lidarCone.isVisible = false;
                lidarGroundRing.isVisible = false;
                sprayPS.stop();
                fireVisuals.forEach(fv => {
                    fv.flamePS.stop();
                    fv.smokePS.stop();
                });
            }
        },
        setLidarEnabled: (enabled: boolean) => {
            isLidarVisible = enabled;
            lidarCone.isVisible = enabled && root.isEnabled();
            lidarGroundRing.isVisible = enabled && root.isEnabled();
        },
        setRouteVisible: (visible: boolean) => {
            isRouteVisible = visible;
            routeRoot.setEnabled(visible && root.isEnabled());
        },
        setThermalMode: (enabled: boolean) => {
            isThermalActive = enabled;
            terrainMesh.material = enabled ? thermalTerrainMat : terrainMat;
            if (pineCrown) pineCrown.material = enabled ? thermalFoliageMat : foliageMat;
            if (broadCrown) broadCrown.material = enabled ? thermalFoliageMat : foliageMat;
            towerMeshes.forEach(tm => { tm.material = enabled ? thermalTowerMat : steelTowerMat; });
            if (root.isEnabled()) {
                scene.fogColor = enabled ? new BABYLON.Color3(0.08, 0.03, 0.18) : new BABYLON.Color3(0.76, 0.83, 0.90);
                scene.clearColor = enabled ? new BABYLON.Color4(0.06, 0.02, 0.14, 1.0) : new BABYLON.Color4(0.72, 0.80, 0.88, 1.0);
            }
        },
        setSpraying: (spraying: boolean) => {
            isSprayActive = spraying;
            if (spraying && root.isEnabled()) {
                sprayPS.start();
            } else {
                sprayPS.stop();
            }
        },
        resetCheckpoints: () => {
            checkpointMats.forEach((m) => {
                m.emissiveColor.set(1.0, 0.55, 0.05);
                m.alpha = 0.62;
            });
        },
        resetFires: () => {
            fireVisuals.forEach(fv => {
                fv.hotspot.intensity = 1.0;
                fv.hotspot.extinguished = false;
                fv.glowCore.isVisible = true;
                fv.beaconRing.isVisible = true;
                fv.flamePS.emitRate = 75;
                fv.smokePS.emitRate = 28;
                if (root.isEnabled()) {
                    fv.flamePS.start();
                    fv.smokePS.start();
                }
            });
        },
        updateFrame: (nowMs: number, dt: number, dronePos: BABYLON.Vector3, lidarOn: boolean, spraying: boolean = false) => {
            if (!root.isEnabled()) return { newlyExtinguished: 0, extinguishedCount: 0 };

            windsockPivot.rotation.y = Math.sin(nowMs * 0.0014) * 0.18 + 0.35;
            windsockPivot.rotation.z = Math.sin(nowMs * 0.0038) * 0.06;

            checkpointRings.forEach((ring, ri) => {
                const s = 1.0 + 0.04 * Math.sin(nowMs * 0.004 + ri);
                ring.scaling.set(s, s, s);
            });

            // Spray particle toggle
            const activeSpray = spraying || isSprayActive;
            if (activeSpray) {
                if (!sprayPS.isStarted()) sprayPS.start();
            } else {
                if (sprayPS.isStarted()) sprayPS.stop();
            }

            // Update fires: propagation growth + gradual extinction when spraying overhead
            let newlyExtinguished = 0;
            let extinguishedCount = 0;
            for (const fv of fireVisuals) {
                const hs = fv.hotspot;
                if (hs.extinguished) {
                    extinguishedCount++;
                    continue;
                }

                // Gradual natural fire growth if left unattended (capped at 1.4)
                hs.intensity = Math.min(1.4, hs.intensity + 0.004 * dt);

                if (activeSpray) {
                    const dist2D = Math.hypot(dronePos.x - hs.position.x, dronePos.z - hs.position.z);
                    const altDiff = dronePos.y - hs.position.y;
                    if (dist2D < hs.radius * 1.15 && altDiff > 1.0 && altDiff < 26.0) {
                        hs.intensity = Math.max(0.0, hs.intensity - 0.38 * dt);
                        if (hs.intensity <= 0.02) {
                            hs.intensity = 0;
                            hs.extinguished = true;
                            fv.flamePS.stop();
                            fv.smokePS.stop();
                            fv.glowCore.isVisible = false;
                            fv.beaconRing.isVisible = false;
                            newlyExtinguished++;
                            extinguishedCount++;
                            continue;
                        }
                    }
                }

                // Scale visual flames dynamically by intensity
                const s = Math.max(0.25, hs.intensity);
                fv.glowCore.scaling.set(s, 0.5 * s, s);
                fv.flamePS.emitRate = Math.round(75 * s);
                fv.smokePS.emitRate = Math.round(28 * s);
            }

            const activeLidar = lidarOn || isLidarVisible;
            lidarCone.isVisible = activeLidar;
            lidarGroundRing.isVisible = activeLidar;
            if (activeLidar) {
                const groundY = getOutdoorTerrainHeight(dronePos.x, dronePos.z);
                const agl = Math.max(0.6, dronePos.y - groundY);
                const scaleY = agl / 12.0;
                const scaleXZ = BABYLON.Scalar.Clamp(agl / 12.0, 0.25, 2.2);
                lidarCone.scaling.set(scaleXZ, scaleY, scaleXZ);
                lidarCone.position.set(0, -agl * 0.5 - 0.05, 0);

                const pulse = 0.86 + 0.14 * Math.sin(nowMs * 0.008);
                lidarGroundRing.position.set(dronePos.x, groundY + 0.10, dronePos.z);
                lidarGroundRing.scaling.set(scaleXZ * pulse, 1, scaleXZ * pulse);
                lidarMat.alpha = 0.10 + 0.04 * Math.sin(nowMs * 0.01);
            }

            return { newlyExtinguished, extinguishedCount };
        }
    };
}
