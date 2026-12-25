import { normalizeRunInput } from './schema.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = {
  name: 'uk-visa-sponsor-licence-verifier-mcp',
  version: '1.0.0',
};

export const TOOLS = [
  {
    name: 'verify_sponsor',
    description: 'Verify whether one or more UK employers hold an active Home Office Worker or Temporary Worker visa sponsor licence. Handles Ltd/Limited normalization, punctuation, trading-as aliases, and fuzzy matching. Returns licence status, A/B rating, all sponsorship routes, town/city, and match confidence. Charged at $0.002 per checked company.',
    inputSchema: {
      type: 'object',
      properties: {
        companies: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of UK company names to verify. Example: ["Monzo Bank Ltd", "Revolut Ltd"].',
        },
        companyName: {
          type: 'string',
          description: 'Single UK company name to verify. Example: "Monzo Bank Ltd".',
        },
        town: { type: 'string', description: 'Optional UK town or city filter. Example: "London".' },
        county: { type: 'string', description: 'Optional UK county filter. Example: "Surrey".' },
        route: { type: 'string', description: 'Optional visa route filter. Example: "Skilled Worker".' },
        rating: { type: 'string', description: 'Optional licence rating filter. Example: "A rating".' },
        minConfidence: {
          type: 'number',
          minimum: 0.1,
          maximum: 1,
          default: 0.72,
          description: 'Minimum fuzzy match confidence (0.1 to 1.0). Default: 0.72.',
        },
        maxMatches: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          default: 3,
          description: 'Maximum candidate matches returned per company (1 to 20). Default: 3.',
        },
        refreshRegister: {
          type: 'boolean',
          default: false,
          description: 'Set true to bypass the 6-hour cache and download the latest GOV.UK CSV.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'search_sponsors',
    description: 'Search the live GOV.UK Home Office Register of Licensed Sponsors by partial company name, town/city, county, visa route (e.g. Skilled Worker, Scale-up), or licence rating (A rating / B rating). Returns grouped employer records. Charged at $0.002 per search call.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional partial company name filter. Example: "Robotics".' },
        town: { type: 'string', description: 'Optional town or city filter. Example: "Manchester".' },
        county: { type: 'string', description: 'Optional county filter. Example: "Greater Manchester".' },
        route: { type: 'string', description: 'Optional visa route filter. Example: "Scale-up".' },
        rating: { type: 'string', description: 'Optional rating filter. Example: "B rating".' },
        limit: { type: 'integer', minimum: 1, maximum: 500, default: 25, description: 'Maximum employers to return (1 to 500). Default: 25.' },
        refreshRegister: { type: 'boolean', default: false, description: 'Force refresh from GOV.UK.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'register_changes',
    description: 'Compare the current GOV.UK Home Office sponsor register against a previous CSV URL or the last saved snapshot to list newly added sponsors, removed licences, and rating/route changes. Charged at $0.001 per returned change row ($0 on baseline or no-change summary).',
    inputSchema: {
      type: 'object',
      properties: {
        previousRegisterCsvUrl: { type: 'string', description: 'Optional HTTPS URL of an earlier GOV.UK register CSV.' },
        town: { type: 'string', description: 'Optional town/city filter.' },
        route: { type: 'string', description: 'Optional visa route filter.' },
        changeTypes: {
          type: 'array',
          items: { type: 'string', enum: ['added', 'removed', 'changed'] },
          description: 'Change categories to include. Default: ["added", "removed", "changed"].',
        },
        limit: { type: 'integer', minimum: 1, maximum: 500, default: 25, description: 'Maximum diff rows to return (1 to 500).' },
        refreshRegister: { type: 'boolean', default: false, description: 'Force refresh from GOV.UK.' },
      },
      additionalProperties: false,
    },
  },
];

export const rpcError = (id, code, message) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

const toolResult = (data, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: Array.isArray(data) ? { results: data } : data,
  isError,
});

const toolFail = (message) => toolResult({ error: message }, true);

export function createRpc(svc) {
  async function callTool(name, args = {}) {
    if (name === 'verify_sponsor') {
      const normalized = normalizeRunInput({ ...args, mode: 'check' });
      const data = await svc.verifySponsors(normalized);
      return toolResult(data.results.length === 1 && args.companyName && !args.companies ? data.results[0] : data);
    }
    if (name === 'search_sponsors') {
      const normalized = normalizeRunInput({ ...args, mode: 'search' });
      return toolResult(await svc.searchSponsors(normalized));
    }
    if (name === 'register_changes') {
      const normalized = normalizeRunInput({ ...args, mode: 'changes' });
      return toolResult(await svc.getRegisterChanges(normalized));
    }
    return null;
  }

  return async function rpc(msg) {
    const { id, method, params } = msg ?? {};
    const isNotification = id === undefined;
    if (msg?.jsonrpc !== '2.0' || typeof method !== 'string') {
      return isNotification ? null : rpcError(id, -32600, 'Invalid Request');
    }
    if (isNotification) return null;

    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        const protocolVersion = PROTOCOLS.includes(requested) ? requested : PROTOCOLS[0];
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      case 'tools/call': {
        const toolName = params?.name;
        if (typeof toolName !== 'string') return rpcError(id, -32602, 'Missing tool name.');
        try {
          const result = await callTool(toolName, params?.arguments || {});
          if (!result) return rpcError(id, -32602, `Unknown tool: ${toolName}`);
          return { jsonrpc: '2.0', id, result };
        } catch (err) {
          return { jsonrpc: '2.0', id, result: toolFail(err.message) };
        }
      }
      default:
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  };
}
