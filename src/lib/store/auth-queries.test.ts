import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/lib/innertube/account", () => ({ fetchAccountInfo: vi.fn(), fetchPremiumStatus: vi.fn() }));

import type { PremiumStatus } from "@/lib/innertube/account";
import { settledPremiumStatus } from "./auth-queries";

const seq = (...answers: PremiumStatus[]) => {
  const fetch = vi.fn(async () => answers.shift() ?? null);
  return fetch;
};
const noWait = vi.fn(async (_ms: number) => {});

it("asks again when a signed-in launch gets an anonymous account menu", async () => {
  const fetch = seq(null, null, "premium");
  expect(await settledPremiumStatus(fetch, noWait)).toBe("premium");
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("trusts a real answer the first time", async () => {
  const fetch = seq("free");
  expect(await settledPremiumStatus(fetch, noWait)).toBe("free");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("gives up after four anonymous answers, backing off 2, 4, 8 s", async () => {
  const fetch = seq();
  const wait = vi.fn(async (_ms: number) => {});
  expect(await settledPremiumStatus(fetch, wait)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(wait.mock.calls.map((c) => c[0])).toEqual([2000, 4000, 8000]);
});
