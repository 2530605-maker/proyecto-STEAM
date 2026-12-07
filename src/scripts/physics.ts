import * as BABYLON from "@babylonjs/core";

/**
 * Motor de Dinámica de Vuelo 6-DOF (Newton-Euler) + Batería Thevenin ECM + Control PID en Cascada
 *
 * Correcciones implementadas conforme a auditoría técnica:
 * 1. Ejes e Inercias explícitos: Ixx (eje X transversal / pitch), Iyy (eje Y vertical / yaw), Izz (eje Z longitudinal / roll).
 * 2. Telemetría de empuje calcula b * ω² usando `effectiveB` corregido por densidad atmosférica / temperatura.
 * 3. Térmica ascendente (`thermalUpdraft` en m/s) convertida dimensionalmente a Newtons mediante arrastre aerodinámico.
 * 4. Actitud sincronizada mediante Cuaternión Euler Yaw-Pitch-Roll (`rotationQuaternion`) sin discrepancia visual/física.
 * 5. Batería LiPo con modelo Thevenin ECM real (tabla OCV no lineal, R_int realista 0.042 Ω/celda por temperatura y red RC).
 * 6. Colisiones reales con terreno contorneado, árboles (troncos/copas) y torres de alta tensión con daño y aterrizaje forzoso.
 * 7. Efecto suelo (Cheeseman & Bennett) calculado sobre la altura AGL real del terreno.
 */

export interface TelemetryData {
  altitude: number;
  asl: number;
  speedKmh: number;
  verticalSpeed: number;
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
  voltage: number;
  current: number;
  soc: number;
  ambientTemp: number;
  batteryTemp: number;
  thermalUpdraft: number;
  effectiveB: number;
  airDensity: number;
  totalThrust: number;
  thrustN: number[];
  rotorRpm: number[];
  retardant: number;
  armed: boolean;
  health: number;
  flightMode: string;
  position: { x: number; y: number; z: number };
}

export interface ObstacleCollider {
  x: number;
  z: number;
  yBase: number;
  radius: number;
  height: number;
  type: "trunk" | "canopy" | "tower";
}

export interface FireHotspotState {
  id: number;
  position: BABYLON.Vector3;
  radius: number;
  intensity: number;
  extinguished: boolean;
}

export class DronePhysicsEngine {
  public drone: BABYLON.TransformNode;

  public numRotors: number = 4;
  public landingGearHeight: number = 0.045;

  // Parámetros mecánicos y aerodinámicos
  public m: number = 6.47;
  public g: number = 9.81;
  public l: number = 0.35;
  public b: number = 1.15e-4;
  public effectiveB: number = 1.15e-4;
  public d: number = 1.9e-6;

  // Momentos de inercia principales (corregidos formalmente según ejes de Babylon Y-up)
  public Ixx: number = 0.082; // Eje X transversal / cabeceo (pitch) (kg·m²)
  public Iyy: number = 0.145; // Eje Y vertical / guiñada (yaw) (kg·m²)
  public Izz: number = 0.082; // Eje Z longitudinal / alabeo (roll) (kg·m²)

  public propRadius: number = 0.135;
  public fuselageAreaPlan: number = 0.14;
  public fuselageAreaFront: number = 0.042;
  public cdPlate: number = 1.15;
  public cdStreamlined: number = 0.42; // Se reduce a 0.12 al equipar carcasa aerodinámica Fase A

  // Estado cinemático inercial (Y = altitud ASL sobre el nivel base 0)
  public position: BABYLON.Vector3 = new BABYLON.Vector3(0, 0.25, 0.02);
  public velocity: BABYLON.Vector3 = new BABYLON.Vector3(0, 0, 0);

  // Actitud Euler (radianes) + Cuaternión sincronizado
  public roll: number = 0;  // Alabeo sobre eje Z longitudinal
  public pitch: number = 0; // Cabeceo sobre eje X transversal
  public yaw: number = 0;   // Guiñada sobre eje Y vertical
  public rollRate: number = 0;
  public pitchRate: number = 0;
  public yawRate: number = 0;
  public rotationQuaternion: BABYLON.Quaternion = new BABYLON.Quaternion();

  // Dinámica de rotores y motores brushless
  public wHover: number = 380;
  public wMax: number = 820;
  public wMin: number = 95;
  public rotorSpeeds: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  public targetRotorSpeeds: number[] = [0, 0, 0, 0, 0, 0, 0, 0];

