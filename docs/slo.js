// SLO arithmetic. Pure functions, no DOM, so Node can test them directly.
//
// Vocabulary: `budget` is the error ratio an SLO allows (0.001 for 99.9%).
// `burn` is how many times faster than sustainable the budget is being spent.
// All durations are in hours unless a name says otherwise.

const TIERS = [
  { severity: "page", spend: 0.02, long: 1, short: 5 / 60 },
  { severity: "page", spend: 0.05, long: 6, short: 0.5 },
  { severity: "ticket", spend: 0.1, long: 24, short: 2 },
  { severity: "ticket", spend: 0.1, long: 72, short: 6 },
];

// A slow-burn alert that waits for more of the budget than this comes too late.
const MAX_SPEND = 0.2;

export function errorBudget(objectivePercent) {
  // Work in integers of 1e-6 percent, so that 100 - 99.9 is exactly 0.1.
  return (1e8 - Math.round(objectivePercent * 1e6)) / 1e8;
}

/** Budget expressed as a total outage, in minutes, and as failed requests. */
export function allowance({ objective, days, requestsPerDay }) {
  const budget = errorBudget(objective);
  return {
    budget,
    outageMinutes: budget * days * 24 * 60,
    failedRequests: budget * days * requestsPerDay,
  };
}

/** Multi-window, multi-burn-rate alert tiers, scaled to the SLO window. */
export function alertTiers({ objective, days, requestsPerDay }) {
  const budget = errorBudget(objective);
  const window = days * 24;
  return TIERS.map((tier) => {
    // Below a burn of 1 the budget lasts the whole window, so nothing is wrong.
    const burn = Math.max(1, (tier.spend * window) / tier.long);
    const threshold = burn * budget;
    const requestsInLong = (requestsPerDay / 24) * tier.long;
    return {
      ...tier,
      burn,
      threshold,
      spend: (burn * tier.long) / window,
      // The error ratio cannot pass 100%, so some tiers can never fire.
      reachable: threshold < 1,
      failuresToFire: Math.floor(threshold * requestsInLong) + 1,
    };
  }).filter((tier) => tier.spend <= MAX_SPEND);
}

/**
 * Follow one incident with a constant error ratio, starting from a clean
 * window and with steady traffic. Every result is exact, not stepped.
 */
export function simulate({ objective, days, requestsPerDay, errorPercent, hours }) {
  const budget = errorBudget(objective);
  const window = days * 24;
  const burn = errorPercent / 100 / budget;
  const spent = (burn * hours) / window;

  const alerts = alertTiers({ objective, days, requestsPerDay }).map((tier) => {
    // The long window fills up from zero, so it crosses the threshold here.
    const firesAt = (tier.long * tier.burn) / burn;
    const fires = burn > tier.burn && firesAt < hours;
    return {
      ...tier,
      firesAt: fires ? firesAt : null,
      // The short window is what lets the alert clear soon after recovery.
      clearsAt: fires ? hours + tier.short * (1 - tier.burn / burn) : null,
    };
  });

  const exhausted = window / burn;
  return {
    burn,
    spent,
    exhaustedAt: exhausted <= hours ? exhausted : null,
    alerts,
    first: alerts
      .filter((a) => a.firesAt !== null)
      .sort((a, b) => a.firesAt - b.firesAt)[0] ?? null,
    remainingAt: (t) => 1 - (burn * Math.min(t, hours)) / window,
  };
}

/** Design problems that the numbers reveal but a dashboard would not. */
export function designWarnings(input) {
  const warnings = [];
  const tiers = alertTiers(input);
  const dead = tiers.filter((t) => !t.reachable);
  if (dead.length) {
    warnings.push(
      `The ${dead.map((t) => windowName(t.long)).join(" and ")} alert can never fire. It needs an ` +
        `error ratio of ${Math.round(dead[0].threshold * 100)}%, and the most there can be is 100%. ` +
        `At this objective, alert on a plain error ratio instead.`,
    );
  }
  const twitchy = tiers.filter((t) => t.severity === "page" && t.reachable && t.failuresToFire < 10);
  if (twitchy.length) {
    const t = twitchy[0];
    warnings.push(
      `Traffic is too low for the ${windowName(t.long)} page. ${t.failuresToFire} failed ` +
        `request${t.failuresToFire === 1 ? "" : "s"} would wake someone. Add synthetic traffic, ` +
        `group this service with related ones, or lower the objective.`,
    );
  }
  if (input.objective > 99.99) {
    warnings.push(
      `Above 99.99%, the budget is gone before a person can respond. Only automatic ` +
        `failover or rollback can protect it.`,
    );
  }
  return warnings;
}

export function windowName(hours) {
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  return hours % 24 === 0 ? `${hours / 24}d` : `${hours}h`;
}

const NAME = /^[a-z][a-z0-9-]{0,62}$/;

/** Problems with the names that go into the rules, or an empty list. */
export function ruleInputErrors({ service, total, errors }) {
  const problems = [];
  if (!NAME.test(service)) {
    problems.push("Service name: use lower-case letters, digits and hyphens, starting with a letter.");
  }
  for (const [label, value] of [["All requests", total], ["Failed requests", errors]]) {
    if (!/^[a-zA-Z_:][a-zA-Z0-9_:]*(\{[^{}\n]*\})?$/.test(value)) {
      problems.push(`${label}: enter one metric, such as http_requests_total{job="api"}.`);
    }
  }
  return problems;
}

/** Prometheus recording and alerting rules for the tiers above. */
export function prometheusRules(input) {
  const { service, total, errors, objective, days } = input;
  const problems = ruleInputErrors(input);
  if (problems.length) throw new Error(problems.join(" "));

  const tiers = alertTiers(input).filter((t) => t.reachable);
  const windows = [...new Set(tiers.flatMap((t) => [t.short, t.long]))].sort((a, b) => a - b);
  const record = (hours) => `slo:error_ratio:rate${windowName(hours)}`;
  const number = (x) => String(Number(x.toPrecision(6)));

  const lines = [
    `# ${service}: ${objective}% over ${days} days. Generated by SLO Studio.`,
    "# `or vector(0)` is there because a service with no failures yet has no failure series.",
    "groups:",
    `  - name: slo-${service}-recording`,
    "    rules:",
  ];
  for (const w of windows) {
    lines.push(
      `      - record: ${record(w)}`,
      "        expr: |-",
      `          (sum(rate(${errors}[${windowName(w)}])) or vector(0))`,
      `            / sum(rate(${total}[${windowName(w)}]))`,
      "        labels:",
      `          slo: ${service}`,
    );
  }
  lines.push(`  - name: slo-${service}-alerts`, "    rules:");
  for (const t of tiers) {
    const limit = number(t.threshold);
    lines.push(
      `      - alert: ${t.severity === "page" ? "ErrorBudgetFastBurn" : "ErrorBudgetSlowBurn"}`,
      "        expr: |-",
      `          ${record(t.long)}{slo="${service}"} > ${limit}`,
      `            and ${record(t.short)}{slo="${service}"} > ${limit}`,
      "        labels:",
      `          severity: ${t.severity}`,
      `          slo: ${service}`,
      `          window: ${windowName(t.long)}`,
      "        annotations:",
      `          summary: "${service} is spending its error budget ${number(Number(t.burn.toFixed(2)))}x too fast"`,
      `          description: "About ${Math.round(t.spend * 100)}% of the ${days}-day budget went in the last ${windowName(t.long)}."`,
    );
  }
  return lines.join("\n") + "\n";
}
