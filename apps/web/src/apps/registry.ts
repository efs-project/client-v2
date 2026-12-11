// The apps this build ships. Each loads lazily; the first is the default for an empty route.
import type { AppDescriptor } from '../shell/apps.ts';

export const APPS: readonly AppDescriptor[] = [
  {
    id: 'files',
    title: 'app.files.title',
    // The word fold's data (efs/fold/1, the SDK's own chunk) loads beside the app: the app reads
    // links with the SDK's synchronous parseLink, which can't fold a non-ASCII word until it has.
    // A failed load doesn't stop the app: such a link then says so (target.ts).
    load: async () => {
      const [m] = await Promise.all([
        import('./files/entry.ts'),
        import('@efs/sdk/links').then((l) => l.loadWordFold()).catch(() => undefined),
      ]);
      return m.entry;
    },
  },
];
