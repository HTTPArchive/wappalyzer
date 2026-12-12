# Contributing

Wappalyzer is an [GPLv3 licensed](https://github.com/HTTPArchive/wappalyzer/blob/main/LICENSE), open source project written in JavaScript. Anyone is welcome to contribute.

## Scope

This fork exists **solely for the monthly [HTTP Archive](https://httparchive.org/) crawl** (via `wptagent`), not as a general-purpose Wappalyzer database or browser extension.

**In scope**
- Detections that fire on **publicly crawled pages** (CrUX root pages and public secondary pages) for widely used web technologies.
- Fixing false positives or missed detections observed in HTTP Archive crawl data.

**Out of scope** *(PRs will be closed)*
- Admin, login, or authenticated-only URL/page patterns (e.g. `/admin/login.php`) that HTTP Archive does not crawl.
- Detection fields not evaluated by HTTP Archive's `wptagent` runner: `probe`, `robots`, `xhr`, `certIssuer`, and inline `scripts` (only `url`, `html`, `text`, `css`, `headers`, `meta`, `cookies`, `scriptSrc`, `dns`, `dom`, and `js` are run).
- General upstream/browser-extension cleanups or cross-posts from other Wappalyzer forks without demonstrated impact on public pages.

For general-purpose Wappalyzer detection updates (browser extensions, CLI scanners, admin/login pages, or `probe`/`xhr`/`robots` rules), please contribute to community forks such as [enthec/webappanalyzer](https://github.com/enthec/webappanalyzer) or [s0md3v/wappalyzer-next](https://github.com/s0md3v/wappalyzer-next) instead.

## Getting started

To get started, see the [README](https://github.com/HTTPArchive/wappalyzer/blob/main/README.md).

## Submitting changes

- First, run `npm run build` (runs `npm run lint` and `npm run validate`) to catch schema, sorting, and regex issues.
- Smoke-test your detection locally with `node cli.js <url>` on both matching sites and a few non-matching sites. (Note: `npm test` requires CI WebPageTest credentials and is not meant to be run locally.)
- Use descriptive commit messages, e.g. 'Add WordPress detection'.
- Push your commits to a new branch on your own fork.
- Submit a [pull request](https://help.github.com/articles/about-pull-requests/) using the PR template verbatim—keep the exact `**Test websites**:` bold heading and 1–5 bulleted public URLs—so the WPT workflow picks them up.

## Adding a new technology

Wappalyzer uses [regular expressions](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_Expressions) to fingerprint technologies. Refer to the [specification](https://github.com/HTTPArchive/wappalyzer/blob/main/README.md#specification) for detail.

- Add a new block to [`src/technologies/*.json`](https://github.com/HTTPArchive/wappalyzer/blob/main/src/technologies). The filename should match the first letter of the technology name (a-z). Use `_.json` if the first character is a number or symbol.
- Add an icon to [`src/images/icons`](https://github.com/HTTPArchive/wappalyzer/tree/master/src/images/icons). The image must be square, either SVG or PNG (32 x 32 pixels). Note that local execution of the icon sync script (`npm run sync_icons`) requires the `rsvg-convert` utility to convert SVG files to PNG:
  - **macOS**: Install via Homebrew: `brew install librsvg`
  - **Linux**: Install via apt: `sudo apt-get install librsvg2-bin`

**Detection guidelines:**
- **Fresh, zero-interaction crawl:** `wptagent` loads pages in a clean, unauthenticated browser without clicking banners. Do not add post-interaction cookies (e.g., CMP consent cookies) or empty-value `""` matches on generic cookie/JS/header names at 100% confidence.
- **Prefer fast, structured signals:** Use `js`, `scriptSrc`, `headers`, `meta`, or `dom` over deprecated `html` or `text`.
- **Scope sub-technologies with `requires`:** Use `requires` (not `implies`) for plugins and sub-frameworks so checks only run when the parent tech is present. `wptagent` runs a single `requires` pass, so require a root technology (e.g., `Next.js`), not one that itself has `requires`.
- **`dom` quirks:** Inside `dom` objects, `text`, `attributes`, and `properties` values must be a single string with `(?:a|b)` alternation rather than an array, and selectors are capped at 50 nodes per page (prefer `script:not([src])` over `script`).

Only widely used technologies are accepted. Keep each PR to **one technology** (or a small group where every entry is covered by the 1–5 WPT test URLs), and include ten or more **independent live websites** (not just vendor demo subdomains), a GitHub page with at least 1,000 stars, or similar evidence of adoption. Use the vendor's canonical, distinct brand name (avoid generic labels in BigQuery/Almanac charts), and clearly distinguish sibling or legacy products in `description`.

## Adding a new category

Please [open an issue on GitHub](https://github.com/HTTPArchive/wappalyzer/issues) first to discuss the need for a new category.

To add a category, edit [`src/categories.json`](https://github.com/HTTPArchive/wappalyzer/blob/main/src/categories.json) and update every [locale](https://github.com/HTTPArchive/wappalyzer/tree/master/src/_locales). You may use the English category name in all of them.

## Adding a new feature

Please [open an issue on GitHub](https://github.com/HTTPArchive/wappalyzer/issues) first. New features and large changes are rarely accepted without prior discussion.
