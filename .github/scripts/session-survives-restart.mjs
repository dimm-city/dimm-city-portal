// Usage: node session-survives-restart.mjs <create|rejoin> <url> <state file>
// create: makes a session, joins a player, posts one command, and keeps the credentials in the state file.
// rejoin: connects with those credentials, as a page does after a reload (spec 4.5), and checks the session is as it was.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { io } from 'socket.io-client';

const [mode, url, file] = process.argv.slice(2);

/** Connect, and resolve with the socket and the first payload the hub sends about the session. */
function open(auth, event) {
	const socket = io(url, { path: '/portal-hub', forceNew: true, transports: ['websocket'], auth });
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`no ${event}`)), 15_000);
		socket.once(event, (payload) => {
			clearTimeout(timer);
			resolve({ socket, payload });
		});
		socket.once('rejoinFailed', () => reject(new Error('rejoinFailed: the session is gone')));
		socket.once('connect_error', reject);
		if (!auth) socket.once('connect', () => resolve({ socket }));
	});
}
const ask = (socket, event, ...args) => new Promise((resolve) => socket.emit(event, ...args, resolve));

if (mode === 'create') {
	const { socket: host } = await open(undefined, 'connect');
	const created = new Promise((resolve) => host.once('sessionCreated', resolve));
	host.emit('createSession', { name: 'Smoke', player: { name: 'Dana' } });
	const hostJoin = await created;
	const { socket: player } = await open(undefined, 'connect');
	const joined = new Promise((resolve) => player.once('sessionJoined', resolve));
	player.emit('joinSession', { sessionId: hostJoin.sessionId, player: { name: 'Ari' } });
	const playerJoin = await joined;
	const stroke = {
		name: 'stroke', zIndex: 1, id: 'smoke', loadSaveData: {},
		data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: 'M0,0l1,1' }]
	};
	const posted = await ask(host, 'postCommand', {
		clientId: 'smoke', seq: 1, sitting: hostJoin.sitting, generation: hostJoin.generation, sceneId: hostJoin.sceneId,
		data: { commandType: 'add-element', data: { elemData: stroke } }
	});
	assert.equal(posted.ok, true, JSON.stringify(posted));
	const { commands } = await ask(host, 'commandsSince', 0);
	assert.equal(commands.length, 1);
	fs.writeFileSync(file, JSON.stringify({
		sessionId: hostJoin.sessionId,
		host: { playerId: hostJoin.player.id, secret: hostJoin.secret },
		player: { playerId: playerJoin.player.id, secret: playerJoin.secret, name: 'Ari' },
		commands
	}));
	host.close();
	player.close();
	console.log(`created session ${hostJoin.sessionId}`);
} else if (mode === 'rejoin') {
	const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
	const { socket: host, payload: asHost } = await open(
		{ sessionId: kept.sessionId, ...kept.host }, 'sessionJoined');
	const { socket: player, payload: asPlayer } = await open(
		{ sessionId: kept.sessionId, ...kept.player }, 'sessionJoined');
	assert.equal(asHost.rejoined, true);
	assert.equal(asHost.player.host, true);
	assert.equal(asHost.player.id, kept.host.playerId);
	assert.equal(asPlayer.rejoined, true);
	assert.equal(asPlayer.player.id, kept.player.playerId);
	assert.equal(asPlayer.player.name, kept.player.name);
	assert.ok(asHost.players.some((p) => p.id === kept.player.playerId && p.name === kept.player.name));
	for (const socket of [host, player]) {
		const { commands } = await ask(socket, 'commandsSince', 0);
		assert.deepEqual(commands, kept.commands);
	}
	host.close();
	player.close();
	console.log(`rejoined session ${kept.sessionId}: seats and commands are as before`);
} else {
	console.error('usage: node session-survives-restart.mjs <create|rejoin> <url> <state file>');
	process.exit(2);
}
