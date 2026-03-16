import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

const pluginManifestPath = new URL('../../openclaw.plugin.json', import.meta.url);

describe('openclaw.plugin.json', () => {
  it('allows workspaceDir in configSchema', () => {
    const manifest = JSON.parse(fs.readFileSync(pluginManifestPath, 'utf8')) as {
      configSchema?: {
        properties?: Record<string, { type?: string }>;
      };
    };

    assert.equal(manifest.configSchema?.properties?.workspaceDir?.type, 'string');
  });

  it('all Phase B flags exist in configSchema and default to false', () => {
    const phaseBFlags = [
      'entityScoring', 'entitySummary', 'toolChainCompression',
      'memoryAwareCompaction', 'workspaceRecovery', 'taskGraphCompaction',
      'relationalPinning', 'identifierBinding', 'compactionFeedback',
    ];
    
    const schema = JSON.parse(fs.readFileSync(pluginManifestPath, 'utf8'));
    const schemaPhases = schema.configSchema.properties.phases.properties;
    
    for (const flag of phaseBFlags) {
      assert.ok(schemaPhases[flag], `Phase B flag "${flag}" missing from plugin schema`);
      assert.strictEqual(schemaPhases[flag].default, false, `Phase B flag "${flag}" should default to false`);
    }
  });
});
