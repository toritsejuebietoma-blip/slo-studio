import {
  allowance,
  designWarnings,
  prometheusRules,
  ruleInputErrors,
  simulate,
  windowName,
} from "./slo.js";

const $ = (id) => document.getElementById(id);
const DEFAULTS = {
  objective: "99.9",
  days: "30",
  errorPercent: "5",
  minutes: "120",
  requestsPerDay: "1000000",
  service: "checkout",
  total: 'http_requests_total{job="checkout"}',
  errors: 'http_requests_total{job="checkout",code=~"5.."}',
};
const FIELDS = Object.keys(DEFAULTS);

// --- Words -------------------------------------------------------------------

function duration(minutes) {
  if (minutes < 1) {
    const seconds = minutes * 60;
    return `${seconds < 10 ? Number(seconds.toFixed(1)) : Math.round(seconds)} s`;
  }
  const total = Math.round(minutes * 60);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d) return h ? `${d} d ${h} h` : `${d} d`;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  return s ? `${m} min ${s} s` : `${m} min`;
}

function percent(ratio) {
  const p = ratio * 100;
  if (p > 0 && p < 0.01) return "under 0.01%";
  return `${Number(p.toFixed(p < 1 ? 2 : p < 10 ? 1 : 0)).toLocaleString()}%`;
}

function headline(sim) {
  const spent = sim.exhaustedAt !== null
    ? `It uses the whole budget in ${duration(sim.exhaustedAt * 60)}`
    : `It uses ${percent(sim.spent)} of the budget`;
  if (!sim.first) return `${spent}, and no alert fires.`;
  const who = sim.first.severity === "page" ? "Someone is paged" : "A ticket is opened";
  return `${spent}. ${who} after ${duration(sim.first.firesAt * 60)}.`;
}

// --- State -------------------------------------------------------------------

function load() {
  const saved = new URLSearchParams(location.hash.slice(1));
  for (const id of FIELDS) {
    $(id).value = saved.get(id) ?? DEFAULTS[id];
    // A select ignores values that are not among its options.
    if ($(id).value === "") $(id).value = DEFAULTS[id];
  }
}

function link() {
  const params = new URLSearchParams();
  for (const id of FIELDS) if ($(id).value !== DEFAULTS[id]) params.set(id, $(id).value);
  const url = new URL(location.href);
  url.hash = params.toString();
  return url.href;
}

function read() {
  const numbers = Object.fromEntries(
    ["objective", "days", "errorPercent", "minutes", "requestsPerDay"].map((id) => [id, Number($(id).value)]),
  );
  return {
    ...numbers,
    hours: numbers.minutes / 60,
    service: $("service").value.trim(),
    total: $("total").value.trim(),
    errors: $("errors").value.trim(),
  };
}

// --- Chart -------------------------------------------------------------------

const SVG = "http://www.w3.org/2000/svg";

function el(parent, name, attributes = {}, text) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

function niceStep(minutes, ticks) {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 240, 360, 720, 1440, 2880, 7200, 14400];
  return steps.find((s) => minutes / s <= ticks) ?? 14400;
}

