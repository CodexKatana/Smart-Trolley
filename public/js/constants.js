/** Default stateless trolley configuration. */
export const DEFAULT_CONFIG = Object.freeze({ maxWeightKg: 100, maxBudget: 1000, contextNote: '' });

/** Preset limits shared by the header switcher and settings form. */
export const SHIFT_PRESETS = Object.freeze([
  Object.freeze({ id: 'A', label: 'Shift A - Warehouse Pick #1', maxWeightKg: 100, maxBudget: 1000 }),
  Object.freeze({ id: 'B', label: 'Shift B - Heavy Mechanical Run', maxWeightKg: 150, maxBudget: 1800 }),
  Object.freeze({ id: 'C', label: 'Shift C - Precision Inspection', maxWeightKg: 60, maxBudget: 750 })
]);

/** Catalog categories in their visible filter order. */
export const CATEGORIES = Object.freeze(['All', 'Mechanical', 'Electrical', 'Chemical/Hazmat', 'Packaging', 'Safety']);

/** Category colors used by charts and SVG visualizers. */
export const CATEGORY_COLORS = Object.freeze({ Mechanical: '#38BDF8', Electrical: '#F59E0B', 'Chemical/Hazmat': '#EF4444', Packaging: '#A78BFA', Safety: '#10B981' });

/** Three-bay trolley category assignment. */
export const BAY_BY_CATEGORY = Object.freeze({ Mechanical: 'a', Packaging: 'a', Electrical: 'b', Safety: 'b', 'Chemical/Hazmat': 'c' });

/** Browser persistence keys. Dispatch history retains the original key and shape. */
export const STORAGE_KEYS = Object.freeze({ history: 'smartTrolley.dispatchHistory.v1', preferences: 'smartTrolley.preferences.v1' });

/** Shared timing and storage limits. */
export const LIMITS = Object.freeze({ historyRecords: 50, recordItems: 100, textLength: 240, storageBytes: 1000000, journalEntries: 80, auditEntries: 500, healthMs: 6000, clockMs: 30000, toastMs: 2200, tourSteps: 4 });

/** Four high-level guided demo steps. */
export const TOUR_STEPS = Object.freeze([
  Object.freeze({ view: 'command', selector: '#opticalBar', title: 'Optical Camera Bar & Live Ops', copy: 'The scan bar summarizes the current API-backed trolley status and the live indicator reports the connection.' }),
  Object.freeze({ view: 'command', selector: '#rapidShelfGrid', title: 'Fast scans & load model', copy: 'Choose a shelf shortcut to add one catalog item. The deck groups catalog weights by handling bay.' }),
  Object.freeze({ view: 'command', selector: '#activeAlerts, #unscannedButton', title: 'Alerts & scan refusal', copy: 'Review rule alerts before moving the pick. Simulated unscanned drops remain on hold until a clean scan.' }),
  Object.freeze({ view: 'advisor', selector: '.advisor-grid', title: 'Shift guidance', copy: 'Choose an operational focus, then review the API recommendation beside the current trolley state.' })
]);

/** Actions searchable from the command palette. */
export const PALETTE_ACTIONS = Object.freeze([
  { group: 'Navigation', label: '01 Command Center', kind: 'navigation', view: 'command', description: 'Live pick KPIs, scan controls, alerts and dispatch.', keywords: 'home active trolley overview' },
  { group: 'Navigation', label: '02 SKU Catalog', kind: 'navigation', view: 'catalog', description: 'Search and browse industrial warehouse SKUs.', keywords: 'inventory products parts' },
  { group: 'Navigation', label: '03 Floor & Scan Log', kind: 'navigation', view: 'floor', description: 'Warehouse zones, action journal and audit export.', keywords: 'warehouse zones activity history' },
  { group: 'Navigation', label: '04 Ops AI Advisor', kind: 'navigation', view: 'advisor', description: 'Generate a grounded operational recommendation.', keywords: 'ai guidance shift summary' },
  { group: 'Navigation', label: '05 Safety & SOP Manual', kind: 'navigation', view: 'sop', description: 'Industrial handling and escalation procedures.', keywords: 'safety hazmat procedures manual' },
  { group: 'Navigation', label: '06 Limits & Settings', kind: 'navigation', view: 'settings', description: 'Configure weight, budget and shift context.', keywords: 'preferences configuration limits' },
  { group: 'Operations Actions', label: 'Run Live Shift', kind: 'action', action: 'run-live-shift', description: 'Run the three-part live scan demonstration.', keywords: 'demo sequence' },
  { group: 'Operations Actions', label: 'Quick Scan Demo Load', kind: 'action', action: 'quick-scan', description: 'Load the mixed demo pick and refresh live views.', keywords: 'quick scan demo items' },
  { group: 'Operations Actions', label: 'Simulate Unscanned Drop', kind: 'action', action: 'unscanned-drop', description: 'Place the scan station on refusal hold.', keywords: 'camera alert refusal' },
  { group: 'Operations Actions', label: 'Toggle Live Optical Cam', kind: 'action', action: 'toggle-live-cam', description: 'Open or close the camera and scan simulator.', keywords: 'scanner camera optical' },
  { group: 'Operations Actions', label: 'Complete & Dispatch Pick', kind: 'action', action: 'dispatch-pick', description: 'Verify current state and open the dispatch manifest.', keywords: 'manifest dispatch' },
  { group: 'Operations Actions', label: 'Start Guided Demo Tour', kind: 'action', action: 'guided-tour', description: 'Start the four-stop guided walkthrough.', keywords: 'tour walkthrough' },
  { group: 'Operations Actions', label: 'Export Audit CSV', kind: 'action', action: 'export-csv', description: 'Download the current snapshot, journal and dispatch history.', keywords: 'csv audit download' },
  { group: 'Operations Actions', label: 'Download Pick Slip', kind: 'action', action: 'pick-slip', description: 'Download a text pick slip for the current trolley.', keywords: 'pick slip file' },
  { group: 'Operations Actions', label: 'Reset Trolley', kind: 'action', action: 'reset-trolley', description: 'Clear the current pick after a second confirmation.', keywords: 'clear start over' },
  { group: 'Visual Effects', label: 'Toggle FX · Glass Shatter', kind: 'fx-toggle', effect: 'glassShatter', description: 'Enable or disable impact shards and critical alert effects.', keywords: 'motion effects shards' },
  { group: 'Visual Effects', label: 'Toggle FX · Silk Page', kind: 'fx-toggle', effect: 'silkPage', description: 'Enable or disable the workspace transition curtain.', keywords: 'motion effects page transition' },
  { group: 'Visual Effects', label: 'Toggle FX · Flashlight Mode', kind: 'fx-toggle', effect: 'flashlightMode', description: 'Toggle the pointer-following inspection headlamp.', keywords: 'motion effects spotlight alt f' },
  { group: 'Visual Effects', label: 'Toggle FX · Pour Scroll', kind: 'fx-toggle', effect: 'pourScroll', description: 'Enable or disable liquid scroll progress and inertia.', keywords: 'motion effects scroll' },
  { group: 'Visual Effects', label: 'Toggle FX · Pond Ripple', kind: 'fx-toggle', effect: 'pondRipple', description: 'Enable or disable click and tap ripples.', keywords: 'motion effects click tap' }
]);
