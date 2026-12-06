import http from 'node:http';
import { Server } from 'socket.io';
import { handler } from './build/handler.js';
import { createPortalServer } from './src/lib/server/PortalServer.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

const server = http.createServer(handler);

const io = new Server(server, {
	path: '/portal-hub',
	// Same-origin only unless CORS_ORIGIN names another origin (e.g. a statically hosted client).
	cors: process.env.CORS_ORIGIN
		? { origin: process.env.CORS_ORIGIN, methods: ['GET', 'POST'] }
		: false,
	maxHttpBufferSize: 10e6,
	pingTimeout: 120000
});

const portalServer = createPortalServer(io);

server.listen(port, host, () => {
	console.log(`Portal Server v${portalServer.version} listening on http://${host}:${port}`);
});
