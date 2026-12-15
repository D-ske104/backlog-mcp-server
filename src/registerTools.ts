import { z } from 'zod';
import { backlogErrorHandler } from './backlog/backlogErrorHandler.js';
import { composeNativeContentToolHandler } from './handlers/builders/composeNativeContentToolHandler.js';
import { composeToolHandler } from './handlers/builders/composeToolHandler.js';
import { MCPOptions } from './types/mcp.js';
import { ToolsetGroup } from './types/toolsets.js';
import { toolAnnotationsFor } from './utils/toolAnnotations.js';
import { BacklogMCPServer } from './utils/wrapServerWithToolRegistry.js';

type RegistrableTool = {
  name: string;
  description: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: z.ZodObject<any>;
};

type RegisterOptions<TTool extends RegistrableTool> = {
  server: BacklogMCPServer;
  toolsets: { enabled: boolean; tools: TTool[] }[];
  prefix: string;
  readOnly: boolean;
  // Returns the schema rather than mutating the definition: one toolset group
  // is shared across per-request servers.
  prepareTool: (tool: TTool) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    schema: z.ZodObject<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler: (...args: any[]) => any;
  };
};

export function registerTools(
  server: BacklogMCPServer,
  toolsetGroup: ToolsetGroup,
  options: MCPOptions
) {
  const { useFields, maxTokens, prefix, useOrganization, readOnly } = options;

  registerToolsets({
    server,
    toolsets: toolsetGroup.toolsets,
    prefix,
    readOnly,
    prepareTool: (tool) =>
      composeToolHandler(tool, {
        useFields,
        errorHandler: backlogErrorHandler,
        maxTokens,
        useOrganization,
      }),
  });

  // Tools that build their own result, registered from the same toolsets so
  // that `--enable-toolsets` and the prefix cover them too.
  registerToolsets({
    server,
    toolsets: toolsetGroup.toolsets.map((toolset) => ({
      enabled: toolset.enabled,
      tools: toolset.nativeContentTools ?? [],
    })),
    prefix,
    readOnly,
    prepareTool: (tool) =>
      composeNativeContentToolHandler(tool, {
        errorHandler: backlogErrorHandler,
        useOrganization,
      }),
  });
}

function registerToolsets<TTool extends RegistrableTool>({
  server,
  toolsets,
  prefix,
  readOnly,
  prepareTool,
}: RegisterOptions<TTool>) {
  for (const toolset of toolsets) {
    if (!toolset.enabled) {
      continue;
    }

    for (const tool of toolset.tools) {
      // Derived from the bare name, so that `--prefix` cannot change what a
      // client is told the tool does.
      const annotations = toolAnnotationsFor(tool.name);
      // An unknown verb has no annotations and so counts as a write: a new tool
      // stays out of read-only mode until its verb is classified.
      if (readOnly && annotations?.readOnlyHint !== true) {
        continue;
      }

      const toolNameWithPrefix = `${prefix}${tool.name}`;
      const { schema, handler } = prepareTool(tool);

      server.registerOnce(
        toolNameWithPrefix,
        tool.description,
        schema,
        handler,
        annotations
      );
    }
  }
}