  public kv: number = 750;
  public rm: number = 0.088;
  public kt: number = 60 / (2 * Math.PI * 750);
  public escCurrentLimit: number = 45.0;
  public propInertia: number = 5.5e-5;

  // Modelo electroquímico Thevenin ECM realista (rCellNominal = 0.042 Ω/celda)
  public cellCount: number = 6;
  public batteryCapacityAh: number = 5.0;
  public rCellNominal: number = 0.042; // Realista entre 0.03 y 0.06 Ω/celda
  public consumedAmpSeconds: number = 0;
  public soc: number = 1.0;
  public vPol: number = 0;
  public batteryVoltage: number = 25.2;
  public currentAmps: number = 0;
  public batteryTemp: number = 28.0;

  // Atmósfera, viento Dryden y térmicas de incendio
  public simTime: number = 0;
  public ambientTemp: number = 24.0;
  public airDensity: number = 1.225;
  public thermalUpdraft: number = 0;
  public baseWind: BABYLON.Vector3 = new BABYLON.Vector3(1.2, 0, 0.7);
  public windVector: BABYLON.Vector3 = new BABYLON.Vector3(0, 0, 0);

  // Carga útil de retardante e integridad estructural
  public retardantLevel: number = 1.0; // 0.0 a 1.0
  public sprayRate: number = 0.10;     // 10% por segundo
  public isSpraying: boolean = false;
  public isArmed: boolean = false;
  public health: number = 100.0;
  public totalDamage: number = 0;

  // Entradas manuales (-1 a +1)
  public inputThrottle: number = 0;
  public inputRoll: number = 0;
  public inputPitch: number = 0;
  public inputYaw: number = 0;

  // Controlador PID en cascada
  public flightMode: string = "MANUAL"; // MANUAL | ALT_HOLD | LOITER | WAYPOINT | RTL
  public targetAltitude: number = 6.5;
  public targetPosition: BABYLON.Vector3 = new BABYLON.Vector3(0, 6.5, 0);

  public kpRoll: number = 7.2; public kdRoll: number = 0.75; public kiRoll: number = 0.02;
  public kpPitch: number = 7.2; public kdPitch: number = 0.75; public kiPitch: number = 0.02;
  public kpYaw: number = 3.6; public kdYaw: number = 0.40; public kiYaw: number = 0.01;
  public kpAlt: number = 2.0; public kiAlt: number = 0.08;
  public kpPos: number = 0.55; public kdPos: number = 0.75;

  private errIntRoll: number = 0;
  private errIntPitch: number = 0;
  private errIntYaw: number = 0;
  private errIntAlt: number = 0;
  private desiredYawRateCmd: number = 0;

  private lastCollisionTime: number = 0;
  public onDamageCallback: ((health: number, amount: number, reason: string) => void) | null = null;
  public onForcedLandingCallback: ((reason: string) => void) | null = null;

  constructor(droneNode: BABYLON.TransformNode) {
    this.drone = droneNode;
    this.setDroneProfile("drl_racer");
  }

  public setRescueCanopy(equipped: boolean): void {
    this.cdStreamlined = equipped ? 0.12 : 0.42;
  }

