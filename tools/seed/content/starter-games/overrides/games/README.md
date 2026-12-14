# Games

Fifteen small browser games. Each one is a single self-contained HTML file, stored on IPFS, with a
record on the chain that holds its IPFS address, length and SHA-256 hash. Open a game and it opens
in the Preview, where it runs in a sealed frame: the game runs its own code, but it cannot reach
the page around it or your wallet. Your progress is not kept: closing or reloading a game starts it
again.

Click a game once so it gets your keyboard.

## Start here

- **Infernal Throne** (infernal-throne.html): a fast pixel-art platformer from js13k 2022
  (keyboard or gamepad).
- **Dante** (dante.html): a 3D exploration game, the js13k 2022 winner (keyboard and mouse, or
  touch).
- **Tiny Yurts** (tiny-yurts.html): a cosy road-building puzzle from js13k 2023 (mouse or touch).
- **Pong** (pong.html): play the computer, a friend, or watch a demo (keyboard, mouse or touch).

Then the classics: Snake (snake.html), Tetris (tetris.html), Breakout (breakout.html), Sokoban
(sokoban.html), Block Dude (block-dude.html), Helicopter (helicopter.html), Puzzle Bobble
(puzzle-bobble.html), Doodle Jump (doodle-jump.html), Missile Command (missile-command.html),
Frogger (frogger.html) and Bomberman (bomberman.html). These are short public-domain (CC0) teaching
versions by Steven Lambert, each 4 to 13 KB of plain JavaScript you can read in one sitting.

Every file named here is in this folder.

## Credits and licences

Infernal Throne (Ariel Wexler), Dante (Salvatore Previti, music by Ryan Malm), Tiny Yurts
(burntcustard) and Pong (Jake Gordon) are MIT, and each keeps its licence notice in its file. The
classics are CC0.

Most files are their authors' originals. Pong was gathered into one file, Tiny Yurts was adjusted
to run without browser storage, and Tetris, Doodle Jump, Frogger, Bomberman and Infernal Throne
have small changes to how they sit on the page.

Where each game came from: https://github.com/efs-project/content/tree/main/datasets/web-games
