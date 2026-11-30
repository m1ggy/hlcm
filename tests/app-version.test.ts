import { describe, expect, it } from "vitest";
import { appVersionAtLeast } from "@/lib/app-version";

describe("appVersionAtLeast", () => {
  it("compares dotted versions numerically", () => {
    expect(appVersionAtLeast("0.5.0", "0.5.0")).toBe(true);
    expect(appVersionAtLeast("0.5.1", "0.5.0")).toBe(true);
    expect(appVersionAtLeast("0.10.0", "0.5.0")).toBe(true);
    expect(appVersionAtLeast("1.0", "0.5.0")).toBe(true);
    expect(appVersionAtLeast("0.4.12", "0.5.0")).toBe(false);
    expect(appVersionAtLeast("0.4.0", "0.5.0")).toBe(false);
  });

  it("treats anything unreadable as older", () => {
    expect(appVersionAtLeast("", "0.5.0")).toBe(false);
    expect(appVersionAtLeast("0.5.0-beta", "0.5.0")).toBe(false);
    expect(appVersionAtLeast("dev", "0.5.0")).toBe(false);
  });
});
