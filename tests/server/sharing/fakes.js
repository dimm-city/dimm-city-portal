/**
 * Stand-ins for `cloudflared`, `tailscaled` and `tailscale`, which print and serve what the real ones do (cloudflared 2026.12.2,
 * Tailscale 1.104.7), with no network. `pathWithFakes(directory)` writes them there and gives the PATH that finds them first.
 */
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const cloudflared = `
const http = require('node:http');
const fs = require('node:fs');
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const n = (fs.existsSync(state + '/runs') ? Number(fs.readFileSync(state + '/runs', 'utf8')) : 0) + 1;
fs.writeFileSync(state + '/runs', String(n));
fs.writeFileSync(state + '/door', arg('--url'));
if (fs.existsSync(state + '/no-internet')) { console.error('failed to request quick Tunnel: no such host'); process.exit(1); }
http.createServer((req, res) => {
	const lost = fs.existsSync(state + '/lost');
	if (req.url === '/ready') res.writeHead(lost ? 503 : 200).end('{}');
	else res.end(JSON.stringify({ hostname: 'quiet-lamp-river-' + n + '.trycloudflare.com' }));
}).listen(0, '127.0.0.1', function () { console.error('INF Starting metrics server on 127.0.0.1:' + this.address().port + '/metrics'); });
`;

const tailscaled = `
const fs = require('node:fs');
const socket = process.argv.find((a) => a.startsWith('--socket=')).slice(9);
fs.writeFileSync(socket, '');
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
`;

// Signed in once `signed-in` is there, allowed once `allowed` is.
const tailscale = `
const fs = require('node:fs');
const [command, target] = process.argv.slice(3);
const until = (file, then) => fs.existsSync(state + '/' + file) ? then() : setTimeout(until, 50, file, then);
if (command === 'up') {
	if (!fs.existsSync(state + '/signed-in')) console.log(JSON.stringify({ AuthURL: 'https://login.tailscale.com/a/0123456789abcdef', BackendState: 'NeedsLogin' }, null, '\\t'));
	until('signed-in', () => console.log(JSON.stringify({ BackendState: 'Running' })));
} else if (command === 'serve') {
	fs.writeFileSync(state + '/serve', process.argv.slice(4).join(' '));
} else {
	fs.writeFileSync(state + '/door', 'http://127.0.0.1:' + target);
	if (!fs.existsSync(state + '/allowed')) console.log('\\nFunnel is not enabled on your tailnet.\\nTo enable, visit:\\n\\n         https://login.tailscale.com/f/funnel?node=nFAKE\\n');
	until('allowed', () => {
		console.log('Available on the internet:\\n\\nhttps://dimm-city-portal.tail1234.ts.net/\\n|-- proxy http://127.0.0.1:' + target + '\\n\\nPress Ctrl+C to exit.');
		setInterval(() => {}, 1000);
	});
}
`;

/** @param {string} directory - also where the stand-ins keep and read their state, in `state/` */
export async function pathWithFakes(directory) {
	const state = path.join(directory, 'state');
	await mkdir(state, { recursive: true });
	for (const [name, code] of Object.entries({ cloudflared, tailscaled, tailscale })) {
		const file = path.join(directory, name);
		await writeFile(file, `#!${process.execPath}\nconst state = ${JSON.stringify(state)};\n${code}`);
		await chmod(file, 0o755);
	}
	return { PATH: `${directory}${path.delimiter}${process.env.PATH}`, state };
}
