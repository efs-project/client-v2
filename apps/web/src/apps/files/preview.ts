// The Preview pane: one file's verified contents and the evidence for them. All logic is in
// preview-model.ts; this element only renders its states and the reader session's.

import type { Efs, Lens, WordDetail } from '@efs/sdk';
import type { Location, OpenedFile } from '@efs/sdk/files';
import { link } from '@efs/sdk/links';
import { formatSharedRoute } from '../../boot/route.ts';
import type { OwnerScope } from '../../platform/scope.ts';
import {
  CARRIERS,
  type Carrier,
  carrierOf,
  GATEWAY_TIMEOUT_MS,
  gatewaysOf,
} from '../../platform/settings/carriers.ts';
import {
  type GatewayKind,
  hasGateway,
  publicGatewayNames,
} from '../../platform/settings/public-gateways.ts';
import type { AppHost } from '../../shell/apps.ts';
import { CatchUpRetry } from '../../shell/catch-up.ts';
import { draftKey } from '../../shell/drafts.ts';
import type { GatewayRequest } from '../../shell/gateway-activity.ts';
import { openSettings } from '../../shell/network-indicator.ts';
import { readFloorReset } from '../../shell/read-floor.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { sharedGatewayNotice } from '../../shell/shared-gateway.ts';
import { effect } from '../../state/effect.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, keyed, nothing } from '../../ui/element.ts';
import { fileSize, fileSizeExact } from '../../ui/file-size.ts';
import { helpFace } from '../../ui/help.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { describeOutcome, NO_RECORD } from '../../ui/outcome.ts';
import { person } from '../../ui/person-element.ts';
import { tRich } from '../../ui/rich.ts';
import { labelParts, labelText, plainVisible, visible, wordParts } from '../../ui/visible-text.ts';
import { bytesMark, carrierLabel, carrierScheme, outsideChip, rowTitle } from './bytes-mark.ts';
import { type Composer, type NewFile, newFileKey } from './compose.ts';
import { editAskStep } from './edit-ask.ts';
import type { EditDoneDetail } from './editor.ts';
import type { AdoptDetail } from './file-history.ts';
import type { VersionShowDetail } from './file-versions.ts';
import { type CopyState, fingerprintLine } from './fingerprint.ts';
import { placeLens } from './folder-model.ts';
import type { EfsFolderSave, FolderSavedDetail } from './folder-save.ts';
import { authorOutsideView, type GameRead, gameOf, playerPlace } from './game-model.ts';
import { GamePlayerView } from './game-view.ts';
import { gatewayName, gatewayTries, waitingOn } from './gateway-words.ts';
import { type Block, parseMarkdown } from './markdown.ts';
import { resolveMarkdownLink } from './markdown-links.ts';
import { renderMarkdown } from './markdown-view.ts';
import { dataUrl } from './media.ts';
import type { FolderNav } from './navigation.ts';
import { readerNotice } from './notice.ts';
import { type ObjectKind, type ObjectKindState, readerOf, readLens } from './object-kind.ts';
import { flagsAt, scopeOf } from './out-of-the-way.ts';
import { reasonState } from './out-of-the-way-view.ts';
import { pdfPlace } from './pdf-model.ts';
import { PdfFrameView } from './pdf-view.ts';
import {
  type Content,
  focusDropped,
  gateKey,
  isMarkdown,
  mediaSource,
  PDF_MIME,
  type PreviewReads,
  type PreviewState,
  pdfSource,
  readCapacity,
  runPreview,
  selectedLine,
  textViewOf,
  truncatedNote,
} from './preview-model.ts';
import { type LinkState, placeLink, readableLink } from './target.ts';
import { badWordReason, pathParts, wordShown } from './topic-model.ts';
import { declaredMediaType, UPLOAD_MAX_MB, uploadMediaType } from './upload-model.ts';
import { VideoLinkView } from './video-view.ts';
import { videoPlace, type WatchLink, watchLinkOf } from './watch-link.ts';
import { authorLabel, authorWho, chosenWords, shortId, whoMessage } from './who.ts';

/** Each Preview's help ids (the verified mark's popover anchors by id). */
let previewIds = 0;

/** "This file is stored on …, and you have no gateway for it", per carrier (carriers.ts). */
const STORED_ON = {
  ipfs: 'files.gateway.onIpfs',
  arweave: 'files.gateway.onArweave',
  swarm: 'files.gateway.onSwarm',
} as const satisfies Record<Carrier, MessageId>;

/**
 * The SDK's byte reads load only when there is a verified session to read through, so opening
 * the File Browser on a site with no usable network never downloads the SDK.
 */
/** A file extension for "Save a copy", from what the bytes are. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'audio/wav': 'wav',
  'audio/flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/mp4': 'mp4',
};
const extensionOf = (content: Content | undefined): string =>
  content?.kind === 'text'
    ? 'txt'
    : content?.kind === 'media'
      ? (EXTENSIONS[content.media.mime] ?? 'bin')
      : content?.kind === 'pdf'
        ? 'pdf'
        : 'bin';

/**
 * Which viewer a verified PDF gets, chosen here and nowhere else: the browser's own ('native',
 * an unsandboxed frame of a blob: URL) where it shows a PDF inside a page
 * (`navigator.pdfViewerEnabled`, HTML) and the main pointer is not coarse; else the sealed pdf.js
 * page ('sealed', pdf-view.ts). A browser without a viewer would download a blob: frame's PDF
 * instead of showing it. `pdfViewerEnabled` false was recorded for Chrome on Android only (also a
 * viewer turned off in settings, headless test browsers); Safari on iOS likely reports true,
 * since its PDF viewer serves a top-level page only, so a frame there would show no real viewer.
 * So a touch screen (`(pointer: coarse)`, Media Queries 4) always gets the sealed page, whatever
 * `pdfViewerEnabled` says; no user-agent check. The sealed viewer itself doesn't depend on this
 * choice, so it can serve desktops too later (with text and links of its own).
 */
export type PdfViewer = 'native' | 'sealed';
const pdfViewer = (): PdfViewer =>
  navigator.pdfViewerEnabled === true && !matchMedia('(pointer: coarse)').matches
    ? 'native'
    : 'sealed';

/** This page's own meta policy, which decides what it may frame (game-model.ts framedPlace). */
const pagePolicy = (): string | undefined =>
  document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ??
  undefined;

/** "files.example.org" from "https://files.example.org": what the person recognizes. */
const hostOf = (origin: string): string => {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
};

/** Two Lenses read the same: both the default, or the same principals in the same order. */
const sameLens = (a: Lens | undefined, b: Lens | undefined): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.principals.length === b.principals.length &&
    a.principals.every((p, i) => p.toLowerCase() === b.principals[i]?.toLowerCase()));

const loadReads = async (): Promise<PreviewReads> => {
  const { openFile, readBytes } = await import('@efs/sdk/files');
  return { openFile, readBytes };
};

/** `load-failed`: the SDK's chunk didn't load (only a page reload can retry it). */
type PaneState = PreviewState | { readonly phase: 'failed' } | { readonly phase: 'load-failed' };

/** What a pane state shows, to tell when the file's own view moved: its status, author, revision. */
function ownViewKey(s: PaneState): string {
  if (!('open' in s)) return s.phase;
  return s.open.status === 'PRESENT'
    ? `${s.open.file.author ?? ''}|${s.open.file.revision}`
    : s.open.status;
}

/** A read every endpoint was behind this client's read floor for (UNKNOWN BEHIND). */
function isBehind(s: PaneState): boolean {
  if (s.phase === 'not-present') {
    return s.open.status === 'UNKNOWN' && s.open.reason?.code === 'BEHIND';
  }
  if (s.phase === 'read') {
    return 'reason' in s.bytes && s.bytes.grade === 'UNKNOWN' && s.bytes.reason?.code === 'BEHIND';
  }
  return false;
}

/** The author of the version a pane state shows, if it shows one. */
function shownAuthor(s: PaneState | undefined): string | undefined {
  return s && 'open' in s && s.open.status === 'PRESENT'
    ? (s.open.file.author ?? undefined)
    : undefined;
}

export class EfsFilesPreview extends EfsElement {
  static override properties = {
    host: { attribute: false },
    target: { attribute: false },
    nav: { attribute: false },
    object: { attribute: false },
    composer: { attribute: false },
    tagEdits: { attribute: false },
    openTag: { attribute: false },
    headed: { attribute: false },
  };
  declare host: AppHost;
  /**
   * True while the Selected item pane draws the item's own heading (its name and kind) above the
   * Preview: the Preview leaves out its name then, so it isn't said twice.
   */
  declare headed: ReadonlySignal<boolean> | undefined;
  /** Moves each time a tag save from this tab settles: the file's Tags read again. */
  declare tagEdits: ReadonlySignal<number> | undefined;
  /** Opens a tag's own list (the plain tag for one word). */
  declare openTag: ((words: readonly string[]) => void) | undefined;
  /** The new text file being written, if any: shown here instead of the route's link. */
  declare composer: Composer | undefined;
  /** What the route's object link names: a file is read here only once openObject says so. */
  declare object: ObjectKindState | undefined;
  /** Where the person browsed in this tab: a file opened from a listing reads in its Lens. */
  declare nav: FolderNav | undefined;
  /** What the route's link asks for. */
  declare target: ReadonlySignal<LinkState>;

  #state = state<PaneState | undefined>(undefined);
  /** The link `#state` belongs to (its canonical form): the last link's view lingers until then. */
  #stateFor: string | undefined;
  /** The tag just saved from this file's Tag dialog: "Tagged /my_notes", with where to go. */
  #tagged = state<
    { readonly link: string; readonly words: readonly string[]; readonly deny: boolean } | undefined
  >(undefined);
  #run: OwnerScope | undefined;
  /** Where this pane's current read starts in the gateway activity record (its own requests). */
  #gatewayMark = 0;
  #scope: OwnerScope | undefined;
  #loaded: { efs: Efs; key: string } | undefined;
  /** The editor is open on the file shown. */
  #editing = state(false);
  /**
   * "Show my version", or a version's Show in Versions: the view's Lens with this author first, for
   * this file, in this tab. `gated`: a public-tier version, behind the media gate until "Show
   * preview" (the creator's and the Lens authors' are not, as the file view's own fallback).
   */
  #first = state<
    { readonly author: string; readonly own: boolean; readonly gated: boolean } | undefined
  >(undefined);
  /** What the file's own view (no Show override) showed last: Versions reads again when it moves. */
  #ownView = state('');
  /** Saves of this file from this pane that reached the ledger: Versions reads again after each. */
  #fileSaves = state(0);
  /** After a save this view won't show: whose version it shows instead. */
  #notInView = state<string | undefined>(undefined);
  /** The markdown file shown as its source rather than formatted (its subject), if any. */
  #source = state<string | undefined>(undefined);
  /** An HTML game in the file shown: its chrome, frame and stops (game-view.ts). */
  #game = new GamePlayerView();
  /** A verified PDF drawn by pdf.js, where the browser has no viewer of its own (pdf-view.ts). */
  #pdf = new PdfFrameView();
  /** A watch link in the file shown: its card, and its frame once asked for (video-view.ts). */
  #video = new VideoLinkView();
  /** The last verified bytes read as a watch link (or not one), so a re-render reads them once. */
  #videoRead: { readonly bytes: Uint8Array; readonly link: WatchLink | undefined } | undefined;
  /** The last verified bytes read as a game, so a re-render doesn't decode them again. */
  #gameRead: { readonly bytes: Uint8Array; readonly read: GameRead } | undefined;
  /** The last markdown parsed, so a re-render doesn't parse the same text again. */
  #parsed: { readonly text: string; readonly blocks: readonly Block[] } | undefined;
  /** The person's own text, brought back by the banner's "Review changes". */
  /** "Use public gateways" in flight, or failed (cleared when it saves). */
  #gatewayChoice = state<'saving' | 'failed' | undefined>(undefined);
  #draftText = state<string | undefined>(undefined);
  /** The editor is open because the person came back to an unsaved edit of this file. */
  #resumed = false;
  /**
   * The URL of the VERIFIED bytes being shown as media or a PDF: blob: (revoked when the read is
   * replaced or the pane goes away), or data: for SVG.
   */
  #mediaUrl = state<string | undefined>(undefined);
  /** The browser couldn't decode the media it was given (unsupported codec or a broken file). */
  #mediaFailed = state(false);
  /**
   * In the narrow layout (a tab of its own, pane-host.ts): the contents come straight after the
   * verified badge, and the facts move below them, in a closed "Details" (PM, 2026-11-27). The
   * pane host moves this element between layouts, so each move reconnects it.
   */
  /** The last Copy of a fingerprint: which one, and whether the clipboard took it. */
  #copied = state<{ readonly sha256: string; readonly state: CopyState } | undefined>(undefined);

