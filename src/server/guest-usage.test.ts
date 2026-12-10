import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  counts: new Map<string, number>(),
}));

vi.mock("@/server/db", () => ({
  getGuestDailyUsage(day: string) {
    return {
      ai: state.counts.get(`${day}:ai`) ?? 0,
      pages: state.counts.get(`${day}:pages`) ?? 0,
    };
  },
  reserveGuestDailyUsage(
    day: string,
    category: "ai" | "pages",
    amount: number,
    limit: number,
  ) {
    const key = `${day}:${category}`;
    const current = state.counts.get(key) ?? 0;
    if (current + amount > limit) {
      return false;
    }
    state.counts.set(key, current + amount);
    return true;
  },
}));

import {
  getBogotaCalendarDay,
  getGuestUsageState,
  GuestUsageLimitError,
  reserveGuestAiCall,
  reserveGuestPageReads,
} from "@/server/guest-usage";

const previousAiLimit = process.env.GUEST_DAILY_AI_LIMIT;
const previousPageLimit = process.env.GUEST_DAILY_PAGE_LIMIT;

beforeEach(() => {
  state.counts.clear();
  delete process.env.GUEST_DAILY_AI_LIMIT;
  delete process.env.GUEST_DAILY_PAGE_LIMIT;
});

afterEach(() => {
  if (previousAiLimit === undefined) {
    delete process.env.GUEST_DAILY_AI_LIMIT;
  } else {
    process.env.GUEST_DAILY_AI_LIMIT = previousAiLimit;
  }
  if (previousPageLimit === undefined) {
    delete process.env.GUEST_DAILY_PAGE_LIMIT;
  } else {
    process.env.GUEST_DAILY_PAGE_LIMIT = previousPageLimit;
  }
});

describe("guest daily usage", () => {
  it("uses calendar days in America/Bogota, including midnight boundaries", () => {
    expect(getBogotaCalendarDay(Date.UTC(2026, 0, 1, 4, 59))).toBe("2025-12-31");
    expect(getBogotaCalendarDay(Date.UTC(2026, 0, 1, 5, 0))).toBe("2026-01-01");
  });

  it("defaults to 20 AI calls and 40 fresh page reads", () => {
    expect(getGuestUsageState()).toMatchObject({
      aiLimit: 20,
      aiRemaining: 20,
      pagesLimit: 40,
      pagesRemaining: 40,
    });
  });

  it("blocks an AI call at the configured daily limit", () => {
    process.env.GUEST_DAILY_AI_LIMIT = "1";

    reserveGuestAiCall();
    expect(() => reserveGuestAiCall()).toThrow(GuestUsageLimitError);
    expect(getGuestUsageState().aiUsed).toBe(1);
  });

  it("reserves page reads together and does not count zero cached reads", () => {
    process.env.GUEST_DAILY_PAGE_LIMIT = "2";

    reserveGuestPageReads(0);
    reserveGuestPageReads(2);
    expect(() => reserveGuestPageReads(1)).toThrow(GuestUsageLimitError);
    expect(getGuestUsageState().pagesUsed).toBe(2);
  });

  it("rejects malformed limits instead of silently disabling protection", () => {
    process.env.GUEST_DAILY_AI_LIMIT = "-1";

    expect(() => getGuestUsageState()).toThrow("GUEST_DAILY_AI_LIMIT");
  });
});
