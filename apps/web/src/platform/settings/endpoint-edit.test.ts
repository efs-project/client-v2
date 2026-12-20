import { describe, expect, it } from 'vitest';
import { applyEndpointEdit, type EndpointEdit, withEndpointEdit } from './endpoint-edit.ts';
import { DEFAULT_SETTINGS, type Endpoint, MAX_ENDPOINTS, type UserSettings } from './model.ts';

const MINE: Endpoint = { url: 'http://127.0.0.1:8545/', label: 'My node', enabled: true };
const EXAMPLE: Endpoint = { url: 'https://rpc.example.net/', label: 'Example RPC', enabled: true };
const THIRD: Endpoint = { url: 'https://node.example.org/', enabled: true };

/** The operator's list: what Settings draws while the person has no list of their own. */
const OPERATOR: readonly Endpoint[] = [MINE, EXAMPLE, THIRD];

const rpcsOf = (s: UserSettings) => s.network.overrides.testnet?.rpcs;

/**
 * Two presses drawn from the same render: each edit is saved in turn (OsState's queue hands each
 * updater the settings the save before it left), with no render in between.
 */
function twoPresses(first: EndpointEdit, second: EndpointEdit, start = DEFAULT_SETTINGS) {
  const save = (s: UserSettings, edit: EndpointEdit) =>
    withEndpointEdit(s, 'testnet', 'rpcs', OPERATOR, edit);
  return save(save(start, first), second);
}

describe('endpoint edits applied to the stored list (Issue 226)', () => {
  it('two toggles from the same render: both are off', () => {
    const s = twoPresses(
      { kind: 'enable', url: MINE.url, enabled: false },
      { kind: 'enable', url: EXAMPLE.url, enabled: false },
    );
    expect(rpcsOf(s)?.map((e) => [e.url, e.enabled])).toEqual([
      [MINE.url, false],
      [EXAMPLE.url, false],
      [THIRD.url, true],
    ]);
  });

  it('toggle, then move: the toggle stays and the move is of the same endpoint', () => {
    const s = twoPresses(
      { kind: 'enable', url: MINE.url, enabled: false },
      { kind: 'move', url: EXAMPLE.url, delta: -1 },
    );
    expect(rpcsOf(s)).toEqual([EXAMPLE, { ...MINE, enabled: false }, THIRD]);
  });

  it('move, then toggle by URL: the toggle reaches the endpoint pressed, where it is now', () => {
    const s = twoPresses(
      { kind: 'move', url: THIRD.url, delta: -1 },
      { kind: 'enable', url: EXAMPLE.url, enabled: false },
    );
    expect(rpcsOf(s)).toEqual([MINE, THIRD, { ...EXAMPLE, enabled: false }]);
  });

  it('remove, then toggle another: the removed one stays gone', () => {
    const s = twoPresses(
      { kind: 'remove', url: MINE.url },
      { kind: 'enable', url: EXAMPLE.url, enabled: false },
    );
    expect(rpcsOf(s)).toEqual([{ ...EXAMPLE, enabled: false }, THIRD]);
  });

  it('remove, then toggle or move the removed one: nothing (it is gone)', () => {
    for (const second of [
      { kind: 'enable', url: MINE.url, enabled: false },
      { kind: 'move', url: MINE.url, delta: 1 },
      { kind: 'remove', url: MINE.url },
    ] as const) {
      const s = twoPresses({ kind: 'remove', url: MINE.url }, second);
      expect(rpcsOf(s)).toEqual([EXAMPLE, THIRD]);
    }
  });

  it('two adds from the same render: both kept; the same one twice is kept once', () => {
    const a: Endpoint = { url: 'wss://a.example.org/', enabled: true };
    const b: Endpoint = { url: 'wss://b.example.org/', enabled: true };
    expect(rpcsOf(twoPresses({ kind: 'add', endpoint: a }, { kind: 'add', endpoint: b }))).toEqual([
      ...OPERATOR,
      a,
      b,
    ]);
    expect(rpcsOf(twoPresses({ kind: 'add', endpoint: a }, { kind: 'add', endpoint: a }))).toEqual([
      ...OPERATOR,
      a,
    ]);
  });

  it('an add to a full stored list does nothing', () => {
    const full = Array.from({ length: MAX_ENDPOINTS }, (_, i) => ({
      url: `https://n${i}.example.org/`,
      enabled: true,
    }));
    expect(
      applyEndpointEdit(full, {
        kind: 'add',
        endpoint: { url: 'https://x.example/', enabled: true },
      }),
    ).toBe(full);
  });

  it('toggle, then reset: the operator list again, and the other lists are kept', () => {
    const start: UserSettings = {
      ...DEFAULT_SETTINGS,
      network: {
        ...DEFAULT_SETTINGS.network,
        overrides: { testnet: { ipfsGateways: [THIRD] } },
      },
    };
    const s = twoPresses(
      { kind: 'enable', url: MINE.url, enabled: false },
      { kind: 'reset' },
      start,
    );
    expect(s.network.overrides.testnet).toEqual({ ipfsGateways: [THIRD] });
  });

  it('an edit that changes nothing gives the same settings back: no list of their own is made', () => {
    for (const edit of [
      { kind: 'enable', url: MINE.url, enabled: true },
      { kind: 'enable', url: 'https://gone.example/', enabled: false },
      { kind: 'move', url: MINE.url, delta: -1 },
      { kind: 'move', url: THIRD.url, delta: 1 },
      { kind: 'remove', url: 'https://gone.example/' },
      { kind: 'add', endpoint: MINE },
    ] as const) {
      expect(withEndpointEdit(DEFAULT_SETTINGS, 'testnet', 'rpcs', OPERATOR, edit)).toBe(
        DEFAULT_SETTINGS,
      );
    }
  });

  it('edits one network and one list only', () => {
    const start: UserSettings = {
      ...DEFAULT_SETTINGS,
      network: {
        ...DEFAULT_SETTINGS.network,
        overrides: { other: { rpcs: [THIRD] }, testnet: { lens: ['0x01'] } },
      },
    };
    const s = withEndpointEdit(start, 'testnet', 'ipfsGateways', [MINE], {
      kind: 'enable',
      url: MINE.url,
      enabled: false,
    });
    expect(s.network.overrides).toEqual({
      other: { rpcs: [THIRD] },
      testnet: { lens: ['0x01'], ipfsGateways: [{ ...MINE, enabled: false }] },
    });
  });
});
