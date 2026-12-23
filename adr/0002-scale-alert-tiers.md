# 2. Scale the alert tiers to the SLO window

**Status:** accepted

## Context

The burn rates 14.4, 6, 3 and 1 in the Google SRE Workbook are for a 30-day
window. Teams copy them into 7-day SLOs, where they mean something else.

## Decision

Keep the workbook's intent, which is the share of budget spent before an alert
fires (2%, 5%, 10%, 10%), and derive each burn rate from the real window. Then:

- Never alert on a burn rate below 1, because that budget lasts the whole window.
- Drop a tier that would fire only after a fifth of the budget is gone.
- Warn when a tier needs an error ratio over 100%, because it can never fire.
- Warn when a page would fire on fewer than 10 failed requests.

## Consequences

A 30-day SLO gives exactly the workbook's numbers. A 7-day SLO gets three tiers
instead of four. The warnings catch two mistakes that look fine in a rules file:
an alert that is silently dead, and one that pages on noise.
