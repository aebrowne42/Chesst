# About this game

This is a 3D game made with Spritez. How scenes and scripts work: @.spritez/GUIDE.md

The person making it is new to game development. Explain what you did in plain words, keep scripts
short with a comment where something is not obvious, and prefer settings (`static props`) for numbers
they may want to tune.

## Notes about the game

Chess on a flat 2D board: play against a bot, or watch two bots. The bot is written from scratch for this game. The person
does not want code or numbers copied from other chess engines (Stockfish, Komodo, ...). What matters most is that it plays well.

- `scripts/chess.js`: the game and the screen (all of it is `ui.html`; the 3D scene is empty). Bot levels are the list at the top.
- `scripts/rules.js`: rules and moves. `scripts/judge.js`: how good a position is. `scripts/brain.js`: looking ahead.
  These three are copied as text into a background thread by `scripts/thinker.js`, so each must stay one self-contained
  function that uses nothing from outside itself.
- `scripts/knowledge.js`: the numbers for `judge.js`, learned from the bot's games against itself. Do not edit by hand; the order
  is given by `AT` in `judge.js`, so adding something there means learning again.
- `scripts/openings.js`: openings it knows. `scripts/pieces.js`: drawings of the pieces. `scripts/looks.js`: colours and layout.
- After changing `rules.js`, count all positions some moves deep from the start and compare: 20, 400, 8902, 197281, 4865609.
- Changes to the bot's thinking often look good and play worse. Only keep one after a match of a few hundred fast games against the old version.
