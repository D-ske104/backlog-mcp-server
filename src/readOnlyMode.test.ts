import { describe, it, expect, afterEach } from 'vite-plus/test';
import type { AddressInfo } from 'node:net';
import type { Client } from 'backlog-js';
import { createBacklogMcpServer } from './createBacklogMcpServer.js';
import { createDescriptionHelper } from './createDescriptionHelper.js';
import { runHttpMcpServer } from './httpMcpServer.js';
import type { MCPOptions } from './types/mcp.js';
import type { BacklogClientRegistry } from './utils/backlogClientRegistry.js';
import { buildToolsetGroup } from './utils/toolsetUtils.js';

// End to end over HTTP with the real tool set. Neither tools/list nor a call to
// an unregistered tool reaches Backlog, so stub clients are enough.
const MODERN_PROTOCOL_VERSION = '2026-07-28';
const MODERN_META = {
  'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
  'io.modelcontextprotocol/clientCapabilities': {},
};

type ListedTool = {
  name: string;
  annotations?: { readOnlyHint?: boolean };
};

const names = (tools: ListedTool[]) => tools.map((tool) => tool.name);

const readOnlyNames = (tools: ListedTool[]) =>
  names(tools.filter((tool) => tool.annotations?.readOnlyHint === true));

type RequestOptions = { path?: string; headers?: Record<string, string> };

describe('read-only mode over HTTP', () => {
  const shutdowns: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(shutdowns.splice(0).map((shutdown) => shutdown()));
  });

  const start = async ({ readOnly }: { readOnly: boolean }) => {
    const backlog = {} as Client;
    const clientRegistry = {} as BacklogClientRegistry;
    const descriptionHelper = createDescriptionHelper();
    const mcpOption: MCPOptions = {
      useFields: false,
      maxTokens: 50000,
      prefix: '',
      useOrganization: false,
      readOnly,
    };
    const toolsetGroup = buildToolsetGroup(
      backlog,
      descriptionHelper,
      ['all'],
      clientRegistry
    );

    const handle = await runHttpMcpServer({
      host: '127.0.0.1',
      port: 0,
      path: '/mcp',
      version: '0.0.0',
      enableJsonResponse: true,
      createServer: ({ readOnlyRequested }) =>
        createBacklogMcpServer({
          version: '0.0.0',
          useFields: false,
          backlog,
          clientRegistry,
          descriptionHelper,
          enabledToolsets: ['all'],
          mcpOption,
          toolsetGroup,
          readOnlyRequested,
        }),
    });
    shutdowns.push(handle.shutdown);
    return (handle.httpServer.address() as AddressInfo).port;
  };

  const request = async (
    port: number,
    method: string,
    params: Record<string, unknown>,
    { path = '/mcp', headers = {} }: RequestOptions = {}
  ) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
        'mcp-method': method,
        ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: { ...params, _meta: MODERN_META },
      }),
    });
    expect(res.status).toBe(200);
    return res.json();
  };

  const listTools = async (port: number, options?: RequestOptions) => {
    const { result } = await request(port, 'tools/list', {}, options);
    return result as { tools: ListedTool[]; cacheScope?: string };
  };

  it('serves write tools without --read-only or the header', async () => {
    const port = await start({ readOnly: false });
    const { tools, cacheScope } = await listTools(port);

    expect(names(tools)).toContain('get_issue');
    expect(names(tools)).toContain('add_issue');
    expect(names(tools)).toContain('delete_issue');
    expect(cacheScope).toBe('private');
  });

  it('serves only read-only tools with --read-only', async () => {
    const full = await listTools(await start({ readOnly: false }));
    const { tools, cacheScope } = await listTools(
      await start({ readOnly: true })
    );

    expect(names(tools)).toEqual(readOnlyNames(full.tools));
    expect(names(tools)).toContain('get_issue_attachment');
    expect(cacheScope).toBe('public');
  });

  it('refuses a write tool called under --read-only', async () => {
    const port = await start({ readOnly: true });
    const { error } = await request(port, 'tools/call', {
      name: 'delete_issue',
      arguments: { issueKey: 'PROJ-1' },
    });

    expect(error).toMatchObject({
      code: -32602,
      message: 'Tool delete_issue not found',
    });
  });

  it('serves only read-only tools for X-MCP-Readonly', async () => {
    const port = await start({ readOnly: false });
    const full = await listTools(port);
    const { tools, cacheScope } = await listTools(port, {
      headers: { 'x-mcp-readonly': 'true' },
    });

    expect(names(tools)).toEqual(readOnlyNames(full.tools));
    expect(cacheScope).toBe('private');
  });

  it('keeps --read-only when the header asks for writes', async () => {
    const port = await start({ readOnly: true });
    const full = await listTools(await start({ readOnly: false }));
    const { tools, cacheScope } = await listTools(port, {
      headers: { 'x-mcp-readonly': 'false' },
    });

    expect(names(tools)).toEqual(readOnlyNames(full.tools));
    expect(cacheScope).toBe('public');
  });

  it('refuses a write tool called under X-MCP-Readonly', async () => {
    const port = await start({ readOnly: false });
    const { error } = await request(
      port,
      'tools/call',
      { name: 'delete_issue', arguments: { issueKey: 'PROJ-1' } },
      { headers: { 'x-mcp-readonly': 'true' } }
    );

    expect(error).toMatchObject({
      code: -32602,
      message: 'Tool delete_issue not found',
    });
  });

  describe('at /mcp/readonly', () => {
    it('serves only read-only tools', async () => {
      const port = await start({ readOnly: false });
      const full = await listTools(port);
      const { tools, cacheScope } = await listTools(port, {
        path: '/mcp/readonly',
      });

      expect(names(tools)).toEqual(readOnlyNames(full.tools));
      expect(cacheScope).toBe('private');
    });

    it('stays read-only when X-MCP-Readonly asks for writes', async () => {
      const port = await start({ readOnly: false });
      const full = await listTools(port);
      const { tools } = await listTools(port, {
        path: '/mcp/readonly',
        headers: { 'x-mcp-readonly': 'false' },
      });

      expect(names(tools)).toEqual(readOnlyNames(full.tools));
    });

    it('refuses a write tool', async () => {
      const port = await start({ readOnly: false });
      const { error } = await request(
        port,
        'tools/call',
        { name: 'delete_issue', arguments: { issueKey: 'PROJ-1' } },
        { path: '/mcp/readonly' }
      );

      expect(error).toMatchObject({
        code: -32602,
        message: 'Tool delete_issue not found',
      });
    });

    it('leaves /mcp serving write tools', async () => {
      const port = await start({ readOnly: false });
      await listTools(port, { path: '/mcp/readonly' });
      const { tools } = await listTools(port);

      expect(names(tools)).toContain('delete_issue');
    });
  });
});
