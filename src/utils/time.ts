import type { DoseSlot, DoseLog } from "../types";
import { t, formatTime } from "../i18n";

/**
 * Get icon name based on the slot's hour
 * 5 ≤ h < 11 → sunrise
 * 11 ≤ h < 16 → sun
 * 16 ≤ h < 21 → sunset
 * else → moon
 */
export function getIconForTime(
  time: string,
): "sunrise" | "sun" | "sunset" | "moon" {
  const hour = parseInt(time.split(":")[0], 10);

  if (hour >= 5 && hour < 11) return "sunrise";
  if (hour >= 11 && hour < 16) return "sun";
  if (hour >= 16 && hour < 21) return "sunset";
  return "moon";
}

/**
 * Convert time string "HH:MM" to minutes since midnight
 */
export function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * Get current time as minutes since midnight
 */
export function getCurrentMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

/**
 * 시간이 순서를 정한다 — 수동 `order`는 두지 않는다. 같은 시각이 겹칠 수 있으므로
 * `createdAt` tiebreaker로 순서를 못 박는다. 이게 없으면 같은 시각 슬롯의 순서가
 * 렌더마다 흔들린다.
 */
export function sortSlotsByTime(slots: DoseSlot[]): DoseSlot[] {
  return [...slots].sort(
    (a, b) =>
      timeToMinutes(a.time) - timeToMinutes(b.time) ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

/** 다음 시간대 시각이 이만큼 안으로 다가오면 미리 먹을 수 있게 넘겨준다. */
export const EARLY_DOSE_MINUTES = 60;
/** 시간대 시각에서 이만큼 지나도 체크가 없으면 "챙기셨어요?"를 묻는다. */
export const REMINDER_DELAY_MINUTES = 60;

/**
 * 복용일이 시작되는 시각(자정부터의 분). 하루는 자정이 아니라 첫 시간대 시각
 * 1시간 전에 시작한다 — 새벽 1시에 먹은 취침 전 약은 전날 기록이고, 6시 반에
 * 미리 먹은 7시 아침 약은 오늘 기록이다. 첫 시간대가 자정 직후면 자정에서 멈춘다.
 */
export function doseDayStartMinutes(slots: DoseSlot[]): number {
  const first = sortSlotsByTime(slots)[0];
  if (!first) return 0;
  return Math.max(0, timeToMinutes(first.time) - EARLY_DOSE_MINUTES);
}

/** 지금이 속한 복용일 "YYYY-MM-DD". 복용일 시작 전이면 전날이다. */
export function getDoseDay(slots: DoseSlot[], now: Date = new Date()): string {
  const minutes = now.getHours() * 60 + now.getMinutes();
  return minutes < doseDayStartMinutes(slots)
    ? formatDate(addDays(now, -1))
    : formatDate(now);
}

/**
 * 복용일의 "HH:MM"을 실제 시각으로. 복용일 시작보다 이른 시각은 이튿날 새벽이다
 * (취침 전 약을 새벽 0:30에 먹었다고 고치면 그다음 날짜의 0:30).
 */
export function doseTimeToDate(
  doseDay: string,
  time: string,
  slots: DoseSlot[],
): Date {
  const at = new Date(`${doseDay}T00:00:00`);
  const minutes = timeToMinutes(time);
  at.setHours(0, minutes, 0, 0);
  if (minutes < doseDayStartMinutes(slots)) at.setDate(at.getDate() + 1);
  return at;
}

/**
 * 복용일 자정부터 몇 분 뒤에 이 시간대의 확인 알림을 보낼지. 시각 + 1시간이되,
 * 다음 시간대 시각이 먼저 오면 그때 보낸다. 마지막 시간대는 이튿날로 넘어갈 수 있다.
 */
export function reminderMinutes(slot: DoseSlot, slots: DoseSlot[]): number {
  const sorted = sortSlotsByTime(slots);
  const next = sorted[sorted.findIndex((s) => s.id === slot.id) + 1];
  const fire = doseDayMinutes(slot.time, slots) + REMINDER_DELAY_MINUTES;
  if (!next) return fire;
  return Math.min(fire, doseDayMinutes(next.time, slots));
}

// 복용일 기준 분: 복용일 시작보다 이른 시각은 이튿날로 본다.
function doseDayMinutes(time: string, slots: DoseSlot[]): number {
  const minutes = timeToMinutes(time);
  return minutes < doseDayStartMinutes(slots) ? minutes + 24 * 60 : minutes;
}

/**
 * 그 날짜에 실제로 존재했던 슬롯들(시간순). 캘린더의 분모와 스트릭 판정이 이걸 쓴다.
 * "지금의 슬롯 목록"으로 과거를 판정하면, 슬롯을 하나 추가하는 순간 지난달 전체가
 * 그 슬롯을 안 먹은 "덜 챙긴 날"로 물든다 — 슬롯이 생기기 전 날짜에는 소급하지 않는다.
 *
 * createdAt은 UTC ISO라 그대로 자르면 시차가 있는 지역에서 하루 어긋난다. 로컬
 * 날짜로 환산해 비교한다. 삭제된 슬롯은 과거에서도 빠지는데, 이는 기존 동작 그대로다.
 */
export function slotsForDate(slots: DoseSlot[], date: string): DoseSlot[] {
  return sortSlotsByTime(
    slots.filter(
      (s) => !s.deletedAt && formatDate(new Date(s.createdAt)) <= date,
    ),
  );
}

/**
 * 지금 차례인 시간대. 시간대는 자기 시각부터 다음 시간대 시각 전까지 차례다.
 *
 * 1. 복용일 안에서 시각이 지난 시간대 중 가장 늦은 것
 * 2. 그게 이미 체크됐고 다음 시간대가 1시간 안이면, 다음 시간대(미리 먹기)
 * 3. 아직 시각이 지난 시간대가 없으면(첫 시간대 1시간 전부터) 첫 시간대
 *
 * 체크가 안 된 시간대는 다음 시간대가 다가와도 계속 보여준다 — 놓친 약이 먼저다.
 */
export function pickActiveSlot(
  slots: DoseSlot[],
  isTaken: (slotId: string) => boolean = () => false,
  now: Date = new Date(),
): DoseSlot | null {
  if (slots.length === 0) return null;

  const sorted = sortSlotsByTime(slots);
  const minutes = now.getHours() * 60 + now.getMinutes();
  const current =
    minutes < doseDayStartMinutes(slots) ? minutes + 24 * 60 : minutes;

  const passed = sorted.filter((s) => doseDayMinutes(s.time, slots) <= current);
  if (passed.length === 0) return sorted[0];

  const active = passed[passed.length - 1];
  const next = sorted[passed.length];
  if (
    next &&
    isTaken(active.id) &&
    doseDayMinutes(next.time, slots) - current <= EARLY_DOSE_MINUTES
  ) {
    return next;
  }
  return active;
}

/**
 * Get today's date in YYYY-MM-DD format (local timezone)
 */
export function getTodayDate(): string {
  const now = new Date();
  return formatDate(now);
}

/**
 * Format a date to YYYY-MM-DD
 */
export function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * `Date`에 며칠을 더한 새 `Date`(로컬 자정 기준). 알림을 며칠치 미리 걸 때 쓴다.
 */
export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/**
 * Format an ISO timestamp for display (e.g., "오전 8:12" / "8:12 AM").
 * 12- vs 24-hour is the device's choice, not ours.
 */
export function formatTimeDisplay(isoString: string): string {
  return formatTime(new Date(isoString));
}

/**
 * "HH:MM" → today's date at that time. The pickers speak Date, we store "HH:MM".
 */
export function clockToDate(time: string): Date {
  const [hours, minutes] = time.split(":").map(Number);
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return date;
}

/**
 * Date → "HH:MM" (local).
 */
export function dateToClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(
    date.getMinutes(),
  ).padStart(2, "0")}`;
}

/**
 * Format a stored "HH:MM" slot time for display, in the device's clock format.
 */
export function formatClockTime(time: string): string {
  return formatTime(clockToDate(time));
}

/**
 * Format elapsed time since an ISO timestamp as a short relative string
 * (e.g. "2시간 전" / "2 hours ago"). Returns "" once the gap exceeds a day,
 * since this is only meant for "먹은 지 얼마나 됐지?" on today's log.
 */
export function formatRelativeTime(
  isoString: string,
  now: Date = new Date(),
): string {
  const then = new Date(isoString);
  const diffMs = now.getTime() - then.getTime();
  const diffMinutes = Math.floor(diffMs / 60000);

  if (diffMinutes < 1) return t("relative.justNow");
  if (diffMinutes < 60) return t("relative.minutesAgo", { count: diffMinutes });

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return t("relative.hoursAgo", { count: diffHours });

  return "";
}

/**
 * Calculate streak: consecutive days where ALL doses were taken
 * Count from today (if complete) or yesterday backwards
 *
 * 분모는 날짜마다 다시 구한다(`slotsForDate`) — 오늘 추가한 슬롯이 과거의 완료
 * 판정을 뒤집으면 안 된다.
 */
export function calculateStreak(
  logs: DoseLog[],
  slots: DoseSlot[],
  today: string,
): number {
  if (slots.length === 0) return 0;

  const logMap = new Map(logs.map((log) => [log.date, log]));

  const isComplete = (date: string): boolean => {
    const log = logMap.get(date);
    if (!log) return false;

    const due = slotsForDate(slots, date);
    // 그날 챙길 슬롯이 없었으면 세지 않는다 — 여기서 true를 주면 앱을 쓰기 전의
    // 과거로 끝없이 거슬러 올라간다.
    if (due.length === 0) return false;

    for (const slot of due) {
      if (!log.entries[slot.id]?.taken) {
        return false;
      }
    }
    return true;
  };

  let streak = 0;
  const startDate = new Date(today);

  // Start from today if complete, otherwise start from yesterday
  if (!isComplete(today)) {
    startDate.setDate(startDate.getDate() - 1);
  }

  // Count backwards
  while (true) {
    const dateStr = formatDate(startDate);
    if (isComplete(dateStr)) {
      streak++;
      startDate.setDate(startDate.getDate() - 1);
    } else {
      break;
    }
  }

  return streak;
}

/**
 * Get calendar color bucket based on completion ratio
 * c == 0 → 'empty'
 * c/N >= 1 → 'full'
 * c/N >= 0.5 → 'medium'
 * else → 'light'
 */
export function getCalendarColorBucket(
  completed: number,
  total: number,
): "empty" | "light" | "medium" | "full" {
  if (total === 0 || completed === 0) return "empty";
  const ratio = completed / total;
  if (ratio >= 1) return "full";
  if (ratio >= 0.5) return "medium";
  return "light";
}

/**
 * Generate a UUID v4
 */
export function generateId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