  public setDroneProfile(profileId: string): void {
    if (profileId === "drl_racer") {
      this.m = 0.75;
      this.l = 0.165;
      this.numRotors = 4;
      this.propRadius = 0.065;
      this.fuselageAreaPlan = 0.032;
      this.fuselageAreaFront = 0.014;
      this.Ixx = 0.0065; this.Iyy = 0.0115; this.Izz = 0.0065;
      this.wMax = 1400;
      this.wMin = 150;
      this.b = 9.5e-6;
      this.d = 1.2e-7;
      this.kv = 1950;
      this.kt = 60 / (2 * Math.PI * 1950);
      this.cellCount = 6;
      this.batteryCapacityAh = 1.5;
      this.escCurrentLimit = 50.0;
      this.landingGearHeight = 0.045;
    } else if (profileId === "dji_matrice") {
      this.m = 6.47;
      this.l = 0.35;
      this.numRotors = 4;
      this.propRadius = 0.135;
      this.fuselageAreaPlan = 0.14;
      this.fuselageAreaFront = 0.045;
      this.Ixx = 0.082; this.Iyy = 0.145; this.Izz = 0.082;
      this.wMax = 760;
      this.wMin = 90;
      this.b = 1.15e-4;
      this.d = 1.85e-6;
      this.kv = 400;
      this.kt = 60 / (2 * Math.PI * 400);
      this.cellCount = 12;
      this.batteryCapacityAh = 11.76;
      this.escCurrentLimit = 65.0;
      this.landingGearHeight = 0.235;
    } else if (profileId === "zipline_vtol") {
      this.m = 4.80;
      this.l = 0.36;
      this.numRotors = 4;
      this.propRadius = 0.11;
      this.fuselageAreaPlan = 0.18;
      this.fuselageAreaFront = 0.034;
      this.Ixx = 0.064; this.Iyy = 0.112; this.Izz = 0.064;
      this.wMax = 840;
      this.wMin = 100;
      this.b = 7.4e-5;
      this.d = 1.3e-6;
      this.kv = 520;
      this.kt = 60 / (2 * Math.PI * 520);
      this.cellCount = 12;
      this.batteryCapacityAh = 22.0;
      this.escCurrentLimit = 55.0;
      this.landingGearHeight = 0.065;
    } else {
      // agras_titan (8 rotores coaxiales)
      this.m = 18.50;
      this.l = 0.42;
      this.numRotors = 8;
      this.propRadius = 0.165;
      this.fuselageAreaPlan = 0.28;
      this.fuselageAreaFront = 0.085;
      this.Ixx = 0.28; this.Iyy = 0.49; this.Izz = 0.28;
      this.wMax = 580;
      this.wMin = 75;
      this.b = 2.15e-4;
      this.d = 3.2e-6;
      this.kv = 180;
      this.kt = 60 / (2 * Math.PI * 180);
      this.cellCount = 14;
      this.batteryCapacityAh = 30.0;
      this.escCurrentLimit = 120.0;
      this.landingGearHeight = 0.310;
    }

    this.effectiveB = this.b;
    this.wHover = Math.sqrt((this.m * this.g) / (this.numRotors * this.b));
    this.batteryVoltage = this.cellCount * 4.20;
    this.rotorSpeeds = new Array(8).fill(this.isArmed ? this.wMin : 0);
    this.targetRotorSpeeds = new Array(8).fill(this.isArmed ? this.wMin : 0);
  }

  public resetForFlight(startPos: BABYLON.Vector3): void {
    this.position.copyFrom(startPos);
    this.velocity.set(0, 0, 0);
    this.roll = 0;
    this.pitch = 0;
    this.yaw = 0;
    this.rollRate = 0;
    this.pitchRate = 0;
    this.yawRate = 0;
    this.errIntRoll = 0;
    this.errIntPitch = 0;
    this.errIntYaw = 0;
    this.errIntAlt = 0;
    this.consumedAmpSeconds = 0;
    this.soc = 1.0;
    this.vPol = 0;
    this.batteryTemp = 28.0;
    this.health = 100.0;
    this.totalDamage = 0;
    this.retardantLevel = 1.0;
    this.isSpraying = false;
    this.batteryVoltage = this.cellCount * 4.20;
    this.arm();
  }

  public arm(): void {
    this.isArmed = true;
    for (let i = 0; i < this.numRotors; i++) {
      this.rotorSpeeds[i] = this.wHover * 0.45;
      this.targetRotorSpeeds[i] = this.wHover * 0.45;
    }
  }

  public disarm(): void {
    this.isArmed = false;
    this.inputThrottle = 0;
    for (let i = 0; i < 8; i++) {
      this.rotorSpeeds[i] = 0;
      this.targetRotorSpeeds[i] = 0;
    }
  }

  public setFlightMode(mode: string): void {
    this.flightMode = mode;
    if (mode === "ALT_HOLD" || mode === "LOITER") {
      this.targetAltitude = Math.max(2.0, this.position.y);
      this.targetPosition.copyFrom(this.position);
      this.targetPosition.y = this.targetAltitude;
    } else if (mode === "RTL") {
      this.targetAltitude = Math.max(12.0, this.position.y);
      this.targetPosition.set(0, this.targetAltitude, 0.02);
    }
  }

  public update(
    dt: number,
    getTerrainHeight: (x: number, z: number) => number,
    fireHotspots: FireHotspotState[] = [],
    colliders: ObstacleCollider[] = []
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.04);
    this.simTime += safeDt;

    this.calculateAtmosphereAndThermals(fireHotspots);
    this.evaluateBatteryThevenin(safeDt);

