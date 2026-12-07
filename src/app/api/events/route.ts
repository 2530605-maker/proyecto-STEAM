import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const DATA_DIR = path.join(process.cwd(), ".data");
const EVENTS_FILE = path.join(DATA_DIR, "events.json");
const memoryEvents: any[] = [];

function readEvents(): any[] {
  try {
    if (fs.existsSync(EVENTS_FILE)) {
      const raw = fs.readFileSync(EVENTS_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // fallback to memory store
  }
  return [...memoryEvents];
}

function writeEvents(events: any[]) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(EVENTS_FILE, JSON.stringify(events, null, 2), "utf-8");
  } catch {
    // ignore read-only fs (e.g. serverless host)
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const studentId = searchParams.get("studentId") || searchParams.get("alumno");
  let results = readEvents();
  if (studentId) {
    results = results.filter(
      (e: any) => e.studentId === studentId || e.student_id === studentId
    );
  }
  return NextResponse.json(results);
}

export async function POST(request: Request) {
  try {
    const payload = await request.json();
    const normalized = {
      ...payload,
      event_type: payload.event_type || payload.event || "unknown",
      proyecto_id: payload.proyecto_id || "dron-simulador-zd550-forestal",
      student_id: payload.student_id || payload.studentId || "ALUMNO_LOCAL",
      studentId: payload.studentId || payload.student_id || "ALUMNO_LOCAL",
      timestamp: payload.timestamp || new Date().toISOString(),
    };
    const events = readEvents();
    events.push(normalized);
    if (events.length > 500) events.shift();
    memoryEvents.length = 0;
    memoryEvents.push(...events);
    writeEvents(events);
    return NextResponse.json({ success: true, count: events.length, event: normalized });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
