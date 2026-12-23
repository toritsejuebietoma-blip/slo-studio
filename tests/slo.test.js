import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alertTiers,
  allowance,
  designWarnings,
  errorBudget,
  prometheusRules,
  ruleInputErrors,
  simulate,
} from "../docs/slo.js";

const base = { objective: 99.9, days: 30, requestsPerDay: 1_000_000 };
const names = {
  service: "checkout",
  total: 'http_requests_total{job="checkout"}',
  errors: 'http_requests_total{job="checkout",code=~"5.."}',
};
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("99.9% over 30 days allows 43.2 minutes", () => {
  const a = allowance(base);
  near(a.outageMinutes, 43.2);
  near(a.failedRequests, 30_000);
});

test("the budget has no floating-point residue", () => {
  assert.equal(errorBudget(99.9), 0.001);
  assert.equal(errorBudget(99.95), 0.0005);
  assert.equal(errorBudget(99.999), 0.00001);
});

test("30-day tiers match the Google SRE Workbook burn rates", () => {
  assert.deepEqual(
    alertTiers(base).map((t) => Number(t.burn.toFixed(4))),
    [14.4, 6, 3, 1],
  );
});

test("no tier alerts on a sustainable burn, or after a fifth of the budget is gone", () => {
  for (const days of [7, 14, 28, 30, 90]) {
    for (const t of alertTiers({ ...base, days })) {
      assert.ok(t.burn >= 1);
      assert.ok(t.spend <= 0.2);
    }
  }
  assert.equal(alertTiers({ ...base, days: 7 }).length, 3);
});

test("a full outage pages within a minute", () => {
  const s = simulate({ ...base, errorPercent: 100, hours: 1 });
  near(s.first.firesAt * 60, 0.864);
  near(s.exhaustedAt * 60, 43.2);
  assert.equal(s.remainingAt(0), 1);
});

test("a short blip spends budget but wakes nobody", () => {
  const s = simulate({ ...base, errorPercent: 2, hours: 0.25 });
  assert.equal(s.first, null);
  assert.ok(s.spent > 0);
});

test("an error ratio inside the budget never alerts", () => {
  assert.equal(simulate({ ...base, errorPercent: 0.1, hours: 720 }).first, null);
});

test("the alert clears within one short window of recovery", () => {
  const s = simulate({ ...base, errorPercent: 5, hours: 2 });
  assert.ok(s.first.clearsAt > 2 && s.first.clearsAt < 2 + s.first.short);
});

test("closed-form results agree with a brute-force sliding window", () => {
  const input = { ...base, errorPercent: 5, hours: 2 };
  const step = 1 / 3600;
  const ratio = (t, w) => (0.05 * Math.max(0, Math.min(t, input.hours) - Math.max(0, t - w))) / w;
  for (const alert of simulate(input).alerts) {
    let fired = null;
    let cleared = null;
    for (let t = 0; t < 10; t += step) {
      const on = ratio(t, alert.long) > alert.threshold && ratio(t, alert.short) > alert.threshold;
      if (on && fired === null) fired = t;
      if (!on && fired !== null && cleared === null) cleared = t;
    }
    if (alert.firesAt === null) assert.equal(fired, null);
    else {
      assert.ok(Math.abs(fired - alert.firesAt) <= 2 * step);
      assert.ok(Math.abs(cleared - alert.clearsAt) <= 2 * step);
    }
  }
});

test("a loose objective is flagged when a page can never fire", () => {
  const loose = { ...base, objective: 90 };
  assert.match(designWarnings(loose)[0], /can never fire/);
  assert.ok(!prometheusRules({ ...loose, ...names }).includes("window: 1h"));
});

test("low traffic is flagged when a few failures would page", () => {
  assert.match(designWarnings({ ...base, requestsPerDay: 1000 })[0], /1 failed request would wake/);
  assert.deepEqual(designWarnings(base), []);
});

test("rule inputs that would produce broken YAML or PromQL are refused", () => {
  assert.deepEqual(ruleInputErrors(names), []);
  assert.equal(ruleInputErrors({ ...names, service: "a: b" }).length, 1);
  assert.equal(ruleInputErrors({ ...names, total: "up\nevil: true" }).length, 1);
  assert.throws(() => prometheusRules({ ...base, ...names, errors: "sum(x)" }));
});