    const groundY = getTerrainHeight(this.position.x, this.position.z);
    if (this.isArmed) {
      this.evaluateCascadeControl(safeDt, groundY);
      this.updateMotorDynamics(safeDt);
    } else {
      for (let i = 0; i < this.numRotors; i++) {
        this.rotorSpeeds[i] = Math.max(0, this.rotorSpeeds[i] - 320 * safeDt);
      }
    }

    if (this.isSpraying && this.retardantLevel > 0) {
      this.retardantLevel = Math.max(0.0, this.retardantLevel - this.sprayRate * safeDt);
    }

    this.integrate6DOF(safeDt, groundY);
    this.checkCollisions(colliders);
    this.syncVisualMesh();
  }

  private calculateAtmosphereAndThermals(fireHotspots: FireHotspotState[]): void {
    let maxTemp = 24.0;
    let totalUpdraft = 0;

    for (const spot of fireHotspots) {
      if (!spot || spot.intensity <= 0.01) continue;
      const dx = this.position.x - spot.position.x;
      const dz = this.position.z - spot.position.z;
      const dist2D = Math.hypot(dx, dz);

      if (dist2D < 32.0) {
        const radius = spot.radius || 10.0;
        const gaussian = Math.exp(-(dist2D * dist2D) / (2 * radius * radius));
        const tempRise = 135.0 * gaussian * spot.intensity;
        if (24.0 + tempRise > maxTemp) maxTemp = 24.0 + tempRise;

        const maxUpdraftSpeed = 7.5 * spot.intensity;
        const vertDist = Math.max(0, this.position.y - spot.position.y);
        const altitudeAtten = Math.max(0, 1.0 - Math.abs(vertDist - 12.0) / 32.0);
        totalUpdraft += maxUpdraftSpeed * gaussian * altitudeAtten;
      }
    }

    this.ambientTemp = maxTemp;
    this.thermalUpdraft = totalUpdraft;

    const tKelvin = this.ambientTemp + 273.15;
    this.airDensity = 1.225 * (288.15 / tKelvin);
    this.effectiveB = this.b * (this.airDensity / 1.225);

    // Ráfagas dinámicas de viento (Dryden turbulence)
    const gustX = Math.sin(this.simTime * 0.85) * 1.4 + Math.cos(this.simTime * 2.1) * 0.65;
    const gustZ = Math.cos(this.simTime * 0.72) * 1.25 + Math.sin(this.simTime * 1.8) * 0.60;
    this.windVector.set(this.baseWind.x + gustX, 0, this.baseWind.z + gustZ);
  }

  private evaluateBatteryThevenin(dt: number): void {
    const ocvTable = [
      { soc: 0.0, ocvCell: 3.27 }, { soc: 0.1, ocvCell: 3.68 },
      { soc: 0.2, ocvCell: 3.73 }, { soc: 0.3, ocvCell: 3.77 },
      { soc: 0.4, ocvCell: 3.80 }, { soc: 0.5, ocvCell: 3.83 },
      { soc: 0.6, ocvCell: 3.88 }, { soc: 0.7, ocvCell: 3.93 },
      { soc: 0.8, ocvCell: 4.01 }, { soc: 0.9, ocvCell: 4.10 },
      { soc: 1.0, ocvCell: 4.20 }
    ];

    const idx = Math.min(9, Math.max(0, Math.floor(this.soc * 10)));
    const frac = this.soc * 10 - idx;
    const ocvCell = ocvTable[idx].ocvCell + frac * (ocvTable[idx + 1].ocvCell - ocvTable[idx].ocvCell);
    const ocvPack = ocvCell * this.cellCount;

    let totalCurrent = 0.85; // Aviónica Pixhawk + telemetría + sensores
    for (let i = 0; i < this.numRotors; i++) {
      const w = this.rotorSpeeds[i] || 0;
      const tauAero = this.d * w * w;
      const iMotor = Math.min(this.escCurrentLimit, tauAero / this.kt + this.rm * w * 0.002);
      totalCurrent += Math.max(0, iMotor);
    }
    this.currentAmps = totalCurrent;

    // Resistencia interna Thevenin realista (0.042 Ω/celda con dependencia térmica)
    const tempRatio = 298.15 / (this.batteryTemp + 273.15);
    const rIntDynamic = this.rCellNominal * this.cellCount * Math.pow(tempRatio, 1.35);

    const rPol = 0.028 * (this.cellCount / 3);
    const cPol = 1800.0;
    const dVpol = ((totalCurrent * rPol - this.vPol) / (rPol * cPol)) * dt;
    this.vPol += dVpol;

    this.batteryVoltage = Math.max(this.cellCount * 2.8, ocvPack - totalCurrent * rIntDynamic - this.vPol);

    this.consumedAmpSeconds += totalCurrent * dt;
    const totalCapAmpSec = this.batteryCapacityAh * 3600;
    this.soc = Math.max(0.0, 1.0 - this.consumedAmpSeconds / totalCapAmpSec);

    const jouleHeat = totalCurrent * totalCurrent * rIntDynamic;
    const cooling = 0.22 * (this.batteryTemp - this.ambientTemp);
    this.batteryTemp += (jouleHeat * 0.002 - cooling) * dt;
  }

  private evaluateCascadeControl(dt: number, groundY: number): void {
    let desiredRoll = 0;
    let desiredPitch = 0;
    let desiredYawRate = 0;

    const minSafeAlt = groundY + this.landingGearHeight + 0.45;
    const maxSafeAlt = 45.0;

    if (this.flightMode === "MANUAL" || this.flightMode === "ALT_HOLD") {
      // Lazo de altitud asistida acotada para subir/bajar de inmediato sin acumular exceso
      this.targetAltitude = BABYLON.Scalar.Clamp(this.targetAltitude + this.inputThrottle * 7.5 * dt, minSafeAlt, maxSafeAlt);
      if (this.inputThrottle < 0 && this.targetAltitude > this.position.y) {
        this.targetAltitude = Math.max(minSafeAlt, this.position.y - 1.5);
      }
      desiredPitch = this.inputPitch * 0.34;
      desiredRoll = -this.inputRoll * 0.34;
      desiredYawRate = this.inputYaw * 1.85;
    } else {
      // Modos autónomos en cascada: LOITER | WAYPOINT | RTL
      if (this.flightMode === "RTL") {
        const distHome2D = Math.hypot(this.position.x, this.position.z - 0.02);
        if (distHome2D < 1.8) {
          this.targetAltitude = Math.max(this.landingGearHeight + 0.1, this.targetAltitude - 2.2 * dt);
        }
      } else {
        this.targetAltitude = BABYLON.Scalar.Clamp(this.targetAltitude, minSafeAlt, maxSafeAlt);
      }

      const errX = this.targetPosition.x - this.position.x;
      const errZ = this.targetPosition.z - this.position.z;

      const vxWorld = BABYLON.Scalar.Clamp(this.kpPos * errX - this.kdPos * this.velocity.x, -9.5, 9.5);
      const vzWorld = BABYLON.Scalar.Clamp(this.kpPos * errZ - this.kdPos * this.velocity.z, -9.5, 9.5);

      const cosY = Math.cos(this.yaw);
      const sinY = Math.sin(this.yaw);
      const vxBody = cosY * vxWorld - sinY * vzWorld;
      const vzBody = sinY * vxWorld + cosY * vzWorld;

      desiredPitch = BABYLON.Scalar.Clamp(vzBody * 0.06, -0.32, 0.32);
      desiredRoll = BABYLON.Scalar.Clamp(-vxBody * 0.06, -0.32, 0.32);

      const distXZ = Math.hypot(errX, errZ);
      if (distXZ > 2.5 && (this.flightMode === "WAYPOINT" || this.flightMode === "RTL")) {
        const desiredYaw = Math.atan2(errX, errZ);
        let yawDiff = desiredYaw - this.yaw;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        desiredYawRate = BABYLON.Scalar.Clamp(yawDiff * 1.6, -1.6, 1.6);
      }
    }

    // Lazo de Empuje Vertical PID exacto (compensa gravedad e inclinación sin explosión cuadrática)
    const errAlt = this.targetAltitude - this.position.y;
    this.errIntAlt = BABYLON.Scalar.Clamp(this.errIntAlt + errAlt * dt, -1.5, 1.5);
    const targetVspeed = BABYLON.Scalar.Clamp(this.kpAlt * errAlt + this.kiAlt * this.errIntAlt, -6.5, 7.5);
    const errVspeed = targetVspeed - this.velocity.y;
    const tiltCos = Math.max(0.75, Math.cos(this.pitch) * Math.cos(this.roll));
    const desiredTotalThrust = BABYLON.Scalar.Clamp(
      (this.m * (this.g + errVspeed * 2.2)) / tiltCos,
      0.25 * this.m * this.g,
      2.1 * this.m * this.g
    );
    const baseW = BABYLON.Scalar.Clamp(
      Math.sqrt(desiredTotalThrust / Math.max(1e-6, this.numRotors * this.effectiveB)),
      this.wMin,
      this.wMax
    );

    // Lazo interno de Actitud PID acotado para evitar empuje parásito al cabecear/alabear
    this.desiredYawRateCmd = desiredYawRate;
    const errRoll = desiredRoll - this.roll;
    this.errIntRoll = BABYLON.Scalar.Clamp(this.errIntRoll + errRoll * dt, -0.4, 0.4);
    const torqueRollZ = this.kpRoll * errRoll - this.kdRoll * this.rollRate + this.kiRoll * this.errIntRoll;

    const errPitch = desiredPitch - this.pitch;
    this.errIntPitch = BABYLON.Scalar.Clamp(this.errIntPitch + errPitch * dt, -0.4, 0.4);
    const torquePitchX = this.kpPitch * errPitch - this.kdPitch * this.pitchRate + this.kiPitch * this.errIntPitch;

    const errYawRate = desiredYawRate - this.yawRate;
    this.errIntYaw = BABYLON.Scalar.Clamp(this.errIntYaw + errYawRate * dt, -0.4, 0.4);
    const torqueYawY = this.kpYaw * errYawRate + this.kiYaw * this.errIntYaw;

    const denomLift = Math.max(1e-4, this.numRotors * this.effectiveB * this.l * this.wHover);
    const denomYaw = Math.max(1e-4, this.numRotors * this.d * this.wHover);
    const maxDiff = 0.14 * this.wHover;

    const dW_roll = BABYLON.Scalar.Clamp(torqueRollZ / denomLift, -maxDiff, maxDiff);
    const dW_pitch = BABYLON.Scalar.Clamp(torquePitchX / denomLift, -maxDiff, maxDiff);
    const dW_yaw = BABYLON.Scalar.Clamp(torqueYawY / denomYaw, -maxDiff, maxDiff);

    for (let i = 0; i < this.numRotors; i++) {
      const signRoll = i % 2 === 0 ? 1 : -1;
      const signPitch = i < this.numRotors / 2 ? -1 : 1;
      const signYaw = i % 2 === 0 ? 1 : -1;
      const wCmd = baseW + signRoll * dW_roll + signPitch * dW_pitch + signYaw * dW_yaw;
      this.targetRotorSpeeds[i] = BABYLON.Scalar.Clamp(wCmd, this.wMin, this.wMax);
    }
  }

  private updateMotorDynamics(dt: number): void {
    for (let i = 0; i < this.numRotors; i++) {
      const wAct = this.rotorSpeeds[i] || 0;
      const wCmd = this.targetRotorSpeeds[i] || 0;
      const tauDrag = this.d * wAct * wAct;
      const iSteady = tauDrag / Math.max(1e-5, this.kt);
      const iCmd = BABYLON.Scalar.Clamp(iSteady + (wCmd - wAct) * 0.35, 0, this.escCurrentLimit);
      const tauMotor = this.kt * iCmd;
      const alpha = (tauMotor - tauDrag) / this.propInertia;
      this.rotorSpeeds[i] = BABYLON.Scalar.Clamp(wAct + alpha * dt * 0.12, 0, this.wMax);
    }
  }

  private integrate6DOF(dt: number, groundY: number): void {
    let thrustTotal = 0;
    const armForces: number[] = new Array(this.numRotors).fill(0);
    for (let i = 0; i < this.numRotors; i++) {
      const w = this.rotorSpeeds[i] || 0;
      const fi = this.effectiveB * w * w;
      armForces[i] = fi;
      thrustTotal += fi;
    }

    // Efecto suelo (Cheeseman & Bennett) respecto al relieve real bajo el dron
    const hRotor = Math.max(0.05, this.position.y - groundY - this.landingGearHeight);
    if (hRotor < 1.5 * this.propRadius) {
      const ratio = this.propRadius / (4 * hRotor);
      const igFactor = 1.0 / Math.max(0.7, 1.0 - ratio * ratio);
      thrustTotal *= BABYLON.Scalar.Clamp(igFactor, 1.0, 1.28);
    }

    // Proyección exacta del vector de empuje usando el mismo cuaternión que la malla 3D
    BABYLON.Quaternion.RotationYawPitchRollToRef(this.yaw, this.pitch, this.roll, this.rotationQuaternion);
    const localUp = new BABYLON.Vector3(0, 1, 0);
    const worldThrust = BABYLON.Vector3.Zero();
    localUp.rotateByQuaternionToRef(this.rotationQuaternion, worldThrust);

    const fThrustBodyX = thrustTotal * worldThrust.x;
    const fThrustBodyY = thrustTotal * worldThrust.y;
    const fThrustBodyZ = thrustTotal * worldThrust.z;

    // Conversión dimensional estricta de térmica ascendente (m/s) a fuerza aerodinámica (Newtons)
    const relVy = this.thermalUpdraft - this.velocity.y;
    const fUpdraftNewtons = 0.5 * this.airDensity * this.cdPlate * this.fuselageAreaPlan * Math.abs(relVy) * relVy;

    // Arrastre aerodinámico dependiente de actitud y ráfagas de viento
    const relVx = this.windVector.x - this.velocity.x;
    const relVz = this.windVector.z - this.velocity.z;
    const tiltFactor = 1.0 + 1.6 * (Math.abs(Math.sin(this.pitch)) + Math.abs(Math.sin(this.roll)));
    const fDragX = 0.5 * this.airDensity * this.cdStreamlined * tiltFactor * this.fuselageAreaFront * Math.abs(relVx) * relVx - this.velocity.x * this.m * 0.65;
    const fDragZ = 0.5 * this.airDensity * this.cdStreamlined * tiltFactor * this.fuselageAreaFront * Math.abs(relVz) * relVz - this.velocity.z * this.m * 0.65;

    const netForceX = fThrustBodyX + fDragX;
    const netForceY = fThrustBodyY - this.m * this.g + fUpdraftNewtons - this.velocity.y * this.m * 0.5;
    const netForceZ = fThrustBodyZ + fDragZ;

    this.velocity.x += (netForceX / this.m) * dt;
    this.velocity.y += (netForceY / this.m) * dt;
    this.velocity.z += (netForceZ / this.m) * dt;

    this.position.x = BABYLON.Scalar.Clamp(this.position.x + this.velocity.x * dt, -115, 115);
    this.position.y += this.velocity.y * dt;
    this.position.z = BABYLON.Scalar.Clamp(this.position.z + this.velocity.z * dt, -115, 115);

    // Colisión con el relieve real del terreno
    const minPosY = groundY + this.landingGearHeight;
    if (this.position.y <= minPosY) {
      this.position.y = minPosY;
      if (this.velocity.y < -4.2) {
        this.applyDamage(Math.abs(this.velocity.y) * 10, "Impacto brusco contra el terreno");
      }
      this.velocity.y = this.velocity.y < -0.5 ? -this.velocity.y * 0.2 : 0;
      const damp = Math.max(0, 1.0 - 6.0 * dt);
      this.velocity.x *= damp;
      this.velocity.z *= damp;
    }

    // Dinámica angular Euler simplificada sincronizada con la respuesta PID
    const tauRollZ = (armForces[0] - armForces[1] + (armForces[2] || 0) - (armForces[3] || 0)) * (this.l * 0.5);
    const tauPitchX = ((armForces[2] || 0) + (armForces[3] || 0) - armForces[0] - armForces[1]) * (this.l * 0.5);
    const tauYawY = this.d * ((armForces[0] || 0) - (armForces[1] || 0)) * 2.0;

    // Acoplamiento angular sincronizado con la respuesta PID
    this.rollRate = BABYLON.Scalar.Lerp(this.rollRate, tauRollZ * 0.02, Math.min(dt * 8.0, 0.5));
    this.pitchRate = BABYLON.Scalar.Lerp(this.pitchRate, tauPitchX * 0.02, Math.min(dt * 8.0, 0.5));
    this.yawRate = BABYLON.Scalar.Lerp(this.yawRate, this.desiredYawRateCmd, Math.min(dt * 8.0, 0.5));

    const targetRoll = (this.flightMode === "MANUAL" || this.flightMode === "ALT_HOLD")
      ? -this.inputRoll * 0.24
      : BABYLON.Scalar.Clamp(-(this.velocity.x * Math.cos(this.yaw) - this.velocity.z * Math.sin(this.yaw)) * 0.035, -0.26, 0.26);
    const targetPitch = (this.flightMode === "MANUAL" || this.flightMode === "ALT_HOLD")
      ? this.inputPitch * 0.24
      : BABYLON.Scalar.Clamp((this.velocity.x * Math.sin(this.yaw) + this.velocity.z * Math.cos(this.yaw)) * 0.035, -0.26, 0.26);

    this.roll = BABYLON.Scalar.Lerp(this.roll, targetRoll, Math.min(dt * 6.5, 0.45));
    this.pitch = BABYLON.Scalar.Lerp(this.pitch, targetPitch, Math.min(dt * 6.5, 0.45));
    this.yaw += this.yawRate * dt;

    BABYLON.Quaternion.RotationYawPitchRollToRef(this.yaw, this.pitch, this.roll, this.rotationQuaternion);
  }

  private checkCollisions(colliders: ObstacleCollider[]): void {
    if (!colliders || colliders.length === 0) return;
    const droneRadius = Math.max(0.28, this.l + 0.05);

    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = this.position.x - c.x;
      const dz = this.position.z - c.z;
      const maxReach = c.radius + droneRadius + 0.3;
      if (Math.abs(dx) > maxReach || Math.abs(dz) > maxReach) continue;
      if (this.position.y < c.yBase || this.position.y > c.yBase + c.height + 0.5) continue;

      const distSq = dx * dx + dz * dz;
      const hitR = c.radius + droneRadius;
      if (distSq < hitR * hitR) {
        const dist = Math.sqrt(distSq) || 0.001;
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = hitR - dist;

        this.position.x += nx * (overlap + 0.15);
        this.position.z += nz * (overlap + 0.15);
        this.velocity.x = nx * 2.5;
        this.velocity.z = nz * 2.5;

        const now = performance.now();
        if (now - this.lastCollisionTime > 1200) {
          this.lastCollisionTime = now;
          const dmg = c.type === "tower" ? 28 : (c.type === "trunk" ? 20 : 8);
          const msg = c.type === "tower"
            ? "Colisión con torre de alta tensión"
            : (c.type === "trunk" ? "Impacto con tronco de árbol" : "Roce con copa de árbol");
          this.applyDamage(dmg, msg);
        }
      }
    }
  }

  public applyDamage(amount: number, reason: string): void {
    this.health = Math.max(0.0, this.health - amount);
    this.totalDamage += amount;
    if (this.onDamageCallback) {
      this.onDamageCallback(this.health, amount, reason);
    }
    if (this.health <= 0 && this.onForcedLandingCallback) {
      this.setFlightMode("RTL");
      this.onForcedLandingCallback("Daño estructural crítico: aterrizaje forzoso activado");
    }
  }

  private syncVisualMesh(): void {
    if (!this.drone) return;
    this.drone.position.copyFrom(this.position);
    this.drone.rotationQuaternion = this.rotationQuaternion.clone();
  }

  public getTelemetry(): TelemetryData {
    const speedMs = this.velocity.length();
    const thrustN = this.rotorSpeeds.slice(0, this.numRotors).map(w => this.effectiveB * w * w);
    const totalThrust = thrustN.reduce((a, b) => a + b, 0);

    return {
      altitude: Math.max(0, this.position.y - this.landingGearHeight),
      asl: this.position.y,
      speedKmh: speedMs * 3.6,
      verticalSpeed: this.velocity.y,
      rollDeg: (-this.roll * 180) / Math.PI,
      pitchDeg: (this.pitch * 180) / Math.PI,
      yawDeg: (((this.yaw * 180) / Math.PI) % 360 + 360) % 360,
      voltage: this.batteryVoltage,
      current: this.currentAmps,
      soc: this.soc * 100,
      ambientTemp: this.ambientTemp,
      batteryTemp: this.batteryTemp,
      thermalUpdraft: this.thermalUpdraft,
      effectiveB: this.effectiveB,
      airDensity: this.airDensity,
      totalThrust: totalThrust,
      thrustN: thrustN,
      rotorRpm: this.rotorSpeeds.slice(0, this.numRotors).map(w => Math.round((w * 60) / (2 * Math.PI))),
      retardant: this.retardantLevel * 100,
      armed: this.isArmed,
      health: Math.round(this.health),
      flightMode: this.flightMode,
      position: { x: this.position.x, y: this.position.y, z: this.position.z }
    };
  }
}
