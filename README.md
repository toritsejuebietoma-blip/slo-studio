# SLO Studio

Design an SLO, see how an incident spends its error budget, and export Prometheus alerts that fire at the right time.

**[Open the live app](https://toritsejuebietoma-blip.github.io/slo-studio/)**

[Why](#why) | [How it is tested](#how-it-is-tested) | [Run it](#run-it) | [Limits](#limits)

## Why

"Three nines" is easy to agree to and hard to picture. SLO Studio makes it
concrete. At 99.9% over 30 days you have 43 minutes 12 seconds of downtime. If
5% of requests fail for two hours, you use 14% of the budget, and someone is
paged after 17 minutes.

It also catches two mistakes that look fine in a rules file:

- **An alert that can never fire.** At a 90% objective, the standard one-hour
  page needs an error ratio of 144%.
- **An alert that pages on noise.** At 1,000 requests a day, one failed request
  is enough to wake someone.

The exported rules use the multi-window, multi-burn-rate method from the
[Google SRE Workbook](https://sre.google/workbook/alerting-on-slos/), scaled to
your SLO window.

## How it is tested

| Check | What it proves |
| --- | --- |
| Unit tests | Budgets, burn rates and warnings are right, and 30-day tiers match the SRE Workbook |
| Brute-force comparison | The formulas agree with a second-by-second sliding window |
| `promtool check rules` | Prometheus accepts the exported rules for 20 SLO and window combinations |
| `promtool test rules` | In Prometheus itself, each alert is quiet just before the predicted time and firing just after |

## Run it

There is nothing to install or build.

```bash
npm start            # http://localhost:8080
npm test             # needs Node 20 or later
npm run test:promtool   # needs promtool on your PATH
```

The site is the [`docs/`](docs) folder. To host your own copy, open Settings,
then Pages, and deploy from the `main` branch and the `/docs` folder.

```text
docs/slo.js      all the arithmetic and the rule generator, with no DOM access
docs/app.js      the page
tests/           unit tests and the promtool proof
adr/             design decisions
```

## Limits

- The simulation assumes steady traffic, a constant error ratio and a full
  budget when the incident starts.
- It covers request-based SLOs, such as availability. For latency, use a metric
  that counts slow requests as the failed ones.
- The 3-day window reads a lot of samples on a busy service. Record a per-service
  series first if the rule is slow to evaluate.

## License

MIT. The bundled Schibsted Grotesk font is under the
[SIL Open Font License](docs/fonts/OFL.txt).
