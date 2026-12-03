import * as BABYLON from "@babylonjs/core";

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
    getTerrainHeight: (x: number, z: number) => number;
    setActive: (active: boolean) => void;
    setLidarEnabled: (enabled: boolean) => void;
    setRouteVisible: (visible: boolean) => void;
    updateFrame: (nowMs: number, dt: number, dronePos: BABYLON.Vector3, lidarOn: boolean) => void;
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
 * Computes continuous terrain elevation (meters) across the 260m x 260m flight proving ground.
 * Preserves a flat landing plateau around (0, 0) and gentle access corridor along the powerline route.
 */
export function getOutdoorTerrainHeight(x: number, z: number): number {
    const distFromHome = Math.hypot(x, z);
    // Smoothly blend from flat helipad clearing (radius 9m) into rolling hills
    const padBlend = BABYLON.Scalar.SmoothStep(9.0, 26.0, distFromHome);

    // Multi-octave organic hills & valley ridges
    const ridge1 = Math.sin(x * 0.032 + 0.4) * Math.cos(z * 0.028 - 0.3) * 8.5;
    const ridge2 = Math.sin(x * 0.068 - z * 0.052) * 3.8;
    const ridge3 = Math.cos(x * 0.13 + z * 0.11) * 1.15;

    // Gentle valley trough running East-West around z = 24m for the transmission line corridor
    const valleyDist = Math.abs(z - (24 + Math.sin(x * 0.025) * 6.0));
    const valleyDip = Math.exp(-(valleyDist * valleyDist) / 380) * 4.2;

    // Outer mountain rise near perimeter (r > 65m)
    const outerRise = Math.max(0, (distFromHome - 62) * 0.22);

    const rawHeight = 2.5 + ridge1 + ridge2 + ridge3 - valleyDip + outerRise;
    return Math.max(-0.4, rawHeight * padBlend);
}

/**
 * Returns X coordinate of the winding gravel access road for a given Z coordinate.
 */
function getRoadCenterX(z: number): number {
    return -5.5 + Math.sin(z * 0.045) * 7.5 + Math.cos(z * 0.022) * 3.0;
}

/**
 * Builds the photorealistic outdoor flight-test environment inspired by industrial drone inspection:
 * - 260m x 260m contoured mountain-valley terrain with forest, gravel access road, and helipad
 * - 500+ ThinInstance conifer & broadleaf trees
 * - 4 high-voltage steel lattice transmission towers with catenary power cables
 * - Distant misty city skyline & mountain ridge silhouette
 * - Volumetric LiDAR scanning beam + 3D inspection waypoint route
 */
