/**
 * Máquina de Estados STEAM (M -> S -> E -> T -> A), Autoguardado y Emisión de Eventos Estandarizados
 *
 * - Secuencia de fases: M (Matemáticas) -> S (Ciencias) -> E (Ingeniería) -> T (Tecnología) -> A (Arte & Diseño).
 * - Emisión estandarizada de eventos: matematicas_intento, ciencia_intento, objeto_colocado, programa_ejecutado
 *   con proyecto_id: "dron-simulador-zd550-forestal".
 * - Persistencia en localStorage + sincronización REST (/api/progress, /api/events, /api/flight-log) para Modo Profesor (?alumno=ID).
 */

export interface PhaseData {
  unlocked: boolean;
  completed: boolean;
  score: number;
  attempts: number;
}

export interface SteamState {
  currentPhase: string;
  studentId: string;
  proyecto_id: string;
  phaseData: { [key: string]: PhaseData };
  assembledPartKeys: string[];
  rescueCanopyEquipped: boolean;
  lastUpdated: string;
}

export interface FlightLogRecord {
  flightId: string;
  studentId: string;
  proyecto_id: string;
  droneModel: string;
  date: string;
  durationSeconds: number;
  finalHealth: number;
  score: number;
  firesExtinguished: number;
  waypointsVisited: number;
  success: boolean;
}

export class SteamStateMachine {
  public studentId: string;
  public isTeacherMode: boolean = false;
  public state: SteamState;
  public phaseOrder: string[] = ["M", "S", "E", "T", "A"];
  public proyectoId: string = "dron-simulador-zd550-forestal";

  constructor() {
    const detected = this.detectStudentId();
    this.studentId = detected.id;
    this.isTeacherMode = detected.fromQuery;
    this.state = this.loadState();
  }

