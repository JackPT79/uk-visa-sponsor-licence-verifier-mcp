import { createServer } from 'node:http';
import { SERVER_INFO, createRpc, rpcError } from './mcp.js';
import { normalizeRunInput } from './schema.js';

const MAX_BODY = 1_000_000;

const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request body too large.'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw Object.assign(new Error('Invalid JSON body.'), { status: 400, parse: true });
  }
}

export function createHandler(svc, log) {
  const rpc = createRpc(svc);

  async function handleMcp(req, res) {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      return send(res, 200, rpcError(null, err.parse ? -32700 : -32600, err.message));
    }
    const batch = Array.isArray(body);
    const replies = (await Promise.all((batch ? body : [body]).map(rpc))).filter(Boolean);
    if (!replies.length) {
      res.writeHead(202);
      return res.end();
    }
    return send(res, 200, batch ? replies : replies[0]);
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    const { method } = req;

    if (pathname === '/' && method === 'GET') {
      if (req.headers['x-apify-container-server-readiness-probe']) {
        return send(res, 200, 'Readiness probe OK\n', 'text/plain');
      }
      return send(res, 200, {
        name: SERVER_INFO.name,
        version: SERVER_INFO.version,
        mode: 'standby',
        endpoints: ['GET /', 'GET /health', 'POST /check', 'POST /search', 'POST /changes', 'POST /mcp'],
        pricing: {
          'company-check': '$0.002 per checked company or search call',
          'change-row': '$0.001 per returned register diff row ($0 on baseline/no-change summary)',
        },
        attribution: 'Contains public sector information licensed under the Open Government Licence v3.0 (UK Home Office Register of Licensed Sponsors: Workers).',
      });
    }

    if (pathname === '/health' && method === 'GET') {
      return send(res, 200, {
        ok: true,
        name: SERVER_INFO.name,
        version: SERVER_INFO.version,
        mode: 'standby',
        ...svc.getStatus(),
      });
    }

    if (pathname === '/mcp') {
      if (method === 'POST') return handleMcp(req, res);
      res.setHeader('allow', 'POST');
      return send(res, 405, { error: 'Use POST for MCP (Streamable HTTP, JSON responses).' });
    }

    if (pathname === '/check' && method === 'POST') {
      const body = await readBody(req);
      const input = normalizeRunInput({ ...body, mode: 'check' });
      const data = await svc.verifySponsors(input);
      return send(res, 200, { ...data, warnings: input.warnings });
    }

    if (pathname === '/search' && method === 'POST') {
      const body = await readBody(req);
      const input = normalizeRunInput({ ...body, mode: 'search' });
      const data = await svc.searchSponsors(input);
      return send(res, 200, { ...data, warnings: input.warnings });
    }

    if (pathname === '/changes' && method === 'POST') {
      const body = await readBody(req);
      const input = normalizeRunInput({ ...body, mode: 'changes' });
      const data = await svc.getRegisterChanges(input);
      return send(res, 200, { ...data, warnings: input.warnings });
    }

    return send(res, 404, { error: 'Not found.' });
  }

  return (req, res) =>
    route(req, res).catch((err) => {
      const status = err.status ?? 500;
      if (status === 500) log.exception ? log.exception(err, 'Request failed') : log.error(err);
      if (!res.headersSent) send(res, status, { error: err.message });
    });
}

export function startStandby({ svc, log, port, idleMs = 0, onIdle = () => {} }) {
  const handler = createHandler(svc, log);
  let inflight = 0;
  let lastActivity = Date.now();

  const server = createServer((req, res) => {
    if (!req.headers['x-apify-container-server-readiness-probe']) {
      inflight += 1;
      lastActivity = Date.now();
      res.on('close', () => {
        inflight -= 1;
        lastActivity = Date.now();
      });
    }
    handler(req, res);
  });

  if (idleMs > 0) {
    const timer = setInterval(() => {
      if (inflight === 0 && Date.now() - lastActivity >= idleMs) {
        clearInterval(timer);
        onIdle();
      }
    }, Math.max(50, Math.min(1000, idleMs / 4)));
    server.on('close', () => clearInterval(timer));
  }

  return new Promise((resolve) =>
    server.listen(port, () => {
      log.info?.(`Standby server listening on ${port}`);
      resolve(server);
    }),
  );
}
