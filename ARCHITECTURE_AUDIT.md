# VanRakshak Edge / FireOff — Architecture Audit Report

## 1. REPOSITORY OVERVIEW

**Location**: D:\Projects\python projects\FireOff

**Language/Stack**:
- Backend: Python 3, FastAPI, scikit-learn, joblib, numpy, pandas, httpx
- Frontend: React (Vite), JavaScript, Leaflet for mapping
- ML: scikit-learn pipelines, GradientBoosting/RandomForest/LogisticRegression
- Optimization: Custom deterministic allocator (no LP/IP solver by default)

**Key Directories**:
- `backend/app/` — FastAPI backend (ML, API, agents, optimization, schemas, services)
- `backend/tests/` — pytest test suite (18 test files)
- `src/` — React frontend source
- `scripts/` — Data-processing scripts (VIERS training data preparation, terrain analysis, etc.)
- `data/` — CSVs, model artifacts, evaluation reports

---

## 2. CURRENT MODULE STATUS

### Layer 1 — Fire Occurrence Forecasting
| Component | Status | Notes |
|-----------|--------|-------|
| `occurrence_model.joblib` | Present | Trained on synthetic demo data (600 rows). Not validated on real Nilgiris data. |
| `model_evaluation.json` | Present | Persisted metrics from last training run (synthetic provenance). |
| `train.py` | Working | Supports `--csv` (real) and `--demo` (synthetic). Properly labels provenance. |
| `predict.py` | Working | Exposes `predict_records()`, `model_status()`, `model_metadata()`. Includes uncertainty via bootstrap ensemble. |
| `preprocessing.py` | Working | `prepare_dataframe()`, `chronological_spatial_split()`, `feature_record_to_row()`, `data_quality_flags()`. |
| `evaluate.py` | Working | `evaluate_probabilities()`, `bootstrap_confidence_intervals()`, calibration metrics. |
| API endpoints (`api/forecast.py`) | Working | `/predict`, `/metadata`, `/health`, `/evaluation` with Pydantic schemas. |
| **Critical Gap** | | Model trained on synthetic data — metrics NOT valid for real-world Nilgiris prediction. |

### Layer 2 — Active-Fire Intelligence
| Component | Status | Notes |
|-----------|--------|-------|
| `fire_adapters.py` | Working | `FirmsAdapter`, `FsiAdapter`. Report `NOT_CONFIGURED` when no credentials. No synthetic data generated. |
| `fire_data_service.py` | Working | `normalise_detection()`, `parse_firms_payload()`, `parse_fsi_text()`, `deduplicate()`, `cluster_incidents()`. |
| `incident schemas` | Working | Full lifecycle: DETECTED → UNDER_REVIEW → VERIFIED → ACTIVE → CONTAINED → CLOSED, plus UNCONFIRMED. |
| API (`api/incidents.py`) | Working | Ingestion, querying, lifecycle updates, status, refresh cycle. |
| **Critical Gap** | | Real-data mode requires `FIRMS_MAP_KEY` and/or `FIREOFF_FSI_FEED_URL` env vars. Without them, adapters correctly refuse to invent data. |

### Layer 3 — Fire-Spread Simulation Engine
| Component | Status | Notes |
|-----------|--------|-------|
| `fire_simulator.py` | Working | Grid-based cellular automata (40×40 Mudumalai-04 mesh). Properly labelled `SIMULATION` provenance. |
| Backend API (`api/simulation.py`) | Working | `/run` endpoint with `SimulationRequest`/`SimulationResponse`. |
| **Duplicate Frontend** | | Frontend has its own `closedLoopEngine` and `fireSpreadModel` — not unified with backend. |
| **Key Policy** | | Backend is source of truth; frontend demo fallback must be clearly labelled. |

### Layer 4 — Decision Intelligence & Multi-Agent Workflow
| Component | Status | Notes |
|-----------|--------|-------|
| `risk_agent.py` | Working | Weighted evidence score with explicit warnings for missing data. Labels simulated vs observed. |
| `resource_agent.py` | Working | Calls `optimize_resources()`, handles route status, produces `REQUIRES_VERIFICATION` when safety unknown. |
| `recommendation_agent.py` | Working | Generates `ActionRecommendation` with `PENDING` approval status. No auto-execution. |
| `workflow.py` | Working | Full state machine: PENDING → APPROVED/REJECTED/MODIFIED → EXECUTION_REPORTED → CLOSED. Persisted to JSON store. |
| Schemas (`schemas/decision.py`) | Working | Full approval event trail, modification records, execution reports. |
| **Critical Gap** | | LLM not used — agents are deterministic. Good. Decision intake from API not fully connected. |

### Layer 5 — Resource & Scenario Optimization
| Component | Status | Notes |
|-----------|--------|-------|
| `optimization/allocator.py` | Working | Deterministic Hungarian-based assignment with safety constraints. Integrates hazard_arrival_min. |
| `optimization/route_safety.py` | Working | Terrain-aware A* with fire-arrival constraints, water/blocked/restricted cell handling. |
| **Genetic Algorithm** | | No NSGA-II implementation found. Allocator is deterministic, not evolutionary. |
| **Critical Gap** | | Allocator compares against nearest-team baseline (tested). Unsafe/unknown routes correctly rejected. |

