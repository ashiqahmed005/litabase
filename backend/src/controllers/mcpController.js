const agentTools = require('../services/agentTools');
const { recordAgentEvent } = require('../services/agentAudit');
const { AppError } = require('../errors/AppError');

const SUPPORTED_PROTOCOL_VERSION = '2025-03-26';

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolError(message) {
  return {
    content: [{ type: 'text', text: message }],
    isError: true,
    structuredContent: { error: { message } },
  };
}

async function handle(req, res) {
  const body = req.body;
  const id = body && typeof body === 'object' ? body.id ?? null : null;
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    res.json(rpcError(id, -32600, 'Invalid Request'));
    return;
  }

  const { method, params } = body;
  if (method.startsWith('notifications/')) {
    res.status(202).end();
    return;
  }
  if (method === 'initialize') {
    res.json({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: SUPPORTED_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'litabase', version: '0.1.0' },
        instructions: 'Read-only project metadata and draft suggestions. No SQL execution, raw rows, credentials, or publishing.',
      },
    });
    return;
  }
  if (method === 'ping') {
    res.json({ jsonrpc: '2.0', id, result: {} });
    return;
  }
  if (method === 'tools/list') {
    const tools = await agentTools.listTools(req);
    res.json({ jsonrpc: '2.0', id, result: { tools } });
    return;
  }
  if (method === 'tools/call') {
    if (!params || typeof params !== 'object' || Array.isArray(params)
      || typeof params.name !== 'string') {
      res.json(rpcError(id, -32602, 'Invalid params'));
      return;
    }
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      res.json(rpcError(id, -32602, 'Invalid params'));
      return;
    }
    const started = Date.now();
    let outcome = 'success';
    let result;
    try {
      const structured = await agentTools.callTool(req, params.name, args);
      result = {
        content: [{ type: 'text', text: JSON.stringify(structured) }],
        structuredContent: structured,
      };
    } catch (error) {
      outcome = 'failure';
      const message = error instanceof AppError ? error.message : 'Unable to complete tool request';
      if (!(error instanceof AppError)) console.error('MCP tool failed');
      result = toolError(message);
    }
    const label = agentTools.isKnownTool(params.name) ? params.name : 'unknown';
    await recordAgentEvent(req.user.id, 'agent.tool.call', req.agentGrant.id, {
      tool: label,
      outcome,
      duration_ms: Date.now() - started,
    });
    res.json({ jsonrpc: '2.0', id, result });
    return;
  }
  res.json(rpcError(id, -32601, 'Method not found'));
}

module.exports = { handle, SUPPORTED_PROTOCOL_VERSION };
