import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const DATA_DIR = path.join(process.cwd(), ".data");
const PROGRESS_FILE = path.join(DATA_DIR, "progress.json");
const memoryProgress: { [studentId: string]: any } = {};

function readProgress(): { [studentId: string]: any } {
  try {
    if (fs.existsSync(PROGRESS_FILE)) {
      const raw = fs.readFileSync(PROGRESS_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // fallback to memory store
  }
  return memoryProgress;
}

function writeProgress(store: { [studentId: string]: any }) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PROGRESS_FILE, JSON.stringify(store, null, 2), "utf-8");
  } catch {
    // ignore read-only fs
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const studentId = searchParams.get("studentId") || searchParams.get("alumno") || "ALUMNO_LOCAL";
  const store = readProgress();
  const data = store[studentId] || {
    studentId,
    proyecto_id: "dron-simulador-zd550-forestal",
    currentPhase: "M",
    phaseData: {
      M: { unlocked: true, completed: false, score: 0, attempts: 0 },
      S: { unlocked: false, completed: false, score: 0, attempts: 0 },
      E: { unlocked: false, completed: false, score: 0, attempts: 0 },
      T: { unlocked: false, completed: false, score: 0, attempts: 0 },
      A: { unlocked: false, completed: false, score: 0, attempts: 0 },
    },
  };
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const studentId = body.studentId || body.student_id || "ALUMNO_LOCAL";
    const store = readProgress();
    store[studentId] = body.state || body;
    memoryProgress[studentId] = store[studentId];
    writeProgress(store);
    return NextResponse.json({ success: true, message: "Progreso guardado correctamente", studentId });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
