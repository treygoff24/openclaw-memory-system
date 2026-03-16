import { describe, it } from 'node:test';
import assert from 'node:assert';
import { resolveRelationalContext, RelationalContext } from '../src/compaction/relational-pinning.js';

describe('resolveRelationalContext', () => {
  const defaultRecentTurns = 3;
  const authorizedSenders = ['123456', '789012', 'user_abc'];

  describe('Discord DM session key with authorized sender', () => {
    it('returns isPersonalDm: true for Discord DM session key with authorized sender', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:direct:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, true);
    });

    it('returns recentTurnsPreserve: 8 for personal DMs (default boost)', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:direct:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.recentTurnsPreserve, 8);
    });
  });

  describe('group channel session key', () => {
    it('returns isPersonalDm: false for group channel session key', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, false);
      assert.strictEqual(result.recentTurnsPreserve, defaultRecentTurns);
    });

    it('returns isPersonalDm: false for guild channel', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:guild:<YOUR_ID>:channel:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, false);
    });
  });

  describe('DM with non-authorized sender', () => {
    it('returns isPersonalDm: false for DM with non-authorized sender', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:direct:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, false);
      assert.strictEqual(result.recentTurnsPreserve, defaultRecentTurns);
    });
  });

  describe('empty inputs', () => {
    it('handles empty sessionKey', () => {
      const result = resolveRelationalContext({
        sessionKey: '',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, false);
      assert.strictEqual(result.recentTurnsPreserve, defaultRecentTurns);
    });

    it('handles undefined sessionKey', () => {
      const result = resolveRelationalContext({
        sessionKey: undefined as unknown as string,
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, false);
      assert.strictEqual(result.recentTurnsPreserve, defaultRecentTurns);
    });

    it('handles empty authorizedDmSenders', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:direct:<YOUR_ID>',
        authorizedDmSenders: [],
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, false);
      assert.strictEqual(result.recentTurnsPreserve, defaultRecentTurns);
    });
  });

  describe('custom personalDmRecentTurns value', () => {
    it('custom personalDmRecentTurns value is respected', () => {
      const customTurns = 12;
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:direct:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns,
        personalDmRecentTurns: customTurns
      });
      assert.strictEqual(result.isPersonalDm, true);
      assert.strictEqual(result.recentTurnsPreserve, customTurns);
    });
  });

  describe('custom dmPatterns', () => {
    it('custom dmPatterns are used for matching', () => {
      const customPatterns = ['private:', 'pm:'];
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:telegram:private:user_abc',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns,
        dmPatterns: customPatterns
      });
      assert.strictEqual(result.isPersonalDm, true);
      assert.strictEqual(result.recentTurnsPreserve, 8);
    });

    it('does not match when pattern not present', () => {
      const customPatterns = ['private:'];
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:direct:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns,
        dmPatterns: customPatterns
      });
      assert.strictEqual(result.isPersonalDm, false);
    });
  });

  describe('different session key formats', () => {
    it('works with agent:main:discord:direct:<YOUR_ID> format', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:direct:<YOUR_ID>',
        authorizedDmSenders: ['123'],
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, true);
    });

    it('works with telegram:direct:<YOUR_ID> format', () => {
      const result = resolveRelationalContext({
        sessionKey: 'telegram:direct:<YOUR_ID>',
        authorizedDmSenders: ['456'],
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, true);
    });

    it('works with slack direct message format', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:slack:direct:U789012',
        authorizedDmSenders: ['U789012'],
        defaultRecentTurns
      });
      assert.strictEqual(result.isPersonalDm, true);
    });
  });

  describe('returns defaultRecentTurns when not a personal DM', () => {
    it('returns defaultRecentTurns for non-DM sessions', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:channel:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.recentTurnsPreserve, defaultRecentTurns);
    });

    it('returns defaultRecentTurns for thread sessions', () => {
      const result = resolveRelationalContext({
        sessionKey: 'agent:main:discord:thread:<YOUR_ID>',
        authorizedDmSenders: authorizedSenders,
        defaultRecentTurns
      });
      assert.strictEqual(result.recentTurnsPreserve, defaultRecentTurns);
    });
  });
});