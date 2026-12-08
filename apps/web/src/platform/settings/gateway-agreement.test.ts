// The settings boundary and the SDK agree on gateways: every gateway the person can save is one
// the SDK accepts as it's handed over (its origin, session/reader.ts), so createEfs never throws
// MISUSE over a saved list (sdk-v2: "a bad entry is MISUSE"). The settings model is startup code
// and never imports the SDK, so the agreement is pinned here instead.
import { checkGatewayUrl } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import { CARRIERS, DEFAULT_GATEWAYS } from './carriers.ts';
import { checkEndpoint } from './model.ts';

const SAMPLES = [
  'https://bzz.limo/',
  'https://api.gateway.ethswarm.org',
  'https://gateway.example:8443/some/path?x=1#y',
  'https://ipfs.io/',
  'http://127.0.0.1:1633/',
  'http://localhost:1633',
  'http://[::1]:8080/',
  'http://192.168.1.10:1633/',
  'http://bee.example/',
  'ftp://bee.example/',
  'https://user:pass@bee.example/',
  'not a url',
];

describe('gateways: the settings boundary never accepts what the SDK refuses', () => {
  it('each gateway checkEndpoint keeps passes checkGatewayUrl as its origin', () => {
    const kept: string[] = [];
    for (const raw of SAMPLES) {
      const check = checkEndpoint(raw, 'gateway');
      if (check.status !== 'VALID') continue;
      kept.push(raw);
      const sdk = checkGatewayUrl(check.origin);
      expect(sdk.ok, `${raw} kept by settings, refused by the SDK`).toBe(true);
    }
    // The boundary is the stricter of the two: plain http only on loopback, never a LAN host, and
    // no IPv6 literal (the CSP can't allow one: shell.md).
    expect(kept).toEqual([
      'https://bzz.limo/',
      'https://api.gateway.ethswarm.org',
      'https://gateway.example:8443/some/path?x=1#y',
      'https://ipfs.io/',
      'http://127.0.0.1:1633/',
      'http://localhost:1633',
    ]);
  });

  it('every default gateway passes both, as given and as its origin', () => {
    for (const carrier of CARRIERS) {
      for (const { url } of DEFAULT_GATEWAYS[carrier]) {
        const check = checkEndpoint(url, 'gateway');
        expect(check.status, url).toBe('VALID');
        if (check.status === 'VALID') expect(checkGatewayUrl(check.origin).ok, url).toBe(true);
      }
    }
  });
});
