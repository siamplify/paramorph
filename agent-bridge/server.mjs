#!/usr/bin/env node
/* ==========================================================================
   Paramorph — Agent Bridge
   A tiny, dependency-free local server that lets the Paramorph web app
   use command-line AI agents installed on your computer (Claude Code,
   OpenCode, Codex CLI, Gemini CLI, Ollama, aider… anything with a CLI).

     node agent-bridge/server.mjs                 # uses agent-bridge/agents.json
     node agent-bridge/server.mjs --port 9000 --config ./my-agents.json

   Endpoints
     GET  /health            → { ok: true }
     GET  /agents            → { agents: { id: { label } } }
     POST /run  { agent, prompt, system? } → { text, agent, ms }

   Security: binds to 127.0.0.1 only. Set DE_BRIDGE_TOKEN to require the
   header "x-bridge-token". Only origins listed in "allowOrigins" may call it.
   Commands and arguments come only from the config file — the browser can
   pick an agent by name but can never choose what is executed.

   © 2026 Siam Rahman · MIT License
   ========================================================================== */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };

const configPath = resolve(arg('config', join(here, 'agents.json')));
let config;
try { config = JSON.parse(readFileSync(configPath, 'utf8')); }
catch (e) { console.error(`Could not read ${configPath}: ${e.message}`); process.exit(1); }

const PORT = +(arg('port', process.env.DE_BRIDGE_PORT || config.port || 8765));
const HOST = '127.0.0.1';
const TOKEN = process.env.DE_BRIDGE_TOKEN || config.token || '';
const TIMEOUT = (+config.timeoutSeconds || 300) * 1000;
const MAX_BODY = 4 * 1024 * 1024;
const ORIGINS = config.allowOrigins || ['http://localhost:*', 'http://127.0.0.1:*', 'https://*.github.io', 'null'];
const IS_WIN = process.platform === 'win32';

function originAllowed(origin) {
  if (!origin) return true; // non-browser clients (curl)
  return ORIGINS.some((p) => {
    if (p === '*') return true;
    const re = new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$');
    return re.test(origin);
  });
}

function send(res, status, body, origin) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-bridge-token',
    'access-control-allow-private-network': 'true',
    vary: 'origin'
  };
  if (origin && originAllowed(origin)) headers['access-control-allow-origin'] = origin;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((ok, fail) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { fail(new Error('Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}

// Windows needs a shell to run .cmd shims (npm-installed CLIs). Arguments come
// from the config file only; we still quote them for cmd.exe.
const winQuote = (a) => (/^[\w./:\\=-]+$/.test(a) ? a : '"' + String(a).replace(/"/g, '""') + '"');

function runAgent(def, prompt) {
  return new Promise((ok, fail) => {
    const input = def.input || 'stdin';
    // Each run gets its own empty working folder so agents never touch your files.
    const tmp = mkdtempSync(join(tmpdir(), 'de-agent-'));
    let file = null;
    if (input === 'file' || (def.args || []).some((a) => a.includes('{file}'))) {
      file = join(tmp, 'design-explorer-request.md');
      writeFileSync(file, prompt, 'utf8');
    }
    if (input === 'arg' && IS_WIN) return fail(new Error('input "arg" is not supported on Windows; use "stdin" or "file".'));
    const args = (def.args || []).map((a) => a.replace('{file}', file || '').replace('{prompt}', input === 'arg' ? prompt : ''));
    const cwd = def.cwd ? resolve(here, def.cwd) : tmp;
    const env = { ...process.env, ...(def.env || {}) };
    const child = IS_WIN
      ? spawn([def.command, ...args].map(winQuote).join(' '), { cwd, env, shell: true, windowsHide: true })
      : spawn(def.command, args, { cwd, env });

    let out = '', err = '';
    const timer = setTimeout(() => { child.kill('SIGTERM'); fail(new Error(`Agent timed out after ${TIMEOUT / 1000}s`)); }, TIMEOUT);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); try { rmSync(tmp, { recursive: true, force: true }); } catch (x) {} fail(new Error(`Could not start "${def.command}": ${e.message}. Is it installed and on your PATH?`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      try { rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
      if (code !== 0 && !out.trim()) return fail(new Error(`"${def.command}" exited with code ${code}: ${err.trim().slice(-800)}`));
      ok(postProcess(def, out));
    });
    if (input === 'stdin') child.stdin.end(prompt, 'utf8');
    else child.stdin.end();
  });
}

function postProcess(def, out) {
  let text = out;
  // Optional: pull text from JSON output (e.g. `claude -p --output-format json` → .result)
  if (def.jsonField) {
    try { const j = JSON.parse(out); text = def.jsonField.split('.').reduce((o, k) => (o == null ? o : o[k]), j) ?? out; } catch (e) {}
  }
  // Strip ANSI colour codes
  return String(text).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && !originAllowed(origin)) return send(res, 403, { error: `Origin ${origin} is not allowed. Add it to "allowOrigins" in ${configPath}.` });
  if (req.method === 'OPTIONS') return send(res, 204, {}, origin);
  if (TOKEN && req.headers['x-bridge-token'] !== TOKEN && req.url !== '/health') return send(res, 401, { error: 'Missing or wrong x-bridge-token.' }, origin);

  try {
    if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true }, origin);
    if (req.method === 'GET' && req.url === '/agents') {
      const agents = Object.fromEntries(Object.entries(config.agents || {}).map(([k, v]) => [k, { label: v.label || k }]));
      return send(res, 200, { agents }, origin);
    }
    if (req.method === 'POST' && req.url === '/run') {
      const body = JSON.parse(await readBody(req) || '{}');
      const def = (config.agents || {})[body.agent];
      if (!def) return send(res, 404, { error: `Unknown agent "${body.agent}". Available: ${Object.keys(config.agents || {}).join(', ')}` }, origin);
      if (!body.prompt) return send(res, 400, { error: 'Missing "prompt".' }, origin);
      const t0 = Date.now();
      console.log(`→ ${body.agent}: ${body.prompt.length.toLocaleString()} chars`);
      const text = await runAgent(def, body.prompt);
      console.log(`← ${body.agent}: ${text.length.toLocaleString()} chars in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      return send(res, 200, { text, agent: body.agent, ms: Date.now() - t0 }, origin);
    }
    send(res, 404, { error: 'Not found' }, origin);
  } catch (e) {
    console.error('✗', e.message);
    send(res, 500, { error: e.message }, origin);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\nParamorph Agent Bridge  ·  http://${HOST}:${PORT}`);
  console.log(`config: ${configPath}`);
  console.log(`agents: ${Object.keys(config.agents || {}).join(', ') || '(none)'}`);
  console.log(`origins: ${ORIGINS.join(', ')}${TOKEN ? '\ntoken: required (x-bridge-token)' : ''}\n`);
});
