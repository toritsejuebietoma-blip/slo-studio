# 1. No build step and no backend

**Status:** accepted

## Context

The page does arithmetic and writes text. A framework, a bundler and a server
would all need patching for years and would add nothing a visitor can see.

## Decision

Serve plain HTML, CSS and JavaScript modules from `docs/`. Keep the arithmetic
in `slo.js` with no DOM access, so Node tests the same file the browser runs.
Host the font in the repository instead of loading it from a third party.

## Consequences

- There are no npm dependencies, so there is nothing to audit.
- GitHub Pages can serve the folder directly.
- Service names and metric names never leave the browser.
