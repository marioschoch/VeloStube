#!/usr/bin/env node
/**
 * Rebuilds the 3D world's assets (models, textures, skies) with headless Blender.
 *
 *   node scripts/build-world-assets.mjs              # everything
 *   node scripts/build-world-assets.mjs flora sky    # only these scripts from tools/world-assets/
 *
 * Needs Python 3.13 (the version of the `bpy` wheel). The first run creates a virtual environment with Blender
 * (`bpy`, ≈ 400 MB) in node_modules/.cache/world-assets; VELOSTUBE_BPY_PYTHON=/path/to/python uses an existing one.
 * Output: app/src/world/assets/ (committed, so nobody needs Blender to run or build the app).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BPY_VERSION = '5.3.1';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'tools', 'world-assets');
const venv = join(root, 'node_modules', '.cache', 'world-assets', 'venv');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: root });
  if (r.status !== 0) {
    console.error(`✗ ${cmd} ${args.join(' ')} (${r.error?.message ?? `exit ${r.status}`})`);
    process.exit(1);
  }
}

let python = process.env.VELOSTUBE_BPY_PYTHON;
if (!python) {
  python = join(venv, 'bin', 'python');
  if (!existsSync(python)) {
    run('python3.13', ['-m', 'venv', venv]);
    run(python, ['-m', 'pip', 'install', '--quiet', `bpy==${BPY_VERSION}`, 'numpy']);
  }
}

const all = readdirSync(dir)
  .filter((f) => f.endsWith('.py') && f !== 'common.py')
  .map((f) => f.slice(0, -3));
const wanted = process.argv.slice(2);
for (const w of wanted)
  if (!all.includes(w)) {
    console.error(`Unknown asset script "${w}". Available: ${all.join(', ')}`);
    process.exit(1);
  }
for (const name of wanted.length ? wanted : all) {
  console.log(`▶ ${name}`);
  run(python, [join(dir, `${name}.py`)]);
}
