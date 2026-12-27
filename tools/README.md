# Tools for making the bot better

None of this is part of the game; the game never loads it. Run the commands in a terminal, in the project folder. They need
Node.js (nodejs.org). They use about half of the processor at low priority, so the computer stays usable.

## Did a change make the bot better?

    node tools/check.mjs                            is everything still right? (half a minute)
    node tools/match.mjs --a now --b HEAD           the scripts as they are now against the last version saved in git

The answer looks like `That is 54.1%, or 29 Elo (surely between 5 and 53)`. As long as the lower number is below 0, it may still be luck:
play more games (`--games 2000`), or do not keep the change. 100 Elo more means winning about 64 of 100 points.

## Against Stockfish

Stockfish is a free program from stockfishchess.org. It only plays and grades. Nothing in the bot is copied from it, and the bot does
not learn from its opinions.

    node tools/match.mjs --b stockfish --elo 2800 --ms 3000 --bms 100 --games 40 --save games.jsonl --stockfish C:/path/to/stockfish.exe
    node tools/review.mjs games.jsonl --stockfish C:/path/to/stockfish.exe

`--elo` (1320 to 3190) is how strong Stockfish pretends to be. The second command shows the moves with which the bot gave the most away.
Do not compare these averages between two versions of the bot: a bot that is losing already has little left to give away.

## Teaching the bot

The numbers in `scripts/knowledge.js` come from games of the bot against itself. To let it learn on:

    node tools/selfplay.mjs C:/learning/round1 --minutes 30         plays, and writes down millions of positions
    python tools/learn.py C:/learning/round1                        learns from them and writes scripts/knowledge.js
    node tools/check.mjs
    node tools/match.mjs --a now --b HEAD                           better than before? Then save it in git and do the next round.

Every round makes better games, which teach better. Give `learn.py` the folders of the last two or three rounds together. It needs Python with
PyTorch (pytorch.org) and an NVIDIA graphics card, or a lot of patience.

## Where it stands (December 2026)

How many of the points the bot got. "Before" is the version from before the network, c35debb in git.

| Opponent | Time a move | Before | Now |
|---|---|---|---|
| the version before | 0.1 s each | | 95% of 340 games |
| Stockfish 19 at 2800 | bot 0.1 s, Stockfish 0.05 s | 21% | 61% of 100 games |
| Stockfish 19 at 3000 | the same | 15% | 43% of 100 games |
| Stockfish 19 at 3190 | the same | | 42% of 100 games |
| Stockfish 19 at 3190 | 3 s each, as in the game | 16% | 35% of 40 games |
| Stockfish 19 without a limit | 0.1 s each | | 3% of 100 games (6 draws) |
| the small Stockfish in the game, at 3000 | bot 0.1 s, Stockfish 0.05 s | | 75% of 100 games |
| the same at 3190 | 1 s each | | 37% of 34 games |
| the same without a limit | 0.1 s each | | 6% of 100 games (10 draws) |

In 3600 open positions, picked at random and the same for both, a move of the bot gives away 2.9% of its chance to win on average (before:
4.4%). With many pieces on the board it is 3.7%, in the endgame 1.0%: the early middle game is where most can still be gained.

The Stockfish that can be watched in the game (`assets/stockfish`) is a small version for browsers, and weaker than the one for computers.

## What was tried (December 2026)

The numbers are Elo. Most come from matches of 700 to 2400 games with 5000 positions a move, so differences below 15 may be luck.

What helped:

- more games by a better player: the last three rounds of 16 to 19 million quiet positions brought 54, 48 and 18 Elo
- trusting the bot's own score by 95% and the end of the game by 5%: 42 better than 75%, and 50% was 125 worse than 75%
- letting the bot tune the numbers in `brain.js` in 6000 pairs of games against itself: 38 in quick games, but only 8 with longer thinking
- a second tuning with 30000 positions a move, together with 384 instead of 256 neurons: 12 with 60 ms a move (1800 games)

What did not:

- learning also from positions where a capture is the best move: 78 worse. The network must only see quiet positions
- learning only from the newest round: 32 worse than from all three. But the newest two were as good as all four
- learning from the scores of the next moves too: no difference when they count little, 27 worse when they count much
- leaving out positions with a surprising score: no difference
- a network with 512 neurons: 31 worse than 256 with equal time, because it is slower
- four times the memory for positions: 7 better, which may be luck
- a table of its own for where the king stands: it learned the known games by heart and judged new ones no better
- moving away from pawns that attack earlier in the list of moves, or being careful with scores far above what is needed: no difference
