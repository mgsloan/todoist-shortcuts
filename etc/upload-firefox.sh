#!/bin/bash
# Credentials are passed through the environment, so never enable tracing here.
set +x
set -euo pipefail
cd -- "$(dirname -- "$0")/.."

node <<'NODE'
const fs = require('node:fs');
const {spawnSync} = require('node:child_process');

let apiKey = process.env.WEB_EXT_API_KEY;
let apiSecret = process.env.WEB_EXT_API_SECRET;
if (!apiKey || !apiSecret) {
  let secrets = {};
  try {
    secrets = JSON.parse(fs.readFileSync('etc/secrets.json', 'utf8'));
    if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets)) {
      throw new Error('Expected an object');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Cannot read etc/secrets.json: expected a JSON object.');
      process.exit(1);
    }
  }
  apiKey = apiKey || secrets.firefox_api_key;
  apiSecret = apiSecret || secrets.firefox_api_secret;
}

if (typeof apiKey !== 'string' || !apiKey.trim() ||
    typeof apiSecret !== 'string' || !apiSecret.trim()) {
  console.error('Set WEB_EXT_API_KEY and WEB_EXT_API_SECRET, or add ' +
    'firefox_api_key and firefox_api_secret to etc/secrets.json.');
  process.exit(1);
}

const {version} = JSON.parse(fs.readFileSync('src/manifest.json', 'utf8'));
const sections = fs.readFileSync('changelog.md', 'utf8')
  .replace(/\r\n/g, '\n').split(/^## /m);
const entry = sections.slice(1).find(section =>
  section.split(/\r?\n/, 1)[0].trim() === `Version ${version}`);
const releaseNotes = entry?.replace(/^[^\n]*(?:\n|$)/, '').trim();
if (!releaseNotes) {
  console.error(`Add a nonempty "## Version ${version}" entry to changelog.md ` +
    'before uploading.');
  process.exit(1);
}

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, {stdio: 'inherit', env});
  if (result.error) {
    console.error(`Could not run ${command}. Run npm install first.`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status || 1);
}

const artifactsDir = 'etc/web-ext-artifacts';
const metadataPath = `${artifactsDir}/amo-metadata.json`;
fs.mkdirSync(artifactsDir, {recursive: true});
fs.writeFileSync(metadataPath, JSON.stringify({
  version: {release_notes: {'en-US': releaseNotes}},
}, null, 2) + '\n');
console.log(`Submitting release notes for version ${version} from changelog.md.`);
run('./node_modules/.bin/web-ext', [
  'sign',
  '--source-dir=src',
  `--artifacts-dir=${artifactsDir}`,
  '--channel=listed',
  `--amo-metadata=${metadataPath}`,
  '--approval-timeout=0',
  '--no-input',
  '--no-config-discovery',
], {...process.env, WEB_EXT_API_KEY: apiKey, WEB_EXT_API_SECRET: apiSecret});
NODE
