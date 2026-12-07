import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const DATA_DIR = path.join(process.cwd(), ".data");
const LOGS_FILE = path.join(DATA_DIR, "flight_logs.json");
const memoryLogs: any[] = [];

function readLogs(): any[] {
  try {
    if (fs.existsSync(LOGS_FILE)) {
      const raw = fs.readFileSync(LOGS_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // fallback
  }
  return [...memoryLogs];
}

function writeLogs(logs: any[]) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(LOGS_FILE, JSON.stringify(logs, null, 2), "utf-8");
  } catch {
    // ignore read-only fs
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const studentId = searchParams.get("studentId") || searchParams.get("alumno");
  let results = readLogs();
  if (studentId) {
    results = results.filter((l: any) => l.studentId === studentId || l.student_id === studentId);
  }
  return NextResponse.json(results);
}

export async function POST(request: Request) {
  try {
    const record = await request.json();
    const normalized = {
      ...record,
      proyecto_id: record.proyecto_id || "dron-simulador-zd550-forestal",
      studentId: record.studentId || record.student_id || "ALUMNO_LOCAL",
      date: record.date || new Date().toISOString(),
    };
    const logs = readLogs();
    logs.unshift(normalized);
    if (logs.length > 200) logs.pop();
    memoryLogs.length = 0;
    memoryLogs.push(...logs);
    writeLogs(logs);
    return NextResponse.json({ success: true, record: normalized });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
