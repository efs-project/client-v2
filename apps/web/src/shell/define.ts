// Registration module for the shell's elements (efs-* only). Imported by the boot entry only.
import { EfsOutcome } from '../ui/outcome-element.ts';
import { EfsPerson } from '../ui/person-element.ts';
import { EfsEndpointList } from './endpoint-list.ts';
import { EfsLensControl } from './lens-control.ts';
import { EfsNetworkIndicator } from './network-indicator.ts';
import { EfsPaneHost } from './pane-host.ts';
import { EfsSavesBanner } from './saves-banner.ts';
import { EfsSettingsPanel } from './settings-panel.ts';
import { EfsShell } from './shell.ts';
import { EfsSwarmUploadSetting } from './swarm-upload-setting.ts';
import { EfsWallet } from './wallet-ui.ts';

export function registerShellElements(): void {
  customElements.define('efs-shell', EfsShell);
  customElements.define('efs-pane-host', EfsPaneHost);
  customElements.define('efs-network-indicator', EfsNetworkIndicator);
  customElements.define('efs-settings-panel', EfsSettingsPanel);
  customElements.define('efs-endpoint-list', EfsEndpointList);
  customElements.define('efs-swarm-upload-setting', EfsSwarmUploadSetting);
  customElements.define('efs-outcome', EfsOutcome);
  customElements.define('efs-person', EfsPerson);
  customElements.define('efs-wallet', EfsWallet);
  customElements.define('efs-saves-banner', EfsSavesBanner);
  customElements.define('efs-lens-control', EfsLensControl);
}
