#!/usr/bin/env node
// Runs the hub's tests (`node --test`), all of them or the areas named.
//
//   node scripts/test-server.js                      every file under tests/server
//   node scripts/test-server.js session storage      the files of those areas (folders of tests/server)
//   node scripts/test-server.js tests/server/dice/dice.test.js
//   node scripts/test-server.js packages/ruleset-dimm-city
//   node scripts/test-server.js session --test-name-pattern="operation ids"
//
// An argument that starts with `-` goes to `node --test` as it is. `npm run test:server -- <args>` is the same.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = 'tests/server';
const areas = readdirSync(ROOT).filter((d) => statSync(path.join(ROOT, d)).isDirectory()).sort();

const flags = [];
const files = [];
for (const arg of process.argv.slice(2)) {
	if (arg.startsWith('-')) flags.push(arg);
	else if (areas.includes(arg)) files.push(`${ROOT}/${arg}/**/*.test.js`);
	else if (existsSync(arg)) files.push(statSync(arg).isDirectory() ? `${arg.replace(/\/$/, '')}/**/*.test.js` : arg);
	else {
		console.error(`No area or file "${arg}". The areas are: ${areas.join(', ')}.`);
		process.exit(2);
	}
}
// Every file, the ones not yet in an area folder included, and the rule-set packages' own tests (packages/<name>/).
if (!files.length) files.push(`${ROOT}/**/*.test.js`, 'packages/*/*.test.js');

// The files wait on the network and on timers far more than they use the CPU, so more of them run at once
// than there are cores: twice as many (8 on 4 cores). Each file is its own process and every hub listens on a
// port of its own. `--test-concurrency=<n>` sets another number.
const concurrency = flags.some((f) => f.startsWith('--test-concurrency')) ? [] : [`--test-concurrency=${Math.max(4, 2 * os.availableParallelism())}`];
const run = spawnSync(process.execPath, ['--test', ...concurrency, ...flags, ...files], { stdio: 'inherit' });
process.exit(run.status ?? 1);
