import { describe, expect, it, vi } from "vitest";
import { prepareCompetitorsForMap } from "./competitor-draft";

describe("preparing competitors for mapping", () => {
  it("does not save an interview prefill as a side effect of mapping", async () => {
    const save = vi.fn(async () => "saved");
    await expect(prepareCompetitorsForMap({
      count: 3,
      interviewPrefillPending: true,
      saveFirstMessage: "Save first",
      countMessage: "Invalid count",
      save,
    })).rejects.toThrow("Save first");
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the existing save behavior when there is no pending prefill", async () => {
    const save = vi.fn(async () => "saved");
    await expect(prepareCompetitorsForMap({
      count: 3,
      interviewPrefillPending: false,
      saveFirstMessage: "Save first",
      countMessage: "Invalid count",
      save,
    })).resolves.toBe("saved");
    expect(save).toHaveBeenCalledOnce();
  });
});
