# Smart-Trolley — Industrial Pick & Safety Control OS

**Vertical:** Industries  
**Live Deployment:** https://smart-trolley-v7fm.onrender.com/  
**Repository:** https://github.com/CodexKatana/Smart-Trolley

## 1. Overview
**Smart-Trolley** is an industrial warehouse and factory floor pick-control web application built for the **Industries** vertical. It combines a deterministic Node.js/Express rule engine with an editorial multi-view Industrial OS frontend to validate scanned SKUs, enforce real-time weight and budget limits, catch hazardous material incompatibilities, simulate optical camera-bar unscanned-item refusals, and generate actionable shift recommendations.

## 2. Problem Statement
Manual warehouse and factory picking frequently suffers from overloaded trolleys, budget overruns, accidental mixing of incompatible materials (such as corrosive/combustible chemicals with electrical components or packaging), and unscanned items slipping into carts. **Smart-Trolley** solves this by placing real-time validation, hardware-style visual alerts, and operational guidance directly on the trolley console.

## 3. Key Features
* **Command Center & Live KPIs:** Tracks Total Items, Current Weight vs. Max Weight (`kg` & `%`), Total Cost vs. Max Budget (`$` & `%`), and Trolley Status (`WITHIN_LIMIT`, `NEAR_LIMIT` at >= 80%, `LIMIT_EXCEEDED` over 100%).
* **Optical Camera Bar & Unscanned Drop Simulator:** Hardware-inspired status bar with live LED states (Green = Verified, Amber = Near Limit, Pulsing Red = Alert/Refused) and a 1-click **Simulate Unscanned Drop** demo flow.
* **Real-Time Rule & Compatibility Engine:** Automatically flags overweight loads, over-budget picks, near-limit warnings, and incompatible category combinations (e.g., `Chemical/Hazmat` mixed with `Electrical` or `Packaging`).
* **Strict Backend Input Validation:** Rejects empty/unknown SKUs, zero or negative quantities, and invalid limits with clean HTTP `400` JSON errors (`{ ok: false, error }`) displayed gracefully in the UI.
* **SKU Catalog & Floor Scan Log:** Searchable, category-filtered industrial catalog (`Mechanical`, `Electrical`, `Chemical/Hazmat`, `Packaging`, `Safety`), dynamic SVG warehouse zone indicator, and chronological session scan journal.
* **Ops AI Advisor (with Deterministic Fallback):** Generates concise operational recommendations based on active items, limits, alerts, and shift context notes—using `GEMINI_API_KEY` or `OPENAI_API_KEY` when configured, and falling back seamlessly to a smart rule-based advisor when no key is set.
* **Complete & Dispatch Pick Flow:** Validates compliance before generating a dispatch manifest and blocks dispatch if limits are exceeded or an unscanned drop is unresolved.

## 4. Tech Stack
* **Backend:** Node.js, Express, `cors`, `dotenv`
* **Frontend:** Vanilla HTML5, CSS3, JavaScript (Editorial Sidebar OS, inline SVGs, zero external image bloat)
* **Deployment:** Render (Web Service)

## 5. Architecture
```text
Browser UI (public/index.html, styles.css, app.js)
        │  Relative HTTP JSON requests (/api/*)
        ▼
Express API Server (server.js)
        ├── GET  /api/health            -> Service health check
        ├── GET  /api/catalog           -> Preloaded 10-SKU industrial catalog
        ├── POST /api/trolley/evaluate  -> Stateless validation, metrics & rule alerts
        └── POST /api/trolley/analyze   -> AI operational summary + deterministic fallback
        │
        ▼
Deterministic Rule Engine (trolleyEngine.js)
```

## 6. API Endpoints
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Returns `{ ok: true, status: "healthy" }` |
| `GET` | `/api/catalog` | Returns the preloaded catalog of 10 industrial SKUs |
| `POST` | `/api/trolley/evaluate` | Processes `add`, `remove`, `updateConfig`, `reset`, and `quickScan` actions; returns `{ ok, state, metrics, alerts }` |
| `POST` | `/api/trolley/analyze` | Returns a 2–3 sentence operational recommendation from an LLM (if configured) or deterministic fallback |

## 7. Local Setup & Run
1. Clone the repository:
   ```bash
   git clone [https://github.com/CodexKatana/Smart-Trolley.git](https://github.com/CodexKatana/Smart-Trolley.git)
   cd Smart-Trolley
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. *(Optional)* Copy `.env.example` to `.env` and add `GEMINI_API_KEY` or `OPENAI_API_KEY` if you want live LLM summaries (not required—deterministic fallback works out of the box).
4. Start the server:
   ```bash
   npm start
   ```
5. Open `http://localhost:3000` in your browser.

## 8. Quick Evaluator Test Flow
1. Open **https://smart-trolley-v7fm.onrender.com/**.
2. Click **Quick Scan** to populate a mixed industrial pick and observe live KPI updates and compatibility alerts.
3. Try entering an unknown SKU or quantity `-2` to verify graceful backend validation.
4. Open **Ops AI Advisor** and generate an operational summary.
5. Test **Complete & Dispatch Pick** to verify compliant vs. blocked dispatch behavior.
