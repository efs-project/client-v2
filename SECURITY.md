# Security

Please report vulnerabilities privately through this repository's **Security → Report a vulnerability** (GitHub private advisories). Don't open a public issue.

This client is pre-release. It connects to your own wallet only after you click Connect (found through EIP-6963, or an injected `window.ethereum`), reconnects to that wallet on later visits until you disconnect, and asks that wallet to sign and send each save or vote. It never holds a private key. In your browser it stores only your settings, the SDK's save journal, which wallet to reconnect (`efs-wallet`), votes in flight (`efs-vote-claims`) and a cache of what places last showed (`efs-last-seen`). On a shared IPFS gateway it stores nothing and touches no wallet.
