// The seed's IPFS recipe (content.ts IPFS_RECIPE, efs-seed-unixfs/1) computes the CID Kubo gives a
// file, with no IPFS node. Every expected CID below was produced by Kubo 0.43.1
// (/opt/homebrew/bin/ipfs) in a throwaway repo, `IPFS_PATH=<new dir> ipfs init --profile=test`,
// with `ipfs add --only-hash -Q <flags> <file>`: no daemon, nothing added for real. The files were
// written by the same generators as below (zeros, pseudoBytes), so each case is its bytes' length
// and seed. Unless a case says otherwise the flags are the recipe's three original ones,
// `--cid-version=1 --raw-leaves --chunker=size-1048576`; for every real-size case Kubo gave the same
// CID with the full IPFS_ADD_FLAGS (adding --max-file-links=174 --trickle=false --hash=sha2-256).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  externalProblem,
  IPFS_ADD_FLAGS,
  IPFS_RECIPE,
  type IpfsLeaf,
  ipfsCidOf,
  rawCidOf,
  unixfsRootOf,
} from './content.ts';

const MiB = 1024 * 1024;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();
const hex = (b: Uint8Array) => sha(b).toString('hex');

/** `total` bytes of xorshift32 from `seed`, in pieces of `piece` (the stream is the same for any piece). */
function* pseudoBytes(total: number, seed: number, piece = MiB): Generator<Uint8Array> {
  let x = seed >>> 0 || 1;
  for (let at = 0; at < total; at += piece) {
    const n = Math.min(piece, total - at);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      x ^= x << 13;
      x >>>= 0;
      x ^= x >>> 17;
      x ^= x << 5;
      x >>>= 0;
      out[i] = x & 0xff;
    }
    yield out;
  }
}
const pseudo = (total: number, seed: number): Uint8Array => {
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of pseudoBytes(total, seed)) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const zeros = (n: number) => new Uint8Array(n);

/** The leaves of `total` zero bytes: every full chunk is the same, so it is hashed once. */
const zeroLeaves = (total: number): IpfsLeaf[] => {
  const full = { sha256: sha(new Uint8Array(MiB)), size: MiB };
  const out: IpfsLeaf[] = Array.from({ length: Math.floor(total / MiB) }, () => full);
  if (total % MiB) out.push({ sha256: sha(new Uint8Array(total % MiB)), size: total % MiB });
  return out;
};

