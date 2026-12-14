# Ethereum File System

This is the top folder of the Ethereum File System on this network. Nobody owns it: anyone can
put a file or folder here. Which ones you see depends on whose files you have chosen to read.

## Where to start

- **humanode**: the Humanode library. Project cards and polls where verified humans vote on how
  the folder looks.
- **cypherpunk**: the Cypherpunk Canon. Nine classic texts in full, from the writing behind
  private communication and digital cash.

Open a folder from the list beside this page. Each folder's README is its front page.

## How these files are kept

Every file has a record on the chain. Small files are stored on the chain itself. Larger texts
and pictures are stored on IPFS: the record holds the file's IPFS address, length and SHA-256
hash, and this app checks what it fetched against that record before showing it.

The texts belong to their authors. EFS stores copies and does not relicense them.

EFS is open source: https://github.com/efs-project
