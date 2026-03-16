import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { EntityIndexLoader, type EntityIndex } from '../src/recall/entity-index.ts';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'entity-index-test-'));
}

function makeValidIndex(overrides: Partial<EntityIndex> = {}): EntityIndex {
  return {
    entities: {
      'arcadia': ['memory/arcadia.md'],
      'alex': ['memory/knowledge/people/friends.md'],
      'acceleration zones': ['memory/projects/active.md'],
      'a': ['memory/short.md'], // single char — should be skipped by matchers
    },
    entityDisplayNames: {
      'arcadia': 'Arcadia',
      'alex': 'PersonA',
      'acceleration zones': 'Acceleration Zones',
      'a': 'A',
    },
    tags: { 'memory/arcadia.md': ['arcadia', 'sez'] },
    summaries: { 'memory/arcadia.md': 'Special economic zone in Eastland.' },
    priorities: { 'memory/arcadia.md': 'high' },
    related: { 'memory/arcadia.md': ['memory/projects/active.md'] },
    buildTime: new Date().toISOString(),
    fileCount: 4,
    ...overrides,
  };
}

// ─── Test 1: Load from a valid JSON file ──────────────────────────────────────
describe('EntityIndexLoader', () => {
  describe('load from valid JSON file', () => {
    let tmpDir: string;
    let indexPath: string;
    let loader: EntityIndexLoader;

    before(() => {
      tmpDir = makeTmpDir();
      indexPath = path.join(tmpDir, 'entity-index.json');
      const idx = makeValidIndex();
      fs.writeFileSync(indexPath, JSON.stringify(idx), 'utf8');
      loader = new EntityIndexLoader(indexPath);
    });

    after(() => {
      loader.stopWatcher();
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('returns a non-null index', () => {
      const idx = loader.getIndex();
      assert.notEqual(idx, null);
    });

    it('has the correct fileCount', () => {
      const idx = loader.getIndex()!;
      assert.equal(idx.fileCount, 4);
    });

    it('has entities populated', () => {
      const idx = loader.getIndex()!;
      assert.ok('arcadia' in idx.entities);
      assert.deepEqual(idx.entities['arcadia'], ['memory/arcadia.md']);
    });

    it('has display names', () => {
      const idx = loader.getIndex()!;
      assert.equal(idx.entityDisplayNames['alex'], 'PersonA');
    });
  });

  // ─── Test 2: Return null for missing file ────────────────────────────────────
  describe('missing file', () => {
    let loader: EntityIndexLoader;

    before(() => {
      loader = new EntityIndexLoader('/tmp/does-not-exist-ever-12345/entity-index.json');
    });

    after(() => {
      loader.stopWatcher();
    });

    it('returns null index when file does not exist', () => {
      assert.equal(loader.getIndex(), null);
    });

    it('has empty matchers when file does not exist', () => {
      assert.equal(loader.getMatchers().size, 0);
    });
  });

  // ─── Test 3: Reload when mtime changes ───────────────────────────────────────
  describe('reload when mtime changes', () => {
    let tmpDir: string;
    let indexPath: string;
    let loader: EntityIndexLoader;

    before(() => {
      tmpDir = makeTmpDir();
      indexPath = path.join(tmpDir, 'entity-index.json');
      const idx = makeValidIndex({ fileCount: 1 });
      fs.writeFileSync(indexPath, JSON.stringify(idx), 'utf8');
      loader = new EntityIndexLoader(indexPath);
    });

    after(() => {
      loader.stopWatcher();
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('initially has fileCount=1', () => {
      assert.equal(loader.getIndex()!.fileCount, 1);
    });

    it('reloads when load() is called after file changes', () => {
      // Simulate file change by writing new content
      const updated = makeValidIndex({ fileCount: 99 });
      // Force a different mtime by advancing time slightly
      const newContent = JSON.stringify(updated);
      fs.writeFileSync(indexPath, newContent, 'utf8');
      // Manually bump mtime to ensure it's different (in case filesystem has low precision)
      const futureTime = new Date(Date.now() + 2000);
      fs.utimesSync(indexPath, futureTime, futureTime);

      // Call load() directly (simulates what checkAndReload would do)
      loader.load();
      assert.equal(loader.getIndex()!.fileCount, 99);
    });
  });

  // ─── Test 4: Build matchers with word-boundary regex ─────────────────────────
  describe('matchers', () => {
    let tmpDir: string;
    let indexPath: string;
    let loader: EntityIndexLoader;

    before(() => {
      tmpDir = makeTmpDir();
      indexPath = path.join(tmpDir, 'entity-index.json');
      const idx = makeValidIndex();
      fs.writeFileSync(indexPath, JSON.stringify(idx), 'utf8');
      loader = new EntityIndexLoader(indexPath);
    });

    after(() => {
      loader.stopWatcher();
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('builds matchers for entities with length >= 2', () => {
      const matchers = loader.getMatchers();
      assert.ok(matchers.has('arcadia'), 'should have arcadia matcher');
      assert.ok(matchers.has('alex'), 'should have alex matcher');
      assert.ok(matchers.has('acceleration zones'), 'should have multi-word matcher');
    });

    it('matchers are RegExp instances', () => {
      const matchers = loader.getMatchers();
      const m = matchers.get('arcadia');
      assert.ok(m instanceof RegExp);
    });

    it('matchers use word-boundary anchors', () => {
      const matchers = loader.getMatchers();
      const m = matchers.get('alex')!;
      assert.match(m.source, /\\b/);
    });

    it('matchers are case-insensitive', () => {
      const matchers = loader.getMatchers();
      const m = matchers.get('arcadia')!;
      assert.ok(m.flags.includes('i'), 'should be case-insensitive');
    });

    it('matchers match actual text', () => {
      const matchers = loader.getMatchers();
      const m = matchers.get('alex')!;
      assert.ok(m.test('Meeting with PersonA tomorrow'));
      assert.ok(m.test('alex was here'));
      assert.ok(!m.test('entropy')); // not a word boundary match
    });

    it('matchers escape special regex chars', () => {
      // Entity with regex special chars
      const specialIdx = makeValidIndex({
        entities: {
          'c++': ['memory/cpp.md'],
          'node.js': ['memory/node.md'],
        },
        entityDisplayNames: {
          'c++': 'C++',
          'node.js': 'Node.js',
        },
        fileCount: 2,
      });
      const specialPath = path.join(tmpDir, 'special-index.json');
      fs.writeFileSync(specialPath, JSON.stringify(specialIdx), 'utf8');
      const specialLoader = new EntityIndexLoader(specialPath);
      const matchers = specialLoader.getMatchers();
      // Should not throw and should have matchers
      assert.ok(matchers.has('c++'));
      assert.ok(matchers.has('node.js'));
      specialLoader.stopWatcher();
    });
  });

  // ─── Test 5: Skip entities shorter than 2 chars ──────────────────────────────
  describe('entity min length', () => {
    let tmpDir: string;
    let indexPath: string;
    let loader: EntityIndexLoader;

    before(() => {
      tmpDir = makeTmpDir();
      indexPath = path.join(tmpDir, 'entity-index.json');
      const idx = makeValidIndex(); // includes 'a' (length 1)
      fs.writeFileSync(indexPath, JSON.stringify(idx), 'utf8');
      loader = new EntityIndexLoader(indexPath);
    });

    after(() => {
      loader.stopWatcher();
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('does NOT build a matcher for single-char entity "a"', () => {
      const matchers = loader.getMatchers();
      assert.ok(!matchers.has('a'), 'single-char entity should be skipped');
    });

    it('DOES build matchers for 2+ char entities', () => {
      const matchers = loader.getMatchers();
      assert.ok(matchers.has('alex'));
      assert.ok(matchers.has('arcadia'));
    });
  });

  // ─── startWatcher / stopWatcher smoke test ────────────────────────────────────
  describe('watcher lifecycle', () => {
    let tmpDir: string;
    let indexPath: string;
    let loader: EntityIndexLoader;

    before(() => {
      tmpDir = makeTmpDir();
      indexPath = path.join(tmpDir, 'entity-index.json');
      fs.writeFileSync(indexPath, JSON.stringify(makeValidIndex()), 'utf8');
      loader = new EntityIndexLoader(indexPath);
    });

    after(() => {
      fs.rmSync(tmpDir, { recursive: true });
    });

    it('startWatcher and stopWatcher do not throw', () => {
      assert.doesNotThrow(() => loader.startWatcher());
      assert.doesNotThrow(() => loader.stopWatcher());
    });

    it('stopWatcher is idempotent (safe to call twice)', () => {
      assert.doesNotThrow(() => loader.stopWatcher());
    });
  });
});
