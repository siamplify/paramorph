# Paramorph

**Every option. One clear choice.**

<p align="center">
  <a href="assets/demo/demo.mp4"><img src="assets/demo/demo.gif" alt="Demo: OpenCode uses the Paramorph MCP server to shortlist five facade designs, and the Paramorph page filters and opens them live" width="100%"></a>
</p>
<p align="center"><sub>OpenCode + the Paramorph MCP server: <i>“minimise cooling, keep daylight above 55 %, shortlist 5 designs and show them to me.”</i><br>
<a href="assets/demo/demo.mp4">Watch in HD (MP4)</a> · <a href="https://siamplify.github.io/paramorph/">Try it live</a> · <a href="#mcp-server-use-paramorph-from-any-ai-client">Set up the MCP server</a></sub></p>

Paramorph is a free, open-source web app for exploring parametric design options. Load a CSV of design iterations, then narrow them down with sliders, compare them in charts and a gallery, open any design in 2D or 3D, and ask the AI agent of your choice which one wins.

It runs entirely in your browser. Your data never leaves your computer unless you send it to an AI agent you set up.

---

## Contents

1. [Features](#features)
2. [Quick start](#quick-start)
3. [Preparing your data](#preparing-your-data)
4. [Using the interface](#using-the-interface)
   - [Simulations](#simulations)
5. [AI evaluation](#ai-evaluation)
6. [Adding your own AI agents](#adding-your-own-ai-agents)
7. [MCP server (use Paramorph from any AI client)](#mcp-server-use-paramorph-from-any-ai-client)
8. [Agent Bridge for CLI agents (Claude Code, OpenCode, Codex, Gemini CLI)](#agent-bridge-for-cli-agents)
9. [settings.json](#settingsjson)
10. [URL parameters and sharing](#url-parameters-and-sharing)
11. [Keyboard shortcuts](#keyboard-shortcuts)
12. [Project structure](#project-structure)
13. [Contributing](#contributing)
14. [Credits and license](#credits-and-license)

---

## Features

| | |
|---|---|
| **Sliders** | Every input and result has a range slider with a live histogram. Drag the knobs to narrow the range, or tap a value under the slider to lock it. |
| **Parallel coordinates** | Brush any axis to filter, drag titles to reorder, click a title to colour by it. Canvas rendering stays fast with thousands of designs. |
| **Scatter plot** | Pick any two dimensions. An optional Pareto front uses your objectives. |
| **Gallery and table** | Sortable cards with images, or a sortable data table. Hover to highlight a design on every chart. |
| **Design detail** | Large image, an interactive 3D model (Spectacles / three.js JSON), every input and output on a range bar, and a 1–5 star rating. |
| **Keep / Exclude / Undo** | Narrow the study step by step, and step back. |
| **Wind simulation** | Large-eddy simulation (lattice Boltzmann) of the wind around any model, for one or all directions, on the processor or graphics card. Gives forces, surface pressure, speed-up and comfort. See [Simulations](#simulations). |
| **Solar radiation** | Radiation, sun hours and sky view on every surface, for any place and period, from a clear-sky model or an EPW weather file. |
| **Structural simulation** | Finite-element displacement, stress, vibration and buckling under self-weight, live, wind and seismic load. The wind load can come straight from the wind simulation. |
| **AI Evaluate** | A built-in offline analyst, or any LLM / coding agent you add: Claude, OpenAI-compatible APIs, Gemini, Ollama, OpenCode, Claude Code, Codex CLI, Gemini CLI or your own webhook. |
| **Calm, technical design** | Warm paper and ink with a single signal-orange accent, hairline rules and Geist / Geist Mono type. Live readouts and numbered sections give it an instrument feel. A filter sidebar sits beside two numbered sections, *01 Design space* and *02 Designs*. Light / dark follows your system by default. |
| **Responsive** | On phones the filters slide in as a drawer and the panels open full screen. |
| **Load from anywhere** | A single CSV, a whole folder (with images and models), a URL, a GitHub folder or Google Drive. |
| **Export** | Selection or all designs as CSV (including ratings and AI scores), settings.json, and the chart as PNG. |

---

## Quick start

### Use it online

**→ [siamplify.github.io/paramorph](https://siamplify.github.io/paramorph/)**

No install needed. To host your own copy, fork [github.com/siamplify/paramorph](https://github.com/siamplify/paramorph) and turn on GitHub Pages (Settings → Pages → deploy from branch). It will be served at `https://<you>.github.io/paramorph/`.

### Run it locally

Browsers block `fetch()` from `file://` pages, so serve the folder with any static server:

```bash
# Python 3
python -m http.server 8000

# or Node
npx serve .
```

Then open <http://localhost:8000>. Try one of the three samples on the start screen.

> **Tip:** opening `index.html` directly still works for **Open data → This computer**. Only the samples and URL loading need a server.

---

### Sample studies

Three ready-made studies ship in `samples/`, each with a preview image, a 3D model per design and a `settings.json` with goals and a target:

| Study | Designs | Inputs | Results |
|---|---:|---|---|
| **Wave Canopy** | 72 | span, rise, waves, columns | roof area, steel, deflection, shade, daylight, cost |
| **Twisting Tower** | 96 | floors, twist, taper, plate size | GFA, facade area, wind load, solar gain, views, embodied carbon, floor efficiency |
| **Louvred Facade** | 108 | fin depth, spacing, angle, orientation (+ a text column, *Facing*) | cooling, daylight autonomy, glare, view, cost |

The results come from simple formulas meant for testing, not from real simulations. To regenerate the studies or make your own, run `node tools/sample-generator/generate.js`, then `node tools/sample-generator/render.js` (this needs Playwright).

---

## Preparing your data

A study is a CSV file. Each **row is one design option** and each column is a parameter, a result or a link.

| Column header | Meaning | Example |
|---|---|---|
| `in:<name>` | Input parameter (a design decision) | `in:Height [m]` |
| `out:<name>` | Output / result to evaluate | `out:Cooling [kWh]` |
| `img…` | Image path or URL. Use several columns for several views. | `img`, `img_plan` |
| `threeD` | Optional three.js / Spectacles JSON model | `model_01.json` |
| `Rating` | Optional 0–5 rating. Added automatically if missing. | `3` |
| anything else | Shown as an extra dimension if it holds numbers or a few categories. Shown as the design's name if it is unique text. | `Description` |

```csv
Description,in:width,in:length,in:height,out:surfaceArea,out:volume,img,threeD
1_1_1,1,1,1,24,8,RedBox/1_1_1_Perspective.png,RedBox/1_1_1.json
2_1_1,2,1,1,40,16,RedBox/2_1_1_Perspective.png,RedBox/2_1_1.json
```

**Paths** can be full URLs or relative to the CSV's folder. When you load a whole folder from your computer, file names are matched automatically.

**Recommended folder layout** for sharing:

```
my-study/
├── data.csv
├── settings.json      (optional)
├── images/…           (or next to data.csv)
└── models/…
```

Grasshopper users can generate these files with the *Colibri* components of [TT Toolbox](https://www.food4rhino.com/app/tt-toolbox) or any script that writes a CSV.

---

## Using the interface

* **Filter with sliders.** Each slider has a histogram above it. Pale bars show every design and dark bars show the designs left after your *other* filters. Drag the knobs to set a range. On inputs with a few distinct values, tap a value to show only that value, and tap it again to release it.
* **Filter on the chart.** You can also drag vertically on an axis of the parallel-coordinates chart. The sliders and the chart stay in sync.
* **Layout.** The left sidebar holds the dataset, selection count, colour and sliders. *01 Design space* shows the parallel-coordinates chart and the trade-off scatter plot. *02 Designs* shows every design as a card or in a table. Press `1` / `2` to jump between them.
* **Colour.** Pick a dimension in the colour menu, or click a slider name or an axis title.
* **Reorder axes.** Drag an axis title left or right. Show or hide dimensions under **Axes** in the sidebar or in **Settings**.
* **Keep / Exclude.** *Keep* zooms the study into the current selection. *Exclude* removes it. *Undo* reverts either one.
* **Inspect.** Click a card, a line or a dot to open the detail panel. Use ← / → to step through the designs, rate them with stars, and switch to *3D* when a model exists.
* **Settings.** Set the study name, axis ranges, tick counts and target marks (for example a code requirement). Export them as `settings.json` and put that file next to `data.csv` so they load automatically.

Ratings, objectives, view mode, theme and agents are remembered in your browser (`localStorage`).

---

## Simulations

The home page has three buttons: **Wind simulation**, **Solar radiation analysis** and **Structural simulation**. You can also open a design and click **Simulate**. Everything runs in your browser, on your own processor. Nothing is uploaded.

**Models.** Pick a design from the open study or a sample, set the size of a plain box, or import a mesh (`.obj`, `.stl`, three.js `.json`). Set the units, the up axis and the direction of north. Model solids as closed meshes.

**Saved runs.** The last 40 runs are kept in this browser (IndexedDB) and reopen with their model, settings and full result. Export the list as CSV.

**Report.** *Export PDF report* puts the current view, settings, results, reliability notes and method on one A4 page. Choose *Save as PDF* in the print window.

### Wind

* **Settings:** wind direction (dial), one direction or all 8, 12 or 16, speed, terrain category, air temperature, altitude, mesh, domain size, averaging time, turbulent inflow, processor or graphics card.
* **Results:** drag, crosswind force, overturning moment, peak gust load, load by height, pressure in Pa or as Cp, wind speed, speed-up, gustiness and comfort bands on a plan or section, and moving streaks through the flow.
* **All directions:** gust force by direction, the worst speed-up at every point, and the flow of any direction by selecting its wedge. With an EPW weather file you also get **annual comfort**: a Lawson class counts where its limit is exceeded in under 5 % of all hours, and places over 15 m/s for more than 0.022 % of the year count as unsafe.
* **Speed** is the 10-minute mean at 10 m above open country, as in weather data. Changing speed, temperature or altitude updates the results at once, because the flow around sharp-edged buildings does not depend on speed. Changing direction, terrain or mesh needs a new run.
* **Run on:** *Automatic* uses the graphics card through WebGPU (current Chrome, Edge or Safari) and falls back to the processor. Both solve the same equations and give the same numbers.
* **Method:** D3Q19 lattice Boltzmann, regularised collision, Smagorinsky sub-grid model (Cs 0.14). Inflow follows the EN 1991-1-4 log-law profile and turbulence intensity, with synthetic turbulence from a von Karman spectrum. The ground uses a rough-wall log law and buildings use bounce-back. Loads come from momentum exchange, with Maskell's blockage correction. Below z_min the log law continues to the ground instead of staying constant as in the code.

### Solar

* **Settings:** city or coordinates, period, hours, cloud cover, haze, ground reflectance, or an EPW weather file.
* **Method:** NOAA sun position, Ineichen–Perez clear sky, Kasten–Czeplak clouds with the Erbs diffuse split, Hay–Davies sky on 145 Tregenza patches, ground reflection, and a ray test for every sun and sky direction.
* Without a weather file the sky is clear, so annual totals are higher than real ones. Load an EPW for design decisions.

### Structure

* **Settings:** material and thickness per part, load combination, live load, wind (Eurocode pressures or the wind simulation result), static seismic coefficient, mesh.
* **Method:** linear-elastic 8-node bricks with incompatible modes on a voxel mesh. Thin parts keep the membrane and bending stiffness of their real thickness. The solver is SSOR-preconditioned conjugate gradients.
* **Vibration and buckling:** the first three natural frequencies and mode shapes, the linear buckling factor for the chosen loads, and a vortex-shedding check for slender buildings. Vibration mass is self-weight plus 30 % of the live load.
* It does not check cracking, connections, reinforcement, yielding or imperfections.

### How accurate is it?

Run the checks yourself with `node tools/sim-tests/wind.test.cjs`, `solar.test.cjs` and `structure.test.cjs`. `python tools/sim-tests/gpu.test.py` compares the graphics card with the processor.

| Check | Result |
|---|---|
| Wind: 6 m cube, wind on a face | Cd 0.88–0.90 for blockage from 1.4 % to 4.8 % and 120 000 to 760 000 cells. Flow reattaches 1.8–1.9 heights behind the cube. The windward centreline averages Cp 0.8, as in EN 1991-1-4 zone D. Its peak is about 1.0, higher than the 0.73 of [one published CFD study of the Silsoe cube](https://arxiv.org/pdf/1703.08963), so local windward pressures are on the safe side. |
| Wind: graphics card against processor | Drag equal to 5 digits, mean velocity difference about 0.00001 of the roof wind speed, with and without inflow turbulence |
| Solar: against pvlib, Dhaka | Sun position within 0.02°, clear-sky irradiance within 1 W/m², annual totals on five orientations within 0.5 % |
| Structure: against beam theory | Deflection within 1.3 % for solid columns. A thin wall falls between the beam and plate solutions. Reactions balance the loads. |
| Structure: vibration and buckling | First frequency within 0.1 % and self-weight buckling within 0.3 % for a solid column; 1.7 % and 3.7 % for a one-cell-thick strip |

These are early-design tools. Use a wind tunnel, a validated CFD package or an engineer for final design, façade pressures and safety.

---

## AI evaluation

Open **AI Evaluate** (top right).

1. **Agent.** Choose who evaluates. *Built-in analyst* works offline with no key.
2. **Evaluate.** Choose the filtered selection, all designs, or the design that is open.
3. **Goals.** Mark results as **Lower** or **Higher** is better and give each one a weight.
4. **Brief.** Optionally describe the context: site, climate, budget, code targets.
5. Choose a quick prompt (*Which design is best?*, *What drives the results?*, *Critique the open design*, *What should I test next?*, *Check targets*) or write your own. Follow-up questions continue the same conversation.

The agent receives:

* your brief and objectives, and the target marks from settings;
* precomputed statistics for every dimension, input→output correlations, a weighted score and the Pareto front;
* the data as CSV. Large studies are sampled to *Max designs sent* (default 250). The sample always includes the Pareto front and the top-scored designs.

Answers are rendered as Markdown. **Design IDs such as `D-0042` are clickable.** When the agent returns its JSON shortlist, two buttons appear:

* **Show picks** filters the charts and gallery to the recommended designs.
* **Apply scores** adds an *AI score* badge to every card and sorts the gallery by it. The score is included in CSV exports.

> **Privacy:** the built-in analyst never sends data anywhere. Other agents receive the dataset you put in scope. They are called **directly from your browser**, without any server in between.

---

## Adding your own AI agents

Go to **AI Evaluate → Manage agents → + Add agent** and pick a preset, or fill in the fields yourself. You can add as many agents as you like and switch between them at any time. **Import / Export** shares agent setups as JSON. API keys are removed from exports.

| Type | Use it for | What to enter |
|---|---|---|
| **Anthropic · Claude API** | Claude models | API key from console.anthropic.com. Model, for example `claude-sonnet-5-5`. |
| **OpenAI-compatible** | OpenAI, OpenRouter, Groq, Together, Mistral, DeepSeek, LM Studio, vLLM, LiteLLM… | Base URL (for example `https://api.openai.com/v1`), API key, model name |
| **Google Gemini API** | Gemini models | API key from Google AI Studio, model |
| **Ollama** | Local open models | `http://localhost:11434/v1`, model (for example `llama3.1`). Start Ollama with `OLLAMA_ORIGINS="*"`. |
| **OpenCode server** | [OpenCode](https://opencode.ai) with any provider it supports | Run `opencode serve --cors <this page's origin>`. Base URL `http://127.0.0.1:4096`. Model `provider/model` (optional). |
| **CLI agent via Agent Bridge** | Claude Code, OpenCode CLI, Codex CLI, Gemini CLI, Ollama CLI, any command | See the next section |
| **Custom HTTP endpoint** | n8n, Zapier, Flowise or your own server | URL. The endpoint receives `{system, messages, prompt, agent}` and returns `{"text": "…"}`. |

Example of an importable agents file:

```json
{
  "agents": [
    { "name": "OpenRouter · Llama", "type": "openai", "baseUrl": "https://openrouter.ai/api/v1", "model": "meta-llama/llama-3.3-70b-instruct" },
    { "name": "Claude Code", "type": "bridge", "baseUrl": "http://127.0.0.1:8765", "agentName": "claude-code" },
    { "name": "My n8n flow", "type": "webhook", "baseUrl": "https://n8n.example.com/webhook/design-eval" }
  ]
}
```

---

## MCP server (use Paramorph from any AI client)

`mcp/server.mjs` is a [Model Context Protocol](https://modelcontextprotocol.io) server. It has no dependencies and needs Node 18+. Any MCP client — **OpenCode, Claude Code, Claude Desktop, Cursor, Zed, VS Code** — can use it to read, analyse and *drive* a Paramorph study while you chat.

**Read and analyse:** `get_study`, `query_designs`, `get_design`, `compare_designs`, `summarize_study`, `pareto_front`, `rank_designs`, `open_study` (open a folder, CSV or URL)
**Control the open page:** `set_filters`, `clear_filters`, `highlight_designs`, `open_design`, `apply_scores`, `set_goals`, `color_by`
**Prompts:** `evaluate_study`, `explain_drivers` **Resource:** `paramorph://study/current.csv`

### 1. Add the server to your AI client

You only need **Node 18+**. Nothing else to install or download: your AI client starts the server straight from GitHub.

**OpenCode:** add this to `opencode.json` (in your project folder, or the global `~/.config/opencode/opencode.json`):
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "paramorph": { "type": "local", "command": ["npx", "-y", "github:siamplify/paramorph"], "enabled": true, "timeout": 60000 }
  }
}
```

**Claude Code:**
```bash
claude mcp add paramorph -- npx -y github:siamplify/paramorph
```

**Claude Desktop / Cursor / VS Code / Zed:** add this to the client's MCP config (`claude_desktop_config.json`, `.cursor/mcp.json`, …):
```json
{ "mcpServers": { "paramorph": { "command": "npx", "args": ["-y", "github:siamplify/paramorph"] } } }
```

> **Working from a local clone?** Use `node /path/to/paramorph/mcp/server.mjs` as the command instead. The `opencode.json` in this repo already does this, so starting `opencode` inside the project folder picks it up.

### 2. Link the page (optional, but this is the fun part)

When your AI client starts the server, it also opens a local live link on `http://127.0.0.1:8766`. Open Paramorph, either **[siamplify.github.io/paramorph](https://siamplify.github.io/paramorph/)** or a local copy, and click **MCP** in the top bar. The square turns orange when the page is linked. Now:

* the AI sees exactly what you see: the study, your filters, goals, ratings and the open design;
* filters, shortlists, scores and opened designs from the AI show up live in the page;
* `open_study` with a folder on your computer opens it in the page too, with images and 3D models.

Without the page, the analysis tools work on studies opened with `open_study`.

### 3. Ask

> *"Use Paramorph. Evaluate the open study for an office in Dhaka. Minimise cooling, keep daylight above 55 %, shortlist 5 designs and show them to me."*

Or run the built-in prompt **evaluate_study** (in OpenCode: type `/` and pick it, if your client lists MCP prompts).

| Setting | Default |
|---|---|
| `--port` / `PARAMORPH_MCP_PORT` | `8766` (live link port) |
| `PARAMORPH_ORIGINS` | `http://localhost:*,http://127.0.0.1:*,https://*.github.io,null` |

The live link only listens on 127.0.0.1 and only accepts the origins above, so it already works with the GitHub Pages site. If you host Paramorph on your own domain, add that domain to `PARAMORPH_ORIGINS`. It serves files only from study folders that the AI opened with `open_study`. Everything stays on your computer: the study lives in your browser, the server runs locally, and only the AI provider you chose sees the data.

**Browser note:** Chrome, Edge and Firefox allow the github.io page to reach the local server. Safari can block this; if so, serve Paramorph from `localhost` instead.

---

## Agent Bridge for CLI agents

Coding agents such as **Claude Code**, **OpenCode**, **Codex CLI** and **Gemini CLI** run in your terminal, and a web page cannot start programs on its own. `agent-bridge/` is a tiny local server (one file, no dependencies, Node 18+) that safely connects Paramorph to them:

```bash
node agent-bridge/server.mjs
# Paramorph Agent Bridge · http://127.0.0.1:8765
# agents: claude-code, opencode, codex, gemini-cli, ollama, echo
```

In Paramorph, add an agent of type **CLI agent via Agent Bridge** (presets: *Claude Code*, *Codex CLI*, *Gemini CLI*, *OpenCode CLI*). Set **Agent name** to a key from `agent-bridge/agents.json`, then click **Test**.

### Configure agents

`agent-bridge/agents.json` lists the commands the bridge may run:

```json
{
  "port": 8765,
  "allowOrigins": ["http://localhost:*", "http://127.0.0.1:*", "https://*.github.io", "null"],
  "agents": {
    "claude-code": { "label": "Claude Code", "command": "claude", "args": ["-p", "--output-format", "text"], "input": "stdin" },
    "opencode":    { "label": "OpenCode", "command": "opencode", "args": ["run", "-f", "{file}", "Evaluate the design data in the attached file…"], "input": "file" },
    "codex":       { "label": "OpenAI Codex CLI", "command": "codex", "args": ["exec", "--skip-git-repo-check", "-"], "input": "stdin" },
    "gemini-cli":  { "label": "Gemini CLI", "command": "gemini", "args": ["-p", "Evaluate the design data provided on stdin…"], "input": "stdin" }
  }
}
```

| Key | Meaning |
|---|---|
| `command`, `args` | The program to run and its arguments. `{file}` is replaced by the path of a temporary file that holds the prompt. |
| `input` | `stdin` pipes the prompt to the program. `file` writes it to `{file}`. `arg` replaces `{prompt}`; it is not available on Windows. |
| `jsonField` | Optional. Extracts text from JSON output, for example `"result"` with `--output-format json`. |
| `env`, `cwd` | Optional environment variables and working folder. By default every run gets a fresh, empty temporary folder. |

Add any other CLI the same way, for example `aider`, `llm` or your own script.

### Security

* The bridge listens on **127.0.0.1 only**.
* The browser can only choose an agent by name. **Commands come only from your config file.**
* Only origins in `allowOrigins` are accepted. If you host Paramorph on your own domain, add it there.
* Set `DE_BRIDGE_TOKEN=some-secret` to require a token, and enter the same value as the agent's *API key / token*.
* Options: `--port 9000`, `--config path/to/agents.json`.

---

## settings.json

Put this file next to `data.csv`. You can also create it in **Settings** and then use **Export → Settings**.

```json
{
  "studyInfo": { "name": "Building Performance Study", "date": "2026-11" },
  "dimScales": { "Cooling [kWh]": [0, 3500] },
  "dimTicks":  { "Cooling [kWh]": 8 },
  "dimMark":   { "SDA [Area%]": { "value": "55", "prefix": "LEED" } },
  "hidden":    ["EffDepth[m]"],
  "order":     ["Depth [ft]", "Height [ft]", "Cooling[kWh]"],
  "objectives": { "Cooling[kWh]": { "dir": "min", "w": 2 } }
}
```

Keys are dimension names without the `in:` / `out:` prefix.

---

## URL parameters and sharing

| Parameter | Effect |
|---|---|
| `?data=<url>` | Loads a CSV or folder URL on open. **Share** builds this link for you. |
| `?sample=1…3` | Opens a built-in sample. |
| `?lab=wind` / `solar` / `structure` | Opens a simulation. Add it to `?sample=` or `?data=` to simulate that study. |
| `?min=true` | Minimal interface without the sidebar, for embedding in an `<iframe>`. |
| `?theme=dark` / `light` | Forces a theme. |
| `?ID=<base64>` | Older base64-encoded share links still open. |

To share a study, publish its folder somewhere that allows cross-origin requests, such as GitHub Pages, a public S3 bucket or your own server. Then open it with **Open data → Web link** and use **Share**. Links in the form `github.com/user/repo/tree/branch/folder` are converted to raw URLs automatically.

---

## Keyboard shortcuts

| Key | Action |
|---|---|
| `←` / `→` | Previous / next design (when the detail panel is open) |
| `Esc` | Close the open sheet or panel |
| `1` / `2` | Jump to Design space / Designs |
| `O` | Open data |
| `R` | Reset all filters |
| `U` | Undo Keep / Exclude |
| `T` | Toggle dark mode |
| `Enter` | Send a message to the AI (`Shift + Enter` for a new line) |
| `← → Home End` | Move a focused slider knob |

---

## Project structure

```
index.html                 App shell
assets/
  css/app.css              Design system: tokens, type, light/dark, responsive layout
  js/core.js               State, CSV parsing, loaders, filtering, settings, export
  js/slider.js             Range slider with live histogram
  js/charts.js             Parallel coordinates (canvas + SVG) and scatter plot
  js/viewer3d.js           Lazy-loaded 3D viewer (three.js r70 for Spectacles JSON)
  js/live.js               MCP live link (page side)
  js/sim/geometry.js       Mesh import, voxeliser, mesh refinement
  js/sim/wind.js           Wind: lattice Boltzmann large-eddy solver
  js/sim/wind-gpu.js       The same solver on the graphics card (WebGPU)
  js/sim/solar.js          Sun, sky and ray tracing
  js/sim/structure.js      Finite-element solver
  js/sim/store.js          Saved runs (IndexedDB)
  js/sim/lab.js            Simulation workspace: controls, 3D view, results, report
  js/agents.js             Analysis, prompt building, agent registry and providers, Markdown
  js/app.js                UI wiring
  vendor/                  d3 v7, three.js r70 + OrbitControls
  img/                     Favicon and sample thumbnails
mcp/
  server.mjs               MCP server (stdio) + live link to the page
agent-bridge/
  server.mjs               Local bridge for CLI agents (no dependencies)
  agents.json              Which commands the bridge may run
samples/                   Three sample studies (wave-canopy, twisting-tower, louvred-facade)
tools/sim-tests/           Accuracy checks for the three solvers (Node)
tools/sample-generator/    Scripts that generate the sample data, 3D models and preview images
```

There is no build step. Edit the files and reload the page.

---

## Contributing

Issues and pull requests are welcome. Ideas include more chart types, streaming agent responses, support for newer glTF models, and translations.

1. Fork the repository and create a branch.
2. Serve the folder locally (`python -m http.server`) and make your change.
3. Check light and dark mode and a phone-width window.
4. Open a pull request that describes what changed and why.

---

## Credits and license

**© 2026 Siam Rahman.**

Built with [D3.js](https://d3js.org) and [three.js](https://threejs.org), and inspired by [Parallel Coordinates](https://syntagmatic.github.io/parallel-coordinates/) by Kai Chang.

Released under the **MIT License**. See [`license.txt`](license.txt). You are free to use, modify and distribute it, including commercially.
