// Registration module for the File Browser's elements. Imported by its entry only.
import { EfsFilesDataViews } from './data-views-bar.ts';
import { EfsFileEditor } from './editor.ts';
import { EfsFileHistory } from './file-history.ts';
import { EfsFileLocations } from './file-locations.ts';
import { EfsFileTags } from './file-tags.ts';
import { EfsFileVersions } from './file-versions.ts';
import { EfsFolderPicker } from './folder-picker.ts';
import { EfsFolderSave } from './folder-save.ts';
import { EfsFilesFolderView } from './folder-view.ts';
import { EfsFilesGalleryThumb } from './gallery-thumb.ts';
import { EfsFilesGovernance } from './governance.ts';
import { EfsFilesListing } from './listing.ts';
import { EfsFilesOverview } from './overview.ts';
import { EfsFilesPoll } from './poll.ts';
import { EfsFilesPollRow } from './poll-row.ts';
import { EfsFilesPollStart } from './poll-start.ts';
import { EfsFilesPreview } from './preview.ts';
import { EfsFilesRemoved } from './removed-list.ts';
import { EfsFilesSubfolders } from './subfolders.ts';
import { EfsFilesSubpaths } from './subpaths.ts';
import { EfsTagPicker } from './tag-picker.ts';
import { EfsFilesThread } from './thread.ts';
import { EfsFilesTopic } from './topic.ts';
import { EfsFilesTree } from './tree.ts';
import { EfsFilesView } from './views.ts';
import { EfsFilesWiki } from './wiki.ts';
import { EfsFilesWord } from './word.ts';

export function registerFilesElements(): void {
  if (!customElements.get('efs-files-view')) customElements.define('efs-files-view', EfsFilesView);
  if (!customElements.get('efs-files-gallery-thumb')) {
    customElements.define('efs-files-gallery-thumb', EfsFilesGalleryThumb);
  }
  if (!customElements.get('efs-files-data-views')) {
    customElements.define('efs-files-data-views', EfsFilesDataViews);
  }
  if (!customElements.get('efs-file-editor'))
    customElements.define('efs-file-editor', EfsFileEditor);
  if (!customElements.get('efs-files-folder-picker')) {
    customElements.define('efs-files-folder-picker', EfsFolderPicker);
  }
  if (!customElements.get('efs-files-file-tags')) {
    customElements.define('efs-files-file-tags', EfsFileTags);
  }
  if (!customElements.get('efs-files-file-versions')) {
    customElements.define('efs-files-file-versions', EfsFileVersions);
  }
  if (!customElements.get('efs-files-file-history')) {
    customElements.define('efs-files-file-history', EfsFileHistory);
  }
  if (!customElements.get('efs-files-file-locations')) {
    customElements.define('efs-files-file-locations', EfsFileLocations);
  }
  if (!customElements.get('efs-files-poll')) customElements.define('efs-files-poll', EfsFilesPoll);
  if (!customElements.get('efs-files-poll-row')) {
    customElements.define('efs-files-poll-row', EfsFilesPollRow);
  }
  if (!customElements.get('efs-files-thread')) {
    customElements.define('efs-files-thread', EfsFilesThread);
  }
  if (!customElements.get('efs-files-poll-start')) {
    customElements.define('efs-files-poll-start', EfsFilesPollStart);
  }
  if (!customElements.get('efs-files-folder-view')) {
    customElements.define('efs-files-folder-view', EfsFilesFolderView);
  }
  if (!customElements.get('efs-files-folder-save')) {
    customElements.define('efs-files-folder-save', EfsFolderSave);
  }
  if (!customElements.get('efs-files-subfolders')) {
    customElements.define('efs-files-subfolders', EfsFilesSubfolders);
  }
  if (!customElements.get('efs-files-subpaths')) {
    customElements.define('efs-files-subpaths', EfsFilesSubpaths);
  }
  if (!customElements.get('efs-files-listing')) {
    customElements.define('efs-files-listing', EfsFilesListing);
  }
  if (!customElements.get('efs-files-preview')) {
    customElements.define('efs-files-preview', EfsFilesPreview);
  }
  if (!customElements.get('efs-files-overview')) {
    customElements.define('efs-files-overview', EfsFilesOverview);
  }
  if (!customElements.get('efs-files-wiki')) customElements.define('efs-files-wiki', EfsFilesWiki);
  if (!customElements.get('efs-files-governance')) {
    customElements.define('efs-files-governance', EfsFilesGovernance);
  }
  if (!customElements.get('efs-files-tree')) {
    customElements.define('efs-files-tree', EfsFilesTree);
  }
  if (!customElements.get('efs-files-removed')) {
    customElements.define('efs-files-removed', EfsFilesRemoved);
  }
  if (!customElements.get('efs-files-tag-picker')) {
    customElements.define('efs-files-tag-picker', EfsTagPicker);
  }
  if (!customElements.get('efs-files-topic')) {
    customElements.define('efs-files-topic', EfsFilesTopic);
  }
  if (!customElements.get('efs-files-word')) {
    customElements.define('efs-files-word', EfsFilesWord);
  }
}
