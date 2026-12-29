# WadiSim

Flood scenarios for a neighbourhood, in the browser. WadiSim runs a flood over real terrain, streets and buildings in 3D, on your own graphics card, and tells you for each building and road how deep the water got and when it arrived. Add a barrier, run it again, and compare the two.

![The Geul spreads through the centre of Valkenburg, and buildings and roads turn blue as the water reaches them](docs/pictures/public/flood.webp)

*Valkenburg aan de Geul, the Netherlands, 1 km². An illustrative run of 50 m³/s: not a past flood and not a forecast. Blue is the highest water so far, darker is deeper. Yellow vehicles are moving; red ones cannot go on, because the water closed their way. The clip is made of frames drawn one by one by the tool, shown 450 times faster than the flood. Buildings [© 3DBAG by tudelft3d and 3DGI](https://docs.3dbag.nl/en/copyright/) (CC BY 4.0). Roads [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). Terrain: AHN4, Rijkswaterstaat (CC0).*

> **Not for emergency or operational decisions.** WadiSim is a research prototype. Its results have never been compared with a real flood. Do not use it to warn, evacuate, design protection, insure or plan.

**Status: parked.** It works and it is documented, and it is not actively maintained. Development stopped in December 2026.

## What a barrier changes

![The same flood side by side, without and with three barriers](docs/pictures/public/barriers.webp)

*The same place, run and credits as above, 450 times faster. Three barriers, 1.2 m high (thin red lines), close the gaps between buildings south of the river. After two simulated hours, 48 buildings the water had reached stay dry, and 6 that were not reached now are: the water goes somewhere else. (With the coarser cells of WebGL 2 it is 47 and 10.) A road is coloured whole by its deepest point, so a blue road can look dry in places.*

![The viewer with its panels, a building clicked](docs/pictures/public/page-building.jpg)

*The viewer after 45 simulated minutes, with the same place, run and credits. Clicking a building or a road shows its results in both cases. This building, in orange at the top left, is one the barriers harm: the water beside it goes from 8 cm to 1.57 m.*

![The viewer with a closed road clicked](docs/pictures/public/page-road.jpg)

*A road closed by the water, after 20 simulated minutes: when the water reached it, how deep it got, and the vehicles that drove on it before. The same place, run and credits.*

## Run it

You need [Node.js 24](https://nodejs.org) (24.18 or later in the 24 line; other versions are refused), [uv](https://docs.astral.sh/uv/) for the Python part, and a browser with WebGPU, such as a current Chrome or Edge. It falls back to WebGL 2 with coarser cells.

```bash
npm install
```

```bash
uv sync --project tools
```

```bash
uv run --project tools python tools/demo.py
```

```bash
npm run dev
```

Open <http://localhost:5180> and press **Run** under Flood. Tick **Show the scenario street-barriers** to see the barriers. The light follows today's sun, so in winter the place is dim: set the date to June for the light of the pictures.

`tools/demo.py` downloads about 12 MB of open data for Valkenburg from its publishers, builds the site from it and checks it. No dataset is stored in this repository. If the terrain or the buildings have changed at the source, the barriers are not written, and the script says so.

It has been run on one machine: a MacBook Air (Apple M4) with macOS. Nobody has tried Windows or Linux yet.

The second place, Paiporta in Spain, has its own scripts in `tools/sites/paiporta-pilot/`. When this was published its source for buildings, the Spanish Cadastre's server, was not answering, so that path was not run again. The Paiporta runs in this repository are not a reconstruction of the flood of October 2024 and were not compared with it; the place was chosen as a second test because its public data can be fetched by anyone and differs from the first place's.

## What works, and what was measured

| | Measured | Against what |
|---|---|---|
| The flood solver | Passes 2 of the 3 tests it was run on. **Fails the third at 3 of its 22 checks, by about 7 cm** | The UK Environment Agency's benchmark for 2D flood models, with ranges from published results of other solvers |
| The graphics card's result | Within 0.02 mm on those tests | The same scheme in double precision |
| Results per building and road | The same in all 13,344 features compared, in six cases | An independent calculation in Python |
| Speed | A million cells of 1 m at 60 times real time, at the display's 60 frames a second, with one flood running | One run on the MacBook Air above |

What was **not** done:

- No comparison with a real flood, of any kind.
- No measurement on a weaker computer or a phone.
- With the barrier scenario running beside the base flood, the display rate is not held on that machine.
- On large areas with coarse cells, neighbouring buildings often share the same reading.
- No sewers, no soaking into the ground, no pumps, no moving debris. Buildings are solid blocks.
- The traffic is made up. It shows which roads close, not how a town drives.

The numbers, how they were obtained and the known failures: [docs/VALIDATION.md](docs/VALIDATION.md).

## Your own area

**There is no importer yet.** You cannot hand WadiSim your terrain, buildings and roads and get a site. Each site here has its own Python program, and adding one means writing another. [docs/YOUR-OWN-AREA.md](docs/YOUR-OWN-AREA.md) says what a site needs, the size limits, and exactly what is missing.

## What is in here

| Folder | What it holds |
|---|---|
| `kernel/` | Coordinates, the feature store, and the contracts for drawing and simulating. Plain TypeScript, no browser needed |
| `modules/` | The flood solver, results per feature, traffic, sun, terrain, buildings, water |
| `apps/viewer/` | The viewer above, on WebGPU |
| `apps/viewer-giro3d/` | A second viewer, on the open source GIS engine [Giro3D](https://giro3d.org) and WebGL 2. It covers a larger area and looks plainer, and has no traffic. `npm run dev:giro3d`, then <http://localhost:5181> |
| `tools/` | The Python pipeline that turns source data into a site |
| `docs/` | The design ([ARCHITECTURE.md](docs/ARCHITECTURE.md)), the technical decisions (`adr/`), validation, licences |
| `experiments/` | The reports, code and raw results behind the numbers above |

`npm run check` runs the type check, the tests and the dependency rules.

The code and reports come from a working lab whose name for this was "Datum". [docs/READING-THE-RECORD.md](docs/READING-THE-RECORD.md) explains the references you will meet, such as `D-068` or "hard rule 14".

## Contributing

Bug reports are welcome as [issues](https://github.com/mohamed-a-ebrahim/wadisim/issues), with no promise of a reply. **Code contributions are not accepted:** pull requests will be closed. The licence lets you fork it and take it further. [CONTRIBUTING.md](CONTRIBUTING.md) says what helps in a report.

## Licence

[MIT](LICENSE), Mohamed Abdelrahman Ebrahim, 2026. It covers the code and the documents in this repository.

It does not cover the data, which you download from its publishers under their own terms: [data/LICENSES.md](data/LICENSES.md). The pictures show that data and carry its credits. The libraries keep their own licences: [docs/THIRD-PARTY.md](docs/THIRD-PARTY.md). Three that run in the page, `laz-perf`, `lerc` and `tr46`, ship without a licence file, so only the licence each declares is known.
