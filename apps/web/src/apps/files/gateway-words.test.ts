import { describe, expect, it } from 'vitest';
import type { GatewayRequest } from '../../shell/gateway-activity.ts';
import { gatewayName, gatewayTries, isHtml, waitingOn } from './gateway-words.ts';

const FILEBASE = 'https://ipfs.filebase.io';
const PINATA = 'https://gateway.pinata.cloud';
const req = (seq: number, origin: string, end?: GatewayRequest['end']): GatewayRequest =>
  end === undefined ? { seq, origin } : { seq, origin, end };

describe('what the Preview says about the gateways a read tried', () => {
  it('names the gateway a read is waiting on: the latest with no answer', () => {
    expect(waitingOn([])).toBeUndefined();
    expect(waitingOn([req(0, FILEBASE, { status: 504 }), req(1, PINATA)])?.origin).toBe(PINATA);
    expect(waitingOn([req(0, FILEBASE), req(1, PINATA, { status: 403 })])?.origin).toBe(FILEBASE);
  });

  it('says why each gateway failed, in order, once each, from statuses and the SDK outcome', () => {
    const tries = gatewayTries(
      [req(0, FILEBASE), req(1, PINATA, { status: 429 })],
      [
        { location: FILEBASE, outcome: 'FAILED' },
        { location: PINATA, outcome: 'FAILED' },
      ],
      'text/plain',
    );
    expect(tries).toEqual([
      { origin: FILEBASE, why: 'timeout' },
      { origin: PINATA, why: 'busy' },
    ]);
  });

  it("Pinata's 403 on a web page is its HTML refusal; on anything else it's a plain refusal", () => {
    const pinata403 = [req(0, PINATA, { status: 403 })];
    const failed = [{ location: PINATA, outcome: 'FAILED' as const }];
    expect(gatewayTries(pinata403, failed, 'text/html; charset=utf-8')).toEqual([
      { origin: PINATA, why: 'refusesHtml' },
    ]);
    expect(gatewayTries(pinata403, failed, 'image/png')).toEqual([
      { origin: PINATA, why: 'refused' },
    ]);
    // Another gateway's 403 is never called Pinata's rule.
    expect(gatewayTries([req(0, FILEBASE, { status: 403 })], [], 'text/html')).toEqual([
      { origin: FILEBASE, why: 'refused' },
    ]);
  });

  it('maps every other answer to its words, and leaves out the one that delivered', () => {
    const tries = gatewayTries(
      [
        req(0, 'https://a.example', { status: 404 }),
        req(1, 'https://b.example', { status: 500 }),
        req(2, 'https://c.example', { failed: 'network' }),
        req(3, 'https://d.example', { status: 200 }),
        req(4, 'https://e.example', { status: 200 }),
        req(5, 'https://f.example', { status: 200 }),
        req(6, 'https://g.example', { status: 200 }),
        req(7, 'https://h.example', { failed: 'stopped' }),
      ],
      [
        { location: 'https://d.example', outcome: 'MISMATCH' },
        { location: 'https://e.example', outcome: 'TOO_LARGE' },
        { location: 'https://f.example', outcome: 'FAILED' },
        { location: 'https://g.example', outcome: 'VERIFIED' },
      ],
      undefined,
    );
    expect(tries.map((t) => t.why)).toEqual([
      'missing',
      'error',
      'unreachable',
      'mismatch',
      'tooLarge',
      'cutOff',
    ]);
  });

  it('names a gateway by its label in the lists, else by host; knows a web page', () => {
    const lists = [[{ url: 'https://ipfs.filebase.io/', label: 'Filebase', enabled: true }]];
    expect(gatewayName(FILEBASE, lists)).toBe('Filebase');
    expect(gatewayName(PINATA, lists)).toBe('gateway.pinata.cloud');
    expect(isHtml('text/html')).toBe(true);
    expect(isHtml('application/xhtml+xml; charset=utf-8')).toBe(true);
    expect(isHtml('text/plain')).toBe(false);
    expect(isHtml(undefined)).toBe(false);
  });
});
