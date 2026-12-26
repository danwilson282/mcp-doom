import { describe, expect, it } from '@jest/globals';
import { agentName, agentText, NOBODY } from './agentName';

describe('agentName', () => {
  it('one name for a model, however it’s written', () => {
    for (const model of ['claude-opus-5-6', 'Claude Opus 5.6', 'opus 5.6', ' Opus  5.6 ', 'claude-opus-5-6-20261001', 'claude-opus-5-6[1m]', 'us.anthropic.claude-opus-5-6-v1:0', 'Claude Opus 5.6 (claude-opus-5-6)']) {
      expect([model, agentName({ model }).model]).toEqual([model, 'Opus 5.6']);
    }
    expect(agentName({ model: 'claude-fable-5' }).model).toBe('Fable 5');
    expect(agentName({ model: 'claude-haiku-4-5-20251001' }).model).toBe('Haiku 4.5');
  });

  it('leaves other makers’ names as they are, on one line and not too long', () => {
    expect(agentName({ model: ' some-model-2\nbeta ' }).model).toBe('some-model-2 beta');
    expect(agentName({ model: 'x'.repeat(200) }).model).toHaveLength(40);
  });

  it('effort in small letters; what isn’t known is null', () => {
    expect(agentName({ model: 'opus 5.6', effort: ' High ' })).toEqual({ model: 'Opus 5.6', effort: 'high' });
    expect(agentName({ model: '', effort: 'unknown' })).toEqual(NOBODY);
    expect(agentName({ effort: 'I don’t know' })).toEqual(NOBODY);
    expect(agentName({})).toEqual(NOBODY);
  });
});

it('agentText', () => {
  expect(agentText({ model: 'Opus 5.6', effort: 'high' })).toBe('Opus 5.6, high effort');
  expect(agentText({ model: 'Opus 5.6', effort: null })).toBe('Opus 5.6');
  expect(agentText({ model: null, effort: 'high' })).toBe('Unknown agent, high effort');
  expect(agentText(NOBODY)).toBe('Unknown agent');
});
