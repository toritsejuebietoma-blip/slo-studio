// Proves the exported rules against Prometheus itself.
// 1. `promtool check rules` accepts them for a range of objectives.
// 2. `promtool test rules` fires each alert when simulate() says it should.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { prometheusRules, simulate, windowName } from "../docs/slo.js";

const dir = new URL("./.generated/", import.meta.url);
mkdirSync(dir, { recursive: true });
const promtool = (...args) =>
  execFileSync(process.env.PROMTOOL ?? "promtool", args, { cwd: dir, stdio: "inherit" });

const names = {
  service: "checkout",
  total: 'http_requests_total{job="checkout"}',
  errors: 'http_requests_total{job="checkout",code=~"5.."}',
};

for (const objective of [90, 99, 99.9, 99.95, 99.99]) {
  for (const days of [7, 28, 30, 90]) {
    const file = `rules-${objective}-${days}.yml`;
    const input = { objective, days, requestsPerDay: 1e6, ...names };
    writeFileSync(new URL(file, dir), prometheusRules(input));
    promtool("check", "rules", file);
  }
}

// 100 requests a second. Healthy for a full 3 days, then 5% of requests fail.
const input = { objective: 99.9, days: 30, requestsPerDay: 8.64e6, errorPercent: 5, hours: 12, ...names };
const healthy = 72 * 60;
const incident = input.hours * 60;
const checks = simulate(input).alerts.flatMap((a) => {
  if (a.firesAt === null) throw new Error("pick an incident that trips every tier");
  // Samples and evaluations are a minute apart, so check two minutes either side.
  const at = a.firesAt * 60;
  return [Math.floor(at) - 2, Math.ceil(at) + 2].map((minute) => ({ severity: a.severity, minute }));
});

const { alerts } = simulate(input);
const firingAt = (minute, severity) =>
  alerts.filter((a) => a.severity === severity && a.firesAt * 60 < minute).map((a) => windowName(a.long));

const test = [
  "rule_files: [rules-99.9-30.yml]",
  "evaluation_interval: 1m",
  "tests:",
  "  - interval: 1m",
  "    input_series:",
  `      - series: 'http_requests_total{job="checkout",code="200"}'`,
  `        values: '0+6000x${healthy} ${6000 * healthy + 5700}+5700x${incident}'`,
  `      - series: 'http_requests_total{job="checkout",code="500"}'`,
  `        values: '0+0x${healthy} 300+300x${incident}'`,
  "    promql_expr_test:",
  ...checks.flatMap(({ severity, minute }) => {
    const windows = firingAt(minute, severity);
    const name = severity === "page" ? "ErrorBudgetFastBurn" : "ErrorBudgetSlowBurn";
    return [
      `      - expr: count by (window) (ALERTS{alertname="${name}", alertstate="firing"})`,
      `        eval_time: ${healthy + minute}m`,
      windows.length ? "        exp_samples:" : "        exp_samples: []",
      ...windows.flatMap((w) => [`          - labels: '{window="${w}"}'`, "            value: 1"]),
    ];
  }),
  "",
].join("\n");
writeFileSync(new URL("timing-test.yml", dir), test);
promtool("test", "rules", "timing-test.yml");
