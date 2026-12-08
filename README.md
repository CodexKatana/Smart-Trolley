# Smart-Trolley

Smart-Trolley is an API-backed industrial pick console that checks each trolley against warehouse weight, budget, and material-compatibility rules.

## Quick links

- **Live Demo:** https://smart-trolley-v7fm.onrender.com/
- **GitHub:** https://github.com/CodexKatana/Smart-Trolley
- **Hackathon vertical:** Industries

## Problem and solution

Warehouse and factory pick teams need to assemble parts quickly while keeping loads within capacity and avoiding unsafe material combinations. Smart-Trolley gives operators one responsive console for catalog scans, server-calculated limits, compatibility alerts, dispatch records, and shift guidance.

## Features

### 01 · Command Center

- API-driven item, weight, budget, and status metrics with a progress view.
- Scan from the catalog, enter a SKU manually, run a demo scan, or simulate an unscanned drop.
- Refusal resolution, rule alerts, active item list, and guarded dispatch flow.
- Three-bay load model, balance indicator, and hazmat segregation dividers.

### 02 · SKU Catalog

- Search by SKU, product name, category, or hazard class.
- Filter by industrial category and add a catalog item directly to the trolley.
- Command Palette SKU results use the same loaded catalog and add one item per selection.

### 03 · Floor & Scan Log

- Warehouse zones highlight from the trolley's current categories.
- Timestamped session journal, dispatch history, and manifest viewer.
- Inline SVG category donut and weight/budget utilization sparkline.
- Audit CSV export with the current snapshot, journal, and saved dispatch history.

### 04 · Ops AI Advisor

- Quick operational prompts and a concise recommendation for the current trolley.
- Uses the configured Gemini or OpenAI key when available; the server provides a deterministic rule-based fallback when no key is set or an external request fails.

### 05 · Safety & SOP Manual

- Expandable procedures for hazmat segregation, load limits, electrical handling, and overload escalation.

### 06 · Limits & Settings

- Apply weight and budget limits, a shift label, and a context note through the evaluation API.
- Reduced Motion preference and trolley reset controls.
- Top-bar shift preset switcher for the three prepared warehouse scenarios.

### Flagship features

- Trolley Deck, load balance, and Chemical/Hazmat segregation breach display.
- Code 39 dispatch manifest, print/save PDF, and browser-persisted dispatch history.
- Inline SVG analytics: category donut and utilization sparkline.
- Guided Demo tour and Command Palette (Ctrl+K / ⌘K).
- Live Shift Preset Switcher and CSV audit export.
- Keyboard focus support, skip link, responsive layouts, and Reduced Motion support.

## System architecture

![Smart-Trolley System Architecture](docs/architecture.svg)

The browser sends the current trolley state with each evaluate request; the Express API validates it and calculates metrics and rule alerts through trolleyEngine.js. Trolley state is not stored in a database. The analyze endpoint validates the supplied state and uses an external model only when a supported key is configured; otherwise, or when that request fails, it returns a deterministic recommendation based on limits, selected items, alerts, and context.

## Safety rules

The engine applies these checks to the submitted trolley state:

- Rejects missing fields, unknown SKUs, non-positive quantities, and invalid or negative limits.
- Sets LIMIT_EXCEEDED when weight or cost exceeds its configured limit.
- Sets NEAR_LIMIT and adds a warning when weight or budget utilization reaches 80% without exceeding the limit.
- Adds a compatibility warning when Chemical/Hazmat items are combined with Electrical or Packaging items.
- Returns calculated item count, weight, cost, utilization, remaining capacity, status, and alerts from the API.

The frontend blocks dispatch for an empty trolley, a LIMIT_EXCEEDED status, or an unresolved simulated unscanned drop. The compatibility rule is an engine warning; operators should resolve the segregation alert under their site procedure before transport.

## API endpoints

| Method | Path | Purpose | Request body summary | Response |
| --- | --- | --- | --- | --- |
| GET | /api/health | Service health check | None | { ok, status } |
| GET | /api/catalog | Read the preloaded 10-SKU catalog | None | { ok, catalog } |
| POST | /api/trolley/evaluate | Stateless trolley evaluation | action plus current state; add / remove use item: { sku, quantity }; updateConfig uses config; quickScan uses an items array; reset clears the trolley | { ok, state, metrics, alerts } |
| POST | /api/trolley/analyze | Operational recommendation | { state, metrics, alerts, contextNote } | { ok, recommendation, source } |

Supported evaluation actions are add, remove, updateConfig, reset, and quickScan.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl+K / ⌘K | Open or close the Command Palette |
| Escape | Close the topmost open layer |
| Enter in Manual SKU or Quantity | Submit Scan / Add Item |
| ArrowUp / ArrowDown / Enter | Move through and select a Command Palette or Shift Switcher option |
| ArrowLeft / ArrowRight | Move through the Guided Demo tour when it is open |

## Local setup (Windows PowerShell)

Prerequisites: Node.js 18 or newer. The project does not declare a stricter Node version in package.json.

~~~powershell
cd "C:\Users\krish\Documents\Promt WARS\Smart-Trolley"
npm install
npm start
~~~

The start script runs node server.js. The default port is 3000; set PORT for another host-provided port. Open http://localhost:3000 after the service starts.

## Project structure

~~~text
Smart-Trolley/
├── docs/
│   └── architecture.svg
├── public/
│   ├── app.js
│   ├── index.html
│   └── styles.css
├── .env.example
├── .gitignore
├── package-lock.json
├── package.json
├── README.md
├── server.js
└── trolleyEngine.js
~~~

## Deployment

The application is deployed on Render and is set to auto-deploy from the main branch. The live service is available at the demo link above.

## Hackathon compliance

- Vanilla HTML, CSS, and JavaScript with inline SVG; no frontend build step.
- Existing Express dependencies only; no extra npm packages were added for the UI.
- No CDN libraries, external fonts, video, or heavy raster assets.
- Relative /api/... requests let the frontend use the same host as the Express server.
- The project stays well under 10 MB.

## 30-Second Judge Walkthrough

1. In **01 Command Center**, click **Run Live Shift**. Watch the API-backed KPIs, three trolley bays, load-balance meter, Floor Zones, and the Chemical/Hazmat compatibility warning update.
2. Choose **Shift C - Precision Inspection** from the top-bar Shift Switcher. The API re-evaluates the same pick against the 60 kg and $750 limits and refreshes the live metrics.
3. Open **03 Floor & Scan Log**. Switch the donut between **Weight (kg)** and **Cost ($)**, inspect the utilization sparkline and **80% caution** line, then press **⬇ Export Audit CSV**.
4. Return to **01 Command Center** and resolve the compatibility warning according to the displayed item list. Select **Complete & Dispatch Pick**, review the snapshot, then confirm. The saved manifest appears in Dispatch History with its Code 39 barcode and **Print / Save PDF** control.
5. Open **04 Ops AI Advisor** and select **Generate recommendation** to see the live operational summary. The **05 Safety & SOP Manual** and **06 Limits & Settings** views contain the expandable procedures and Reduced Motion setting.

**Bonus:** Press Ctrl+K / ⌘K to find navigation, actions, or a catalog SKU; select **★ Guided Demo** for the walkthrough.
