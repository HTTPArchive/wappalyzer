# Agent Guidelines

This repository is maintained **exclusively for the monthly [HTTP Archive](https://httparchive.org/) crawl**. It is **not** a general-purpose Wappalyzer database or browser extension.

Before making changes or opening a PR, read [CONTRIBUTING.md](CONTRIBUTING.md#scope):

- **In scope:** Detections that fire on publicly crawled pages (CrUX root pages and public secondary pages) for widely used web technologies, or fixes for false positives / missed detections observed in HTTP Archive crawl data.

- **Out of scope:**
  - Admin, login, or authenticated-only URL/page patterns (e.g., `/admin/login.php`).
  - Fields not evaluated by HTTP Archive's crawler: `probe`, `robots`, `xhr`, `certIssuer`, and inline `scripts`.
  - General browser-extension or scanner fixes cross-posted from other forks without demonstrated impact on public pages.

For general-purpose Wappalyzer updates, target [enthec/webappanalyzer](https://github.com/enthec/webappanalyzer) or [s0md3v/wappalyzer-next](https://github.com/s0md3v/wappalyzer-next) instead.
