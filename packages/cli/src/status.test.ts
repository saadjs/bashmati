import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheStatus } from "./status.ts";

test("cache status counts down, then shows the cost of going cold", () => {
  const cache = { expiresAt: 300_000, rewarmUsd: 0.314 };
  assert.equal(cacheStatus(null), "");
  assert.equal(cacheStatus(cache, 52_500), "cache 4:08");
  assert.equal(cacheStatus(cache, 300_000), "cache cold +$0.31");
  assert.equal(cacheStatus({ expiresAt: 0 }, 1), "cache cold");
});
