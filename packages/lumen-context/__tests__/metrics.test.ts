import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { MetricsLogger, type ContextMetric } from '../src/metrics.ts';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'metrics-test-'));
}

function readLines(filePath: string): string[] {
  const content = fs.readFileSync(filePath, 'utf8');
  return content.split('\n').filter(l => l.trim().length > 0);
}

describe('MetricsLogger', () => {
  describe('log writes valid JSONL', () => {
    let tmpDir: string;
    let metricsPath: string;
    let logger: MetricsLogger;

    before(() => {
      tmpDir = makeTmpDir();
      metricsPath = path.join(tmpDir, 'metrics.jsonl');
      logger = new MetricsLogger(metricsPath);
    });

    after(() => {
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('creates the file on first log', async () => {
      const metric: ContextMetric = {
        type: 'assemble',
        timestamp: new Date().toISOString(),
        sessionId: 'sess-001',
        latencyMs: 42,
        entityCount: 3,
        tokenCount: 1500,
      };
      logger.log(metric);
      await logger.flush();
      assert.ok(fs.existsSync(metricsPath), 'metrics file should exist');
    });

    it('writes a valid JSON line', async () => {
      await logger.flush();
      const lines = readLines(metricsPath);
      assert.equal(lines.length, 1);
      const parsed = JSON.parse(lines[0]);
      assert.equal(parsed.type, 'assemble');
      assert.equal(parsed.sessionId, 'sess-001');
      assert.equal(parsed.latencyMs, 42);
      assert.equal(parsed.entityCount, 3);
      assert.equal(parsed.tokenCount, 1500);
    });

    it('includes an ISO timestamp', async () => {
      await logger.flush();
      const lines = readLines(metricsPath);
      const parsed = JSON.parse(lines[0]);
      assert.ok(typeof parsed.timestamp === 'string', 'timestamp should be a string');
      const date = new Date(parsed.timestamp);
      assert.ok(!isNaN(date.getTime()), 'timestamp should be a valid ISO date');
    });
  });

  describe('creates parent directories', () => {
    let tmpDir: string;
    let logger: MetricsLogger;
    let deepPath: string;

    before(() => {
      tmpDir = makeTmpDir();
      deepPath = path.join(tmpDir, 'deep', 'nested', 'path', 'metrics.jsonl');
      logger = new MetricsLogger(deepPath);
    });

    after(() => {
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('creates nested directories automatically', async () => {
      const metric: ContextMetric = {
        type: 'search',
        timestamp: new Date().toISOString(),
        sessionId: 'sess-002',
        latencyMs: 10,
        resultCount: 5,
      };
      logger.log(metric);
      await logger.flush();
      assert.ok(fs.existsSync(deepPath), 'file in nested dirs should exist');
    });
  });

  describe('multiple logs append correctly', () => {
    let tmpDir: string;
    let metricsPath: string;
    let logger: MetricsLogger;

    before(() => {
      tmpDir = makeTmpDir();
      metricsPath = path.join(tmpDir, 'multi.jsonl');
      logger = new MetricsLogger(metricsPath);
    });

    after(() => {
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('appends each metric as a separate line', async () => {
      const metrics: ContextMetric[] = [
        {
          type: 'assemble',
          timestamp: new Date().toISOString(),
          sessionId: 'sess-A',
          latencyMs: 100,
          entityCount: 1,
          tokenCount: 500,
        },
        {
          type: 'compaction',
          timestamp: new Date().toISOString(),
          sessionId: 'sess-A',
          event: 'salvage_fired',
          details: { reason: 'high_pressure' },
        },
        {
          type: 'nudge',
          timestamp: new Date().toISOString(),
          sessionId: 'sess-A',
          nudgeType: 'memory_write',
          turnsSinceLastAction: 5,
        },
      ];

      for (const m of metrics) {
        logger.log(m);
      }
      await logger.flush();

      const lines = readLines(metricsPath);
      assert.equal(lines.length, 3, 'should have 3 lines');

      const parsed = lines.map(l => JSON.parse(l));
      assert.equal(parsed[0].type, 'assemble');
      assert.equal(parsed[1].type, 'compaction');
      assert.equal(parsed[1].event, 'salvage_fired');
      assert.equal(parsed[2].type, 'nudge');
      assert.equal(parsed[2].nudgeType, 'memory_write');
      assert.equal(parsed[2].turnsSinceLastAction, 5);
    });

    it('each line is independent valid JSON', async () => {
      await logger.flush();
      const lines = readLines(metricsPath);
      for (const line of lines) {
        assert.doesNotThrow(() => JSON.parse(line), `line should be valid JSON: ${line}`);
      }
    });
  });

  describe('does not throw on write failure', () => {
    it('logs a console.warn and continues when path is unwritable', async () => {
      const tmpDir = makeTmpDir();
      const blockingFile = path.join(tmpDir, 'blocker');
      fs.writeFileSync(blockingFile, 'I am a file, not a dir');
      const badPath = path.join(blockingFile, 'metrics.jsonl');

      const logger = new MetricsLogger(badPath);
      const metric: ContextMetric = {
        type: 'search',
        timestamp: new Date().toISOString(),
        sessionId: 'sess-fail',
        latencyMs: 1,
        resultCount: 0,
      };

      // Should NOT throw
      logger.log(metric);
      await logger.flush();

      fs.rmSync(tmpDir, { recursive: true });
    });
  });

  describe('all metric types serialize correctly', () => {
    let tmpDir: string;
    let logger: MetricsLogger;
    let metricsPath: string;

    before(() => {
      tmpDir = makeTmpDir();
      metricsPath = path.join(tmpDir, 'all-types.jsonl');
      logger = new MetricsLogger(metricsPath);
    });

    after(() => {
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('AssembleMetric round-trips', async () => {
      const m: ContextMetric = {
        type: 'assemble',
        timestamp: '2026-01-01T00:00:00.000Z',
        sessionId: 'x',
        latencyMs: 50,
        entityCount: 2,
        tokenCount: 800,
      };
      logger.log(m);
      await logger.flush();
      const lines = readLines(metricsPath);
      const parsed = JSON.parse(lines[lines.length - 1]);
      assert.deepEqual(parsed, m);
    });

    it('AssembleMetric round-trips with sessionKey', async () => {
      const m: ContextMetric = {
        type: 'assemble',
        timestamp: '2026-01-01T00:00:00.000Z',
        sessionId: 'x',
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        latencyMs: 50,
        entityCount: 2,
        tokenCount: 800,
      };
      logger.log(m);
      await logger.flush();
      const lines = readLines(metricsPath);
      const parsed = JSON.parse(lines[lines.length - 1]);
      assert.equal(parsed.sessionKey, 'agent:main:discord:channel:<YOUR_ID>');
      assert.deepEqual(parsed, m);
    });

    it('CompactionMetric round-trips with optional details', async () => {
      const m: ContextMetric = {
        type: 'compaction',
        timestamp: '2026-01-01T00:00:00.000Z',
        sessionId: 'x',
        event: 'recovery_injected',
        details: { tokens: 1200 },
      };
      logger.log(m);
      await logger.flush();
      const lines = readLines(metricsPath);
      const parsed = JSON.parse(lines[lines.length - 1]);
      assert.deepEqual(parsed, m);
    });

    it('CompactionMetric round-trips with shadow_compaction event', async () => {
      const m: ContextMetric = {
        type: 'compaction',
        timestamp: '2026-01-01T00:00:00.000Z',
        sessionId: 'x',
        event: 'shadow_compaction',
        details: { mode: 'shadow', messageCount: 42, transcriptSizeBytes: 1024 },
      };
      logger.log(m);
      await logger.flush();
      const lines = readLines(metricsPath);
      const parsed = JSON.parse(lines[lines.length - 1]);
      assert.equal(parsed.event, 'shadow_compaction');
      assert.equal(parsed.details.mode, 'shadow');
      assert.deepEqual(parsed, m);
    });

    it('SearchMetric round-trips', async () => {
      const m: ContextMetric = {
        type: 'search',
        timestamp: '2026-01-01T00:00:00.000Z',
        sessionId: 'x',
        latencyMs: 25,
        resultCount: 7,
      };
      logger.log(m);
      await logger.flush();
      const lines = readLines(metricsPath);
      const parsed = JSON.parse(lines[lines.length - 1]);
      assert.deepEqual(parsed, m);
    });

    it('NudgeMetric round-trips', async () => {
      const m: ContextMetric = {
        type: 'nudge',
        timestamp: '2026-01-01T00:00:00.000Z',
        sessionId: 'x',
        nudgeType: 'skill_creation',
        turnsSinceLastAction: 12,
      };
      logger.log(m);
      await logger.flush();
      const lines = readLines(metricsPath);
      const parsed = JSON.parse(lines[lines.length - 1]);
      assert.deepEqual(parsed, m);
    });
  });
});