describe("the seed's IPFS recipe (efs-seed-unixfs/1)", () => {
  it('is one versioned recipe, and its add flags pin every parameter Kubo would take from its config', () => {
    expect(IPFS_RECIPE).toEqual({
      id: 'efs-seed-unixfs/1',
      cidVersion: 1,
      hash: 'sha2-256',
      rawLeaves: true,
      chunkSize: 1048576,
      layout: 'balanced',
      maxLinks: 174,
      wrapWithDirectory: false,
      mode: false,
      mtime: false,
      inline: false,
    });
    expect(IPFS_ADD_FLAGS).toEqual([
      '--cid-version=1',
      '--raw-leaves',
      '--chunker=size-1048576',
      '--max-file-links=174',
      '--trickle=false',
      '--hash=sha2-256',
    ]);
  });

  it('the generators make the bytes the Kubo files held (their sha256, from shasum -a 256)', () => {
    expect(hex(pseudo(MiB + 1, 1))).toBe(
      'a42e8837507527c0c3b45d4dff28de9f69c52613c65ee3d9329e521c9a81ba50',
    );
    expect(hex(pseudo(2 * MiB, 1))).toBe(
      'c728b72ff5482d27ce6d5f5cf8c1199e551a0ed77d5dac2959da8a806cb4c534',
    );
    expect(hex(pseudo(30000, 7))).toBe(
      'a52a814042cbc0c331759da1a382f018eccc447c8386e7714694bdab646205d5',
    );
  });

  // One chunk or less: one raw block, the CID it always was (rawCidOf of the sha256).
  it.each([
    ['0 bytes', 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku', () => zeros(0)],
    ['1 byte', 'bafkreif3oielzg25pqcpci3kqkqasos6gp2aii6vxkguezxxbewdxjb3mi', () => pseudo(1, 1)],
    [
      '1000 bytes',
      'bafkreihz3tz4xjsflrlpu2upwh24zq2sxvm3banrmfca7v3ifrrzucjh6u',
      () => pseudo(1000, 1),
    ],
    [
      '1 MiB of zeros',
      'bafkreibq4fevl27rgurgnxbp7adh42aqiyd6ouflxhj3gzmcxcxzbh6lla',
      () => zeros(MiB),
    ],
    ['1 MiB', 'bafkreiewxjbsexvbwrar3pt2gx2rpwfna6qs5f4djgxbr7aixsftjzx7ky', () => pseudo(MiB, 1)],
  ])('%s is one raw block, unchanged: %s', (_, cid, make) => {
    const bytes = make();
    expect(ipfsCidOf(bytes)).toBe(cid);
    expect(rawCidOf(sha(bytes))).toBe(cid);
    expect(externalProblem(`ipfs://${cid}`, bytes)).toBeUndefined();
  });

  it.each([
    [
      '1 MiB + 1 of zeros',
      'bafybeihd4yzq7n5umhjngdum4r6k2to7egxfkf2jz6thvwzf6djus22cmq',
      () => zeros(MiB + 1),
    ],
    [
      '1 MiB + 1',
      'bafybeiajgfmvqxiq7txtwd44ygvpmhw6ntf3qqwdnjths7ns7lycxscjfi',
      () => pseudo(MiB + 1, 1),
    ],
    [
      '2 MiB of zeros',
      'bafybeiam7fzx7ebtpwnfqb4tfhcthbgihdavyir433y6dd5jjy37dftd4e',
      () => zeros(2 * MiB),
    ],
    [
      '2 MiB',
      'bafybeigobhneobelhg3qf7plxohm2zz6qraomajlcec5cwmkiflsfgoh5y',
      () => pseudo(2 * MiB, 1),
    ],
  ])('%s is a UnixFS root over its raw chunks: %s', (_, cid, make) => {
    const bytes = make();
    expect(ipfsCidOf(bytes)).toBe(cid);
    expect(externalProblem(`ipfs://${cid}`, bytes)).toBeUndefined();
  });

  // Small chunks and a small width on both sides (Kubo's --chunker=size-N --max-file-links=W), so the
  // tree has two, three and four levels with a few KiB of bytes.
  it.each([
    [
      '4 chunks: one full level',
      1024,
      7,
      256,
      4,
      'bafybeibcl6qiughvcoywxd6yjxpl72xq37zysefsh2oi3ssk3kqd4soqk4',
    ],
    [
      '4 chunks + 1 byte: two levels',
      1025,
      7,
      256,
      4,
      'bafybeidrtwdipx4ypm6mpj6qtlgnzvvtzveadrqhvm2l6kuh7rbhjxvywm',
    ],
    [
      '16 chunks: two full levels',
      4096,
      7,
      256,
      4,
      'bafybeigeoyudzpbjvz2oqat7bxad5bshchixesmktmqbwtx5estlqactpa',
    ],
    [
      '16 chunks + 1 byte: three levels',
      4097,
      7,
      256,
      4,
      'bafybeidjiufogqln4ryu6s4culhioam4cxbmicahzu4eit2vc6tc6fvta4',
    ],
    [
      '118 chunks: four levels, the last subtree part-full',
      30000,
      7,
      256,
      4,
      'bafybeihdke4n5z4k4bibgocacqwbtfalh4dyinz5svcb5eqqpio3k4psdm',
    ],
    [
      '10 chunks of 100, width 3: three levels',
      1000,
      9,
      100,
      3,
      'bafybeifmo3dt5slmkr5rude3sg5hbcgujunzzaaryirzjycm2z25yjhxjq',
    ],
    [
      '5 chunks, width 2: a single-child chain at the end',
      1025,
      7,
      256,
      2,
      'bafybeif6zyegsifb3dxesfiawjepo2apydstele5tasyhlgaw3d63wsst4',
    ],
  ])(
    '%s (%i bytes, seed %i, --chunker=size-%i --max-file-links=%i): %s',
    (_, n, seed, chunkSize, maxLinks, cid) => {
      expect(ipfsCidOf(pseudo(n, seed), { chunkSize, maxLinks })).toBe(cid);
    },
  );

  it('16 chunks + 1 byte of zeros, three levels (--chunker=size-256 --max-file-links=4)', () => {
    expect(ipfsCidOf(zeros(4097), { chunkSize: 256, maxLinks: 4 })).toBe(
      'bafybeica6ipknzg4a76rfhw2b6246zkbyti76evjdltqleet5qk5tga24m',
    );
  });

  // The width boundary at the recipe's own sizes, for uniform bytes: 174 chunks fill one node; one
  // byte more makes a second level. Nothing is allocated or hashed at 174 MiB: every full chunk of
  // zeros has one sha256, hashed once (zeroLeaves), and the leaves go straight to the tree.
  it('174 MiB of zeros is one node of 174 links; 174 MiB + 1 is two levels', () => {
    expect(unixfsRootOf(zeroLeaves(174 * MiB))).toBe(
      'bafybeiehkrmqsoci5u5g4pzahfhb64hzyg4wtn62vjewazp5zjcngoifca',
    );
    // Codex's reference vector too (Kubo 0.43.1, default width and --max-file-links=174 agree).
    expect(unixfsRootOf(zeroLeaves(174 * MiB + 1))).toBe(
      'bafybeibvh2wc7n5urwrvmv7nxmk2htrwz3mqqs4ulqcnzwpxtpxoer6xmu',
    );
  });

  // The same bytes at width 1024 (IPIP-0499's unixfs-v1-2025 profile; Kubo 0.43.1 with
  // --max-file-links=1024): one node, so another root, which the recipe never gives.
  it("174 MiB + 1 of zeros at width 1024 is Kubo's other root, not the recipe's", () => {
    const leaves = zeroLeaves(174 * MiB + 1);
    const wide = unixfsRootOf(leaves, 1024);
    expect(wide).toBe('bafybeig2onvy7vgaim7t6m3m3z6u7hnzba5yoclhuj7b2qijcg5njfotcm');
    expect(unixfsRootOf(leaves)).not.toBe(wide);
  });

  // The width boundary with pseudo-random bytes, in small chunks at the recipe's width (174), so the
  // order of 174 distinct links counts: 174 chunks of 64 bytes, and one byte more. Kubo 0.43.1:
  //   ipfs add --only-hash -Q --cid-version=1 --raw-leaves --chunker=size-64 --max-file-links=174 \
  //     --trickle=false --hash=sha2-256 <file>
  // (and with --max-file-links=1024 for the wide root).
  it('174 pseudo-random chunks are one node; one byte more is two levels, at width 174', () => {
    const at = { chunkSize: 64, maxLinks: 174 };
    expect(ipfsCidOf(pseudo(174 * 64, 5), at)).toBe(
      'bafybeie32jl5rlk66j5yjig77ekjgcfkoau6v4ved5czfbgmy7risximem',
    );
    const over = pseudo(174 * 64 + 1, 5);
    expect(hex(over)).toBe('c231a0b3f20b0c9559cc81f5d0755212aa9e089a6bbcf8c6ed41d578f4c01282');
    expect(ipfsCidOf(over, at)).toBe('bafybeihyvktkaj4k744tvkwfdtfye2y77owa5tqbnt7souooqjry2s4vxm');
    expect(ipfsCidOf(over, { chunkSize: 64, maxLinks: 1024 })).toBe(
      'bafybeiew35swluj2qxgxvan6l3pfwisd3g6qas7c2c3m2gdej5vpzi3lv4',
    );
  });

  // The validator refuses a root of another width for real-size bytes: 2 MiB + 1 is three chunks,
  // one node at width 174 and two levels at width 2. Kubo 0.43.1, `ipfs add --only-hash -Q
  // --cid-version=1 --raw-leaves --chunker=size-1048576 --trickle=false --hash=sha2-256` with
  // --max-file-links=174 (the recipe) and with --max-file-links=2.
  it('refuses the same bytes added at another width: another recipe, another CID', () => {
    const bytes = pseudo(2 * MiB + 1, 1);
    expect(hex(bytes)).toBe('e2fec59ffc3699f505292cfce48aaf4fec926606822294cb936c03b48c7b976f');
    const recipe = 'bafybeigeicwwh2sivwcm2pfyt5otgjzhozubqlzezjw4kqzjla2o5rq544';
    expect(externalProblem(`ipfs://${recipe}`, bytes)).toBeUndefined();
    expect(
      externalProblem('ipfs://bafybeiefiwbe4djvo6fa6dk6in2rzc3h74ocrj73b7eujclmvxcmkpggxy', bytes),
    ).toMatch(
      new RegExp(
        `the CID is not these bytes as this seed adds them \\(efs-seed-unixfs/1: CIDv1, raw leaves, 1048576-byte chunks, balanced, 174 links per node\\), whose root is ${recipe}\\..*this seed re-pins by its one recipe`,
      ),
    );
  });

  it('refuses other ways to add one block of bytes: dag-pb leaves and CIDv0 (Kubo 0.43.1)', () => {
    const bytes = pseudo(1000, 1);
    // `ipfs add --only-hash -Q --cid-version=1 --raw-leaves=false`: a dag-pb node for one block.
    expect(
      externalProblem('ipfs://bafybeigmy4olfggk6x2irvjwa4qzowdasjchv2i2wh5lpx723ieh63iadm', bytes),
    ).toMatch(/a dag-pb CID for a file of one chunk/);
    // `ipfs add --only-hash -Q --cid-version=0`.
    expect(externalProblem('ipfs://Qmc81yYH8tpzp8D9UsmtjH3L6a8ErZ3JcYT4V5HyB7qLnW', bytes)).toMatch(
      /a CIDv0/,
    );
    // `ipfs add --only-hash -Q -w <recipe's three flags>` of 1 MiB + 1: the wrapping directory.
    expect(
      externalProblem(
        'ipfs://bafybeih3o5pvoxx65lsqgwiros42w3kjyrjxfufwyd4zis527or4lhcs6e',
        pseudo(MiB + 1, 1),
      ),
    ).toMatch(/the CID is not these bytes as this seed adds them/);
    // `--chunker=size-256 --max-file-links=4 --trickle` of the 30000 bytes: trickle, not balanced.
    expect(ipfsCidOf(pseudo(30000, 7), { chunkSize: 256, maxLinks: 4 })).not.toBe(
      'bafybeiazubhp4exgzqrdxbckkkeuzcxalcvjjqrxed5ir62x7p4ojaoyiy',
    );
  });

  it('takes only sizes and widths that make a tree', () => {
    expect(() => ipfsCidOf(zeros(10), { chunkSize: 0 })).toThrow(/chunkSize/);
    expect(() => ipfsCidOf(zeros(10), { maxLinks: 1 })).toThrow(/maxLinks/);
    expect(() => unixfsRootOf([])).toThrow(/at least one chunk/);
  });
});

// The first file over 1 MiB: Lunatic Fringe, a single-file HTML game of 1,418,653 bytes from the
// content catalog (efs-project/content origin/main 00c8c822, datasets/web-games/lunatic-fringe.html),
// not committed here. Kubo 0.43.1, `ipfs add --only-hash -Q` with the recipe's three flags and with
// all of IPFS_ADD_FLAGS: bafybeiag5bcslk6cpfopylskwpfqv7wuunutcr4ptas2lqek47seqizbmi. Its two
// chunks' sha256 (shasum -a 256 of `head -c 1048576` and `tail -c +1048577`) give the root here
// with no file; with EFS_SEED_GAME_FILE set to the file, the bytes give it too.
const GAME = {
  cid: 'bafybeiag5bcslk6cpfopylskwpfqv7wuunutcr4ptas2lqek47seqizbmi',
  size: 1418653,
  sha256: 'c5b821c035fee1ec632a521853f3c6b9dc38e9b19515ac98962fc3e6aeed21ea',
  leaves: [
    ['a48788749c8f2c71b60e2a1f9fb3a92ff741f63a339efba5f9f2028b60bb3523', 1048576],
    ['99b10b26ae539983d661896002350beac872db77f8b6c232b099ea790ea0a3a2', 370077],
  ] as const,
};
const GAME_FILE = process.env.EFS_SEED_GAME_FILE;

describe('the 1,418,653-byte game (Lunatic Fringe)', () => {
  it("its two chunks give Kubo's root", () => {
    const leaves = GAME.leaves.map(([h, size]) => ({ sha256: Buffer.from(h, 'hex'), size }));
    expect(unixfsRootOf(leaves)).toBe(GAME.cid);
  });
  it.skipIf(!GAME_FILE)('its bytes give it too (EFS_SEED_GAME_FILE)', () => {
    const bytes = new Uint8Array(readFileSync(GAME_FILE as string));
    expect(bytes.length).toBe(GAME.size);
    expect(hex(bytes)).toBe(GAME.sha256);
    expect(ipfsCidOf(bytes)).toBe(GAME.cid);
    expect(externalProblem(`ipfs://${GAME.cid}`, bytes)).toBeUndefined();
  });
});
