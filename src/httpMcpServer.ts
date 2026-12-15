import type { Server } from 'node:http';
import { serve } from '@hono/node-server';

import {
  hostHeaderValidation,
  localhostHostValidation,
  localhostOriginValidation,
  originValidation,
} from '@modelcontextprotocol/hono';
import type { AuthInfo } from '@modelcontextprotocol/server';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { Hono } from 'hono';
import type { BacklogOAuthConfig } from './auth/backlogOAuthConfig.js';
import type { TokenStore } from './auth/tokenStore.js';
import { logger } from './utils/logger.js';
import { parseReadOnlyValue, readOnlyMcpPath } from './utils/readOnly.js';
import type { BacklogMCPServer } from './utils/wrapServerWithToolRegistry.js';

type RunHttpMcpServerOptions = {
  host: string;
  port: number;
  path: string;
  version: string;
  enableJsonResponse: boolean;
  allowedHosts?: string[];
  allowedOrigins?: string[];
  createServer: (options: { readOnlyRequested: boolean }) => BacklogMCPServer;
  oauthConfig?: BacklogOAuthConfig;
  tokenStore?: TokenStore;
};

type HttpMcpServerHandle = {
  httpServer: Server;
  shutdown: () => Promise<void>;
};

const LOCALHOST_BINDS = ['127.0.0.1', 'localhost', '::1'];

const READ_ONLY_HEADER = 'X-MCP-Readonly';

export const runHttpMcpServer = async (
  options: RunHttpMcpServerOptions
): Promise<HttpMcpServerHandle> => {
  const {
    host,
    port,
    path: mcpPath,
    version,
    enableJsonResponse,
    allowedHosts,
    allowedOrigins,
    createServer,
    oauthConfig,
    tokenStore,
  } = options;

  if ((host === '0.0.0.0' || host === '::') && !allowedHosts?.length) {
    logger.warn(
      'Binding to all interfaces without --http-allowed-hosts. ' +
        'Set allowed Host values to prevent DNS rebinding attacks.'
    );
  }

  const app = new Hono<{ Variables: { authInfo?: AuthInfo } }>();
  const isLocalhostBind = LOCALHOST_BINDS.includes(host);
  const oauthEnabled = !!(oauthConfig && tokenStore);
  const readOnlyPath = readOnlyMcpPath(mcpPath);

  // Before the Host/Origin guards: an LB health check (AWS ALB) sends the target
  // address as `Host`, so a guarded /health could only answer 403. Exempting it
  // is safe because the response is constant and touches no state.
  app.get('/health', (c) =>
    c.json({ status: 'healthy', timestamp: new Date().toISOString(), version })
  );

  // DNS rebinding protection. `Host` is the actual defense: a rebinding page
  // reaches us carrying its own hostname, which the allow list rejects.
  if (allowedHosts?.length) {
    app.use('*', hostHeaderValidation(allowedHosts));
  } else if (isLocalhostBind) {
    app.use('*', localhostHostValidation());
  }

  // `Origin` can't be checked against the Host allow list: a browser client's
  // Origin is its own site. Default to localhost origins only for a bare
  // loopback bind, where a drive-by page is the threat.
  if (allowedOrigins?.length) {
    app.use('*', originValidation(allowedOrigins));
  } else if (isLocalhostBind && !allowedHosts?.length) {
    app.use('*', localhostOriginValidation());
  }

  if (oauthEnabled) {
    const { createOAuthRoutes } = await import('./auth/oauthRoutes.js');
    const { createBearerAuthMiddleware } =
      await import('./auth/bearerAuthMiddleware.js');

    app.route('/', createOAuthRoutes(oauthConfig, tokenStore, mcpPath));
    // Tokens are not bound to a resource: one issued for either path works on both.
    for (const path of [mcpPath, readOnlyPath]) {
      app.use(path, createBearerAuthMiddleware(tokenStore, oauthConfig, path));
    }
  }

  // MCP 2026-07-28 removed protocol sessions, so a fresh server is built per
  // request. `legacy` defaults to 'stateless', which keeps 2025-era clients working.
  // Read-only is fixed per route, not read back from the URL: Hono decodes
  // `/mcp/%72eadonly` and routes it here, but its `pathname` stays encoded.
  const createHandler = (readOnlyByPath: boolean) =>
    createMcpHandler(
      ({ requestInfo }) =>
        createServer({
          readOnlyRequested:
            readOnlyByPath ||
            parseReadOnlyValue(requestInfo?.headers.get(READ_ONLY_HEADER)),
        }),
      {
        responseMode: enableJsonResponse ? 'json' : 'auto',
        onerror: (err) => logger.error({ err }, 'MCP handler error'),
      }
    );
  const mcpHandlers = [
    { path: mcpPath, handler: createHandler(false) },
    { path: readOnlyPath, handler: createHandler(true) },
  ];

  // The bearer middleware owns the OAuth request context: it scopes the access
  // token around this dispatch and converts a Backlog rejection into a 401.
  for (const { path, handler } of mcpHandlers) {
    app.all(path, async (c) => {
      const authInfo = oauthEnabled ? c.get('authInfo') : undefined;

      try {
        return await handler.fetch(c.req.raw, { authInfo });
      } catch (error) {
        logger.error({ err: error }, 'Error handling MCP request');
        return c.json(
          {
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Internal server error' },
            id: null,
          },
          500
        );
      }
    });
  }

  const httpServer = await new Promise<Server>((resolve, reject) => {
    const srv = serve({ fetch: app.fetch, port, hostname: host }, () =>
      resolve(srv as Server)
    );
    srv.on('error', reject);
  });

  const shutdown = async () => {
    await Promise.allSettled(mcpHandlers.map(({ handler }) => handler.close()));
    httpServer.closeAllConnections();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  };

  return { httpServer, shutdown };
};