  private detectStudentId(): { id: string; fromQuery: boolean } {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("alumno") || params.get("student") || params.get("studentId");
      if (q && q.trim().length > 0) {
        return { id: q.trim(), fromQuery: true };
      }
    }
    return { id: "ALUMNO_LOCAL", fromQuery: false };
  }

  private loadState(): SteamState {
    const key = `steam_progress_${this.studentId}`;
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem(key);
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (parsed && parsed.phaseData) {
            return {
              currentPhase: parsed.currentPhase || "M",
              studentId: this.studentId,
              proyecto_id: this.proyectoId,
              phaseData: parsed.phaseData,
              assembledPartKeys: Array.isArray(parsed.assembledPartKeys) ? parsed.assembledPartKeys : [],
              rescueCanopyEquipped: Boolean(parsed.rescueCanopyEquipped),
              lastUpdated: parsed.lastUpdated || new Date().toISOString()
            };
          }
        } catch (e) {
          console.warn("Error cargando estado STEAM local:", e);
        }
      }
    }

    return {
      currentPhase: "M",
      studentId: this.studentId,
      proyecto_id: this.proyectoId,
      phaseData: {
        M: { unlocked: true, completed: false, score: 0, attempts: 0 },
        S: { unlocked: false, completed: false, score: 0, attempts: 0 },
        E: { unlocked: false, completed: false, score: 0, attempts: 0 },
        T: { unlocked: false, completed: false, score: 0, attempts: 0 },
        A: { unlocked: false, completed: false, score: 0, attempts: 0 }
      },
      assembledPartKeys: [],
      rescueCanopyEquipped: false,
      lastUpdated: new Date().toISOString()
    };
  }

  public async syncFromServer(): Promise<void> {
    if (typeof window === "undefined") return;
    try {
      const res = await fetch(`/api/progress?studentId=${encodeURIComponent(this.studentId)}`);
      if (!res.ok) return;
      const remote = await res.json();
      if (remote && remote.phaseData && remote.lastUpdated) {
        if (!this.state.lastUpdated || remote.lastUpdated > this.state.lastUpdated) {
          this.state = {
            ...this.state,
            ...remote,
            studentId: this.studentId,
            proyecto_id: this.proyectoId
          };
          localStorage.setItem(`steam_progress_${this.studentId}`, JSON.stringify(this.state));
        }
      }
    } catch {
      // Offline fallback silencioso
    }
  }

  public saveState(): void {
    this.state.lastUpdated = new Date().toISOString();
    if (typeof window !== "undefined") {
      const key = `steam_progress_${this.studentId}`;
      localStorage.setItem(key, JSON.stringify(this.state));

      fetch("/api/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: this.studentId,
          proyecto_id: this.proyectoId,
          state: this.state
        })
      }).catch(() => {});
    }
  }

  public saveAssemblyProgress(keys: string[]): void {
    this.state.assembledPartKeys = keys;
    this.saveState();
  }

  public canAccessPhase(phase: string): boolean {
    const p = phase.toUpperCase();
    return Boolean(this.state.phaseData[p]?.unlocked);
  }

  public completePhase(phase: string, score: number = 100): boolean {
    const p = phase.toUpperCase();
    if (!this.state.phaseData[p]) return false;

    this.state.phaseData[p].unlocked = true;
    this.state.phaseData[p].completed = true;
    this.state.phaseData[p].score = Math.max(this.state.phaseData[p].score, score);
    this.state.phaseData[p].attempts++;

    const currentIdx = this.phaseOrder.indexOf(p);
    if (currentIdx !== -1 && currentIdx < this.phaseOrder.length - 1) {
      const nextPhase = this.phaseOrder[currentIdx + 1];
      this.state.phaseData[nextPhase].unlocked = true;
      this.state.currentPhase = nextPhase;
    }

    this.saveState();
    return true;
  }

  public emitEvent(eventType: string, phase: string, data: any): void {
    const payload = {
      event_type: eventType,
      proyecto_id: this.proyectoId,
      student_id: this.studentId,
      studentId: this.studentId,
      phase: phase.toUpperCase(),
      timestamp: new Date().toISOString(),
      payload: data
    };

    if (typeof window !== "undefined") {
      const eventLogKey = `event_log_${this.studentId}`;
      try {
        const logs = JSON.parse(localStorage.getItem(eventLogKey) || "[]");
        logs.push(payload);
        if (logs.length > 200) logs.shift();
        localStorage.setItem(eventLogKey, JSON.stringify(logs));
      } catch {
        // ignore storage quota errors
      }

      fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).catch(() => {});
    }
  }

  public emitMatematicasIntento(data: any): void {
    this.emitEvent("matematicas_intento", "M", data);
  }

  public emitCienciaIntento(data: any): void {
    this.emitEvent("ciencia_intento", "S", data);
  }

  public emitObjetoColocado(data: any): void {
    this.emitEvent("objeto_colocado", "E", data);
  }

  public emitProgramaEjecutado(data: any): void {
    this.emitEvent("programa_ejecutado", "T", data);
  }

  public saveFlightLog(record: Omit<FlightLogRecord, "studentId" | "proyecto_id">): FlightLogRecord {
    const fullRecord: FlightLogRecord = {
      ...record,
      studentId: this.studentId,
      proyecto_id: this.proyectoId
    };
    if (typeof window !== "undefined") {
      const key = `flight_logs_${this.studentId}`;
      try {
        const logs: FlightLogRecord[] = JSON.parse(localStorage.getItem(key) || "[]");
        logs.unshift(fullRecord);
        if (logs.length > 60) logs.pop();
        localStorage.setItem(key, JSON.stringify(logs));
      } catch {
        // ignore
      }
      fetch("/api/flight-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fullRecord)
      }).catch(() => {});
    }
    return fullRecord;
  }

  public getFlightLogs(): FlightLogRecord[] {
    if (typeof window === "undefined") return [];
    try {
      return JSON.parse(localStorage.getItem(`flight_logs_${this.studentId}`) || "[]");
    } catch {
      return [];
    }
  }
}
