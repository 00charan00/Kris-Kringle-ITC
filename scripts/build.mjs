#!/usr/bin/env node
/**
 * Build step (runs on Vercel and locally).
 *
 * The site is plain static files, so there is nothing to compile. This script:
 *   1. reads Firebase web config from environment variables (or a local .env),
 *   2. copies the static files into dist/,
 *   3. writes dist/js/env.js containing the config for the browser.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

function loadDotEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
loadDotEnv(join(root, '.env'));

const keys = {
  apiKey: 'FIREBASE_API_KEY',
  authDomain: 'FIREBASE_AUTH_DOMAIN',
  databaseURL: 'FIREBASE_DATABASE_URL',
  projectId: 'FIREBASE_PROJECT_ID',
  storageBucket: 'FIREBASE_STORAGE_BUCKET',
  messagingSenderId: 'FIREBASE_MESSAGING_SENDER_ID',
  appId: 'FIREBASE_APP_ID',
};
const required = ['apiKey', 'databaseURL', 'projectId', 'appId'];

const config = {};
for (const [prop, envName] of Object.entries(keys)) {
  const v = (process.env[envName] || '').trim();
  if (v) config[prop] = v;
}

const missing = required.filter((p) => !config[p]).map((p) => keys[p]);
if (missing.length) {
  console.warn(
    `\n[build] WARNING: missing environment variables: ${missing.join(', ')}\n` +
      '[build] The site will build but will show a "Firebase is not configured" message.\n'
  );
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const item of ['index.html', 'css', 'js', 'assets']) {
  cpSync(join(root, item), join(dist, item), { recursive: true });
}

// "<" is escaped so a stray value can never close the <script> context.
const json = JSON.stringify(config, null, 2).replace(/</g, '\\u003c');
writeFileSync(join(dist, 'js', 'env.js'), `window.__FIREBASE_CONFIG__ = ${json};\n`);

console.log(`[build] dist/ ready (${Object.keys(config).length} Firebase config values embedded).`);