function drawChart(input, sim) {
  const box = $("chart");
  const width = Math.max(300, box.clientWidth);
  const markers = [];
  for (const alert of sim.alerts) {
    if (alert.firesAt === null) continue;
    // Tiers that fire together share one marker.
    const same = markers.find((m) => Math.abs(m.at - alert.firesAt) < input.hours * 0.02);
    if (same) same.windows.push(windowName(alert.long));
    else markers.push({ at: alert.firesAt, severity: alert.severity, windows: [windowName(alert.long)] });
  }
  markers.sort((a, b) => a.at - b.at);

  const top = 16 + markers.length * 22;
  const left = 46;
  const right = 12;
  const plot = 230;
  const height = top + plot + 44;
  const span = input.hours * 1.15;
  const x = (h) => left + (h / span) * (width - left - right);
  const y = (r) => top + (1 - r) * plot;

  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Budget remaining during the incident. ${headline(sim)}`);

  for (const r of [0, 0.5, 1]) {
    el(svg, "line", { class: "grid", x1: left, x2: width - right, y1: y(r), y2: y(r) });
    el(svg, "text", { x: left - 8, y: y(r) + 4, "text-anchor": "end" }, `${r * 100}%`);
  }
  const step = niceStep(span * 60, width < 480 ? 3 : 6);
  for (let m = 0; m <= span * 60; m += step) {
    const label = step >= 1440 ? `${m / 1440} d` : step >= 60 ? `${m / 60} h` : `${m} min`;
    const anchor = m === 0 ? "start" : "middle";
    if (x(m / 60) < width - 24) {
      el(svg, "text", { x: x(m / 60), y: top + plot + 20, "text-anchor": anchor }, label);
    }
  }
  el(svg, "text", { x: left, y: top + plot + 38 }, "Time since the incident began");

  const remaining = (h) => Math.max(0, sim.remainingAt(h));
  const corners = [0, Math.min(sim.exhaustedAt ?? input.hours, input.hours), span];
  const line = corners.map((h, i) => `${i ? "L" : "M"}${x(h)},${y(remaining(h))}`).join("");
  el(svg, "path", { class: "area", d: `${line}L${x(span)},${y(0)}L${x(0)},${y(0)}Z` });
  el(svg, "path", { class: "line", d: line });

  markers.forEach((marker, i) => {
    const group = el(svg, "g", { class: `marker ${marker.severity}` });
    const labelY = 18 + i * 22;
    const px = x(marker.at);
    el(group, "line", { x1: px, x2: px, y1: labelY - 10, y2: y(remaining(marker.at)) });
    el(group, "circle", { cx: px, cy: y(remaining(marker.at)), r: 5 });
    const action = marker.severity === "page" ? "Page" : "Ticket";
    const windows = width < 480 ? "" : ` (${marker.windows.join(", ")} window)`;
    const text = `${action} at ${duration(marker.at * 60)}${windows}`;
    const flip = px > width * 0.6;
    el(group, "text", { x: px + (flip ? -7 : 7), y: labelY, "text-anchor": flip ? "end" : "start" }, text);
  });

  const cross = el(svg, "line", { class: "cross", y1: top, y2: top + plot, visibility: "hidden" });
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  const strong = document.createElement("strong");
  const when = document.createElement("span");
  tip.append(strong, when);

  svg.addEventListener("pointermove", (event) => {
    const bounds = svg.getBoundingClientRect();
    const px = Math.min(Math.max(event.clientX - bounds.left, left), width - right);
    const h = ((px - left) / (width - left - right)) * span;
    cross.setAttribute("x1", px);
    cross.setAttribute("x2", px);
    cross.setAttribute("visibility", "visible");
    strong.textContent = `${percent(remaining(h))} left`;
    when.textContent = h > input.hours ? "after recovery" : `at ${duration(h * 60)}`;
    tip.hidden = false;
    const room = Math.min(px + 10, width - tip.offsetWidth - 2);
    tip.style.transform = `translate(${room}px, ${top + plot - tip.offsetHeight - 8}px)`;
  });
  svg.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    tip.hidden = true;
  });
  box.replaceChildren(svg, tip);
}

// --- Page --------------------------------------------------------------------

function cell(row, text, numeric) {
  const td = row.insertCell();
  td.textContent = text;
  if (numeric) td.className = "num";
}

function renderTiers(sim) {
  const body = $("tiers");
  body.replaceChildren();
  for (const alert of sim.alerts) {
    const row = body.insertRow();
    cell(row, alert.severity === "page" ? "Page" : "Ticket");
    cell(row, `${windowName(alert.long)} and ${windowName(alert.short)}`);
    cell(row, `${Number(alert.burn.toFixed(2))}x`, true);
    cell(row, percent(alert.threshold), true);
    const fires = alert.firesAt === null ? "No" : `After ${duration(alert.firesAt * 60)}`;
    cell(row, alert.reachable ? fires : "Never can", true);
    cell(row, alert.firesAt === null ? "" : percent(alert.spend), true);
  }
}

function renderRules(input) {
  const problems = ruleInputErrors(input);
  $("names-problem").hidden = problems.length === 0;
  $("names-problem").textContent = problems.join(" ");
  $("copy").disabled = $("download").disabled = problems.length > 0;
  $("yaml").textContent = problems.length ? "" : prometheusRules(input);
}

/** Fields sit inside a sentence, so each is as wide as its value. */
function fitFields() {
  for (const field of $("setup").querySelectorAll("input")) {
    field.style.width = `${Math.max(2, field.value.length) * 0.98 + 0.5}ch`;
  }
}

function render() {
  fitFields();
  const form = $("setup");
  const bad = [...form.elements].find((field) => !field.checkValidity());
  $("invalid").hidden = !bad;
  if (bad) {
    const label = bad.closest("label").querySelector(".sr").textContent;
    // Keep the last good result on screen while someone is still typing.
    $("invalid").textContent = `${label}: enter a number from ${bad.min} to ${Number(bad.max).toLocaleString()}.`;
    $("copy").disabled = $("download").disabled = true;
    return;
  }
  const input = read();
  const sim = simulate(input);
  $("outage").textContent = duration(allowance(input).outageMinutes);
  $("outcome").textContent = headline(sim);
  drawChart(input, sim);
  renderTiers(sim);
  renderRules(input);

  const warnings = designWarnings(input);
  $("warnings").hidden = warnings.length === 0;
  $("warnings").replaceChildren(
    ...warnings.map((text) => Object.assign(document.createElement("li"), { textContent: text })),
  );
}

async function copy(button, text) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Copy was blocked by the browser";
  }
  setTimeout(() => (button.textContent = label), 1800);
}

load();
render();
document.addEventListener("input", render);
for (const form of document.forms) form.addEventListener("submit", (e) => e.preventDefault());
new ResizeObserver(render).observe($("chart").parentElement);
addEventListener("hashchange", () => {
  load();
  render();
});
$("share").addEventListener("click", (e) => copy(e.currentTarget, link()));
$("copy").addEventListener("click", (e) => copy(e.currentTarget, $("yaml").textContent));
$("download").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([$("yaml").textContent], { type: "text/yaml" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `slo-${$("service").value}.yml` });
  a.click();
  URL.revokeObjectURL(url);
});
