#!/usr/bin/env node
/**
 * VeloStube — one-command Cloudflare setup and deploy (README → "Deploy").
 *
 * Idempotent: every run only creates what is missing, then deploys the Worker and the Pages app.
 *
 *   pnpm cf:setup                                   # everything (prompts for Strava credentials once)
 *   pnpm cf:setup --origin https://ride.example.ch  # custom domain instead of <project>.pages.dev
 *   pnpm cf:setup --strava-webhook                  # force (re)creating the Strava webhook subscription
 *   pnpm cf:setup --rotate-session                  # new SESSION_SECRET (logs everybody out)
 *   pnpm cf:setup --dry-run                         # show what would change, change nothing
 *
 * Needs: `pnpm wrangler login` once. Strava credentials are optional (guest mode works without them);
 * pass them as env vars STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET or type them when asked.
 *
 * TOKEN_ENC_KEY is never rotated by this script: changing it makes the stored Strava tokens unreadable.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_DIR = join(ROOT, 'worker');
const APP_DIR = join(ROOT, 'app');
const WORKER_CONFIG = join(WORKER_DIR, 'wrangler.jsonc');
const WRANGLER = join(
  WORKER_DIR,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler',
);

const D1_NAME = 'velostube';
const R2_BUCKET = 'velostube-files';
const PAGES_PROJECT = 'velostube';
const WORKER_NAME = 'velostube-api';
const PLACEHOLDER_DB_ID = '00000000-0000-0000-0000-000000000000';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const DRY = flag('dry-run');

const bold = (s) => `\x1b[1m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const step = (s) => console.log(`\n${bold('▸ ' + s)}`);
const ok = (s) => console.log(`  ${green('✓')} ${s}`);
/** Success line after a mutating command (suppressed in a dry run, where nothing happened). */
const done = (s) => DRY || ok(s);
const warn = (s) => console.log(`  ${yellow('!')} ${s}`);

function fail(msg) {
  console.error(`\n${red('✗')} ${msg}`);
  process.exit(1);
}

