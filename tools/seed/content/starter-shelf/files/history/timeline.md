# Ethereum Timeline

Key moments in Ethereum's history, from the whitepaper to today's upgrades. Where an entry's
document is in this folder, the entry names its file; the other names refer to documents not
stored here. Dates are UTC; block numbers and times come from
mainnet itself.

## 2013–2014: The idea

- **November 2013.** Vitalik Buterin writes the first draft of the Ethereum whitepaper in San Francisco.
  Whitepaper ·
  About the whitepaper
- **23 January 2014.** "Ethereum: Now Going Public": Vitalik introduces the project, its team and the
  plan for an ether sale.
  Read the post (ethereum-now-going-public.md in this folder)
- **April 2014.** Gavin Wood publishes the Yellow Paper, a formal specification of the Ethereum protocol.
  Yellow Paper ·
  About the Yellow Paper
- **17 April 2014.** Gavin Wood's essay "ĐApps: What Web 3.0 Looks Like" sets out the vision of a
  decentralised web built on Ethereum.
  Read the essay (dapps-what-web3-looks-like.md in this folder)
- **22 July 2014.** The ether sale opens. It runs for 42 days, with ether bought in bitcoin.
- **24–28 November 2014.** Devcon 0, the first Ethereum developer conference, is held in Berlin.
  Read the recap (devcon-0-recap.md in this folder)

## 2015–2016: Launch and the DAO

- **30 July 2015.** Frontier, the first live release of Ethereum, launches. Block 1 is mined at
  15:26:28 UTC.
  Ethereum Launches (ethereum-launches.md in this folder) ·
  The genesis block (genesis-block.md in this folder)
- **7 August 2015.** Block 46,147 carries the first transaction, once miners have raised the gas limit
  above 21,000.
  The genesis block (genesis-block.md in this folder)
- **14 March 2016.** The Homestead upgrade activates at block 1,150,000.
- **17 June 2016.** An attacker begins draining ether from The DAO through a recursive-call bug.
  CRITICAL UPDATE Re: DAO Vulnerability (critical-update-re-dao-vulnerability.md in this folder)
- **20 July 2016.** The DAO hard fork activates at block 1,920,000. It moves the ether held by The
  DAO and its child DAOs, including the drained funds, into a contract from which DAO token holders can
  withdraw. The fork block's extra data reads `dao-hard-fork`.
  EIP-779: Hardfork Meta: DAO Fork (eip-779.md in this folder)

## 2020–2022: Proof-of-stake

- **1 December 2020.** The Beacon Chain, Ethereum's proof-of-stake consensus layer, launches alongside
  the proof-of-work chain.
- **5 August 2021.** The London upgrade activates at block 12,965,000, introducing EIP-1559's burned base
  fee.
  EIP-1559
- **24 August 2022.** The Ethereum Foundation announces the mainnet schedule for The Merge.
  Mainnet Merge Announcement (mainnet-merge-announcement.md in this folder)
- **6 September 2022.** The Bellatrix upgrade on the Beacon Chain prepares it for The Merge.
- **15 September 2022.** The Merge: block 15,537,393, mined at 06:42:42 UTC, is the last proof-of-work
  block, and Ethereum continues under proof-of-stake.
  The last proof-of-work block (last-proof-of-work-block.md in this folder) ·
  EIP-3675: Upgrade consensus to Proof-of-Stake (eip-3675.md in this folder)

## 2023–2025: Scaling and accounts

- **12 April 2023.** The Shanghai-Capella ("Shapella") upgrade activates at block 17,034,870, enabling
  withdrawals of staked ether.
- **13 March 2024.** The Cancun-Deneb ("Dencun") upgrade activates at block 19,426,587, adding blob
  transactions that make rollup data much cheaper.
  EIP-4844: Shard Blob Transactions
- **7 May 2025.** The Prague-Electra ("Pectra") upgrade activates at block 22,431,084. Among other
  changes, it lets ordinary accounts set code for themselves.
  EIP-7702: Set Code for EOAs
- **3 December 2025.** The Fulu-Osaka ("Fusaka") upgrade activates at block 23,935,694, introducing
  PeerDAS so nodes can check blob data by sampling it.
  EIP-7594: PeerDAS

For an overview of this folder, see
Ethereum History (README.md in this folder). Upgrade dates and block numbers match
ethereum.org's [history of Ethereum forks](https://ethereum.org/en/ethereum-forks/).
