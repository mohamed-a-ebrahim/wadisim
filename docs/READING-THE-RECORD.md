# Reading the record

WadiSim was built between November and December 2026 as a lab, in numbered steps with written gates. The code comments, technical decisions and experiment reports refer to that work. Only part of it is published here.

| You will meet | What it is |
|---|---|
| `Datum`, `window.datumFlood`, `DATUM_019_…` | The working name. It stays in identifiers |
| `D-001` to `D-093` | Entries of the lab's decision log. **Not published.** Where a decision shaped the design, [ARCHITECTURE.md](ARCHITECTURE.md) or `adr/` gives it with its reasons |
| `ADR-001` to `ADR-015` | Technical decisions, in `adr/` |
| `docs/DECISIONS.md`, `docs/PLAN.md`, `docs/COVERAGE.md`, `docs/steps/` | The lab's working rules and papers. Not published. The rules that comments cite are below |
| "Open question 36" | An open entry of the decision log. Not published |
| "Step 4, session 2", "the brief" | The lab's plan and its working papers. Not published |
| "Experiment 011" | One of 29 experiments, numbered from 000. The folders in `experiments/` are the ones behind the published numbers; a path to any other leads nowhere here |
| "The owner" | Mohamed Abdelrahman Ebrahim |
| "Direction", "a ruling" | The lab's decisions on its design, its plan and how a result is judged. "Questions for direction" are the open ones |
| `<a file not published>` | In a result's list of files that were changed when it was made: a file that is not in this copy |
| F1, F2, FV | Three points at which the lab measured whether to go on |
| `.scratch/`, `.lab/` | Working folders, not kept. Many scripts of the experiments need files from them and will not run as they are |

## The hard rules that comments cite

| Number | Rule |
|---|---|
| 1 | Everything lives inside the repository's folder; temporary files go in `.scratch/` |
| 2 | `kernel/` is plain TypeScript, with no Three.js, no browser and no Node interfaces |
| 3 | Dependencies point one way: `apps`, then `modules`, then `kernel` |
| 4 | Nothing enters `kernel/` unless two different uses need it |
| 5 | No dataset is used before it has a complete row in `data/LICENSES.md` |
| 6 | `data/raw/` is read-only once downloaded and is never committed |
| 7 | Coordinates are computed in Float64 and drawn in Float32 around a local origin |
| 8 | A feature's identity comes from its source, never from its place in a list |
| 9 | Fast-moving interfaces are read in their current documents, not remembered |
| 10 | Every number in a report is labelled "measured" or "reasoned" |
| 14 | No value of one site in `kernel/`, `modules/` or `apps/` |
| 15 | A frame time that decides something comes from a visible page |
| 16 | Measurements on a visible page are limited to 10 minutes each |
