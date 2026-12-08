# Smart-Trolley
Smart-Trolley is a stateless industrial pick console that evaluates warehouse trolley limits and handling alerts through a lightweight Express API.

## Live Links & Overview

- **Live Demo:** https://smart-trolley-v7fm.onrender.com/
- **GitHub Repository:** https://github.com/CodexKatana/Smart-Trolley

Smart-Trolley helps warehouse and factory teams assemble an industrial pick while checking configured weight, budget, and material-compatibility rules. Operators can add items from the preloaded catalog, review server-calculated metrics, and inspect warnings before dispatch. The browser sends the current trolley state with each request; the Express service validates the state and recalculates totals from its own catalog. The app also provides operational guidance, an action journal, a printable dispatch manifest, and lightweight floor and load visualizations.

## Chosen Vertical

**Industries — Smart Warehouse Pick Operations & Real-Time Safety Compliance.** Industrial teams need a quick way to assemble a pick while keeping loads within trolley capacity, controlling spend, and noticing incompatible materials before a trolley moves. Smart-Trolley puts those checks beside the active pick and requires a live evaluation before dispatch.

## Approach and Logic

The trolley is stateless on the server: the browser submits the current limits, context note, and item quantities for each evaluation. `trolleyEngine.js` resolves every SKU against the preloaded catalog and derives weight, cost, category, and hazard data from that catalog. It returns `WITHIN_LIMIT`, `NEAR_LIMIT`, or `LIMIT_EXCEEDED` plus the calculated totals and active alerts.

The engine uses `OVERWEIGHT` and `OVER_BUDGET` for exceeded limits, `WEIGHT_NEAR_LIMIT` and `BUDGET_NEAR_LIMIT` when utilization reaches 80 percent, and `INCOMPATIBLE_ITEMS` when Chemical/Hazmat is mixed with Electrical or Packaging. The unscanned-drop refusal is a browser-side dispatch hold: it sets the Optical Camera Bar to alert, adds a journal entry, and must be resolved with a clean catalog scan. It is not an engine alert code or a persisted server state.

The three-bay trolley model groups Mechanical and Packaging in Bay A, Electrical and Safety in Bay B, and Chemical/Hazmat in isolated Bay C. For its center-of-gravity estimate, half of Bay C's weight is added to each side: left = Bay A + Bay C / 2; right = Bay B + Bay C / 2. The display marks imbalance when total load exceeds 10 kg and either side carries more than 65 percent of the calculated load. This is a visual handling aid based on catalog weights, not a physical load-cell reading.

Ops AI Advisor uses the server-recalculated trolley state, alerts, and context note. When `GEMINI_API_KEY` or `OPENAI_API_KEY` is configured, the server requests a concise recommendation with an eight-second timeout; when no key is configured or a provider fails, deterministic rule-based guidance still returns.

## How the Solution Works

![Smart-Trolley System Architecture](docs/architecture.svg)

The browser loads the single-host Express app and catalog, then sends `/api/trolley/evaluate` requests with the current state and requested action. Express structurally validates the request, whitelists accepted fields, and calls `trolleyEngine.js` to recompute all results. The browser renders the returned state and metrics, updates the active zones and session journal, and sends `/api/trolley/analyze` when the operator requests guidance. Dispatch performs a fresh evaluation before it opens the manifest flow.

### Project Structure

