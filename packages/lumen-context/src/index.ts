import type { OpenClawPluginApi } from 'openclaw/plugin-sdk';
import { LumenContextEngine } from './engine.js';
import { resolveConfig } from './config.js';

export default function register(api: OpenClawPluginApi): void {
  const config = resolveConfig(api.pluginConfig);

  // Resolve workspace directory — use pluginConfig override, env, or fallback
  const workspaceDir =
    (typeof api.pluginConfig?.['workspaceDir'] === 'string'
      ? api.pluginConfig['workspaceDir']
      : undefined) ??
    process.env['OPENCLAW_WORKSPACE'] ??
    `${process.env['HOME'] ?? '/tmp'}/.openclaw/workspace`;

  api.registerContextEngine('lumen-context', () => {
    return new LumenContextEngine(config, workspaceDir);
  });

  api.logger.info(
    `ContextEngine Context Engine plugin registered (workspace: ${workspaceDir})`
  );
}
