#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { createRpc, rpcError } from './mcp.js';
import { createSponsorService } from './service.js';

const svc = createSponsorService({
  logger: {
    info: (m) => process.stderr.write(`[info] ${m}\n`),
    warn: (m) => process.stderr.write(`[warn] ${m}\n`),
    error: (m) => process.stderr.write(`[error] ${m}\n`),
  },
});
const rpc = createRpc(svc);

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stdout.write(`${JSON.stringify(rpcError(null, -32700, 'Parse error'))}\n`);
    return;
  }
  const reply = await rpc(msg);
  if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
});

rl.on('close', () => process.exit(0));