~~~text
Smart-Trolley/
├── server.js                    # Express setup and process lifecycle
├── trolleyEngine.js             # Pure catalog calculations and rules
├── src/
│   ├── config.js                # Limits, defaults, and industrial catalog
│   ├── routes.js                # Health, catalog, evaluate, and analyze routes
│   ├── validation.js            # Request allowlists and structural validation
│   └── middleware/
│       └── security.js          # Headers, API limiting, cache, and errors
├── public/
│   ├── index.html
│   ├── styles.css
│   └── js/
│       ├── main.js              # Frontend state and application wiring
│       ├── api.js               # Relative API client
│       ├── constants.js         # Shared UI configuration
│       ├── storage.js           # Safe history and preference persistence
│       ├── utils.js              # Formatting, escaping, and CSV helpers
│       ├── visualizers.js       # Barcode, bay, chart, and SVG helpers
│       ├── modals.js            # Shared dialog and focus controller
│       ├── views/               # One view renderer per workspace tab
│       └── features/            # Scanning, shifts, camera, dispatch, and tools
└── tests/
    ├── api.test.js
    ├── frontend.modules.test.js
    ├── frontend.static.test.js
    └── trolleyEngine.test.js
~~~

### API Endpoints

| Method | Path | Purpose | Request | Response | Status codes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/health` | Service health check | None | `{ ok, status }` | 200 |
| GET | `/api/catalog` | Read the 10-SKU catalog | None | `{ ok, catalog }` | 200 |
| POST | `/api/trolley/evaluate` | Stateless trolley evaluation | `{ action, state, item }` for add/remove; `{ action: "updateConfig", state, config, shiftLabel }`; `{ action: "quickScan", state, items }`; `{ action: "reset" }` | `{ ok, state, metrics, alerts }` | 200 valid; 400 invalid; 405 wrong method; 429 rate limited |
| POST | `/api/trolley/analyze` | Operational recommendation | `{ state, metrics, alerts, contextNote }`; client metrics and alerts are recalculated server-side | `{ ok, recommendation, source }` | 200 valid; 400 invalid; 405 wrong method; 429 rate limited |

The five evaluate actions are `add`, `remove`, `updateConfig`, `quickScan`, and `reset`. Unknown API paths return JSON 404 responses. All frontend API paths are relative to the host serving the page.

### Workspace Views and Hardware-Inspired Controls

- **01 Command Center:** server-backed KPI cards, Optical Camera Bar, scan/add controls, Quick Scan, Rapid Shelf Scanner, simulated unscanned-drop refusal and resolution, active alerts, scanned-item table, three-bay model, and guarded Complete & Dispatch Pick flow.
- **02 SKU Catalog:** searchable and filterable catalog cards with one-click item addition.
- **03 Floor & Scan Log:** four live warehouse zones, a chronological session journal, category chart, utilization sparkline, dispatch history, and audit CSV export.
- **04 Ops AI Advisor:** operational guidance buttons, shift context, and a generated recommendation.
- **05 Safety & SOP Manual:** expandable procedures for hazmat segregation, load limits, electrical handling, and overload escalation.
- **06 Limits & Settings:** weight and budget controls, shift label and context, Reduced Motion preference, and trolley reset.
- The Optical Camera Bar shows ready, near-limit, or alert status based on the latest trolley evaluation and any unresolved unscanned drop. Live Cam requests webcam access only after the operator opens it and falls back to an inline scan simulator if access is unavailable. Run Live Shift performs a short API-backed demo sequence; Pick Slip downloads the active summary; Beep toggles optional scan sounds. Dispatch produces a Code 39 manifest that can be printed or saved as PDF.

### Security

`server.js` disables the Express fingerprint header and applies security headers, same-origin CSP, HTTPS-only HSTS, API no-store caching, a 16 KB JSON limit, bounded request validation, and a per-IP sliding-window API rate limit. Error responses use clean JSON without stack traces. The engine derives item properties and totals from the server catalog. Frontend strings are written as text or passed through the shared `escapeHtml` helper before HTML rendering; dispatch history loaded from `localStorage` is size-bounded, shape-checked, normalized, and escaped.

### Accessibility

The console includes a keyboard-first skip link, one named main landmark, semantic headings and tables, associated field labels, inline validation, polite status and deduplicated critical announcement regions, and current/expanded states for navigation and disclosures. Modal layers manage initial focus, keyboard focus cycling, Escape dismissal, and focus return. Visible focus indicators and high-contrast control borders support keyboard use; touch controls remain at least 40 px tall on smaller screens. Both the Reduced Motion setting and the operating-system preference reduce motion and smooth scrolling.

### Quality, Testing & Efficiency

| Evaluation parameter | Concrete implementation |
| --- | --- |
| Code Quality | Small Express entry point, separated configuration, route, validation, security, frontend view and feature modules, and pure engine calculations. |
| Problem Statement Alignment | Stateless industrial pick evaluation, a 10-SKU catalog, safety alerts, warehouse zones, and dispatch flow across `public/` and the API. |
| Security | Security middleware, request limits and rate limiting, server-derived metrics, escaped dynamic rendering, and sanitized local dispatch history. |
| Testing | Zero-dependency Node test suite across engine, API, frontend module, and static accessibility tests; 115 automated cases cover calculations, contracts, security, utility behavior, and safe storage. |
| Efficiency | No frontend build step or new dependency; styles use one-hour caching, HTML and JavaScript modules revalidate, background health polling pauses while hidden, and timers, object URLs, streams, and global listeners have cleanup paths. |
| Accessibility | Semantic landmarks, WCAG contrast targets, keyboard-accessible dialogs and controls, screen-reader announcements, validation descriptions, and reduced-motion handling. |

## Assumptions Made

- Trolley state is client-managed and is re-verified by the server on every API request; no database is required.
- The application uses a preloaded catalog of 10 industrial SKUs as its item source.
- Optical and load-balance indicators are simulations based on catalog and API data; the Live Cam can optionally use the browser webcam.
- Dispatch history is stored in the current browser's `localStorage`; it is not shared across users or devices.
- Ops AI Advisor always has deterministic fallback guidance when an external LLM key is not configured or a provider request fails.

## Local Setup & Automated Testing

Prerequisites: Node.js 18 or newer. The project uses built-in `fetch` and `node:test`; `package.json` does not declare an `engines` requirement.

In Windows PowerShell:

~~~powershell
cd "C:\Users\krish\Documents\Promt WARS\Smart-Trolley"
npm install
npm test
npm start
~~~

The server listens on port 3000 by default. Set `PORT` to use a host-provided port. No environment variable is required for local operation; optional provider configuration is listed here.

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP listening port | `3000` |
| `NODE_ENV` | Runtime mode; `test` disables the limiter and server logs | unset in normal local start
| `GEMINI_API_KEY` | Optional Gemini recommendation provider | unset; deterministic fallback |
| `OPENAI_API_KEY` | Optional OpenAI recommendation provider | unset; deterministic fallback |
| `OPENAI_MODEL` | Optional OpenAI model name | `gpt-4o-mini` |

The automated suite has 115 built-in test cases across four files: engine catalog, calculation, compatibility, validation, purity, and determinism checks; API contract, security-header, cache, body-limit, route, limiter, and child-process deployment checks; frontend module behavior and persistence checks; and static DOM, accessibility, CSP, dark-theme, cache-buster, and `escapeHtml` checks.

### 30-Second Judge Walkthrough

1. In **01 Command Center**, click **Run Live Shift**; watch the API-backed item, weight, cost, and status cards update and review the hazmat/electrical alert.
2. Open **02 SKU Catalog**, search a product name, and select **+ Add 1 to Trolley**; confirm the item row and live metrics update.
3. Open **03 Floor & Scan Log**; check the active zone highlight and scan journal, then select **Export Audit CSV** to download the current audit.
4. Return to **01 Command Center**, select **Complete & Dispatch Pick**, then **Confirm dispatch**; review the saved Code 39 manifest and select **Print / Save PDF** or start a fresh pick.
5. In **04 Ops AI Advisor**, select **Generate recommendation** and review the returned guidance; expand a procedure in **05 Safety & SOP Manual** and test **Reduced motion** in **06 Limits & Settings**.

**Bonus:** Use **★ Guided Demo** for the walkthrough or press **Ctrl+K / ⌘K** to search commands, shifts, and catalog SKUs.
