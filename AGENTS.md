# Agent Guidelines

This repository is maintained **exclusively for the monthly [HTTP Archive](https://httparchive.org/) crawl**. It is **not** a general-purpose Wappalyzer database or browser extension.

Before making changes or opening a PR, read [CONTRIBUTING.md](CONTRIBUTING.md#scope):

- **In scope:** Detections that fire on publicly crawled pages (CrUX root pages and public secondary pages) for widely used web technologies, or fixes for false positives / missed detections observed in HTTP Archive crawl data.

- **Out of scope:**
  - Admin, login, or authenticated-only URL/page patterns (e.g., `/admin/login.php`).
  - Fields not evaluated by HTTP Archive's crawler: `probe`, `robots`, `xhr`, `certIssuer`, and inline `scripts`.
  - General browser-extension or scanner fixes cross-posted from other forks without demonstrated impact on public pages.

For general-purpose Wappalyzer updates, target [enthec/webappanalyzer](https://github.com/enthec/webappanalyzer) or [s0md3v/wappalyzer-next](https://github.com/s0md3v/wappalyzer-next) instead.

## Detection quality & `wptagent` quirks

- **Fresh, zero-interaction crawl:** `wptagent` loads pages in a clean, unauthenticated browser without clicking banners. Do not add post-interaction cookies (e.g., CMP consent cookies), and avoid empty-value `""` patterns on generic cookie/JS/header names at 100% confidence.
- **Prefer fast, structured signals:** Use `js`, `scriptSrc`, `headers`, `meta`, or `dom` over deprecated `html` or `text`.
- **Scope sub-technologies with `requires`:** Prefer `requires` over `implies` for plugins/sub-frameworks so expensive checks only run when the parent tech is present. `wptagent` runs a **single `requires` pass**, so require a root technology (e.g., `Next.js`), not one that itself has `requires` (e.g., `Next.js App Router`).
- **`dom` quirks:** Values for `text`, `attributes`, and `properties` inside `dom` objects must be a **single string** using `(?:a|b)` alternation, not an array (arrays break `analyzeManyToMany`). DOM queries are capped at **50 nodes** per selector (prefer `script:not([src])` over `script`).
- **Regex behavior:** `Wappalyzer.parsePattern()` rewrites unescaped `*` to `{0,250}` and `+` to `{1,250}`. Do not escape forward slashes (`/` does not need `\\/`).

## PR hygiene & local verification

- Keep each PR to **one technology** (or a small group where every entry is verified within the 5-URL WPT limit) and establish notability with 10+ independent live sites (not just vendor demo subdomains).
- Use the PR template verbatim: keep the exact `**Test websites**:` bold heading and bulleted 1–5 public URLs without bot/WAF walls (e.g., HTTP 429 challenges).
- Run `npm run build` (`npm run lint && npm run validate`) locally, and smoke-test against positive and negative/competitor sites with `node cli.js <url>`. Do not run `npm test` locally (it requires CI WebPageTest credentials).