  /** "Show details" opened or closed by the person: a setting on this device. Only its own
   * wa-show and wa-hide count (the sections inside it are Web Awesome details too, and theirs
   * bubble). */
  #detailsToggled = (event: Event, now: boolean): void => {
    if (event.target !== event.currentTarget) return;
    if (now !== this.host.folderView.get().details) void this.host.setFolderView({ details: now });
  };

  #copyFingerprint = (sha256: string, copy: CopyState): void => {
    this.#copied.set({ sha256, state: copy });
  };
  /** A BEHIND read re-reads itself once, on the SDK's catch-up signal (shell/catch-up.ts). */
  #catchUp = new CatchUpRetry();
  /** Saves handed off from this pane, and those already refreshed for (once each). */
  #handedOff = new Set<string>();
  /** Of those, the ones that only added a location (the file shown doesn't change). */
  #locationOnly = new Set<string>();
  /** Open results from the object-kind resolver already shown once (never reused after). */
  #usedOpens = new WeakSet<object>();
  #refreshed = new Set<string>();
  /** The version shown last (which file, under which account, by whom): to tell a reorder. */
  #lastShown: { canonical: string; reader: string | undefined; author: string | null } | undefined;
  /** After "you first" reordered this file's view: whose version showed before. */
  #reordered = state<{ readonly canonical: string; readonly author: string } | undefined>(
    undefined,
  );
  /** New files handed to the banner from here: opened by their link once Saved, if still here. */
  #created = new Map<
    string,
    {
      readonly subject: string;
      readonly route: string;
      readonly lens: Lens | undefined;
      readonly name: string;
      /** Its readable link at a shared path, when its name has one. */
      readonly at?: string | undefined;
    }
  >();

  protected override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
  }

  /** Starts following the session and the target. Everything stops when `scope` is disposed. */
  start(scope: OwnerScope): void {
    this.#scope = scope;
    scope.signal.addEventListener('abort', () => this.#catchUp.reset());
    this.#game.start(scope);
    this.#pdf.start(scope);
    // Focus can be handed to the pane itself (after a new file is sent, before it opens).
    if (!this.hasAttribute('tabindex')) this.tabIndex = -1;
    // The Wiki's "Edit README" (FolderNav.editOnOpen): the editor opens once the link's own
    // file has settled as verified text this view can edit; the ask ends on any other settled
    // state, or as soon as the person goes elsewhere (edit-ask.ts).
    effect(scope, () => {
      const nav = this.nav;
      const ask = nav?.editAsked.get();
      if (!nav || !ask) return;
      const here = this.host.location.get();
      const link = this.target.get();
      const s = this.#state.get();
      const own = link.status === 'target' && this.#stateFor === link.canonical ? s : undefined;
      const read = own?.phase === 'read' ? own : undefined;
      const step = editAskStep({
        ask,
        route: here.kind === 'realm' ? here.link : undefined,
        file:
          link.status === 'target' && link.target.kind === 'file'
            ? link.target.subject.toLowerCase()
            : undefined,
        phase: own?.phase,
        editable:
          read !== undefined &&
          read.open.file.file.toLowerCase() === ask.subject &&
          read.bytes.grade === 'VERIFIED' &&
          read.bytes.bytes !== undefined &&
          this.#editable(read.content) &&
          !this.host.saving.hosting.shared,
      });
      if (step === 'wait') return;
      queueMicrotask(() => {
        nav.endEditAsk(ask);
        if (step !== 'edit') return;
        // On a phone the Wiki may be in front (the file was already shown): bring the
        // editor to the front with it.
        nav.frontAgain();
        this.#notInView.set(undefined);
        this.#resumed = false;
        this.#editing.set(true);
      });
    });
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const link = this.target.get();
      // An object link is read as a file only once openObject says it is one.
      const kind = this.object?.kind.get().status;
      const key = link.status === 'target' ? `${link.canonical}|${kind ?? ''}` : undefined;
      if (efs === this.#loaded?.efs && key === this.#loaded?.key) return;
      this.#loaded = efs && key ? { efs, key } : undefined;
      // Another file (or session): drop this file's view choices. The editor stays open only if
      // the person left an unsaved edit of the new file here earlier: it comes back as they left it.
      const draft = this.#draftKey();
      const resumed = draft !== undefined && this.host.saving.drafts.get(draft) !== undefined;
      this.#editing.set(resumed);
      this.#resumed = resumed;
      this.#draftText.set(undefined);
      this.#first.set(undefined);
      this.#ownView.set('');
      this.#notInView.set(undefined);
      this.#catchUp.reset();
      queueMicrotask(() => this.#load(efs, link, false));
    });
    // A save handed off from here reached the ledger (Saved · confirming, then Saved): show the
    // file as it is now, once.
    effect(scope, () => {
      for (const p of this.host.saving.saves.get()) {
        if (p.state !== 'COMPLETE' || !this.#handedOff.has(p.sequenceId)) continue;
        if (this.#refreshed.has(p.sequenceId)) continue;
        this.#refreshed.add(p.sequenceId);
        // Another location leaves the file as it is: only the sections that read around it (Other
        // locations, when open) read again, in place.
        const fileChanged = !this.#locationOnly.has(p.sequenceId);
        queueMicrotask(() => {
          this.#fileSaves.set(this.#fileSaves.get() + 1);
          if (fileChanged) this.#reload();
        });
      }
    });
    // A new file handed off from here is Saved: open it by its link, if the person is still where
    // it was written (elsewhere, its row shows in its folder anyway).
    effect(scope, () => {
      for (const p of this.host.saving.saves.get()) {
        const made = this.#created.get(p.sequenceId);
        if (!made || p.state !== 'COMPLETE') continue;
        this.#created.delete(p.sequenceId);
        const location = this.host.location.get();
        if (location.kind === 'realm' && location.link === made.route) {
          queueMicrotask(() => {
            // Read in the folder's place Lens, as a row click does: under the default Lens the
            // person's own new file may have no HEAD yet ("not present").
            if (made.lens) this.nav?.rememberLens(made.subject, made.lens);
            this.nav?.rememberName(made.subject, made.name);
            // At a path, by its readable link, opening the file it holds (never a name lookup
            // that may lag the save).
            if (made.at) this.nav?.rememberSaved(made.at, made.subject);
            this.host.openLink(made.at ?? link({ kind: 'object', subject: made.subject as never }));
          });
        }
      }
    });
    // "Review changes" for a new file: back to its folder, with its text, in the editor.
    effect(scope, () => {
      const draft = this.host.saving.reopening.get();
      const location = this.host.location.get();
      if (!draft?.create || location.kind !== 'realm') return;
      if (formatSharedRoute(location.realm, location.link) !== draft.route) return;
      queueMicrotask(() => {
        const taken = this.host.saving.takeReopen(draft.link);
        if (!taken?.create) return;
        this.#draftText.set(taken.text);
        this.composer?.start({ ...taken.create, route: location.link });
      });
    });
    // "Review changes" in the banner: the person's edit back in the editor, on the current file.
    effect(scope, () => {
      const draft = this.host.saving.reopening.get();
      const link = this.target.get();
      if (!draft || link.status !== 'target' || link.canonical !== draft.link) return;
      queueMicrotask(() => {
        const taken = this.host.saving.takeReopen(link.canonical);
        if (!taken) return;
        this.#notInView.set(undefined);
        this.#draftText.set(taken.text);
        this.#resumed = false;
        this.#editing.set(true);
        this.#reload();
      });
    });
  }

  #load(
    efs: Efs | undefined,
    link: LinkState,
    force: boolean,
    allowOrigins?: readonly string[],
    asked = false,
  ): void {
    this.#run?.dispose();
    this.#run = undefined;
    // A game shown before starts by its own rule again (or is gone, for another file).
    this.#game.reset();
    this.#video.reset();
    this.#pdf.reset();
    // Any new read replaces a wait for a catch-up. Only this pane's own re-read counts as the one
    // it may make by itself; anything else (Try again, a save's refresh, Show my version) starts over.
    this.#catchUp.reading();
    this.#stateFor = link.status === 'target' ? link.canonical : undefined;
    if (!efs || link.status !== 'target' || !this.#scope || this.#scope.signal.aborted) {
      this.#state.set(undefined);
      return;
    }
    if (link.target.kind === 'file' && this.object && this.object.kind.get().status !== 'file') {
      this.#state.set(undefined);
      return;
    }
    const run = this.#scope.child();
    this.#run = run;
    // Opening from now on, not when the first read answers: until then the pane would still
    // show the previous result, and anything waiting for "read" (focus returning to Edit after
    // a save) would act on content that is about to be replaced.
    this.#state.set({ phase: 'opening' });
    this.#gatewayMark = this.host.gateways?.mark() ?? 0;
    loadReads()
      .catch((error: unknown) => {
        if (!run.signal.aborted) {
          console.error(error);
          this.#state.set({ phase: 'load-failed' });
        }
        return undefined;
      })
      .then((reads) => {
        if (!reads || run.signal.aborted) return undefined;
        const lens = this.#viewLens(efs, link);
        // The resolver's openFile, reused once and only in the same Lens: a reload (after a save,
        // "Show my version", Try again) always opens the file afresh.
        const kind = this.object?.kind.get();
        const opened =
          kind?.status === 'file' &&
          !this.#usedOpens.has(kind.open) &&
          sameLens(kind.lens, lens) &&
          link.target.kind === 'file'
            ? kind.open
            : undefined;
        if (opened) this.#usedOpens.add(opened);
        const show = (s: PreviewState) => {
          this.#mediaUrl.set(this.#mediaUrlFor(s, run));
          this.#mediaFailed.set(false);
          this.#state.set(s);
          if ('open' in s && s.open.status === 'PRESENT' && !this.#first.get()) {
            this.#noteReorder(efs, link.canonical, s.open.file.author);
          }
          if (!this.#first.get() && s.phase !== 'opening') this.#ownView.set(ownViewKey(s));
          if (isBehind(s) && !run.signal.aborted) this.#catchUp.behind(efs, () => this.#reload());
        };
        // The media gate: a file or a version opened from a tag's public tier fetches nothing
        // until asked (gated by what the link opens: its subject or its record id).
        const gated =
          (this.nav?.gated.get().has(gateKey(link.target)) ?? false) ||
          (link.target.kind === 'file' && this.#first.get()?.gated === true);
        const pictures = this.host.listingPictures?.get();
        return runPreview(reads, efs, link.target, run.signal, show, {
          force,
          ...(asked ? { asked } : {}),
          // The Selected item's own line (the stores' mobile-data line, or 1 MiB under Save-Data),
          // by explicit opt-in: every other pane keeps PREVIEW_MAX_BYTES.
          autoMaxBytes: selectedLine(navigator),
          ...(gated ? { gated } : {}),
          ...(opened ? { opened } : {}),
          ...(lens ? { lens } : {}),
          ...(allowOrigins ? { allowOrigins } : {}),
          ...(pictures ? { imageMaxBytes: pictures.maxBytes } : {}),
        });
      })
      .catch((error: unknown) => {
        if (run.signal.aborted) return;
        console.error(error);
        this.#state.set({ phase: 'failed' });
      });
  }

  /**
   * A URL for VERIFIED media within its size cap: a blob: URL owned by `run` (revoked when the
   * read is replaced or the pane goes away), or for SVG a data: URL. Never for unverified bytes:
   * there are none in `content`.
   */
  #mediaUrlFor(s: PreviewState, run: OwnerScope): string | undefined {
    const pdf = pdfSource(s);
    if (pdf) {
      // A Blob of the verified bytes typed application/pdf by us, whatever the file declared, so
      // the frame can only ever hand them to the PDF viewer, never parse them as HTML. Only for
      // the browser's own viewer (pdfViewer).
      if (pdfViewer() !== 'native') return undefined;
      const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: PDF_MIME }));
      run.defer(() => URL.revokeObjectURL(url));
      return url;
    }
    const source = mediaSource(s);
    if (!source) return undefined;
    // SVG: a data: URL only (see media.ts), never blob:.
    if (source.url === 'data') return dataUrl(source.media.mime, source.bytes);
    const url = URL.createObjectURL(
      new Blob([source.bytes as BlobPart], { type: source.media.mime }),
    );
    run.defer(() => URL.revokeObjectURL(url));
    return url;
  }

  /**
   * A verified PDF, in the viewer pdfViewer() chose. The browser's own: a frame of its blob: URL
   * (#mediaUrlFor). Not sandboxed: browsers turn their PDF viewers off in sandboxed frames, so the
   * viewer is the boundary, as when the saved copy is opened (docs/design/untrusted-previews.md).
   * The page's frame-src keeps the frame on blob: and the build's sealed pages. Otherwise the
   * sealed pdf.js page (pdf-view.ts), which falls back to the could-not-show line when it can't
   * draw.
   * "Save a copy" stays below either way.
   */
  #pdfView(verified: Uint8Array, file: OpenedFile, t: Translator['t']) {
    if (pdfViewer() === 'sealed') {
      const place = pdfPlace(this.host.playerOrigin?.get(), {
        origin: location.origin,
        baseUri: document.baseURI,
        policy: pagePolicy(),
      });
      return this.#pdf.view(`${this.#canonical()}|${file.revision}`, verified, place, t);
    }
    const url = this.#mediaUrl.get();
    if (!url) {
      return html`<p class="efs-preview-pdf-none efs-preview-unshown">${t('files.preview.mediaFailed')}</p>`;
    }
    // "#view=FitH" (PDF open parameters): the page fills the frame's width, so its text is
    // readable in a narrow pane. Only the frame's address carries it: #mediaUrl stays the plain
    // blob: URL, which is the one revoked. A viewer that doesn't know the ending ignores it.
    return html`<iframe
      class="efs-preview-pdf"
      src=${`${url}#view=FitH`}
      title=${t('files.preview.pdfFrame')}
      referrerpolicy="no-referrer"
    ></iframe>`;
  }

  #mediaView(content: Extract<Content, { kind: 'media' }>, size: number, t: Translator['t']) {
    const url = this.#mediaUrl.get();
    const failed = () => this.#mediaFailed.set(true);
    if (this.#mediaFailed.get()) {
      return html`<p class="efs-preview-unshown">${t('files.preview.mediaFailed')}</p>`;
    }
    if (!url) return html`<p>${t('files.preview.mediaTooLarge', { size })}</p>`;
    switch (content.media.kind) {
      case 'image':
        // <img> even for SVG: no script runs and nothing external loads there.
        return html`<img
          class="efs-preview-media"
          src=${url}
          alt=${t('files.preview.imageAlt')}
          decoding="async"
          @error=${failed}
        />`;
      case 'audio':
        return html`<audio class="efs-preview-media" controls preload="metadata" src=${url} @error=${failed}></audio>`;
      case 'video':
        return html`<video
          class="efs-preview-media"
          controls
          playsinline
          preload="metadata"
          src=${url}
          @error=${failed}
        ></video>`;
    }
  }

  /**
   * The Lens this pane reads under: the link's; else, for a file opened from a listing in this
   * tab, the Lens it was listed in; else the default. "Mine first" goes in front of that.
   */
  #viewLens(efs: Efs, link: Extract<LinkState, { status: 'target' }>): Lens | undefined {
    const first = this.#first.get();
    if (!first) return readLens(efs, link, this.nav, readerOf(this.host));
    const listed = link.target.kind === 'file' ? this.nav?.lensFor(link.target.subject) : undefined;
    return efs.lens.mineFirst(first.author as never, link.lens ?? listed ?? efs.lens.default);
  }

  /**
   * "You first" put the person's own version in front of the one shown before (they connected or
   * switched account): said, never silent. Called with each version shown.
   */
  #noteReorder(efs: Efs, canonical: string, author: string | null): void {
    const reader = readerOf(this.host);
    const me = reader ? efs.lens.principalOf(reader as never).toLowerCase() : undefined;
    const last = this.#lastShown;
    this.#lastShown = { canonical, reader, author };
    const now = this.#reordered.get();
    if (now && (now.canonical !== canonical || author?.toLowerCase() !== me)) {
      this.#reordered.set(undefined);
    }
    if (
      last?.canonical === canonical &&
      last.reader !== reader &&
      me !== undefined &&
      author?.toLowerCase() === me &&
      last.author !== null &&
      last.author.toLowerCase() !== me
    ) {
      this.#reordered.set({ canonical, author: last.author });
    }
  }

  /** Set when the editor closes: focus goes back to Edit once the file is on screen again. */
  #returnFocus = false;
  /** A new file handed to the banner from here: focus goes to its Edit once it opens. */
  #focusNew: string | undefined;

  /** Marked once per page: the first verified contents on screen (the Preview's budget). */
  static #markedVerified = false;

  /** What had focus in this pane as the render began, for #keepFocus (pane-host.ts's pattern). */
  #focusBefore: Element | undefined;

  override willUpdate(): void {
    const active = document.activeElement;
    this.#focusBefore = active && this.contains(active) ? active : undefined;
  }

  /**
   * A render that put the could-not-show line where a focused frame or control was (the sealed
   * PDF viewer or its Stop, a picture, a player's controls: issue 177): the keyboard goes to the
   * line's own action, "Save a copy", else the pane itself, never the page's body. Only when what
   * had focus in this pane went with this render and nothing else took focus: focus anywhere else
   * is never taken.
   */
  #keepFocus(): void {
    const before = this.#focusBefore;
    this.#focusBefore = undefined;
    if (!focusDropped(before, document.activeElement, document.body)) return;
    if (!this.querySelector('.efs-preview-unshown')) return;
    const target = this.querySelector<HTMLElement>('wa-button.efs-preview-save') ?? this;
    // A freshly rendered <wa-button> focuses its inner button only once its own first render
    // is done; before that, focus() is a silent no-op.
    const ready = (target as { updateComplete?: Promise<unknown> }).updateComplete;
    // Still dropped by then: anything that took focus meanwhile keeps it.
    void Promise.resolve(ready).then(() => {
      if (target.isConnected && focusDropped(before, document.activeElement, document.body)) {
        target.focus();
      }
    });
  }

  override updated(): void {
    this.#keepFocus();
    const shown = this.#state.get();
    if (!EfsFilesPreview.#markedVerified && shown?.phase === 'read' && shown.content) {
      EfsFilesPreview.#markedVerified = true;
      performance.mark('efs:preview-verified');
    }
    const s = this.#state.get();
    if (
      this.#focusNew &&
      s?.phase === 'read' &&
      s.open.file.file.toLowerCase() === this.#focusNew.toLowerCase()
    ) {
      this.#focusNew = undefined;
      this.#returnFocus = true;
    }
    if (!this.#returnFocus) return;
    if (s && s.phase !== 'read' && s.phase !== 'not-present' && s.phase !== 'failed') return;
    this.#returnFocus = false;
    // Edit when it's offered; otherwise the pane itself, so focus is never dropped on the page.
    const target =
      this.querySelector<HTMLElement>('wa-button.efs-edit-start') ??
      this.querySelector<HTMLElement>('.efs-preview');
    // A freshly rendered <wa-button> focuses its inner button only once its own first render
    // is done; before that, focus() is a silent no-op.
    const ready = (target as { updateComplete?: Promise<unknown> } | null)?.updateComplete;
    void Promise.resolve(ready).then(() => target?.focus());
  }

  /** The new-file editor closed: cancelled, or handed the new file to the banner. */
  #onNewFileDone = (event: Event): void => {
    const detail = (event as CustomEvent<EditDoneDetail>).detail;
    event.stopPropagation();
    const c = this.composer?.current.get();
    this.#draftText.set(undefined);
    const p = detail.progress;
    // The editor handed the save to the banner (with its text, for "Review changes"); it opens
    // here once Saved (the effect above), including when it's Saved already.
    // The editor is gone: focus goes to this pane now (after the review dialog's own focus
    // return, to a control that no longer exists), and to the new file's Edit once it opens.
    this.#focusNew = detail.created;
    setTimeout(() => {
      if (
        this.isConnected &&
        (document.activeElement === document.body || !document.activeElement)
      ) {
        this.focus();
      }
    });
    if (p && detail.created && c) {
      const efs = verifiedEfs(this.host.reader.get());
      this.#created.set(p.sequenceId, {
        subject: detail.created,
        route: c.route,
        lens: efs ? placeLens(efs, c.folder, p.account) : undefined,
        name: c.name,
        // At a shared path, its readable link, as its row gives (PM 2026-12-09).
        ...(c.folder.kind === 'path' ? { at: readableLink(c.folder, c.name) } : {}),
      });
    }
    this.composer?.end();
  };

  /** The editor for a new text file, at the place it was started. */
  #compose(c: NewFile) {
    const efs = verifiedEfs(this.host.reader.get());
    const location = this.host.location.get();
    if (!efs || location.kind !== 'realm') return nothing;
    const reader = readerOf(this.host);
    const key = newFileKey(location.realm, c.folder, c.name);
    return html`<div class="wa-stack wa-gap-m efs-preview efs-compose" tabindex="-1">
      ${keyed(
        key,
        html`<efs-file-editor
          .host=${this.host}
          .efs=${efs}
          .create=${{
            folder: c.folder,
            key: c.key,
            folderName: c.folderName,
            name: c.name,
            // A first write at an unregistered path: the review says it creates the path too.
            ...(c.newPath ? { newPath: true } : {}),
          }}
          .realm=${location.realm}
          .route=${formatSharedRoute(location.realm, c.route)}
          .link=${''}
          .original=${''}
          .draft=${this.#draftText.get()}
          .draftKey=${key}
          .resumed=${this.host.saving.drafts.get(key) !== undefined}
          .lens=${placeLens(efs, c.folder, reader)}
          @efs-edit-done=${this.#onNewFileDone}
        ></efs-file-editor>`,
      )}
    </div>`;
  }

  /**
   * When Versions reads again: another opened Lens, a save of this file reaching the ledger, or the
   * file's own view (no Show override) showing something else, so "Showing here" and the decision
   * line can't go stale.
   */
  #versionsStamp(efs: Efs, link: Extract<LinkState, { status: 'target' }>): string {
    const lens = readLens(efs, link, this.nav, readerOf(this.host));
    const principals = (lens ?? efs.lens.default).principals.join(',').toLowerCase();
    return `${principals}|${this.#fileSaves.get()}|${this.#ownView.get()}`;
  }

  /** A row's Show (or a public row's Open) in Versions: that author first, as Show my version. */
  #onVersionShow(event: Event, efs: Efs): void {
    const { author, gated } = (event as CustomEvent<VersionShowDetail>).detail;
    event.stopPropagation();
    const reader = readerOf(this.host);
    const own =
      reader !== undefined &&
      efs.lens.principalOf(reader as never).toLowerCase() === author.toLowerCase();
    this.#notInView.set(undefined);
    this.#first.set({ author, own, gated });
    this.#reload();
  }

  #onEditDone = (event: Event): void => {
    const detail = (event as CustomEvent<EditDoneDetail>).detail;
    event.stopPropagation();
    this.#returnFocus = true;
    const shown = this.#state.get();
    const author =
      shown && 'open' in shown && shown.open.status === 'PRESENT' ? shown.open.file.author : null;
    this.#editing.set(false);
    this.#resumed = false;
    this.#draftText.set(undefined);
    const p = detail.progress;
    // Whatever state the save is in, this view won't show it: say so now, with "Show my version".
    this.#notInView.set(p && detail.visibleInLens === false ? (author ?? '—') : undefined);
    if (p) {
      this.#lastAccount = p.account;
      this.#handedOff.add(p.sequenceId);
      if (p.state === 'COMPLETE') {
        this.#refreshed.add(p.sequenceId);
        this.#fileSaves.set(this.#fileSaves.get() + 1);
      }
    }
    // Saved already, or the person asked for the newer version: show the file as it is now.
    // Otherwise the refresh comes when the banner sees the save reach the ledger.
    if (p?.state === 'COMPLETE' || detail.showLatest) this.#reload();
  };

  /**
   * "Upload a new version" (v1 parity F1): for a file opened by its object link (a revision link
   * names one revision, not the file), never on a shared gateway. The picked file is read here, its
   * type found from its bytes as an upload's is, then reviewed in the save dialog.
   */
  #versionButton(file: OpenedFile, t: Translator['t']) {
    const link = this.target.get();
    if (this.host.saving.hosting.shared) return nothing;
    if (link.status !== 'target' || link.target.kind !== 'file') return nothing;
    return html`<wa-button
        size="s"
        class="efs-version-upload"
        @click=${() => this.querySelector<HTMLInputElement>('input.efs-version-input')?.click()}
        ><span slot="start">${appIcon('upload')}</span>${t('files.version.upload')}</wa-button
      >
      <input
        type="file"
        class="efs-version-input"
        hidden
        @change=${(event: Event) => {
          const input = event.target as HTMLInputElement;
          void this.#newVersion(input.files, file);
          input.value = '';
        }}
      />`;
  }

  async #newVersion(files: FileList | null, opened: OpenedFile): Promise<void> {
    const picked = files?.[0];
    if (!picked) return;
    const { normalizeMediaType } = await import('@efs/sdk/files');
    // The file shown may have changed while the picked file was read: drop the pick then.
    const still = () => {
      const link = this.target.get();
      return (
        link.status === 'target' &&
        link.target.kind === 'file' &&
        link.target.subject.toLowerCase() === opened.file.toLowerCase()
      );
    };
    if (!still()) return;
    const lens = this.#currentLens();
    const dialog = this.querySelector<EfsFolderSave>(
      'efs-files-folder-save.efs-preview-tag-dialog',
    );
    if (!dialog) return;
    const base = {
      kind: 'version',
      target: { kind: 'file', subject: opened.file },
      base: { kind: 'revision', recordId: opened.revision },
      ...(lens ? { lens } : {}),
      listed: this.nav?.nameFor(opened.file) ?? shortId(opened.file),
      author: opened.author,
      name: picked.name,
      file: picked,
    } as const;
    // Too large to read here: it can only be linked (its type as the device reports it).
    if (picked.size > UPLOAD_MAX_MB * 1024 * 1024) {
      const declared = declaredMediaType(picked.type, normalizeMediaType);
      dialog.open({ ...base, mediaType: declared, typeFrom: declared ? 'browser' : 'unknown' });
      return;
    }
    const bytes = new Uint8Array(await picked.arrayBuffer());
    if (!still()) return;
    const type = uploadMediaType(bytes, picked.type, normalizeMediaType);
    dialog.open({ ...base, bytes, mediaType: type.mediaType, typeFrom: type.from });
  }

  /**
   * "Add a location" (v1 parity F2): the save dialog asks where else the bytes of the revision
   * shown are stored; their length, SHA-256 and declared type are the revision's.
   */
  #addLocation(open: { readonly status: string; readonly file?: OpenedFile }): void {
    if (open.status !== 'PRESENT' || !open.file) return;
    const file = open.file;
    this.querySelector<EfsFolderSave>('efs-files-folder-save.efs-preview-tag-dialog')?.open({
      kind: 'location',
      target: { kind: 'file', subject: file.file },
      listed: this.nav?.nameFor(file.file) ?? shortId(file.file),
      length: file.size,
      sha256: file.sha256,
      mediaType: file.mediaType ?? '',
    });
  }

  /**
   * Whether the connected writer may choose the revision shown as their version ("Use this
   * version", gap 1): a file opened by its object link, never on a shared gateway, whose author is
   * someone else. A guest (no wallet) sees nothing (PM, 2026-12-06).
   */
  #adoptable(file: OpenedFile): boolean {
    const link = this.target.get();
    if (this.host.saving.hosting.shared) return false;
    if (link.status !== 'target' || link.target.kind !== 'file') return false;
    const reader = readerOf(this.host);
    const efs = verifiedEfs(this.host.reader.get());
    if (!reader || !efs || !file.author) return false;
    return efs.lens.principalOf(reader as never).toLowerCase() !== file.author.toLowerCase();
  }

  /**
   * Choose a revision of `file` as the person's own version (gap 1), reviewed in the save dialog:
   * the one shown ("Use this version"), or an earlier one of their own ("Go back to this version").
   */
  #adopt(file: OpenedFile['file'], revision: string, back: boolean): void {
    const lens = this.#currentLens();
    this.querySelector<EfsFolderSave>('efs-files-folder-save.efs-preview-tag-dialog')?.open({
      kind: 'adopt',
      target: { kind: 'file', subject: file },
      revision: revision as OpenedFile['revision'],
      ...(lens ? { lens } : {}),
      listed: this.nav?.nameFor(file) ?? shortId(file),
      back,
    });
  }

  /** The account of the last save from this pane (for "Show my version"). */
  #lastAccount: string | undefined;

  /** A tag saved from this file's Tag dialog: say so, with the tag's page and its word page. */
  #onTagged(event: Event, at: string): void {
    const { request, sequenceId } = (event as CustomEvent<FolderSavedDetail>).detail;
    // A new version (F1), another location (F2), or a version chosen (gap 1), handed to the banner:
    // shown here (and Other locations read again, when open) once it reaches the ledger.
    if (
      request.kind === 'newVersion' ||
      request.kind === 'addLocation' ||
      request.kind === 'adopt'
    ) {
      this.#handedOff.add(sequenceId);
      if (request.kind === 'addLocation') this.#locationOnly.add(sequenceId);
      return;
    }
    if (request.kind !== 'tag' || request.stance === 'untag' || !Array.isArray(request.place)) {
      return;
    }
    // The path as saved (folded), never as typed: what the link and the tag hold.
    const words = request.words ?? (request.place as readonly string[]);
    this.#tagged.set({ link: at, words, deny: request.stance === 'deny' });
  }

  #taggedNotice(at: string, t: Translator['t']) {
    const tagged = this.#tagged.get();
    if (!tagged || tagged.link !== at) return nothing;
    const word = tagged.words.at(-1) ?? '';
    return html`<wa-callout variant="success" size="small" class="efs-preview-tagged">
      <span slot="icon">${appIcon('tag')}</span>
      <div class="wa-stack wa-gap-xs">
        <p role="status">
          ${tRich(t, tagged.deny ? 'files.preview.deniedTag' : 'files.preview.tagged', {
            path: pathParts(tagged.words),
          })}
        </p>
        <div class="wa-cluster wa-gap-xs">
          <wa-button
            size="s"
            appearance="outlined"
            class="efs-tagged-open"
            @click=${() => this.openTag?.(tagged.words)}
            >${t('files.preview.openTag')}</wa-button
          >
          <wa-button
            size="s"
            appearance="outlined"
            class="efs-tagged-word"
            @click=${() => {
              try {
                this.host.openLink(placeLink([word]));
              } catch (error) {
                console.error(error);
              }
            }}
            >${tRich(t, 'files.preview.wordPage', { word: wordShown(word) })}</wa-button
          >
        </div>
      </div>
    </wa-callout>`;
  }

  /** The file's size, and the reader's capacity in MiB (52,428,800 bytes is 50 MiB). */
  #tooLargeToOpen(size: bigint, capacity: bigint, t: Translator['t']) {
    return t('files.preview.tooLargeToOpen', {
      size: Number(size),
      limit: Number(capacity) / 2 ** 20,
    });
  }

  #reload(force = false, allowOrigins?: readonly string[], asked = false): void {
    this.#load(verifiedEfs(this.host.reader.get()), this.target.get(), force, allowOrigins, asked);
  }

  /**
   * "Save a copy": named as the row it was opened from (hidden code points in their bracket form,
   * so a saved name can't hide its real extension), else by its fingerprint.
   */
  #save(
    bytes: Uint8Array,
    file: { readonly file: string; readonly sha256: string },
    content: Content | undefined,
  ): void {
    const listed = this.nav?.nameFor(file.file);
    const name = listed
      ? plainVisible(labelParts(listed))
      : `efs-${file.sha256.slice(2, 14)}.${extensionOf(content)}`;
    const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  /**
   * Verified text: as written, or, for a markdown file (isMarkdown), formatted as the EFS Markdown
   * subset with its source one press away. Links follow the README's rules (markdown-links.ts).
   */
  #textView(
    file: OpenedFile,
    content: Extract<Content, { kind: 'text' }>,
    t: Translator['t'],
    verified: Uint8Array,
  ) {
    const plain = html`<pre class="efs-preview-text" translate="no">${content.text}</pre>`;
    const source = this.#source.get() === file.file;
    // The card and the player are made from the whole verified bytes; only a game is looked for
    // when the bytes aren't a watch link (the player's chrome is drawn as it is looked for).
    const video = this.#videoView(file, verified, t);
    const game = video === undefined ? this.#gameView(file, verified, t, 'body') : undefined;
    const view = textViewOf({
      video: video !== undefined,
      game: game !== undefined,
      markdown: isMarkdown(file.mediaType, this.nav?.nameFor(file.file)),
      source,
    });
    // Only under the text itself: never under a card or a player alone (Issue 223).
    const note = truncatedNote(content, view)
      ? html`<p class="efs-quiet">${t('files.preview.truncated')}</p>`
      : nothing;
    switch (view.kind) {
      case 'video':
        // A watch link: its card; its one line of text one press away, as a game's source is.
        return html`${video} ${source ? plain : nothing} ${note}`;
      case 'game':
        // A game: its chrome first; its HTML one press away, as a markdown file's source is.
        return html`${game} ${source ? plain : nothing} ${note}`;
      case 'plain':
        return html`${plain} ${note}`;
    }
    if (this.#parsed?.text !== content.text) {
      this.#parsed = { text: content.text, blocks: parseMarkdown(content.text) };
    }
    return html`${
      source
        ? plain
        : html`<section aria-label=${t('files.preview.formattedLabel')}>
              <div class="efs-readme-body efs-preview-markdown" translate="no" dir="auto">
                ${/* safe-text: the person's Markdown as its own blocks (markdown.ts); no app words inside */ renderMarkdown(this.#parsed.blocks, (href) => resolveMarkdownLink(this.host, href))}
              </div>
            </section>`
    } ${note}`;
  }

  /**
   * "Show source" for a markdown file or a game: an expert's press, so it sits last in the row of
   * the file's actions under the content, not above it (James, 2026-12-14). Read after #textView
   * in the same render, which is what settles whether the bytes are a game.
   */
  #sourceToggle(file: OpenedFile, content: Content | undefined, t: Translator['t']) {
    if (content?.kind !== 'text') return nothing;
    const game =
      (this.#gameRead !== undefined && this.#gameRead.read.status !== 'not-html') ||
      this.#videoRead?.link !== undefined;
    if (!game && !isMarkdown(file.mediaType, this.nav?.nameFor(file.file))) return nothing;
    const source = this.#source.get() === file.file;
    const shown = game ? 'files.preview.hideSource' : 'files.preview.showFormatted';
    return html`<wa-button
      size="s"
      appearance="plain"
      class="efs-preview-source"
      @click=${() => this.#source.set(source ? undefined : file.file)}
      >${t(source ? shown : 'files.preview.showSource')}</wa-button
    >`;
  }

  /**
   * A watch link in verified bytes (watch-link.ts watchLinkOf: text/uri-list, the one exact line),
   * as its card; undefined for any other text, which stays as written. Read from the bytes this
   * Preview already has, never from a listing (docs/design/video-links.md).
   */
  #videoView(file: OpenedFile, verified: Uint8Array, t: Translator['t']) {
    if (this.#videoRead?.bytes !== verified) {
      this.#videoRead = { bytes: verified, link: watchLinkOf(verified, file.mediaType) };
    }
    const link = this.#videoRead.link;
    if (link === undefined) return undefined;
    return this.#video.view(
      {
        key: `${this.#canonical()}|${file.revision}`,
        link,
        name: this.nav?.nameFor(file.file),
      },
      videoPlace(this.host.videoFrame?.get(), pagePolicy()),
      t,
    );
  }

  /**
   * The game in verified bytes that are an HTML document, with its chrome; undefined for any other
   * text. Never anywhere but here: not in a listing, a tile or the Wiki (game-player.md).
   */
  #gameView(file: OpenedFile, verified: Uint8Array, t: Translator['t'], part: 'bar' | 'body') {
    if (this.#gameRead?.bytes !== verified) {
      this.#gameRead = { bytes: verified, read: gameOf(verified, file.mediaType) };
    }
    const game = this.#gameRead.read;
    if (game.status === 'not-html') return undefined;
    const efs = verifiedEfs(this.host.reader.get());
    const place = playerPlace(this.host.playerOrigin?.get(), {
      origin: location.origin,
      baseUri: document.baseURI,
      policy: pagePolicy(),
    });
    return this.#game.view(
      {
        key: `${this.#canonical()}|${file.revision}`,
        game,
        name: this.nav?.nameFor(file.file),
        outside:
          efs !== undefined &&
          file.author !== null &&
          // The author is a principal already (as Versions compares it).
          authorOutsideView(
            file.author,
            this.host.lens.list.get(),
            readerOf(this.host) && efs.lens.principalOf(readerOf(this.host) as never),
          ),
        author:
          file.author === null
            ? undefined
            : person({
                ...authorWho(efs, file.author, undefined, this.host.names.get()),
                size: 'inline',
                translator: this.host.translator,
              }),
      },
      place,
      t,
      part,
    );
  }

  /**
   * The file's facts. A file stored elsewhere lists where (each location the record names, in
   * order: every carrier's address and web address, never inline data); `served` is where the
   * verified bytes came from, said when that was another copy of the same bytes (the digest list),
   * with who published it.
   */
  #facts(
    open: Extract<PreviewState, { open: unknown }>['open'],
    t: Translator['t'],
    served?: Location,
    result?: { readonly grade: string; readonly reason?: string | undefined },
  ) {
    if (open.status !== 'PRESENT') return nothing;
    const { file, basis } = open;
    const stored = file.locations.filter((l) => l.uri && l.scheme !== 'data');
    const other = served?.other;
    // The name it was listed under in this tab (a file's name is its folder entry's, never its
    // link's), and the media type its revision declares (a hint, never proof of the bytes).
    const name = this.nav?.nameFor(file.file);
    // In a box the facts measure, to stack in a narrow pane (app.css, .efs-preview-facts-box).
    return html`<div class="efs-preview-facts-box"><dl class="efs-facts efs-preview-facts">
      ${
        name
          ? html`<dt>${t('files.preview.meta.name')}</dt>
              <dd class="efs-preview-name" translate="no" dir="auto">
                ${visible(labelParts(name), t)}
              </dd>`
          : nothing
      }
      ${
        file.mediaType
          ? html`<dt>${t('files.preview.meta.type')}</dt>
              <dd class="efs-preview-type">
                <code translate="no" dir="ltr" class="efs-hash">${visible(labelParts(file.mediaType), t)}</code>
              </dd>`
          : nothing
      }
      ${
        stored.length > 0
          ? html`<dt>${t('files.preview.meta.storedAt')}</dt>
              <dd>
                <ul class="efs-preview-locations" role="list">
                  ${stored.map(
                    (l) =>
                      html`<li><code translate="no" dir="ltr" class="efs-hash">${l.uri}</code></li>`,
                  )}
                </ul>
                ${
                  other
                    ? html`<p class="efs-quiet efs-preview-other-copy">
                        ${whoMessage(
                          this.host.translator,
                          'files.preview.otherCopy',
                          { author: other.publisher },
                          verifiedEfs(this.host.reader.get()),
                          this.host.names.get(),
                        )}
                      </p>`
                    : nothing
                }
              </dd>`
          : nothing
      }
      ${
        file.author !== null && verifiedEfs(this.host.reader.get())
          ? html`<dt>${t('files.preview.meta.author')}</dt>
              <dd class="efs-preview-author">${person({
                ...authorWho(
                  verifiedEfs(this.host.reader.get()) as Efs,
                  file.author,
                  undefined,
                  this.host.names.get(),
                ),
                size: 'inline',
                translator: this.host.translator,
              })}</dd>`
          : nothing
      }
      ${this.#chosenFact(file, t)}
      <dt>${t('files.preview.meta.size')}</dt>
      <dd>${fileSizeExact(file.size, t)}</dd>
      <dt>${t('files.preview.meta.sha256')}</dt>
      <dd><code translate="no" dir="ltr" class="efs-hash">${file.sha256}</code></dd>
      <dt>${t('files.preview.meta.layout')}</dt>
      <dd><code translate="no">${file.layout}</code></dd>
      <dt>${t('files.preview.meta.revision')}</dt>
      <dd><code translate="no" dir="ltr" class="efs-hash">${file.revision}</code></dd>
      <dt>${t('files.preview.meta.basis')}</dt>
      <dd translate="no" dir="ltr">${basis.blockNumber.toString()} · ${basis.endpoint}</dd>
      ${
        // The read's raw result, beside the plain words at the top (James, feedback row 5).
        result
          ? html`<dt>${t('files.preview.meta.result')}</dt>
              <dd class="efs-preview-result" translate="no" dir="ltr">
                <code class="efs-outcome-code">${result.grade}</code>${
                  result.reason && result.reason !== result.grade
                    ? html` <code class="efs-outcome-reason">${result.reason}</code>`
                    : nothing
                }
              </dd>`
          : nothing
      }
    </dl></div>`;
  }

  /**
   * "A's version, chosen by B" (gap 1): the author whose HEAD decided this view chose a revision
   * someone else published. Nothing when they are the same (an ordinary edit, or going back to
   * one's own), or for a revision opened directly (no author).
   */
  #chosenFact(file: OpenedFile, t: Translator['t']) {
    const words = chosenWords(
      verifiedEfs(this.host.reader.get()),
      file.revisionPublisher,
      file.author,
      readerOf(this.host),
      this.host.names.get(),
    );
    if (!words || !file.author) return nothing;
    return html`<dt>${t('files.preview.meta.version')}</dt>
      <dd class="efs-preview-chosen">${whoMessage(
        this.host.translator,
        words.id,
        words.id === 'files.adopt.chosenBy'
          ? { publisher: file.revisionPublisher, author: file.author }
          : { publisher: file.revisionPublisher },
        verifiedEfs(this.host.reader.get()),
        this.host.names.get(),
      )}</dd>`;
  }

  /** Text the editor can round-trip: verified, shown in full, and opened by object link. */
  #editable(content: Content | undefined): boolean {
    const link = this.target.get();
    return (
      content?.kind === 'text' &&
      !content.truncated &&
      link.status === 'target' &&
      link.target.kind === 'file'
    );
  }

  #canonical(): string {
    const link = this.target.get();
    return link.status === 'target' ? link.canonical : '';
  }

  /**
   * An unsaved edit of this file that the editor can't show, because the file can't be opened
   * as editable text now: gone, no longer text, too large, or unreadable right now. Said, with a
   * way to discard it, so the leave prompt never stays with no way to clear it. If a later read
   * gets the text, the editor reopens on the edit as usual.
   */
  /**
   * `elsewhere`: the link settled as something other than a readable file (a folder, nothing,
   * UNKNOWN), so the kept edit can't be shown either.
   */
  #unreachableDraft(s: PaneState | undefined, t: Translator['t'], elsewhere = false) {
    const drafts = this.host.saving.drafts;
    const key = this.#draftKey();
    // Read the count so this re-renders when the edit is dropped.
    if (drafts.count.get() === 0 || key === undefined || !drafts.get(key)) return nothing;
    if (!elsewhere && (!s || s.phase === 'opening' || s.phase === 'reading')) return nothing;
    const editable =
      !elsewhere &&
      s !== undefined &&
      s.phase === 'read' &&
      s.bytes.grade === 'VERIFIED' &&
      s.bytes.bytes !== undefined &&
      this.#editable(s.content);
    if (editable) return nothing;
    return html`<wa-callout variant="warning" size="small" class="efs-draft-unreachable">
      <span slot="icon">${appIcon('triangle-exclamation')}</span>
      <div class="wa-stack wa-gap-xs">
        <p>${t('files.edit.unreachable')}</p>
        <div>
          <wa-button
            size="s"
            appearance="outlined"
            class="efs-draft-discard"
            @click=${() => {
              drafts.drop(key);
              this.#editing.set(false);
              this.#resumed = false;
              // The button goes away with the notice: keep focus in the pane.
              void this.updateComplete.then(() =>
                this.querySelector<HTMLElement>('.efs-preview')?.focus(),
              );
            }}
            >${t('files.edit.discardUnreachable')}</wa-button
          >
        </div>
      </div>
    </wa-callout>`;
  }

  /** The key of this file's unsaved edit: its canonical route in the realm in view. */
  /**
   * An unsaved edit's key: the file, never a route carrying a Lens. The same file opened with and
   * without `?lens=` is one edit, not two.
   */
  #draftKey(): string | undefined {
    const location = this.host.location.get();
    const target = this.target.get();
    if (location.kind !== 'realm' || target.status !== 'target') return undefined;
    const file =
      target.target.kind === 'file'
        ? link({ kind: 'object', subject: target.target.subject })
        : target.canonical;
    return draftKey(location.realm, file);
  }

  #currentLens(): Lens | undefined {
    const efs = verifiedEfs(this.host.reader.get());
    const link = this.target.get();
    return efs && link.status === 'target' ? this.#viewLens(efs, link) : undefined;
  }

  #viewNotices(t: Translator['t']) {
    const other = this.#notInView.get();
    if (other !== undefined && !this.#first.get()) {
      return html`<wa-callout variant="neutral" size="small" class="efs-edit-not-in-view">
        <span slot="icon">${appIcon('circle-info')}</span>
        <div class="wa-split wa-gap-s">
          <p>${whoMessage(
            this.host.translator,
            'files.edit.notInView',
            { author: other },
            verifiedEfs(this.host.reader.get()),
            this.host.names.get(),
          )}</p>
          <wa-button
            size="s"
            class="efs-edit-show-mine"
            @click=${() => {
              this.#first.set(
                this.#lastAccount
                  ? { author: this.#lastAccount, own: true, gated: false }
                  : undefined,
              );
              this.#notInView.set(undefined);
              this.#reload();
            }}
            >${t('files.edit.showMine')}</wa-button
          >
        </div>
      </wa-callout>`;
    }
    const first = this.#first.get();
    if (first) {
      return html`<p
        class="wa-cluster wa-gap-xs efs-quiet ${first.own ? 'efs-viewing-mine' : 'efs-viewing-author'}"
      >
        ${
          first.own
            ? t('files.edit.viewingMine')
            : whoMessage(
                this.host.translator,
                'files.versions.viewingAuthor',
                { author: first.author },
                verifiedEfs(this.host.reader.get()),
                this.host.names.get(),
              )
        }
        <wa-button
          size="s"
          appearance="plain"
          class="efs-show-original"
          @click=${() => {
            this.#first.set(undefined);
            this.#reload();
          }}
          >${t('files.edit.showShared')}</wa-button
        >
      </p>`;
    }
    return nothing;
  }

  /** An object link that isn't (yet) known to be a file: never read as one. */
  #object(named: ObjectKind, t: Translator['t']) {
    switch (named.status) {
      case 'folder':
        return html`<p class="efs-quiet efs-preview-folder">${t('files.preview.isFolder')}</p>`;
      case 'noPath':
        return html`<div class="wa-stack wa-gap-xs efs-preview-no-path" role="status">
          <p>
            ${tRich(
              t,
              named.why === 'masked'
                ? 'files.preview.pathMasked'
                : named.why === 'notFolder'
                  ? 'files.preview.pathNotFolder'
                  : 'files.preview.pathAbsent',
              { name: labelParts(named.name) },
            )}
          </p>
          <div>
            <wa-button size="s" appearance="outlined" @click=${() => this.object?.retry()}
              ><span slot="start">${appIcon('rotate-right')}</span>${t('outcome.retry')}</wa-button
            >
          </div>
        </div>`;
      case 'absent':
      case 'invalid':
      case 'unknown':
        return html`<efs-outcome
          .kind=${'read'}
          .code=${named.status === 'absent' ? 'ABSENT_PROVEN' : named.status === 'invalid' ? 'INVALID' : 'UNKNOWN'}
          .reason=${named.status === 'absent' ? NO_RECORD : named.reason?.code}
          .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
          .translator=${this.host.translator}
          retryable
          @efs-retry=${() => this.object?.retry()}
        ></efs-outcome>`;
      default:
        return html`<p class="wa-cluster wa-gap-xs" role="status">
          <wa-spinner></wa-spinner>${t('files.preview.opening')}
        </p>`;
    }
  }

  /** This pane's current read's gateway requests (none before it reaches a gateway). */
  #gatewayRequests(): readonly GatewayRequest[] {
    const mark = this.#gatewayMark;
    return this.host.gateways?.requests.get().filter((r) => r.seq >= mark) ?? [];
  }

  /** The network's gateway lists in effect, for naming a gateway by its label. */
  #gatewayLists() {
    const n = this.host.network.get();
    return n.status === 'CONFIGURED' ? CARRIERS.map((c) => gatewaysOf(n.network, c)) : [];
  }

  /**
   * While a read runs: the gateway it is waiting on, by name ("Fetching from Filebase…", then
   * "Trying Pinata…" once the first has failed or timed out), never a bare spinner. Before any
   * gateway request, the phase's own words.
   */
  #progress(phase: 'opening' | 'reading', t: Translator['t']) {
    const requests = this.#gatewayRequests();
    const waiting = waitingOn(requests);
    if (!waiting) return t(phase === 'opening' ? 'files.preview.opening' : 'files.preview.reading');
    const name = gatewayName(waiting.origin, this.#gatewayLists());
    return t(waiting.seq === requests[0]?.seq ? 'files.gateway.fetching' : 'files.gateway.trying', {
      name: labelText(name),
    });
  }

  /** No gateway gave the file: each one tried, and why, in plain words; then when to try again. */
  #gatewayFailure(
    mediaType: string | undefined,
    attempts: Parameters<typeof gatewayTries>[1],
    t: Translator['t'],
  ) {
    const tries = gatewayTries(this.#gatewayRequests(), attempts, mediaType);
    if (tries.length === 0) return nothing;
    const lists = this.#gatewayLists();
    const seconds = String(GATEWAY_TIMEOUT_MS / 1000);
    return html`<div class="wa-stack wa-gap-3xs efs-gateway-tries">
      <p>${t('files.gateway.tried')}</p>
      <ul>
        ${tries.map(
          (g) =>
            html`<li>
              ${tRich(t, `files.gateway.why.${g.why}`, {
                name: labelParts(gatewayName(g.origin, lists)),
                seconds,
              })}
            </li>`,
        )}
      </ul>
      ${
        tries.some((g) => g.why === 'timeout' || g.why === 'busy' || g.why === 'missing')
          ? html`<p class="efs-quiet">${t('files.gateway.tryLater')}</p>`
          : nothing
      }
    </div>`;
  }

  #body(s: PaneState, t: Translator['t']) {
    // The person's own Try again: other locations may be read again (runPreview's `asked`).
    const retry = () => this.#reload(false, undefined, true);
    switch (s.phase) {
      case 'opening':
      case 'reading':
        return html`<p class="wa-cluster wa-gap-xs" role="status">
          <wa-spinner></wa-spinner>${this.#progress(s.phase, t)}
        </p>`;
      case 'load-failed':
        return html`<wa-callout variant="danger">
          <span slot="icon">${appIcon('circle-exclamation')}</span>
          <div class="wa-stack wa-gap-xs">
            <p>${t('files.preview.loadFailed')}</p>
            <div>
              <wa-button size="s" @click=${() => location.reload()}
                ><span slot="start">${appIcon('rotate-right')}</span>${t('outcome.retry')}</wa-button
              >
            </div>
          </div>
        </wa-callout>`;
      case 'failed':
        return html`<wa-callout variant="danger">
          <span slot="icon">${appIcon('circle-exclamation')}</span>
          <div class="wa-stack wa-gap-xs">
            <p>${t('files.preview.failed')}</p>
            <div>
              <wa-button size="s" @click=${retry}
                ><span slot="start">${appIcon('rotate-right')}</span>${t('outcome.retry')}</wa-button
              >
            </div>
          </div>
        </wa-callout>`;
      case 'not-present':
        return html`<efs-outcome
          .kind=${'read'}
          .code=${s.open.status}
          .reason=${'reason' in s.open ? s.open.reason?.code : undefined}
          .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
          .translator=${this.host.translator}
          retryable
          @efs-retry=${retry}
        ></efs-outcome>`;
      case 'gated':
        // A public version shown from Versions says whose it is, with the way back, before its
        // contents are asked for.
        return html`${this.#facts(s.open, t)}
          ${this.#viewNotices(t)}
          <div class="wa-stack wa-gap-xs efs-preview-gated">
            <p>${t('files.preview.gated')}</p>
            <div>
              <wa-button
                size="s"
                class="efs-preview-show"
                @click=${() => {
                  // A public version shown from Versions: let it through for this view only.
                  const first = this.#first.get();
                  if (first?.gated) this.#first.set({ ...first, gated: false });
                  else {
                    // Lifted for what the link opens: the file, or the one version.
                    const l = this.target.get();
                    this.nav?.ungate(l.status === 'target' ? gateKey(l.target) : s.open.file.file);
                  }
                  this.#reload();
                }}
                >${t('files.preview.showPreview')}</wa-button
              >
            </div>
          </div>`;
      case 'too-large':
        // Past the reader's capacity: nothing could load it, so no "Load it".
        if (s.beyondReader)
          return html`${this.#facts(s.open, t)}
            <p class="efs-quiet efs-preview-too-large">${this.#tooLargeToOpen(s.open.file.size, s.limit, t)}</p>`;
        return html`${this.#facts(s.open, t)}
          <div class="wa-stack wa-gap-xs">
            <p>${t('files.preview.tooLarge', {
              size: Number(s.open.file.size),
              limit: Number(s.limit),
            })}</p>
            <div>
              <wa-button size="s" @click=${() => this.#reload(true)}
                ><span slot="start">${appIcon('download')}</span>${t('files.preview.load')}</wa-button
              >
            </div>
          </div>`;
      case 'read': {
        const { bytes, content, open } = s;
        const verified = bytes.grade === 'VERIFIED' && bytes.bytes ? bytes.bytes : undefined;
        // Simple first (James, feedback 2): the name and small badges, then the file itself and
        // only its critical actions. The rest waits under "Show details" (#details).
        return html`${this.#head(s, t)}
          ${this.#viewNotices(t)}
          ${verified ? nothing : this.#gatewayOffer(open.file, t)}
          ${
            // Larger than this app reads (the reader refused it before any request: TOO_LARGE with
            // no attempts, or every copy tried was): said as that, not as "unavailable".
            !verified &&
            (
              ('reason' in bytes && bytes.reason?.code === 'TOO_LARGE') ||
                (bytes.attempts.length > 0 &&
                  bytes.attempts.every((a) => a.outcome === 'TOO_LARGE'))
            )
              ? html`<p class="efs-quiet efs-preview-too-large">${this.#tooLargeToOpen(
                  open.file.size,
                  readCapacity(verifiedEfs(this.host.reader.get())),
                  t,
                )}</p>`
              : nothing
          }
          ${
            verified
              ? this.#editing.get() && this.#editable(content)
                ? html`<efs-file-editor
                    .host=${this.host}
                    .efs=${verifiedEfs(this.host.reader.get())}
                    .file=${open.file}
                    .since=${open.basis.admissions}
                    .link=${this.#canonical()}
                    .original=${content?.kind === 'text' ? content.text : ''}
                    .draft=${this.#draftText.get()}
                    .draftKey=${this.#draftKey() ?? ''}
                    .resumed=${this.#resumed}
                    .lens=${this.#currentLens()}
                    .markdown=${isMarkdown(open.file.mediaType, this.nav?.nameFor(open.file.file))}
                    @efs-edit-done=${this.#onEditDone}
                  ></efs-file-editor>`
                : html`${
                    content?.kind === 'text'
                      ? this.#textView(open.file, content, t, verified)
                      : content?.kind === 'media'
                        ? this.#mediaView(content, verified.length, t)
                        : content?.kind === 'pdf'
                          ? this.#pdfView(verified, open.file, t)
                          : content?.kind === 'mismatch'
                            ? html`<p class="efs-preview-mismatch">
                                ${tRich(t, 'files.preview.mismatch', { declared: labelParts(content.declared) })}
                              </p>`
                            : html`<p>${t('files.preview.binary')}</p>`
                  }
                  <div class="wa-cluster wa-gap-xs">
                    ${
                      this.#editable(content) && !this.host.saving.hosting.shared
                        ? html`<wa-button
                            size="s"
                            variant="brand"
                            class="efs-edit-start"
                            @click=${() => {
                              this.#notInView.set(undefined);
                              this.#resumed = false;
                              this.#editing.set(true);
                            }}
                            ><span slot="start">${appIcon('pen-to-square')}</span>${t('files.edit.start')}</wa-button
                          >`
                        : nothing
                    }
                    ${
                      this.#adoptable(open.file)
                        ? html`<wa-button
                            size="s"
                            class="efs-adopt-use"
                            @click=${() => this.#adopt(open.file.file, open.file.revision, false)}
                            ><span slot="start">${appIcon('circle-check')}</span>${t('files.adopt.button')}</wa-button
                          >`
                        : nothing
                    }
                    <wa-button
                      size="s"
                      class="efs-preview-save"
                      @click=${() => this.#save(verified, open.file, content)}
                      ><span slot="start">${appIcon('download')}</span>${t('files.preview.save')}</wa-button
                    >
                    ${this.#sourceToggle(open.file, content, t)}
                  </div>
                  ${
                    this.#editable(content) && this.host.saving.hosting.shared
                      ? sharedGatewayNotice(this.host.saving.hosting, t)
                      : nothing
                  }`
              : bytes.blockedOrigins && bytes.blockedOrigins.length > 0
                ? html`<div class="wa-stack wa-gap-xs efs-publisher-hosts">
                    ${bytes.blockedOrigins.map(
                      (
                        origin,
                      ) => html`<p>${t('files.preview.publisherHost', { host: hostOf(origin) })}</p>
                        <div class="wa-cluster wa-gap-xs">
                          <wa-button
                            size="s"
                            @click=${() => this.#reload(true, [origin])}
                            ><span slot="start">${appIcon('download')}</span>${t(
                              'files.preview.loadFromHost',
                              {
                                host: hostOf(origin),
                              },
                            )}</wa-button
                          >
                        </div>`,
                    )}
                    <div>
                      <wa-button
                        size="s"
                        appearance="outlined"
                        @click=${() => openSettings(this, 'network')}
                        ><span slot="start">${appIcon('gear')}</span>${t('files.preview.alwaysAllow')}</wa-button
                      >
                    </div>
                  </div>`
                : bytes.attempts.length > 0
                  ? this.#gatewayFailure(open.file.mediaType, bytes.attempts, t)
                  : nothing
          }
          ${
            // Read by itself, larger than this pane read by itself before the 200 MB line, for its type:
            // only its own locations were tried. Other locations wait
            // for this press (or Try again, when the outcome offers it).
            !verified &&
            s.ownOnly &&
            describeOutcome(
              'bytes',
              bytes.grade,
              'reason' in bytes ? bytes.reason?.code : undefined,
            ).retry !== 'transient'
              ? html`<div>
                  <wa-button
                    size="s"
                    class="efs-preview-other-locations"
                    @click=${() => this.#reload(false, undefined, true)}
                    ><span slot="start">${appIcon('rotate-right')}</span>${t(
                      'files.preview.tryOtherLocations',
                    )}</wa-button
                  >
                </div>`
              : nothing
          }
`;
      }
    }
  }

  /**
   * The top of a file read (feedback 2): its name, then small badges: whether its bytes checked
   * out (the trust signal, with its retry), its declared type and its size.
   */
  /** The file's hidden and system flags, read-only (out-of-the-way.ts): one read for it, by its subject. */
  #outOfTheWay(subject: string, basis: { readonly blockHash: string }, t: Translator['t']) {
    const ref = { kind: 'object', id: subject } as const;
    // At the snapshot the file was opened at, under the Lens it was read with.
    const page = flagsAt(
      [ref],
      scopeOf(basis, this.#currentLens() ?? verifiedEfs(this.host.reader.get())?.lens.default),
    );
    return reasonState(t, page.flagsOf(ref), page.simulated, (author) =>
      authorLabel(verifiedEfs(this.host.reader.get()), author, undefined, this.host.names.get()),
    );
  }

  #head(s: Extract<PaneState, { phase: 'read' }>, t: Translator['t']) {
    const { bytes, open } = s;
    const file = open.status === 'PRESENT' ? open.file : undefined;
    const name = file ? this.nav?.nameFor(file.file) : undefined;
    const verified = bytes.grade === 'VERIFIED' && bytes.bytes ? bytes.bytes : undefined;
    // One row (James, 2026-12-14): the name, the check right beside it (only for verified bytes:
    // every other grade keeps its words, bytes-mark.ts), a game's Play or Stop, and at the end
    // small quiet chips: the declared type, the size and where the record says the bytes live.
    const checked = bytesMark(bytes.grade) === 'check';
    const mark = checked
      ? helpFace(
          `efs-preview-verified-${this.#helpId}`,
          html`<span class="efs-preview-verified"
              >${appIcon('circle-check')}<span class="wa-visually-hidden"
                >${t('outcome.bytes.verified')}</span
              ></span
            >`,
          html`<p>${t('outcome.bytes.verified')}</p>`,
        )
      : nothing;
    // Any other read: its own words, colour and retry, on their own line under the row (never in
    // the Selected item's heading: they belong to this read).
    const words = checked
      ? nothing
      : html`<efs-outcome
            compact
            no-codes
            .kind=${'bytes'}
            .code=${bytes.grade}
            .reason=${'reason' in bytes ? bytes.reason?.code : undefined}
            .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
            .translator=${this.host.translator}
            retryable
            @efs-retry=${() => this.#reload(false, undefined, true)}
          ></efs-outcome>`;
    const carrier = carrierLabel(
      carrierScheme(verified ? bytes.location?.scheme : undefined, file?.locations[0]?.scheme),
    );
    const game = file && verified ? this.#gameView(file, verified, t, 'bar') : undefined;
    // By someone outside the reader's view: one quiet chip in words, for any kind (the player's
    // own predicate, on what the page has read).
    const efs = verifiedEfs(this.host.reader.get());
    const outside =
      file !== undefined &&
      efs !== undefined &&
      outsideChip(
        file.author,
        this.host.lens.list.get(),
        readerOf(this.host) && efs.lens.principalOf(readerOf(this.host) as never),
      );
    const row = html`${mark}${game ?? nothing}
      <span class="efs-preview-chips" role="group" aria-label=${t('files.preview.facts')}>
        ${
          outside
            ? html`<span class="efs-preview-badge efs-preview-outside"
                >${t('files.preview.outside')}</span
              >`
            : nothing
        }
        ${
          file?.mediaType
            ? html`<span class="efs-preview-badge efs-preview-type" translate="no" dir="ltr"
                >${visible(labelParts(file.mediaType), t)}</span
              >`
            : nothing
        }
        ${
          file
            ? html`<span class="efs-preview-badge efs-preview-size"
                >${fileSize(file.size)}</span
              >`
            : nothing
        }
        ${
          carrier
            ? html`<span class="efs-preview-badge efs-preview-carrier">${t(carrier)}</span>`
            : nothing
        }
      </span>`;
    const headed = this.headed?.get() === true;
    // Headed by the Selected item (entry.ts): the row joins its name there; else the name is here.
    if (headed) this.#row = row;
    return html`${
      headed
        ? nothing
        : html`<div class="efs-preview-head efs-head-row">
            ${(() => {
              // Its name, or its kind when none is known (opened by its object link).
              const title = rowTitle(name, game !== undefined);
              return 'name' in title
                ? html`<h3 class="efs-preview-title" translate="no" dir="auto">
                    ${visible(labelParts(title.name), t)}
                  </h3>`
                : html`<h3 class="efs-preview-title efs-preview-kind">${t(title.label)}</h3>`;
            })()}
            ${row}
          </div>`
    }
    ${words}
    ${
      // Hidden or system (out-of-the-way.ts): said here, read-only; its link opens it anyway.
      file && open.status === 'PRESENT' ? this.#outOfTheWay(file.file, open.basis, t) : nothing
    }`;
  }

  /**
   * Everything past the file itself (feedback 2): its fingerprint and facts, the extra actions
   * (a new version, Tag), where it is tagged, its versions, its history and where else its bytes
   * are stored. Closed by default; open or closed is the Folder view's option, kept on this
   * device. Nothing in it is read until it is opened.
   */
  #details(
    s: PaneState | undefined,
    link: Extract<LinkState, { status: 'target' }>,
    efs: Efs,
    t: Translator['t'],
  ) {
    const target = link.target;
    if (target.kind !== 'file') return nothing;
    const open = this.host.folderView.get().details;
    const present = s && 'open' in s && s.open.status === 'PRESENT' ? s.open : undefined;
    const read = s?.phase === 'read' ? s : undefined;
    const verified = read?.bytes.grade === 'VERIFIED' && read.bytes.bytes !== undefined;
    const body = () => html`<div class="wa-stack wa-gap-m efs-preview-more-body">
      ${
        present && verified
          ? fingerprintLine(
              present.file.sha256,
              this.#copied.get()?.sha256 === present.file.sha256
                ? (this.#copied.get()?.state ?? 'idle')
                : 'idle',
              (copy) => this.#copyFingerprint(present.file.sha256, copy),
              t,
            )
          : nothing
      }
      ${
        // The gated and too-large views show the facts already, in place of the file.
        read && present
          ? this.#facts(present, t, read.bytes.location, {
              grade: read.bytes.grade,
              reason: 'reason' in read.bytes ? read.bytes.reason?.code : undefined,
            })
          : nothing
      }
      ${
        // Every source tried, when none gave the bytes: what each said, as the SDK said it.
        read && !verified && read.bytes.attempts.length > 0
          ? html`<div class="wa-stack wa-gap-3xs efs-preview-technical">
              <p class="efs-quiet">${t('files.preview.attempts')}</p>
              <ul class="efs-attempts">
                ${read.bytes.attempts.map(
                  (a) => html`<li translate="no" dir="ltr">
                    <code>${a.location}</code> · ${a.outcome}${a.detail ? ` (${a.detail})` : ''}
                  </li>`,
                )}
              </ul>
            </div>`
          : nothing
      }
      ${
        present && verified
          ? html`<div class="wa-cluster wa-gap-xs efs-preview-more-actions">
              ${this.#versionButton(present.file, t)}
              ${
                this.host.saving.hosting.shared
                  ? nothing
                  : html`<wa-button
                      size="s"
                      class="efs-preview-tag"
                      @click=${() => this.#tag(present.file.file)}
                      ><span slot="start">${appIcon('tag')}</span>${t('files.tag.button')}</wa-button
                    >`
              }
            </div>`
          : nothing
      }
      <efs-files-file-tags
        .host=${this.host}
        .efs=${efs}
        .subject=${target.subject}
        .lens=${this.#viewLens(efs, link)}
        .lensFromLink=${link.lens !== undefined}
        .edits=${this.tagEdits}
      ></efs-files-file-tags>
      <efs-files-file-versions
        .host=${this.host}
        .efs=${efs}
        .subject=${target.subject}
        .lens=${readLens(efs, link, this.nav, readerOf(this.host))}
        .shown=${shownAuthor(s)}
        .stamp=${this.#versionsStamp(efs, link)}
        @efs-version-show=${(event: Event) => this.#onVersionShow(event, efs)}
      ></efs-files-file-versions>
      ${
        // Where else these bytes are stored (v1 parity F2), for the revision shown.
        present
          ? html`<efs-files-file-history
                .host=${this.host}
                .efs=${efs}
                .file=${present.file}
                .stamp=${String(this.#fileSaves.get())}
                @efs-adopt=${(event: Event) => {
                  const { file, revision } = (event as CustomEvent<AdoptDetail>).detail;
                  this.#adopt(file, revision, true);
                }}
              ></efs-files-file-history>
              <efs-files-file-locations
                .host=${this.host}
                .efs=${efs}
                .file=${present.file}
                .stamp=${String(this.#fileSaves.get())}
                .canAdd=${!this.host.saving.hosting.shared}
                @efs-location-add=${() => this.#addLocation(present)}
              ></efs-files-file-locations>`
          : nothing
      }
    </div>`;
    return html`<wa-details
      class="efs-section efs-preview-more"
      ?open=${open}
      appearance="plain"
      icon-placement="start"
      @wa-show=${(event: Event) => this.#detailsToggled(event, true)}
      @wa-hide=${(event: Event) => this.#detailsToggled(event, false)}
    >
      <span slot="summary">${t('files.preview.showDetails')}</span>
      ${open ? body() : nothing}
    </wa-details>`;
  }

  /**
   * A file on a carrier (IPFS, Arweave, Swarm: carriers.ts) that can't be read because no gateway
   * is in effect (a config's or the person's `[]`; otherwise the defaults, carriers.ts): what it is, "Use public gateways" (named, with
   * what they see), and "Add my own gateway". Nothing is turned on without the person's click.
   * The first of the file's locations, in order, whose carrier has no gateway in effect.
   */
  #gatewayOffer(file: OpenedFile, t: Translator['t']) {
    const now = this.host.network.get();
    if (!('network' in now)) return nothing;
    const network = now.network;
    // Only a location the SDK would read (it has a uri): an encrypted Swarm reference has none,
    // and a gateway for it would read nothing.
    const kind: GatewayKind | undefined = file.locations
      .filter((l) => l.uri)
      .map((l) => carrierOf(l.scheme))
      .find((c): c is GatewayKind => c !== undefined && !hasGateway(gatewaysOf(network, c)));
    if (!kind) return nothing;
    const state = this.#gatewayChoice.get();
    return html`<div class="wa-stack wa-gap-xs efs-gateway-offer" data-kind=${kind}>
      <p>${t(STORED_ON[kind])}</p>
      <div class="wa-cluster wa-gap-xs">
        <wa-button
          size="s"
          variant="brand"
          class="efs-gateway-public"
          ?loading=${state === 'saving'}
          @click=${async () => {
            this.#gatewayChoice.set('saving');
            const result = await this.host.usePublicGateways(kind);
            this.#gatewayChoice.set(result === 'SAVED' ? undefined : 'failed');
          }}
          >${t('files.gateway.usePublic')}</wa-button
        >
        <wa-button
          size="s"
          appearance="outlined"
          class="efs-gateway-own"
          @click=${() => openSettings(this, 'network')}
          ><span slot="start">${appIcon('gear')}</span>${t('files.gateway.addOwn')}</wa-button
        >
      </div>
      <p class="efs-quiet efs-gateway-note">
        ${t('files.gateway.publicNote', { hosts: publicGatewayNames(kind).join(', ') })}
      </p>
      ${
        state === 'failed'
          ? html`<p class="efs-folder-name-error" role="alert">${t('files.gateway.failed')}</p>`
          : nothing
      }
    </div>`;
  }

  /**
   * Tag: the file shown, by its permanent subject. It's named by its short id until the SDK names
   * files in lists (a file's name isn't part of its link).
   */
  #tag(subject: string): void {
    const dialog = this.querySelector<EfsFolderSave>(
      'efs-files-folder-save.efs-preview-tag-dialog',
    );
    dialog?.open({
      kind: 'tag',
      targets: [{ kind: 'file', subject: subject as never }],
      names: [shortId(subject)],
    });
  }

  /** The header row for the Selected item's heading (entry.ts), when it names the file. */
  readonly marks = state<unknown>(nothing);
  #row: unknown = nothing;
  readonly #helpId = ++previewIds;

  override render() {
    this.#row = nothing;
    const out = this.#render();
    this.marks.set(this.#row);
    return out;
  }

  #render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const link = this.target.get();
    const composing = this.composer?.current.get();
    if (composing) return readerNotice(this, this.host, t) ?? this.#compose(composing);
    if (link.status === 'none') return html`<p class="efs-quiet">${t('files.preview.empty')}</p>`;
    // A link with a non-ASCII word, while the word fold's data loads (target.ts).
    if (link.status === 'loading') {
      return html`<p class="wa-cluster wa-gap-xs" role="status">
        <wa-spinner></wa-spinner>${t('files.preview.opening')}
      </p>`;
    }
    // A tag or an address lists in Entries; a row opened from it shows here. Names under an
    // address are looked up first, then opened by their own link (or said why not), as paths are.
    if (link.status === 'topic' || (link.status === 'home' && link.names.length === 0)) {
      return html`<p class="efs-quiet">${t('files.preview.empty')}</p>`;
    }
    if (link.status === 'invalid') {
      // A tag path with a word the chain's grammar refuses (sdk-v2 e229ea3 parseLink checks each
      // word): said as such, since the link is otherwise a tag's.
      return html`<wa-callout variant="warning" class="efs-preview-invalid" data-rule=${link.rule}>
        <span slot="icon">${appIcon('triangle-exclamation')}</span>
        ${
          link.rule === 'fold-unavailable'
            ? html`<p>${t('files.fold.unavailable')}</p>`
            : link.rule === 'bad-word'
              ? html`<p>
                ${t('files.preview.badWordNamed')}
                <bdi translate="no" class="efs-bad-word">${visible(wordParts(link.word), t)}</bdi>
                ${badWordNote(link.detail, t)}
              </p>`
              : html`<p>
                ${t('files.preview.invalidLink')}
                <code translate="no" dir="ltr">${link.rule}</code>
              </p>`
        }
      </wa-callout>`;
    }
    const notice = readerNotice(this, this.host, t);
    if (notice) return notice;
    // A path link: looked up, then replaced by the link of what it leads to; until then (or when
    // it leads nowhere) this pane says so. A name link the same, until it is a file (then shown
    // as one: target.ts shownLink).
    if (link.status === 'path' || link.status === 'home' || link.status === 'named') {
      return html`<div class="wa-stack wa-gap-m efs-preview" tabindex="-1">
        ${this.#object(this.object?.kind.get() ?? { status: 'pending' }, t)}
      </div>`;
    }
    const named = link.target.kind === 'file' ? this.object?.kind.get() : undefined;
    const s = this.#state.get();
    if (named && named.status !== 'file' && named.status !== 'none') {
      return html`<div class="wa-stack wa-gap-m efs-preview" tabindex="-1">
        ${this.#unreachableDraft(s, t, named.status !== 'pending')} ${this.#object(named, t)}
      </div>`;
    }
    const reordered = this.#reordered.get();
    const efs = verifiedEfs(this.host.reader.get());
    return html`<div class="wa-stack wa-gap-m efs-preview" tabindex="-1">
      <efs-files-folder-save
        class="efs-preview-tag-dialog"
        .host=${this.host}
        .efs=${efs}
        .lens=${efs?.lens.default}
        @efs-folder-saved=${(event: Event) => this.#onTagged(event, link.canonical)}
        @efs-folder-base-changed=${() => this.#reload()}
      ></efs-files-folder-save>
      ${this.#taggedNotice(link.canonical, t)}
      ${
        reordered?.canonical === link.canonical
          ? html`<p class="efs-quiet efs-preview-reordered" role="status">
              ${whoMessage(
                this.host.translator,
                'files.preview.reordered',
                { author: reordered.author },
                verifiedEfs(this.host.reader.get()),
                this.host.names.get(),
              )}
            </p>`
          : nothing
      }
      ${this.#unreachableDraft(s, t)}
      ${s ? this.#body(s, t) : html`<p class="wa-cluster wa-gap-xs" role="status"><wa-spinner></wa-spinner>${t('files.preview.opening')}</p>`}
      ${efs ? this.#details(s, link, efs, t) : nothing}
    </div>`;
  }
}

/** Why the grammar refused a tag word, from parseLink's `detail` (a closed WordDetail). */
function badWordNote(detail: WordDetail, t: Translator['t']) {
  return html`<span>(${t(badWordReason(detail))})</span>`;
}
