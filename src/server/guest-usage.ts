import {
  getGuestDailyUsage,
  reserveGuestDailyUsage,
  type GuestUsageCategory,
} from "@/server/db";

const GUEST_TIME_ZONE = "America/Bogota";

export type GuestUsageState = {
  aiUsed: number;
  aiLimit: number;
  aiRemaining: number;
  pagesUsed: number;
  pagesLimit: number;
  pagesRemaining: number;
};

export class GuestUsageConfigurationError extends Error {}

export class GuestUsageLimitError extends Error {
  constructor(
    readonly category: GuestUsageCategory,
    readonly usage: GuestUsageState,
  ) {
    super(
      category === "ai"
        ? "Llegaste al límite diario de análisis con IA para el modo invitado. El límite se restablece a medianoche, hora de Bogotá."
        : "Llegaste al límite diario de páginas y búsquedas para el modo invitado. El límite se restablece a medianoche, hora de Bogotá.",
    );
  }
}

function configuredLimit(
  name: "GUEST_DAILY_AI_LIMIT" | "GUEST_DAILY_PAGE_LIMIT",
  fallback: number,
): number {
  const value = process.env[name];
  if (value === undefined || value === "") {
    return fallback;
  }
  if (!/^\d+$/u.test(value)) {
    throw new GuestUsageConfigurationError(
      `${name} debe ser un entero no negativo.`,
    );
  }
  const limit = Number(value);
  if (!Number.isSafeInteger(limit)) {
    throw new GuestUsageConfigurationError(
      `${name} debe ser un entero no negativo.`,
    );
  }
  return limit;
}

function currentGuestLimits(): { ai: number; pages: number } {
  return {
    ai: configuredLimit("GUEST_DAILY_AI_LIMIT", 20),
    pages: configuredLimit("GUEST_DAILY_PAGE_LIMIT", 40),
  };
}

export function getBogotaCalendarDay(now = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: GUEST_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(now));
  const part = (type: "year" | "month" | "day") =>
    parts.find((item) => item.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  if (!year || !month || !day) {
    throw new Error("No se pudo determinar la fecha de uso en hora de Bogotá.");
  }
  return `${year}-${month}-${day}`;
}

export function getGuestUsageState(now = Date.now()): GuestUsageState {
  const limits = currentGuestLimits();
  const usage = getGuestDailyUsage(getBogotaCalendarDay(now));
  return {
    aiUsed: usage.ai,
    aiLimit: limits.ai,
    aiRemaining: Math.max(0, limits.ai - usage.ai),
    pagesUsed: usage.pages,
    pagesLimit: limits.pages,
    pagesRemaining: Math.max(0, limits.pages - usage.pages),
  };
}

function reserve(
  category: GuestUsageCategory,
  amount: number,
  now: number,
): void {
  const state = getGuestUsageState(now);
  const limit = category === "ai" ? state.aiLimit : state.pagesLimit;
  if (
    !reserveGuestDailyUsage(
      getBogotaCalendarDay(now),
      category,
      amount,
      limit,
    )
  ) {
    throw new GuestUsageLimitError(category, getGuestUsageState(now));
  }
}

export function reserveGuestAiCall(now = Date.now()): void {
  reserve("ai", 1, now);
}

export function reserveGuestPageReads(amount: number, now = Date.now()): void {
  if (amount === 0) {
    return;
  }
  reserve("pages", amount, now);
}

export function guestUsageErrorResponse(error: unknown): Response | null {
  if (error instanceof GuestUsageLimitError) {
    return Response.json(
      { error: error.message, usage: error.usage },
      { status: 429 },
    );
  }
  if (error instanceof GuestUsageConfigurationError) {
    return Response.json({ error: error.message }, { status: 503 });
  }
  return null;
}
