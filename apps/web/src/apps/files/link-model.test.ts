import { describe, expect, it } from 'vitest';
import { checkLocator, fingerprint, hex, isHttps, isWeb3 } from './link-model.ts';

describe('a linked file: its address as typed, and its fingerprint made here', () => {
  // The SDK's rules, injected: here a stand-in that refuses whatever contains "bad", and calls a
  // host private when it starts "10.".
  const sdk = {
    checkLocator: (locator: string) => ({ ok: !locator.includes('bad') }),
    isPrivateHost: (hostname: string) => hostname.startsWith('10.'),
  };

  it("accepts this feature's schemes once the SDK says the address could be read", () => {
    expect(
      checkLocator('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', sdk),
    ).toBe('ok');
    expect(checkLocator('ar://bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U', sdk)).toBe('ok');
    expect(checkLocator('HTTPS://files.example.org/talk.mp4', sdk)).toBe('ok');
    expect(checkLocator('web3://0x012d9f8301561D51fD513077A1B8b8ab7F62181E:31337/a', sdk)).toBe(
      'ok',
    );
  });

  it('says what is wrong, in order: nothing yet, characters, another scheme, then the SDK', () => {
    expect(checkLocator('', sdk)).toBe('empty');
    expect(checkLocator('https://example.org/my file.mp4', sdk)).toBe('chars');
    expect(checkLocator('https://exämple.org/a', sdk)).toBe('chars');
    expect(checkLocator('http://files.example.org/a', sdk)).toBe('scheme');
    expect(checkLocator('ftp://files.example.org/a', sdk)).toBe('scheme');
    expect(checkLocator('ipfs://', sdk)).toBe('scheme');
    expect(checkLocator('ipfs://bad-cid', sdk)).toBe('shape');
  });

  it("a Swarm address is one of this feature's; the SDK's own rules are worded by the real check", async () => {
    const real = await import('@efs/sdk');
    const root = 'b09360f92e680471745d7e399f514c590b07609d741203f78ac021f03b4cdc9a';
    expect(checkLocator(`bzz://${root}/`, real)).toBe('ok');
    // An encrypted reference (address, then its key): never into a public, permanent record.
    expect(checkLocator(`bzz://${root}${root}/`, real)).toBe('encrypted');
    // A name can be pointed at other content later.
    expect(checkLocator('bzz://efs.eth/', real)).toBe('mutable');
    expect(checkLocator('bzz://abc/', real)).toBe('shape');
    expect(checkLocator('https://files.example.org/a#part', real)).toBe('unpublishable');
    // An IPNS key in CID form, like ipns://, is a pointer its owner moves (the locators.json rules).
    expect(
      checkLocator('ipfs://k51qzi5uqu5dg6lcd99r9gmb963kgugjinxxggwy7o93oagk3f2eg3qcjh7127', real),
    ).toBe('mutable');
  });

  it("a web3:// address is one of this feature's (PM D13); the SDK says which it could publish", async () => {
    const real = await import('@efs/sdk');
    const gateway = '0x012d9f8301561D51fD513077A1B8b8ab7F62181E';
    const revision = `~efs/r/0x${'ab'.repeat(32)}`;
    expect(checkLocator(`web3://${gateway}:31337/${revision}`, real)).toBe('ok');
    // Another chain is still an address: the read-back refuses it, with the SDK's reason.
    expect(checkLocator(`web3://${gateway}:1/${revision}`, real)).toBe('ok');
    // No chain id: which chain it means depends on the reader, so it can't be published.
    expect(checkLocator(`web3://${gateway}/${revision}`, real)).toBe('unpublishable');
    // A name can be pointed at another contract later.
    expect(checkLocator(`web3://efs.eth:1/${revision}`, real)).toBe('mutable');
  });

  it('refuses a web address on a private or local network before Review, as fetch would parse it', async () => {
    const real = await import('@efs/sdk');
    expect(checkLocator('https://10.0.0.7/file.bin', real)).toBe('private');
    expect(checkLocator('https://localhost:8443/a', real)).toBe('private');
    expect(checkLocator('https://printer.local/a', real)).toBe('private');
    // Loopback only once parsed: the check reads the host as fetch would.
    expect(checkLocator('https://127.1/a', real)).toBe('private');
    expect(checkLocator('https://0x7f.0.0.1/a', real)).toBe('private');
    expect(checkLocator('https://[::ffff:7f00:1]/a', real)).toBe('private');
    expect(checkLocator('https://192.168.1.20/a', real)).toBe('private');
    expect(checkLocator('https://files.example.org/a', real)).toBe('ok');
    // Only a web address names a host: carriers are read through the reader's own gateways.
    expect(
      checkLocator('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', real),
    ).toBe('ok');
    // The SDK's own refusal comes first (a credential is malformed, wherever it points).
    expect(checkLocator('https://10.0.0.7/bad', sdk)).toBe('shape');
    expect(checkLocator('https://10.0.0.7/a', sdk)).toBe('private');
  });

  it('is pending (no Review) until the SDK check has loaded', () => {
    expect(
      checkLocator('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', undefined),
    ).toBe('pending');
    expect(checkLocator('ftp://x', undefined)).toBe('scheme');
  });

  it('names web addresses (fetched only where readers allow the site)', () => {
    expect(isHttps('https://example.org/a')).toBe(true);
    expect(isHttps('ipfs://bafy')).toBe(false);
    expect(isWeb3('WEB3://0xabc:1/a')).toBe(true);
    expect(isWeb3('https://example.org/a')).toBe(false);
  });

  it('fingerprints with SHA-256 as 0x-prefixed lowercase hex, with the exact length', async () => {
    const abc = new TextEncoder().encode('abc');
    expect(await fingerprint(abc)).toEqual({
      length: 3n,
      sha256: '0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    });
    expect(hex(new Uint8Array([0, 15, 255]))).toBe('0x000fff');
  });
});