export function createOutdoorFlightEnvironment(
    scene: BABYLON.Scene,
    droneRoot: BABYLON.TransformNode
): OutdoorFlightSystem {
    const root = new BABYLON.TransformNode("outdoorFlightRoot", scene);
    root.setEnabled(false);

    // ================= 1. DAYLIGHT SUN & ATMOSPHERIC HEMISPHERE =================
    const sunLight = new BABYLON.DirectionalLight("outdoorSun", new BABYLON.Vector3(-0.55, -0.82, 0.45), scene);
    sunLight.position = new BABYLON.Vector3(60, 100, -50);
    sunLight.intensity = 2.15;
    sunLight.diffuse = new BABYLON.Color3(1.0, 0.98, 0.94);
    sunLight.specular = new BABYLON.Color3(0.95, 0.95, 0.92);
    sunLight.setEnabled(false);

    const skyLight = new BABYLON.HemisphericLight("outdoorSky", new BABYLON.Vector3(0, 1, 0), scene);
    skyLight.intensity = 1.05;
    skyLight.diffuse = new BABYLON.Color3(0.84, 0.90, 0.97);
    skyLight.groundColor = new BABYLON.Color3(0.22, 0.26, 0.20);
    skyLight.setEnabled(false);

    // ================= 2. OVERCAST MOUNTAIN SKY DOME =================
    const skyDome = BABYLON.MeshBuilder.CreateSphere(
        "outdoorSkyDome",
        { diameter: 480, segments: 24, sideOrientation: BABYLON.Mesh.BACKSIDE },
        scene
    );
    skyDome.parent = root;
    skyDome.alwaysSelectAsActiveMesh = true;
    skyDome.isPickable = false;

    const skyTex = new BABYLON.DynamicTexture("outdoorSkyTex", { width: 512, height: 512 }, scene, false);
    const sCtx = skyTex.getContext() as unknown as CanvasRenderingContext2D;
    const skyGrad = sCtx.createLinearGradient(0, 0, 0, 512);
    skyGrad.addColorStop(0.0, "#5c82ad");   // Zenith clear sky blue
    skyGrad.addColorStop(0.32, "#8eb0cf");  // Mid sky
    skyGrad.addColorStop(0.49, "#cdd9e5");  // Misty cloud deck
    skyGrad.addColorStop(0.56, "#cfd8e0");  // Horizon haze
    skyGrad.addColorStop(1.0, "#9aa8b4");   // Lower ground bounce
    sCtx.fillStyle = skyGrad;
    sCtx.fillRect(0, 0, 512, 512);

    // Subtle procedural high-altitude cloud wisps
    const cloudRand = seededRand(404);
    for (let c = 0; c < 48; c++) {
        const cx = cloudRand() * 512;
        const cy = 140 + cloudRand() * 115;
        const rw = 40 + cloudRand() * 90;
        const rh = 8 + cloudRand() * 18;
        sCtx.fillStyle = `rgba(245, 249, 255, ${(0.06 + cloudRand() * 0.12).toFixed(2)})`;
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

    // ================= 3. 260m x 260m CONTOURED TERRAIN & BIOME TEXTURE =================
    const terrainSize = 260;
    const terrainSubdiv = 116;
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

    // Procedural 1024x1024 terrain texture (forest floor, meadows, rocky slopes, gravel access road)
    const texRes = 1024;
    const terrainTex = new BABYLON.DynamicTexture("outdoorTerrainTex", texRes, scene, false);
    const tCtx = terrainTex.getContext() as unknown as CanvasRenderingContext2D;
    const imgData = tCtx.createImageData(texRes, texRes);
    const data = imgData.data;

    for (let py = 0; py < texRes; py++) {
        // Babylon Ground UV: v=0 is bottom (-Z), imageData y=0 is top (+Z in DynamicTexture default invertY)
        const worldZ = (0.5 - py / (texRes - 1)) * terrainSize;
        for (let px = 0; px < texRes; px++) {
            const worldX = (px / (texRes - 1) - 0.5) * terrainSize;
            const h = getOutdoorTerrainHeight(worldX, worldZ);
            const hDx = getOutdoorTerrainHeight(worldX + 1.2, worldZ) - h;
            const hDz = getOutdoorTerrainHeight(worldX, worldZ + 1.2) - h;
            const slope = Math.hypot(hDx, hDz) / 1.2;

            // Organic micro-noise
            const n1 = Math.sin(worldX * 0.45) * Math.cos(worldZ * 0.41);
            const n2 = Math.sin(worldX * 1.7 + worldZ * 1.3) * 0.5;
            const patch = 0.5 + 0.35 * n1 + 0.15 * n2;

            // Base lush mountain grass / forest moss
            let r = 46 + patch * 32;
            let g = 86 + patch * 44;
            let b = 34 + patch * 16;

            // Clearing meadow near helipad
            const homeDist = Math.hypot(worldX, worldZ);
            if (homeDist < 12) {
                const clearBlend = 1 - BABYLON.Scalar.SmoothStep(5.5, 12.0, homeDist);
                r = BABYLON.Scalar.Lerp(r, 82 + patch * 22, clearBlend);
                g = BABYLON.Scalar.Lerp(g, 108 + patch * 24, clearBlend);
                b = BABYLON.Scalar.Lerp(b, 56 + patch * 14, clearBlend);
            }

            // Steep slope rocky soil/shale
            if (slope > 0.34) {
                const rockBlend = BABYLON.Scalar.Clamp((slope - 0.34) * 2.4, 0, 1);
                r = BABYLON.Scalar.Lerp(r, 108 + patch * 24, rockBlend);
                g = BABYLON.Scalar.Lerp(g, 102 + patch * 20, rockBlend);
                b = BABYLON.Scalar.Lerp(b, 90 + patch * 18, rockBlend);
            }

            // Gravel access road winding from -Z through helipad to +Z powerline corridor
            const roadX = getRoadCenterX(worldZ);
            const roadDist = Math.abs(worldX - roadX);
            if (roadDist < 2.3 && worldZ > -70 && worldZ < 80) {
                const roadEdge = 1 - BABYLON.Scalar.SmoothStep(1.25, 2.3, roadDist);
                const tireTrack = Math.exp(-Math.pow(Math.abs(roadDist - 0.65), 2) / 0.08) * 14;
                r = BABYLON.Scalar.Lerp(r, 134 - tireTrack + n2 * 14, roadEdge);
                g = BABYLON.Scalar.Lerp(g, 126 - tireTrack + n2 * 12, roadEdge);
                b = BABYLON.Scalar.Lerp(b, 112 - tireTrack + n2 * 10, roadEdge);
            }

            const idx = (py * texRes + px) * 4;
            data[idx] = Math.max(0, Math.min(255, Math.round(r)));
            data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
            data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
            data[idx + 3] = 255;
        }
    }
    tCtx.putImageData(imgData, 0, 0);
    terrainTex.update();

    const terrainMat = new BABYLON.PBRMaterial("outdoorTerrainMat", scene);
    terrainMat.albedoTexture = terrainTex;
    terrainMat.metallic = 0.02;
    terrainMat.roughness = 0.92;
    terrainMesh.material = terrainMat;

    // ================= 4. HELIPAD & FIELD GROUND STATION =================
    const helipadGroup = new BABYLON.TransformNode("helipadGroup", scene);
    helipadGroup.parent = root;

    const padDisc = BABYLON.MeshBuilder.CreateCylinder("helipadConcrete", { diameter: 4.6, height: 0.04, tessellation: 32 }, scene);
    padDisc.position.set(0, 0.015, 0.02);
    padDisc.parent = helipadGroup;

    const padTex = new BABYLON.DynamicTexture("helipadTex", 512, scene, false);
    const pCtx = padTex.getContext();
    pCtx.fillStyle = "#5b6168";
    pCtx.fillRect(0, 0, 512, 512);
    // Concrete weathering speckles
    const padRand = seededRand(99);
    for (let i = 0; i < 650; i++) {
        const shade = Math.round(70 + padRand() * 45);
        pCtx.fillStyle = `rgba(${shade}, ${shade + 2}, ${shade + 4}, 0.35)`;
        pCtx.fillRect(padRand() * 512, padRand() * 512, 4 + padRand() * 8, 4 + padRand() * 8);
    }
    // Yellow safety ring & "H" marking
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
    padMat.roughness = 0.85;
    padDisc.material = padMat;
    padDisc.receiveShadows = true;

    // Helipad perimeter amber LED markers
    const beaconMat = new BABYLON.StandardMaterial("helipadBeaconMat", scene);
    beaconMat.emissiveColor = new BABYLON.Color3(1.0, 0.65, 0.05);
    for (let b = 0; b < 8; b++) {
        const a = (b * Math.PI * 2) / 8;
        const marker = BABYLON.MeshBuilder.CreateCylinder("padMarker_" + b, { diameter: 0.14, height: 0.05, tessellation: 12 }, scene);
        marker.position.set(Math.cos(a) * 2.18, 0.04, 0.02 + Math.sin(a) * 2.18);
        marker.material = beaconMat;
        marker.parent = helipadGroup;
    }

    // Windsock pole beside helipad
    const poleMat = new BABYLON.PBRMaterial("poleMat", scene);
    poleMat.metallic = 0.75;
    poleMat.roughness = 0.35;
    poleMat.albedoColor = new BABYLON.Color3(0.75, 0.78, 0.82);

    const windsockPole = BABYLON.MeshBuilder.CreateCylinder("windsockPole", { diameter: 0.07, height: 2.8, tessellation: 12 }, scene);
    windsockPole.position.set(3.4, 1.4, 2.2);
    windsockPole.material = poleMat;
    windsockPole.parent = helipadGroup;

    const windsockPivot = new BABYLON.TransformNode("windsockPivot", scene);
    windsockPivot.position.set(3.4, 2.75, 2.2);
    windsockPivot.parent = helipadGroup;

    const sockMat = new BABYLON.StandardMaterial("sockMat", scene);
    sockMat.diffuseColor = new BABYLON.Color3(0.98, 0.42, 0.06);
    sockMat.emissiveColor = new BABYLON.Color3(0.18, 0.05, 0.0);
    const sockBody = BABYLON.MeshBuilder.CreateCylinder(
        "windsockCone",
        { diameterTop: 0.12, diameterBottom: 0.30, height: 0.95, tessellation: 14 },
        scene
    );
    sockBody.rotation.z = Math.PI / 2;
    sockBody.position.set(0.48, -0.08, 0);
    sockBody.material = sockMat;
    sockBody.parent = windsockPivot;

    // ================= 5. DENSE FOREST CANOPY (THIN INSTANCES) =================
    const rand = seededRand(2026);
    const trunkMat = new BABYLON.PBRMaterial("forestTrunkMat", scene);
    trunkMat.metallic = 0.0;
    trunkMat.roughness = 0.95;
    trunkMat.albedoColor = new BABYLON.Color3(0.24, 0.16, 0.11);

    const foliageMat = new BABYLON.PBRMaterial("forestFoliageMat", scene);
    foliageMat.metallic = 0.0;
    foliageMat.roughness = 0.86;
    foliageMat.albedoColor = new BABYLON.Color3(0.16, 0.38, 0.13);

    // Conifer tree prototype (bark + 3 layered cones merged)
    const pineTrunk = BABYLON.MeshBuilder.CreateCylinder("pineTrunkProto", { diameterTop: 0.18, diameterBottom: 0.38, height: 3.4, tessellation: 7 }, scene);
    pineTrunk.position.y = 1.7;
    pineTrunk.bakeCurrentTransformIntoVertices();
    pineTrunk.parent = root;
    pineTrunk.material = trunkMat;
    pineTrunk.alwaysSelectAsActiveMesh = true;

    const cone1 = BABYLON.MeshBuilder.CreateCylinder("c1", { diameterTop: 0.2, diameterBottom: 3.4, height: 3.0, tessellation: 8 }, scene);
    cone1.position.y = 3.2;
    const cone2 = BABYLON.MeshBuilder.CreateCylinder("c2", { diameterTop: 0.15, diameterBottom: 2.6, height: 2.7, tessellation: 8 }, scene);
    cone2.position.y = 4.9;
    const cone3 = BABYLON.MeshBuilder.CreateCylinder("c3", { diameterTop: 0.05, diameterBottom: 1.7, height: 2.2, tessellation: 8 }, scene);
    cone3.position.y = 6.4;
    const pineCrown = BABYLON.Mesh.MergeMeshes([cone1, cone2, cone3], true, true);
    if (pineCrown) {
        pineCrown.name = "pineCrownProto";
        pineCrown.parent = root;
        pineCrown.material = foliageMat;
        pineCrown.alwaysSelectAsActiveMesh = true;
    }

    // Broadleaf forest canopy prototype (clustered organic crowns like lush mountain jungle/woods)
    const broadTrunk = BABYLON.MeshBuilder.CreateCylinder("broadTrunkProto", { diameterTop: 0.22, diameterBottom: 0.44, height: 3.0, tessellation: 7 }, scene);
    broadTrunk.position.y = 1.5;
    broadTrunk.bakeCurrentTransformIntoVertices();
    broadTrunk.parent = root;
    broadTrunk.material = trunkMat;
    broadTrunk.alwaysSelectAsActiveMesh = true;

    const bSphere1 = BABYLON.MeshBuilder.CreateSphere("bs1", { diameter: 3.6, segments: 5 }, scene);
    bSphere1.position.set(0, 4.2, 0);
    bSphere1.scaling.y = 0.78;
    const bSphere2 = BABYLON.MeshBuilder.CreateSphere("bs2", { diameter: 2.7, segments: 5 }, scene);
    bSphere2.position.set(1.1, 3.8, 0.7);
    const bSphere3 = BABYLON.MeshBuilder.CreateSphere("bs3", { diameter: 2.6, segments: 5 }, scene);
    bSphere3.position.set(-1.0, 3.9, -0.6);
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

    const pineMatrices: number[] = [];
    const pineColors: number[] = [];
    const broadMatrices: number[] = [];
    const broadColors: number[] = [];

    const tmpMatrix = new BABYLON.Matrix();
    const tmpQuat = new BABYLON.Quaternion();
    const tmpScale = new BABYLON.Vector3();
    const tmpPos = new BABYLON.Vector3();

    for (let t = 0; t < 720; t++) {
        const tx = (rand() - 0.5) * 224;
        const tz = (rand() - 0.5) * 224;

        // Keep helipad clearing, road corridor, and tower footprints free of trees
        if (Math.hypot(tx, tz) < 10.5) continue;
        if (Math.abs(tx - getRoadCenterX(tz)) < 4.5 && tz > -75 && tz < 85) continue;
        let nearTower = false;
        for (const tc of towerCoords) {
            if (Math.hypot(tx - tc.x, tz - tc.z) < 6.2) {
                nearTower = true;
                break;
            }
        }
        if (nearTower) continue;

        const ty = getOutdoorTerrainHeight(tx, tz) - 0.2;
        const sc = 0.78 + rand() * 0.72;
        const yaw = rand() * Math.PI * 2;
        BABYLON.Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, tmpQuat);
        tmpScale.set(sc * (0.9 + rand() * 0.25), sc, sc * (0.9 + rand() * 0.25));
        tmpPos.set(tx, ty, tz);
        BABYLON.Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, tmpMatrix);

        // Rich foliage tint variation
        const tintR = 0.72 + rand() * 0.45;
        const tintG = 0.80 + rand() * 0.42;
        const tintB = 0.68 + rand() * 0.35;

        if (rand() < 0.48) {
            tmpMatrix.copyToArray(pineMatrices, pineMatrices.length);
            pineColors.push(tintR, tintG, tintB, 1.0);
        } else {
            tmpMatrix.copyToArray(broadMatrices, broadMatrices.length);
            broadColors.push(tintR, tintG, tintB, 1.0);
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
    steelTowerMat.roughness = 0.42;
    steelTowerMat.albedoColor = new BABYLON.Color3(0.62, 0.66, 0.70);

    const concreteMat = new BABYLON.PBRMaterial("towerConcreteMat", scene);
    concreteMat.metallic = 0.05;
    concreteMat.roughness = 0.9;
    concreteMat.albedoColor = new BABYLON.Color3(0.55, 0.56, 0.54);

    const insulatorMat = new BABYLON.PBRMaterial("insulatorMat", scene);
    insulatorMat.metallic = 0.15;
    insulatorMat.roughness = 0.18;
    insulatorMat.albedoColor = new BABYLON.Color3(0.22, 0.46, 0.68);

    // Track attachment points per tower for catenary cables (left/right lower, upper, peak ground wire)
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
        // Align tower facing roughly along the powerline corridor
        const nextTc = towerCoords[Math.min(ti + 1, towerCoords.length - 1)];
        const prevTc = towerCoords[Math.max(ti - 1, 0)];
        const dirAngle = Math.atan2(nextTc.z - prevTc.z, nextTc.x - prevTc.x);
        towerNode.rotation.y = -dirAngle;
        towerNode.parent = root;

        const towerParts: BABYLON.Mesh[] = [];
        const baseHalf = 2.1;
        const waistHalf = 0.75;
        const totalH = 21.0;

        // 4 concrete footing piers
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
            const pier = BABYLON.MeshBuilder.CreateBox("pier", { width: 0.75, height: 0.9, depth: 0.75 }, scene);
            pier.position.set(sx * baseHalf, 0.25, sz * baseHalf);
            pier.material = concreteMat;
            pier.parent = towerNode;
        });

        // Build tapered lattice segments using 4 main corner legs + horizontal/diagonal braces
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        const legPts = (h: number) => {
            const t = h / totalH;
            const half = h < 14 ? BABYLON.Scalar.Lerp(baseHalf, waistHalf, h / 14) : BABYLON.Scalar.Lerp(waistHalf, 0.28, (h - 14) / (totalH - 14));
            return corners.map(([sx, sz]) => new BABYLON.Vector3(sx * half, h, sz * half));
        };

        const levels = [0, 3.5, 7.0, 10.5, 14.0, 17.5, 21.0];
        for (let li = 0; li < levels.length - 1; li++) {
            const bot = legPts(levels[li]);
            const top = legPts(levels[li + 1]);
            for (let c = 0; c < 4; c++) {
                const nc = (c + 1) % 4;
                // Main corner leg
                const leg = BABYLON.MeshBuilder.CreateTube("leg", { path: [bot[c], top[c]], radius: 0.085, tessellation: 5 }, scene);
                towerParts.push(leg);
                // Horizontal ring strut
                const ring = BABYLON.MeshBuilder.CreateTube("ring", { path: [top[c], top[nc]], radius: 0.045, tessellation: 4 }, scene);
                towerParts.push(ring);
                // X-bracing diagonals on each face
                const d1 = BABYLON.MeshBuilder.CreateTube("d1", { path: [bot[c], top[nc]], radius: 0.036, tessellation: 4 }, scene);
                const d2 = BABYLON.MeshBuilder.CreateTube("d2", { path: [bot[nc], top[c]], radius: 0.036, tessellation: 4 }, scene);
                towerParts.push(d1, d2);
            }
        }

        // Cross-arms (Lower arm at y=14.2m, Upper arm at y=17.6m) perpendicular to line direction (along local Z)
        const armSpecs = [
            { y: 14.2, span: 4.2 },
            { y: 17.6, span: 3.4 }
        ];
        armSpecs.forEach((arm) => {
            const beam = BABYLON.MeshBuilder.CreateBox("armBeam", { width: 0.45, height: 0.35, depth: arm.span * 2 }, scene);
            beam.position.set(0, arm.y, 0);
            towerParts.push(beam);

            // Diagonal support ties
            [-1, 1].forEach((side) => {
                const tie = BABYLON.MeshBuilder.CreateTube("armTie", {
                    path: [new BABYLON.Vector3(0, arm.y + 1.4, side * 0.55), new BABYLON.Vector3(0, arm.y, side * (arm.span - 0.2))],
                    radius: 0.045,
                    tessellation: 4
                }, scene);
                towerParts.push(tie);

                // Hanging insulator string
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
        }

        // Compute world coordinates for catenary cable attachment tips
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

    // Draw hanging catenary power cables between consecutive towers
    const cableMat = new BABYLON.StandardMaterial("cableMat", scene);
    cableMat.diffuseColor = new BABYLON.Color3(0.12, 0.14, 0.16);
    cableMat.emissiveColor = new BABYLON.Color3(0.05, 0.06, 0.08);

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
                pt.y -= 4 * sag * t * (1 - t); // Parabolic sag
                pts.push(pt);
            }
            const cable = BABYLON.MeshBuilder.CreateTube(`powerCable_${i}_${pi}`, { path: pts, radius: 0.032, tessellation: 4 }, scene);
            cable.material = cableMat;
            cable.parent = root;
            cable.alwaysSelectAsActiveMesh = true;
        });
    }

    // ================= 7. DISTANT CITY SKYLINE & MOUNTAIN SILHOUETTES =================
    const cityProto = BABYLON.MeshBuilder.CreateBox("citySkylineProto", { width: 1, height: 1, depth: 1 }, scene);
    cityProto.parent = root;
    cityProto.alwaysSelectAsActiveMesh = true;
    const cityMat = new BABYLON.PBRMaterial("citySkylineMat", scene);
    cityMat.metallic = 0.55;
    cityMat.roughness = 0.35;
    cityMat.albedoColor = new BABYLON.Color3(0.48, 0.54, 0.62);
    cityProto.material = cityMat;

    const cityMatrices: number[] = [];
    const cityRand = seededRand(888);
    // City skyline clusters on the northern & eastern horizon (like the reference video)
    for (let b = 0; b < 95; b++) {
        const angle = -0.35 + cityRand() * 2.5;
        const rad = 112 + cityRand() * 32;
        const bx = Math.cos(angle) * rad;
        const bz = Math.sin(angle) * rad;
        const bw = 4.0 + cityRand() * 7.5;
        const bd = 4.0 + cityRand() * 7.5;
        const bh = 14 + cityRand() * 38;
        const by = getOutdoorTerrainHeight(bx, bz) + bh * 0.5 - 2.0;

        BABYLON.Quaternion.RotationYawPitchRollToRef(cityRand() * 0.6, 0, 0, tmpQuat);
        tmpScale.set(bw, bh, bd);
        tmpPos.set(bx, by, bz);
        BABYLON.Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, tmpMatrix);
        tmpMatrix.copyToArray(cityMatrices, cityMatrices.length);
    }
    cityProto.thinInstanceSetBuffer("matrix", new Float32Array(cityMatrices), 16, true);

    // ================= 8. VOLUMETRIC LIDAR SCAN CONE & WAYPOINT ROUTE =================
    const lidarCone = BABYLON.MeshBuilder.CreateCylinder(
        "lidarScanCone",
        { diameterTop: 0.14, diameterBottom: 5.5, height: 12.0, tessellation: 28, cap: BABYLON.Mesh.NO_CAP, sideOrientation: BABYLON.Mesh.DOUBLESIDE },
        scene
    );
    lidarCone.parent = droneRoot;
    lidarCone.position.set(0, -6.05, 0);
    lidarCone.isPickable = false;

    const lidarMat = new BABYLON.StandardMaterial("lidarConeMat", scene);
    lidarMat.emissiveColor = new BABYLON.Color3(0.0, 0.78, 1.0);
    lidarMat.diffuseColor = new BABYLON.Color3(0.0, 0.6, 0.9);
    lidarMat.alpha = 0.22;
    lidarMat.backFaceCulling = false;
    lidarCone.material = lidarMat;
    lidarCone.isVisible = false;

    const lidarGroundRing = BABYLON.MeshBuilder.CreateTorus(
        "lidarGroundRing",
        { diameter: 4.5, thickness: 0.12, tessellation: 36 },
        scene
    );
    lidarGroundRing.parent = root;
    lidarGroundRing.isPickable = false;
    const lidarRingMat = new BABYLON.StandardMaterial("lidarRingMat", scene);
    lidarRingMat.emissiveColor = new BABYLON.Color3(0.0, 0.92, 1.0);
    lidarGroundRing.material = lidarRingMat;
    lidarGroundRing.isVisible = false;

    // 3D Inspection Route along Forest & High-Voltage Towers (matches 00:08-00:10 video!)
    const routeRoot = new BABYLON.TransformNode("flightRouteRoot", scene);
    routeRoot.parent = root;

    const waypoints: WaypointNode[] = [
        { pos: new BABYLON.Vector3(0, 7.5, 4), label: "WP1 • Ascenso" },
        { pos: new BABYLON.Vector3(-18, 16.5, 19), label: "WP2 • Torre 2" },
        { pos: new BABYLON.Vector3(-56, 17.5, 15), label: "WP3 • Torre 1" },
        { pos: new BABYLON.Vector3(-34, 15.0, 32), label: "WP4 • Bosque Norte" },
        { pos: new BABYLON.Vector3(22, 17.0, 14), label: "WP5 • Torre 3" },
        { pos: new BABYLON.Vector3(58, 16.5, 9), label: "WP6 • Torre 4" },
        { pos: new BABYLON.Vector3(12, 11.0, -6), label: "WP7 • Retorno Helipuerto" },
        { pos: new BABYLON.Vector3(0, 4.5, 0.02), label: "WP8 • Aproximación Base" }
    ];

    const routePathPts = [new BABYLON.Vector3(0, 1.2, 0.02), ...waypoints.map(w => w.pos), waypoints[0].pos];
    const routeRibbon = BABYLON.MeshBuilder.CreateDashedLines(
        "flightRouteLine",
        { points: routePathPts, dashSize: 1.8, gapSize: 0.9, dashNb: 160 },
        scene
    );
    routeRibbon.color = new BABYLON.Color3(1.0, 0.55, 0.08);
    routeRibbon.parent = routeRoot;
    routeRibbon.alwaysSelectAsActiveMesh = true;

    const wpMat = new BABYLON.StandardMaterial("wpMarkerMat", scene);
    wpMat.emissiveColor = new BABYLON.Color3(1.0, 0.48, 0.05);
    waypoints.forEach((wp, wi) => {
        const sphere = BABYLON.MeshBuilder.CreateSphere("wpSphere_" + wi, { diameter: 0.55, segments: 12 }, scene);
        sphere.position.copyFrom(wp.pos);
        sphere.material = wpMat;
        sphere.parent = routeRoot;
    });

    // ================= 9. SYSTEM CONTROLS & PER-FRAME UPDATE =================
    let isLidarVisible = false;
    let isRouteVisible = true;

    return {
        root,
        sunLight,
        skyLight,
        windsockPivot,
        lidarCone,
        lidarGroundRing,
        routeRoot,
        waypoints,
        getTerrainHeight: getOutdoorTerrainHeight,
        setActive: (active: boolean) => {
            root.setEnabled(active);
            sunLight.setEnabled(active);
            skyLight.setEnabled(active);
            if (active) {
                scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
                scene.fogColor = new BABYLON.Color3(0.72, 0.78, 0.85);
                scene.fogDensity = 0.0042;
                scene.clearColor = new BABYLON.Color4(0.68, 0.76, 0.84, 1.0);
                routeRoot.setEnabled(isRouteVisible);
                lidarCone.isVisible = isLidarVisible;
                lidarGroundRing.isVisible = isLidarVisible;
            } else {
                scene.fogMode = BABYLON.Scene.FOGMODE_NONE;
                scene.clearColor = new BABYLON.Color4(0.10, 0.12, 0.16, 1.0);
                lidarCone.isVisible = false;
                lidarGroundRing.isVisible = false;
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
        updateFrame: (nowMs: number, _dt: number, dronePos: BABYLON.Vector3, lidarOn: boolean) => {
            if (!root.isEnabled()) return;
            // Gentle wind sway on the helipad windsock
            windsockPivot.rotation.y = Math.sin(nowMs * 0.0014) * 0.18 + 0.35;
            windsockPivot.rotation.z = Math.sin(nowMs * 0.0038) * 0.06;

            // Dynamically match LiDAR scan cone height & ground footprint to real terrain below drone
            const activeLidar = lidarOn || isLidarVisible;
            lidarCone.isVisible = activeLidar;
            lidarGroundRing.isVisible = activeLidar;
            if (activeLidar) {
                const groundY = getOutdoorTerrainHeight(dronePos.x, dronePos.z);
                const agl = Math.max(0.6, dronePos.y - groundY);
                const scaleY = agl / 12.0;
                const scaleXZ = BABYLON.Scalar.Clamp(agl / 10.0, 0.25, 2.6);
                lidarCone.scaling.set(scaleXZ, scaleY, scaleXZ);
                lidarCone.position.set(0, -agl * 0.5 - 0.05, 0);

                // Sweep pulse effect on the ground ring
                const pulse = 0.85 + 0.15 * Math.sin(nowMs * 0.008);
                lidarGroundRing.position.set(dronePos.x, groundY + 0.08, dronePos.z);
                lidarGroundRing.scaling.set(scaleXZ * pulse, 1, scaleXZ * pulse);
                lidarMat.alpha = 0.18 + 0.06 * Math.sin(nowMs * 0.01);
            }
        }
    };
}