/** Run wrangler (or another command). `capture` returns stdout instead of streaming it. */
function run(cmd, cmdArgs, { cwd = WORKER_DIR, capture = false, input, mutating = false, env = {} } = {}) {
  const shown = `${cmd === WRANGLER ? 'wrangler' : cmd} ${cmdArgs.join(' ')}`;
  if (mutating && DRY) {
    console.log(`  ${yellow('[dry-run]')} ${shown}`);
    return { status: 0, stdout: '', stderr: '' };
  }
  const r = spawnSync(cmd, cmdArgs, {
    cwd,
    encoding: 'utf8',
    input,
    stdio: capture || input !== undefined ? ['pipe', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, ...env },
  });
  if (r.error) fail(`${shown}: ${r.error.message}`);
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

const wrangler = (a, o) => run(WRANGLER, a, o);

function mustSucceed(r, what) {
  if (r.status !== 0) fail(`${what} failed:\n${r.stderr || r.stdout}`);
  return r;
}

/** wrangler sometimes prints a banner or warnings around its JSON. */
function parseJsonLoose(text) {
  const start = text.search(/[[{]/);
  if (start < 0) throw new Error(`no JSON in output:\n${text}`);
  const open = text[start];
  const end = text.lastIndexOf(open === '[' ? ']' : '}');
  return JSON.parse(text.slice(start, end + 1));
}

function readConfig() {
  return readFileSync(WORKER_CONFIG, 'utf8');
}

function writeConfigField(field, value) {
  const src = readConfig();
  const re = new RegExp(`("${field}"\\s*:\\s*)"[^"]*"`);
  if (!re.test(src)) fail(`"${field}" not found in worker/wrangler.jsonc`);
  const next = src.replace(re, `$1"${value}"`);
  if (next === src) return false;
  if (!DRY) writeFileSync(WORKER_CONFIG, next);
  return true;
}

async function ask(question) {
  if (!process.stdin.isTTY) return '';
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`  ${question} `);
  rl.close();
  return answer.trim();
}

// ---------------------------------------------------------------------------------------------------------

function checkLogin() {
  step('Cloudflare login');
  if (!existsSync(WRANGLER)) fail('wrangler not installed — run `pnpm install` first.');
  const r = wrangler(['whoami'], { capture: true });
  const out = r.stdout + r.stderr;
  if (r.status !== 0 || /not authenticated|not logged in/i.test(out)) {
    fail('Not logged in. Run `pnpm wrangler login` (opens the browser), then run this script again.');
  }
  const email = out.match(/associated with the email\s+(\S+)/i)?.[1];
  ok(`logged in${email ? ` as ${email.replace(/\.$/, '')}` : ''}`);
}

function ensureD1() {
  step(`D1 database "${D1_NAME}"`);
  const list = () =>
    parseJsonLoose(mustSucceed(wrangler(['d1', 'list', '--json'], { capture: true }), 'd1 list').stdout);
  let db = list().find((d) => d.name === D1_NAME);
  if (!db) {
    mustSucceed(wrangler(['d1', 'create', D1_NAME], { mutating: true }), 'd1 create');
    if (DRY) return;
    db = list().find((d) => d.name === D1_NAME);
    if (!db) fail('D1 database was created but does not show up in `wrangler d1 list`.');
    ok(`created (${db.uuid})`);
  } else ok(`exists (${db.uuid})`);
  if (writeConfigField('database_id', db.uuid)) ok('database_id written to worker/wrangler.jsonc');
}

function ensureR2() {
  step(`R2 bucket "${R2_BUCKET}"`);
  const info = wrangler(['r2', 'bucket', 'info', R2_BUCKET], { capture: true });
  if (info.status === 0) return ok('exists');
  mustSucceed(wrangler(['r2', 'bucket', 'create', R2_BUCKET], { mutating: true }), 'r2 bucket create');
  done('created');
}

function pagesProject() {
  const r = mustSucceed(
    wrangler(['pages', 'project', 'list', '--json'], { capture: true }),
    'pages project list',
  );
  return parseJsonLoose(r.stdout).find((p) => p['Project Name'] === PAGES_PROJECT);
}

function ensurePages() {
  step(`Pages project "${PAGES_PROJECT}"`);
  let p = pagesProject();
  if (!p) {
    mustSucceed(
      wrangler(['pages', 'project', 'create', PAGES_PROJECT, '--production-branch', 'main'], {
        cwd: APP_DIR,
        mutating: true,
      }),
      'pages project create',
    );
    if (DRY) return `https://${PAGES_PROJECT}.pages.dev`;
    p = pagesProject();
    ok('created');
  } else ok('exists');
  const domains = String(p?.['Project Domains'] ?? '')
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);
  const pagesDev = domains.find((d) => d.endsWith('.pages.dev')) ?? `${PAGES_PROJECT}.pages.dev`;
  const origin = (option('origin') ?? `https://${pagesDev}`).replace(/\/$/, '');
  if (!/^https:\/\//.test(origin)) fail('--origin must start with https:// (Web Bluetooth needs HTTPS).');
  ok(`app origin: ${origin}`);
  if (writeConfigField('APP_ORIGIN', origin)) ok('APP_ORIGIN written to worker/wrangler.jsonc');
  return origin;
}

function migrate() {
  step('D1 migrations (remote)');
  mustSucceed(
    wrangler(['d1', 'migrations', 'apply', D1_NAME, '--remote'], { mutating: true, env: { CI: '1' } }),
    'd1 migrations apply',
  );
  done('schema up to date');
}

function deployWorker() {
  step(`Deploy Worker "${WORKER_NAME}"`);
  if (readConfig().includes(PLACEHOLDER_DB_ID) && !DRY) fail('database_id is still the placeholder.');
  mustSucceed(wrangler(['deploy'], { mutating: true }), 'wrangler deploy');
  done('deployed');
}

function existingSecrets() {
  const r = wrangler(['secret', 'list', '--format', 'json'], { capture: true });
  if (r.status !== 0) return new Set();
  try {
    return new Set(parseJsonLoose(r.stdout).map((s) => s.name));
  } catch {
    return new Set();
  }
}

function putSecrets(values) {
  const names = Object.keys(values);
  if (names.length === 0) return;
  if (DRY) {
    console.log(`  ${yellow('[dry-run]')} wrangler secret bulk  (${names.join(', ')})`);
    return;
  }
  mustSucceed(wrangler(['secret', 'bulk'], { input: JSON.stringify(values) }), 'wrangler secret bulk');
  ok(`set ${names.join(', ')}`);
}

async function ensureSecrets() {
  step('Worker secrets');
  const have = existingSecrets();
  const values = {};
  if (!have.has('SESSION_SECRET') || flag('rotate-session'))
    values.SESSION_SECRET = randomBytes(32).toString('base64');
  if (!have.has('TOKEN_ENC_KEY')) values.TOKEN_ENC_KEY = randomBytes(32).toString('base64');
  if (!have.has('STRAVA_VERIFY_TOKEN')) values.STRAVA_VERIFY_TOKEN = randomBytes(16).toString('hex');

  const strava = { id: process.env.STRAVA_CLIENT_ID ?? '', secret: process.env.STRAVA_CLIENT_SECRET ?? '' };
  const needStrava = !have.has('STRAVA_CLIENT_ID') || !have.has('STRAVA_CLIENT_SECRET');
  if (needStrava && (!strava.id || !strava.secret)) {
    console.log(
      '  Strava API app (strava.com/settings/api). Leave empty to skip — guest mode works without it.',
    );
    strava.id ||= await ask('Strava Client ID:');
    if (strava.id) strava.secret ||= await ask('Strava Client Secret:');
  }
  if (strava.id && strava.secret) {
    values.STRAVA_CLIENT_ID = strava.id;
    values.STRAVA_CLIENT_SECRET = strava.secret;
  } else if (needStrava) warn('Strava not configured (login, upload and group rides stay disabled).');

  for (const n of [
    'SESSION_SECRET',
    'TOKEN_ENC_KEY',
    'STRAVA_VERIFY_TOKEN',
    'STRAVA_CLIENT_ID',
    'STRAVA_CLIENT_SECRET',
  ])
    if (have.has(n) && !(n in values)) ok(`${n} already set`);
  putSecrets(values);
  // The webhook is created right after Strava is first configured; later runs skip it unless forced.
  return { strava, stravaNew: !!values.STRAVA_CLIENT_ID };
}

function deployApp() {
  step(`Build + deploy Pages app "${PAGES_PROJECT}"`);
  // `pnpm run deploy`, not `pnpm deploy` (that is pnpm's own built-in command).
  mustSucceed(
    run('pnpm', ['--filter', '@velostube/app', 'run', 'deploy'], { cwd: ROOT, mutating: true }),
    'app deploy',
  );
  done('deployed');
}

async function ensureStravaWebhook(origin, strava) {
  step('Strava deauthorization webhook');
  const id = strava.id || process.env.STRAVA_CLIENT_ID || (await ask('Strava Client ID (empty = skip):'));
  const secret = id
    ? strava.secret || process.env.STRAVA_CLIENT_SECRET || (await ask('Strava Client Secret:'))
    : '';
  if (!id || !secret)
    return warn('skipped (no Strava credentials given). Re-run with --strava-webhook later.');
  const api = 'https://www.strava.com/api/v3/push_subscriptions';
  const callback = `${origin}/api/strava/webhook`;
  const auth = new URLSearchParams({ client_id: id, client_secret: secret });
  const res = await fetch(`${api}?${auth}`);
  if (!res.ok) return warn(`could not list subscriptions (${res.status}): ${await res.text()}`);
  const subs = await res.json();
  const current = subs.find((s) => s.callback_url === callback);
  if (current && !flag('strava-webhook')) return ok(`subscription ${current.id} → ${callback}`);
  if (DRY) return console.log(`  ${yellow('[dry-run]')} create push subscription → ${callback}`);
  for (const s of subs) {
    // Strava allows one subscription per app: replace a stale one (old domain).
    await fetch(`${api}/${s.id}?${auth}`, { method: 'DELETE' });
    ok(`removed old subscription ${s.id} (${s.callback_url})`);
  }
  // Fresh verify token: the Worker must know it before Strava calls the callback.
  const verify = randomBytes(16).toString('hex');
  putSecrets({ STRAVA_VERIFY_TOKEN: verify });
  await new Promise((r) => setTimeout(r, 5000));
  const body = new URLSearchParams({
    client_id: id,
    client_secret: secret,
    callback_url: callback,
    verify_token: verify,
  });
  const created = await fetch(api, { method: 'POST', body });
  const text = await created.text();
  if (!created.ok) return warn(`Strava refused the subscription (${created.status}): ${text}`);
  ok(`subscription created → ${callback}`);
}

// ---------------------------------------------------------------------------------------------------------

async function main() {
  console.log(bold(`VeloStube → Cloudflare${DRY ? ' (dry run)' : ''}`));
  checkLogin();
  ensureD1();
  ensureR2();
  const origin = ensurePages();
  migrate();
  deployWorker();
  const { strava, stravaNew } = await ensureSecrets();
  deployApp();
  if (stravaNew || flag('strava-webhook')) await ensureStravaWebhook(origin, strava);

  const host = new URL(origin).host;
  if (DRY)
    return console.log(`\n${bold('Dry run finished')} — nothing was changed. Target origin: ${origin}`);
  console.log(`\n${green(bold('Done.'))} VeloStube runs at ${bold(origin)}\n`);
  console.log('Next steps (once):');
  console.log(`  • Strava app settings → "Authorization Callback Domain" = ${bold(host)}`);
  console.log('  • Strava API dashboard → raise athlete capacity to 10 for your friends (SPEC §11.3).');
  if (option('origin'))
    console.log(
      `  • Pages dashboard → ${PAGES_PROJECT} → Custom domains → add ${host} (DNS must be on Cloudflare).`,
    );
  console.log(
    '  • Re-deploy after code changes: `pnpm run deploy` (this script is only needed again for new resources).',
  );
}

main().catch((err) => fail(err instanceof Error ? (err.stack ?? err.message) : String(err)));
