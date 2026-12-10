/**
 * 운동·체중 기록(workout_logs 테이블) 도구: list_workouts, log_workout. 우유와 만두가 쓴다.
 */
import type { ToolDef } from "@/lib/llm";
import { kstDay } from "@/lib/chat";
import { supabaseRequest } from "@/lib/supabase";

export interface WorkoutRow {
  performed_on: string;
  kind: string;
  duration_min: number | null;
  intensity: number | null;
  body_weight_kg: number | string | null;
  note: string | null;
}

const COLUMNS = "performed_on,kind,duration_min,intensity,body_weight_kg,note";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_KIND = 50;
const MAX_NOTE = 500;
const MAX_DAYS = 90;

/** 조회 도구(위임받은 우유도 쓴다) */
export const WORKOUT_READ_TOOLS: ToolDef[] = [
  {
    name: "list_workouts",
    description:
      "최근 운동·체중 기록과 요약(운동한 날 수, 총 시간, 최근 체중)을 조회한다. 주간 점검이나 목표 대비 확인에 쓴다.",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: `오늘 포함 최근 며칠(선택, 1~${MAX_DAYS}, 기본 7)` },
      },
    },
  },
];

/** 기록 도구. 사용자가 운동·체중을 말했을 때 쓴다. */
export const WORKOUT_WRITE_TOOLS: ToolDef[] = [
  {
    name: "log_workout",
    description:
      "운동이나 체중을 기록한다. 사용자가 '오늘 30분 걸었어', '체중 58.2kg'처럼 기록할 내용을 말했을 때 호출한다. 체중만 기록할 때 kind는 '체중'.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", description: "운동 종류(예: 걷기, 필라테스, 스트레칭) 또는 '체중'" },
        date: { type: "string", description: "날짜 YYYY-MM-DD(선택, 기본 오늘)" },
        duration_min: { type: "integer", description: "운동 시간(분, 선택)" },
        intensity: { type: "integer", enum: [1, 2, 3], description: "체감 강도 1(가벼움)~3(힘듦), 선택" },
        body_weight_kg: { type: "number", description: "체중 kg(선택)" },
        note: { type: "string", description: `메모(선택, 예: 발목 시큰함). 최대 ${MAX_NOTE}자` },
      },
      required: ["kind"],
    },
  },
];

function optionalNumber(value: unknown, field: string, min: number, max: number, integer: boolean): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || (integer && !Number.isInteger(value))) {
    throw new Error(`${field}는 ${integer ? "정수" : "숫자"}여야 합니다.`);
  }
  if (value < min || value > max) throw new Error(`${field}는 ${min}~${max} 사이여야 합니다.`);
  return value;
}

/** YYYY-MM-DD에서 n일 전 */
function daysBefore(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

async function listWorkouts(input: Record<string, unknown>): Promise<string> {
  const days = optionalNumber(input.days, "days", 1, MAX_DAYS, true) ?? 7;
  const today = kstDay();
  const since = daysBefore(today, days - 1);
  const response = await supabaseRequest("workout_logs", {
    query: `select=${COLUMNS}&performed_on=gte.${since}&order=performed_on.asc,created_at.asc`,
  });
  const rows = (await response.json()) as WorkoutRow[];
  const scope = `${since} ~ ${today}`;
  if (rows.length === 0) return `[${scope}] 기록이 없습니다.`;

  const exercise = rows.filter((r) => r.kind !== "체중");
  const activeDays = new Set(exercise.map((r) => r.performed_on)).size;
  const totalMin = exercise.reduce((sum, r) => sum + (r.duration_min ?? 0), 0);
  const weights = rows.filter((r) => r.body_weight_kg !== null);
  const lastWeight = weights.at(-1);

  const lines = rows.map((r) => {
    const parts = [
      r.duration_min ? `${r.duration_min}분` : null,
      r.intensity ? `강도 ${r.intensity}` : null,
      r.body_weight_kg !== null ? `${Number(r.body_weight_kg)}kg` : null,
      r.note,
    ].filter(Boolean);
    return `- ${r.performed_on} ${r.kind}${parts.length ? ` (${parts.join(", ")})` : ""}`;
  });
  const summary = `요약: 운동한 날 ${activeDays}일, 총 ${totalMin}분${
    lastWeight ? `, 최근 체중 ${Number(lastWeight.body_weight_kg)}kg(${lastWeight.performed_on})` : ""
  }`;
  return [`[운동·체중 기록 ${scope}]`, ...lines, summary].join("\n");
}

async function logWorkout(input: Record<string, unknown>): Promise<string> {
  const kind = typeof input.kind === "string" ? input.kind.trim() : "";
  if (!kind || kind.length > MAX_KIND) throw new Error(`kind는 1~${MAX_KIND}자 문자열이어야 합니다.`);
  const date = input.date === undefined || input.date === null || input.date === "" ? kstDay() : input.date;
  if (typeof date !== "string" || !DATE_RE.test(date)) throw new Error("date는 YYYY-MM-DD 형식이어야 합니다.");
  const note = input.note === undefined || input.note === null ? undefined : String(input.note).trim();
  if (note && note.length > MAX_NOTE) throw new Error(`note는 ${MAX_NOTE}자 이하여야 합니다.`);

  const row: Record<string, unknown> = { kind, performed_on: date };
  const duration = optionalNumber(input.duration_min, "duration_min", 1, 600, true);
  const intensity = optionalNumber(input.intensity, "intensity", 1, 3, true);
  const weight = optionalNumber(input.body_weight_kg, "body_weight_kg", 20, 300, false);
  if (duration !== undefined) row.duration_min = duration;
  if (intensity !== undefined) row.intensity = intensity;
  if (weight !== undefined) row.body_weight_kg = Math.round(weight * 10) / 10;
  if (note) row.note = note;

  await supabaseRequest("workout_logs", { method: "POST", body: row, prefer: "return=minimal" });
  const detail = [duration ? `${duration}분` : null, weight !== undefined ? `${row.body_weight_kg}kg` : null]
    .filter(Boolean)
    .join(", ");
  return `기록 완료: ${date} ${kind}${detail ? ` (${detail})` : ""}`;
}

export async function runWorkoutTool(name: string, input: Record<string, unknown>): Promise<string> {
  if (name === "list_workouts") return listWorkouts(input);
  if (name === "log_workout") return logWorkout(input);
  throw new Error(`알 수 없는 도구입니다: ${name}`);
}