### Frontend
| Component | Status | Notes |
|-----------|--------|-------|
| React app (`src/App.jsx`) | Working | Supports `dataMode='real'` and `dataMode='simulation'` with explicit separation. |
| `DataModeSwitcher` | Working | toggles between real/simulation, shows model status. |
| Map layers | Partial | Incidents, predictions, simulation grid, routes displayed with distinct styles. |
| **Critical Gap** | | Real-data mode attempts to sync from FastAPI but fails gracefully (no synthetic data invented). Some AI module status not fully connected. |

### APIs
| Endpoint | Status |
|----------|--------|
| `GET /api/v1/forecast/health` | OK — reports model status honestly |
| `GET /api/v1/forecast/metadata` | OK — includes provenance |
| `GET /api/v1/forecast/evaluation` | OK — reports synthetic provenance when applicable |
| `POST /api/v1/forecast/predict` | OK — requires trained model |
| `GET /api/incidents` | OK — queries stored incidents |
| `POST /api/incidents/ingest` | OK — normalizes and validates source data |
| `POST /api/simulation/run` | OK — runs fire spread scenarios |
| `POST /api/resources/optimize` | OK — allocates resources with safety checks |
| `POST /api/v1/routes/safety` | OK — terrain-aware route evaluation |
| `POST /api/decisions/analyze` | OK — three-agent workflow |
| `POST /api/decisions/approve` | OK — human approval gate |

---

## 3. IDENTIFIED PROBLEMS & TECHNICAL DEBT

| # | Problem | Severity | Impact |
|---|---------|----------|--------|
| 1 | Occurrence model trained on synthetic demo data; metrics presented without sufficient provenance warning in some paths | High | Risk of presenting synthetic-model performance as real wildfire prediction accuracy |
| 2 | Frontend fire-spread engine (`closedLoopEngine`, `fireSpreadModel`) separate from backend — not unified | Medium | Duplicate code, inconsistent assumptions, frontend cannot access backend-canonical results |
| 3 | Resource optimizer does not consistently integrate fire-arrival estimates from simulation into route safety | Medium | Assignments may be made without verified fire-arrival timing |
| 4 | Some API contracts lack explicit model-version tracking in all response paths | Medium | Uncertainty about which model version produced a given prediction |
| 5 | Frontend `AiMetricsView` and `AiExplainabilityPanel` not fully connected to backend API outputs | Low | Dashboard shows partial AI module status |
| 6 | No real historical fire occurrence dataset for Nilgiris region | High | Model cannot be validated on real data; all evaluation is demonstration-only |
| 7 | Ingestion adapters correctly refuse to fabricate, but no sample-data fallback mode for developers without credentials | Medium | developers cannot test the full pipeline without API keys |
| 8 | Route safety `hazard_arrival_min` sometimes missing from zone predictions in risk agent | Low | Risk assessment may not incorporate fire-arrival timing consistently |

---

## 4. RECOMMENDED IMPLEMENTATION PHASES

### PHASE 1 — AUDIT (Current)
- [x] Inspect repository (complete)
- [x] Identify duplicate modules (fire spread engines, allocation baselines)
- [x] Identify broken/incomplete integrations
- [x] Identify misleading labels (synthetic metrics as real)
- [x] Produce architecture and dependency report (complete)
- [x] Produce prioritized implementation plan (below)

### PHASE 2 — AI FOUNDATION
- [ ] Fix occurrence model preprocessing and evaluation
  - Ensure temporal/spatial split integrity
  - Add explicit calibration documentation
  - Ensure model card always labels demo vs validated status
- [ ] Improve active-fire normalization and incident clustering
  - Add source-aware deduplication tracking
  - Ensure cluster incident lifecycle states are persisted
- [ ] Unify fire-spread engines
  - Make backend the canonical engine
  - Document frontend demo fallback clearly as simulated
  - Remove duplicate frontend simulation or mark it clearly
- [ ] Implement provenance and model metadata
  - Standardize provenance tags across all modules
  - Ensure every AI result includes data_provenance field

### PHASE 3 — INTELLIGENCE INTEGRATION
- [ ] Connect forecast, incidents and simulation
  - Wire `/api/v1/forecast/predict` outputs into risk assessment
  - Pass incident intelligence into risk agent
  - Pass spread simulation into risk assessment
- [ ] Improve risk assessment
  - Incorporate fire-arrival estimates from simulation
  - Ensure observed vs predicted distinction is explicit
  - Add uncertainty propagation
- [ ] Connect fire-arrival estimates to resource allocation
  - Ensure optimizer consumes arrival-time estimates
  - Route safety integrates with allocation constraints
- [ ] Improve recommendation generation
  - Ensure explanations reference specific evidence
  - Add human approval requirement for all actions

### PHASE 4 — OPTIMIZATION AND SAFETY
- [ ] Improve resource assignment
  - Ensure all allocations respect route safety
  - Unsafe/unknown routes produce `REQUIRES_VERIFICATION`
- [ ] Scenario comparison engine
  - Record input parameters and results for comparison
- [ ] Route safety improvements
  - Ensure water barriers, blocked roads, restricted areas are respected

### PHASE 5 — FRONTEND
- [ ] Connect every module to its actual API
- [ ] Show data provenance on every AI output
- [ ] Show AI module status panel for all modules
- [ ] Improve map clarity with proper legends
- [ ] Implement human approval and feedback workflow

### PHASE 6 — TESTING
- [ ] Run full test suite, fix failures
- [ ] Production build success
- [ ] End-to-end scenario tests

### PHASE 7 — FINAL AUDIT
- [ ] Review all modified code
- [ ] Search for mock responses
- [ ] Search for hardcoded predictions
- [ ] Verify real-data and simulation separation