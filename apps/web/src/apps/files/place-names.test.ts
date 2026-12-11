import type { Efs, Lens } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import { createScope } from '../../platform/scope.ts';
import type { NetworkState } from '../../shell/network-state.ts';
import { state } from '../../state/signals.ts';
import {
  createPlaceNames,
  homeText,
  homeTitle,
  leafPaths,
  type NameContext,
  type PathLabelsRead,
  rootName,
  rootText,
  shownPathText,
  wordsTitle,
} from './place-names.ts';

const efs = {} as Efs;
const lens = {} as Lens;
const ctx = (key = 'reader-a|en'): NameContext => ({ efs, lens, langs: ['en'], key });

/** Labels by path ("clouds" → "Clouds ☁️"); the rest named by their word. */
function reads(labels: Record<string, string>, fail: readonly string[] = []) {
  const calls: string[] = [];
  const read: PathLabelsRead = async (_efs, words) => {
    calls.push(words.join('/'));
    if (fail.includes(words.join('/'))) return undefined;
    return words.map((_word, i) => {
      const label = labels[words.slice(0, i + 1).join('/')];
      return label ? { text: label, by: '0xauthor', lang: 'en' } : null;
    });
  };
  return { read, calls };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(labels: Record<string, string>, fail: readonly string[] = []) {
  const scope = createScope();
  const context = state<NameContext | undefined>(ctx());
  const edits = state(0);
  const r = reads(labels, fail);
  const names = createPlaceNames({ context, edits, scope, read: r.read });
  return { names, context, edits, calls: r.calls, scope };
}

describe('place names', () => {
  it('a labelled place shows its label; an unlabelled word stays the word', async () => {
    const { names } = setup({ clouds: 'Clouds ☁️' });
    // Before the read: the words.
    expect(names.segments(['clouds', 'cirrus']).map((s) => s.name)).toEqual(['clouds', 'cirrus']);
    await flush();
    const shown = names.segments(['clouds', 'cirrus']);
    expect(shown.map((s) => s.name)).toEqual(['Clouds ☁️', 'cirrus']);
    expect(shown.map((s) => s.labelled)).toEqual([true, false]);
    // Who set it travels with the name (a property's author).
    expect(shown.map((s) => s.by)).toEqual(['0xauthor', undefined]);
    // The words stay one hover away; the links keep them (s.word).
    expect(shown.map((s) => s.word)).toEqual(['clouds', 'cirrus']);
    expect(wordsTitle(shown)).toBe('/clouds/cirrus');
    expect(shownPathText(shown)).toBe('/Clouds ☁️/cirrus');
  });

  it('batches one turn: a path asked with a longer one is read by the longer one only', async () => {
    const { names, calls } = setup({});
    names.segments(['a']);
    names.segments(['a', 'b']);
    names.segments(['a', 'b', 'c']);
    names.segments(['x']);
    names.segments(['a', 'b']);
    await flush();
    expect(calls).toEqual(['a/b/c', 'x']);
    // Every prefix is known from that read: nothing more is read.
    names.segments(['a']);
    names.segments(['a', 'b']);
    await flush();
    expect(calls).toEqual(['a/b/c', 'x']);
  });

  it('leafPaths drops a prefix of another, and repeats', () => {
    expect(leafPaths([['a'], ['a', 'b'], ['a', 'b'], ['c'], []])).toEqual([['a', 'b'], ['c']]);
  });

  it('a failed read shows the words, and is not read again until something changes', async () => {
    const { names, calls, edits } = setup({ p: 'P' }, ['p']);
    names.segments(['p']);
    await flush();
    expect(names.segments(['p'])[0]?.name).toBe('p');
    await flush();
    expect(calls).toEqual(['p']);
    edits.set(1);
    names.segments(['p']);
    await flush();
    expect(calls).toEqual(['p', 'p']);
  });

  it('a label save reads the names on screen again, showing the old names meanwhile', async () => {
    const labels: Record<string, string> = { clouds: 'Clouds' };
    const { names, edits, calls } = setup(labels);
    names.segments(['clouds']);
    await flush();
    labels.clouds = 'Clouds ☁️';
    edits.set(1);
    expect(names.segments(['clouds'])[0]?.name).toBe('Clouds');
    await flush();
    expect(names.segments(['clouds'])[0]?.name).toBe('Clouds ☁️');
    expect(calls).toEqual(['clouds', 'clouds']);
  });

  it('another reader starts again from the words', async () => {
    const { names, context } = setup({ clouds: 'Clouds' });
    names.segments(['clouds']);
    await flush();
    context.set(ctx('reader-b|en'));
    expect(names.segments(['clouds'])[0]?.name).toBe('clouds');
    await flush();
    expect(names.segments(['clouds'])[0]?.name).toBe('Clouds');
  });

  it('no session: words, and nothing read', async () => {
    const { names, context, calls } = setup({ clouds: 'Clouds' });
    context.set(undefined);
    expect(names.segments(['clouds'])[0]?.name).toBe('clouds');
    await names.load([['clouds']]);
    expect(calls).toEqual([]);
  });

  it('load resolves once the paths are named, in one batch', async () => {
    const { names, calls, scope } = setup({ 'a/b': 'B' });
    const reading: boolean[] = [];
    await names.load([['a'], ['a', 'b'], ['c']]);
    reading.push(names.reading.get());
    expect(calls).toEqual(['a/b', 'c']);
    expect(names.segments(['a', 'b'])[1]?.name).toBe('B');
    expect(reading).toEqual([false]);
    // Already known: resolves at once, reads nothing.
    await names.load([['a']]);
    expect(calls).toEqual(['a/b', 'c']);
    scope.dispose();
  });

  it('load resolves when its signal aborts', async () => {
    const scope = createScope();
    const never: PathLabelsRead = () => new Promise(() => {});
    const names = createPlaceNames({
      context: state<NameContext | undefined>(ctx()),
      edits: state(0),
      scope,
      read: never,
    });
    const stop = new AbortController();
    const done = names.load([['a']], stop.signal);
    stop.abort();
    await expect(done).resolves.toBeUndefined();
  });
});

describe('a home', () => {
  const A = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
  function homeSetup(answer: Record<string, 'Alice' | null | undefined>) {
    const calls: string[] = [];
    const names = createPlaceNames({
      context: state<NameContext | undefined>(ctx()),
      edits: state(0),
      scope: createScope(),
      readHome: async (_efs, address) => {
        calls.push(address);
        const text = answer[address];
        return text ? { text, by: '0xauthor', lang: 'en' } : text;
      },
    });
    return { names, calls };
  }

  it('shows its label, with the address one hover away; else its short address', async () => {
    const { names, calls } = homeSetup({ [A]: 'Alice' });
    expect(homeText(names.home(A))).toBe('0xf39f…2266');
    names.home(A.toUpperCase().replace('0X', '0x'));
    await flush();
    // One read per address, whatever its case.
    expect(calls).toEqual([A]);
    const home = names.home(A);
    expect(homeText(home)).toBe('Alice');
    expect(homeTitle(home)).toBe(A);
    expect(home.by).toBe('0xauthor');
  });

  it('an unlabelled or unreadable home is its short address', async () => {
    const B = `0x${'b'.repeat(40)}`;
    const { names } = homeSetup({ [A]: null, [B]: undefined });
    names.home(A);
    names.home(B);
    await flush();
    expect(homeText(names.home(A))).toBe('0xf39f…2266');
    expect(homeTitle(names.home(A))).toBeUndefined();
    expect(homeText(names.home(B))).toBe('0xbbbb…bbbb');
  });
});

describe('the root', () => {
  const t = ((id: string) => (id === 'files.location.root' ? 'Root' : id)) as never;
  it("is the network's label", () => {
    const network = {
      status: 'CONFIGURED',
      network: { definition: { label: 'Testnet' } },
      endpointLabel: 'x',
    } as unknown as NetworkState;
    expect(rootName(network, t)).toEqual({ text: 'Testnet', data: true });
  });
  it('is "Root" with no network to name it by', () => {
    expect(rootName({ status: 'NONE' }, t)).toEqual({ text: 'Root', data: false });
  });
  it('shows a hidden character in its bracket form, as text', () => {
    const network = {
      status: 'NO_ENDPOINTS',
      network: { definition: { label: 'Test\u202Enet' } },
    } as unknown as NetworkState;
    expect(rootText(rootName(network, t))).toBe('Test[U+202E]net');
  });
});
