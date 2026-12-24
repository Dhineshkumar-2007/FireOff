# Compliance with the problem statement

| Requirement | Status | Evidence |
|---|---|---|
| 64×64, 100 m, 10 min | Implemented, tested | `data.py`, `tests/test_blackout.py` |
| Preprocessing pipeline | Implemented, tested | `data_pipeline.py` |
| Physics-based simulation | Implemented, tested; not field-validated | `rothermel.py`, `tests/test_engine.py` |
| Predictive model | Evaluated on CAL01 temporal holdout | `forecast.py`, `outputs/report.json` |
| Integrated physics + AI | Partial: forecast and default dispatch use the data-driven model; Rothermel is a selectable second model | `engine.py` |
| Multi-agent coordination, approval | Implemented, tested | `agents.py` |
| Resource optimisation, capacity, cooldown | Implemented, tested | `ops.py`, `tests/test_engine.py` |
| Reduce burned area | Simulated: 19–25% on the three weather scenarios; not in every stress case | `outputs/report.json`, `sweep.json` |
| Reduce containment time | **Not demonstrated** (few runs contain the fire) | `outputs/report.json` |
| Interactive UI | Implemented | `src/components/Mission01*.jsx` |
| Offline | Local only, no external calls | `docs/METHODS.md` |
