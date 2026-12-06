# utm-check

A lightweight, zero-database, open-source TypeScript linter that validates UTM parameters, catches broken campaign links, suggests auto-fixes, and predicts **Google Analytics 4 (GA4) Default Channel Grouping** before campaigns go live.

**[Live Web Playground](https://admazes-gerald.github.io/utm-check/)** — paste a URL or drop a campaign CSV 100% client-side in your browser.

---

## Features

- **Zero-dependency core engine (`src/core`)** — deterministic in Node.js and the browser, no backend or API keys required.
- **GA4 Default Channel Grouping engine** — implements Google's 19-rule evaluation order (`Cross-network`, `Paid Shopping`, `Paid Search`, `Paid Social`, `Paid Video`, `Display`, `Paid Other`, `Organic Shopping`, `Organic Social`, `Organic Video`, `Organic Search`, `Email`, `Affiliates`, `Audio`, `SMS`, `Mobile Push Notifications`, `Referral`, `Direct`, and `Unassigned`) with rule explanations and tailored fix hints.
- **Real-world URL edge-case detection** — catches `#fragment` placed before `?utm_*`, duplicate `?` separators, duplicate `utm_*` keys, double-encoded values (`%2520`), uppercase casing splits, whitespace encoding, and internal-domain UTMs.
- **Auto-fix suggestions** — cleans structural bugs, casing, whitespace, and encoding while preserving non-UTM parameters (such as `gclid` / `fbclid`) and URL path casing.
- **CLI & CI/CD ready** — inspect a single URL, bulk CSVs, or links embedded in HTML email templates and Markdown docs, with `--json`, `--strict`, and `--config`.
- **Static Web Playground (`web/`)** — instant Single URL debugger + Bulk CSV drag-and-drop auditor with CSV report export.

---

## Installation

Run directly with `npx` or install locally:

```bash
# Run without installing
npx utm-check "https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring_2026"

# Or install in your project
npm install -D utm-check
```

---

## CLI Usage

```bash
# Check a single URL
npx utm-check "https://example.com/?utm_source=meta&utm_medium=fb_ad&utm_campaign=Spring%20Sale"

# Audit all URLs in a CSV (auto-detects URL column, or pass --column <name>)
npx utm-check ./examples/sample-campaigns.csv
npx utm-check ./examples/sample-campaigns.csv --column destination_url

# Scan links inside HTML email templates or Markdown documents
npx utm-check ./examples/sample-email.html
npx utm-check ./docs/launch-plan.md

# Enforce team taxonomy governance with a config file (.json or .yaml)
npx utm-check ./examples/sample-campaigns.csv --config ./examples/utm.config.json

# Output JSON for CI/CD pipelines
npx utm-check "https://example.com/?utm_source=google&utm_medium=cpc" --json

# Fail CI on warnings as well as errors
npx utm-check ./examples/sample-campaigns.csv --strict
```

### Exit Codes

| Code | Meaning |
|---|---|
| `0` | All URLs passed with zero errors (warnings allowed unless `--strict` is passed). |
| `1` | One or more `error`-level lint issues found (or warnings when `--strict` is set), or invalid CLI usage. |

---

## Configuration (`utm.config.json` / `utm.config.yaml`)

`utm-check` works out of the box with zero configuration. To enforce team-wide naming conventions, add `utm.config.json` (or `utm.config.yaml`) to your working directory or pass `--config <path>`:

```json
{
  "ownDomains": ["internal.example.com"],
  "requiredParams": ["utm_source", "utm_medium", "utm_campaign"],
  "allowedSources": ["google", "bing", "facebook", "instagram", "linkedin", "klaviyo"],
  "allowedMediums": ["cpc", "paid_social", "display", "email", "organic", "social", "referral", "affiliate"],
  "whitespaceReplacement": "_"
}
```

---

## Programmatic API

```ts
import { lintUrl, classifyGA4Channel, fixUrl } from 'utm-check';

const result = lintUrl(
  'https://example.com/landing#pricing?utm_source=Google&utm_medium=CPC&utm_campaign=Spring%20Sale',
);

console.log(result.ga4?.channel); // "Paid Search"
console.log(result.issues.map((i) => i.code));
// ["HASH_BEFORE_UTM", "UPPERCASE_DETECTED", "UPPERCASE_DETECTED", "UPPERCASE_DETECTED", "WHITESPACE_DETECTED"]
console.log(result.fixedUrl);
// "https://example.com/landing?utm_source=google&utm_medium=cpc&utm_campaign=spring_sale#pricing"

const channel = classifyGA4Channel({ utm_source: 'klaviyo', utm_medium: 'newsletter' });
console.log(channel.channel); // "Unassigned"
console.log(channel.fixHint); // Actionable suggestion to use utm_medium="email"
```

---

## Built-In Lint Rules

| Rule Code | Severity | Description |
|---|---|---|
| `INVALID_URL` | `error` | URL cannot be parsed or lacks `http(s)` protocol. |
| `HASH_BEFORE_UTM` | `error` | `#fragment` appears before `?utm_*`, breaking GA4 attribution. |
| `DUPLICATE_QUESTION_MARK` | `error` | Multiple `?` in query string (subsequent `?` should be `&`). |
| `DUPLICATE_PARAM` | `error` | Same `utm_*` key appears more than once. |
| `INTERNAL_DOMAIN_UTM` | `error` | UTM parameters detected on a domain in `config.ownDomains`. |
| `MISSING_REQUIRED_PARAM` | `error` | Missing `utm_source`, `utm_medium`, or `utm_campaign` (configurable). |
| `DISALLOWED_VALUE` | `error` | Value not in `config.allowedSources`, `allowedMediums`, or `allowedCampaigns`. |
| `EMPTY_PARAM_VALUE` | `warning` | UTM parameter is present with an empty value (e.g. `utm_campaign=`). |
| `DOUBLE_ENCODED_VALUE` | `warning` | Double-encoded percent sequence detected (e.g. `%2520`). |
| `UPPERCASE_DETECTED` | `warning` | Uppercase characters in UTM keys or values (GA4 reporting is case-sensitive). |
| `WHITESPACE_DETECTED` | `warning` | Raw spaces, `%20`, or `+` in UTM values (use `_` or `-`). |
| `GA4_UNASSIGNED_RISK` | `warning` | Valid UTMs resolve to the GA4 `Unassigned` channel. |

---

## Development

```bash
npm install
npm run typecheck   # Typecheck core, CLI, tests, and web playground
npm test            # Run Vitest suite
npm run build       # Build dist/index.js, dist/index.d.ts, and dist/cli.js
npm run dev:web     # Start Vite dev server for web playground
npm run build:web   # Build static web playground to web/dist
```

---

## License

[MIT](./LICENSE)
