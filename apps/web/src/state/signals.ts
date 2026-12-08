// The only module that imports the Signals polyfill. The TC39 proposal is at
// Stage 1; a proposal revision should change this file and nothing else.
import { Signal } from 'signal-polyfill';

export { Signal };

export interface ReadonlySignal<T> {
  get(): T;
}

export function state<T>(initial: T): Signal.State<T> {
  return new Signal.State(initial);
}

/** `equals` (default Object.is) decides when dependents see a new value. */
export function computed<T>(
  fn: () => T,
  options?: { readonly equals?: (a: T, b: T) => boolean },
): Signal.Computed<T> {
  return options?.equals
    ? new Signal.Computed(fn, { equals: options.equals })
    : new Signal.Computed(fn);
}
