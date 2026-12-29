/**
 * The script inside the Claude Desktop extension: reads MCP messages from
 * Claude Desktop, passes each to the CRM's `/api/mcp`, and writes the answer
 * back. Plain Node with no packages, so there's nothing else to install.
 * Kept as text because it runs on the user's computer, not in this app.
 */
export const DESKTOP_PROXY = String.raw`'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const url = process.env.CRM_URL;
const code = process.env.CRM_SETUP_CODE;
const file = path.join(process.env.CRM_CONFIG_DIR || path.join(os.homedir(), '.personal-crm'), 'claude-desktop.json');
const AGAIN = 'Open Settings → Claude in your CRM (' + url + ') and download the Claude Desktop extension again.';

function load() {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch {
    return {};
  }
}

function save(entry) {
  const all = load();
  all[url] = entry;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Write beside it and rename, so the key is never readable by others or half-written.
  const tmp = file + '.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

let claiming = null;

/** The saved key, or a new one for this download's setup code. */
async function getKey() {
  const saved = load()[url];
  if (saved && saved.code === code.slice(0, 8)) return saved.key;
  const res = await fetch(url + '/api/connect/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (res.ok) {
    const { key } = await res.json();
    save({ key, code: code.slice(0, 8) });
    return key;
  }
  if (saved) return saved.key;
  throw new Error('The setup code in this extension ran out. ' + AGAIN);
}

async function send(msg) {
  claiming = claiming || getKey();
  let key;
  try {
    key = await claiming;
  } catch (err) {
    claiming = null;
    throw err;
  }
  const res = await fetch(url + '/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: 'Bearer ' + key,
    },
    body: JSON.stringify(msg),
  });
  if (res.status === 401) throw new Error('This connection was turned off. ' + AGAIN);
  if (res.status === 202) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The CRM answered with an error (' + res.status + ').');
  }
}

const lines = readline.createInterface({ input: process.stdin });
let open = 0;
let ended = false;
const maybeExit = () => ended && !open && process.exit(0);

lines.on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  open++;
  let out;
  try {
    out = await send(msg);
  } catch (err) {
    const offline = err instanceof TypeError;
    const message = offline
      ? 'Can’t reach your CRM at ' + url + '. Is it running, and is this computer on the same network or tailnet?'
      : err.message;
    process.stderr.write(message + '\n');
    if (msg.id !== undefined) out = { jsonrpc: '2.0', id: msg.id, error: { code: -32000, message } };
  }
  if (out) process.stdout.write(JSON.stringify(out) + '\n');
  open--;
  maybeExit();
});
lines.on('close', () => {
  ended = true;
  maybeExit();
});
`;
