# About this game

This is a 3D game made with Spritez. How scenes and scripts work: @.spritez/GUIDE.md

The person making it is new to game development. Explain what you did in plain words, keep scripts
short with a comment where something is not obvious, and prefer settings (`static props`) for numbers
they may want to tune.

## Notes about the game

Chess on a flat 2D board: play against a bot, or watch two bots, also our bot against Stockfish. The bot is written from scratch for this game. The person
does not want code or numbers copied from other chess engines (Stockfish, Komodo, ...). What matters most is that it plays well.

- `scripts/chess.js`: the game and the screen (all of it is `ui.html`; the 3D scene is empty). Bot levels are the list at the top.
- `scripts/rules.js`: rules and moves. `scripts/judge.js`: how good a position is. `scripts/brain.js`: looking ahead.
  These three are copied as text into a background thread by `scripts/thinker.js`, so each must stay one self-contained
  function that uses nothing from outside itself.
- `judge.js` is a small neural network (384 neurons a side, inputs: piece x square). The adding up is done by a tiny WebAssembly
  program, kept as text in `judge.js`; its source is `tools/adder.wat` (needs a browser from 2023 or newer). A lone king is handled
  by a rule of its own (`chase`), because the network alone cannot mate with two bishops or with bishop and knight.
- `scripts/knowledge.js`: the numbers of that network, learned only from the bot's games against itself. Do not edit by hand; they are
  made by `tools/selfplay.mjs` and `tools/learn.py`. Changing the inputs or the size of the network means learning again.
- `tools/`: matches against older versions or Stockfish, a review of the mistakes, and the learning. Not part of the game.
  `tools/README.md` says how, and what was tried already. Stockfish may play against the bot and grade its games, but the bot must
  never learn from its scores.
- The numbers in `brain.js` that look odd (such as 1092 or 548) were tuned by the bot in games against itself. Rounding them is
  harmless, bigger changes need a match.
- `scripts/stockfish.js`: lets Stockfish play when two bots are watched (the list `STOCKFISH` in `chess.js`). It is asked in the same way as
  `thinker.js`. The program itself is `assets/stockfish/stockfish.js`: the small browser version from the npm package stockfish 19.0.2, not
  changed, but written as a script, because an exported game can hold scripts and no `.wasm` files. Its licence (GPL 3) has to stay with it.
  It is only an opponent: our bot must not use anything of it. After a change, try an exported game too: there, browsers allow less.
- `scripts/openings.js`: openings it knows. `scripts/pieces.js`: drawings of the pieces. `scripts/looks.js`: colours and layout.
- After changing `rules.js` or `judge.js`: `node tools/check.mjs`. It counts all positions some moves deep from the start (20, 400,
  8902, 197281, 4865609), compares the quick and the slow way of judging, and plays basic endgames.
- Changes to the bot's thinking often look good and play worse. Only keep one after a match of a few hundred fast games against the old
  version: `node tools/match.mjs --a now --b HEAD`. A better judgement also makes the easy levels stronger, so try them too (`--level 0` to
  `5`) and give them more slip or less depth. Each level is meant to be roughly 250 to 450 Elo above the one before.
