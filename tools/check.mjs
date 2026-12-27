// Is everything still right? node tools/check.mjs [version]
//  rules: counts all positions some moves deep, and compares with the known numbers
//  trades and checks: the quick ways the bot uses must give the same answers as slow and simple ones
//  network: the quick way (changing the sums move by move) must give the same as adding everything up again
//  endgames: can it still win what should be won?
import { createBot, dice, folderOf } from './bot.mjs';

const version = process.argv[2] ?? 'now', folder = folderOf(version), bot = await createBot(folder, 17), again = await createBot(folder, 10), { rules } = bot, { next, roll } = dice(3);
let wrong = 0;
const say = (fine, text) => { if (!fine) wrong++; console.log(`${fine ? 'ok   ' : 'WRONG'} ${text}`); };

function count(depth) { const moves = rules.moves(); if (depth === 1) return moves.length; let n = 0; for (const m of moves) { rules.make(m); n += count(depth - 1); rules.undo(); } return n; }
for (const [fen, ...numbers] of [
  [undefined, 20, 400, 8902, 197281, 4865609],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 48, 2039, 97862],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 14, 191, 2812, 43238],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 6, 264, 9467, 422333],
]) { rules.load(fen); const found = numbers.map((_, i) => count(i + 1)); say(String(found) === String(numbers), `rules: ${found.join(', ')}`); }

// The slow and simple way to work out a trade: play it to the end on a copy of the board, always taking with the cheapest piece.
// Then go back, and let each side stop where taking was a mistake.
const WORTH = [0, 100, 310, 320, 500, 950, 20000], STEPS = { 2: [14, 18, 31, 33, -14, -18, -31, -33], 3: [15, 17, -15, -17], 4: [1, 16, -1, -16], 5: [1, 16, -1, -16, 15, 17, -15, -17] };
function takes(board, from, to) {
  const type = board[from] & 7, up = board[from] >> 3 ? -1 : 1;
  if (type === 1) return [15, 17].some((s) => from + s * up === to);   // (a step off the board never ends on a real square)
  return (STEPS[type] ?? STEPS[5]).some((s) => { for (let sq = from + s; !(sq & 0x88); sq += s) { if (sq === to) return true; if (board[sq] || type === 2 || type === 6) return false; } return false; });
}
function slowTrade(move) {
  const from = move & 127, to = (move >> 7) & 127, promo = (move >> 18) & 7, b = Array.from(rules.board), won = [WORTH[(move >> 14) & 7] + (promo ? WORTH[promo] - 100 : 0)];
  let by = rules.side(), standing = WORTH[promo || (b[from] & 7)];
  b[from] = 0; if (move >> 21 === 1) b[to + (by ? 16 : -16)] = 0;
  for (;;) {
    by ^= 1; let at = -1;
    for (let i = by * 16; i < by * 16 + rules.count[by]; i++) { const sq = rules.men[i]; if (sq !== to && b[sq] && b[sq] >> 3 === by && (at < 0 || (b[sq] & 7) < (b[at] & 7)) && takes(b, sq, to)) at = sq; }
    if (at < 0) break;
    won.push(standing - won.at(-1)); standing = WORTH[b[at] & 7]; b[at] = 0;
  }
  for (let n = won.length - 1; n > 0; n--) won[n - 1] = Math.min(won[n - 1], -won[n]);
  return won[0];
}
let trades = 0, wrongTrades = 0, checks = 0, wrongChecks = 0;
for (let game = 0; game < 60; game++) {
  rules.load();
  for (let i = 0; i < 120; i++) {
    const list = rules.moves(); if (!list.length) break;
    for (const move of list) if (move >> 21 !== 2) {
      const worth = slowTrade(move);
      for (const limit of [worth, worth + 1, 0, roll(800) - 400]) { trades++; if (rules.loses(move, limit) !== worth < limit) wrongTrades++; }
    }
    for (const move of list) { rules.make(move); checks++; if (rules.gaveCheck(move) !== rules.inCheck()) wrongChecks++; rules.undo(); }
    rules.make(list[roll(list.length)]);
  }
}
say(wrongTrades === 0, `trades: ${trades} worked out in two ways, ${wrongTrades} different`);
say(wrongChecks === 0, `checks: ${checks} moves, ${wrongChecks} wrong answers`);

let different = 0, checked = 0;
for (let game = 0; game < 200; game++) {
  rules.load();
  for (let i = 0, deep = 0; i < 150; i++) {
    const list = rules.moves(), back = next() < 0.2 && deep > 0;
    if (back) { rules.undo(); deep--; } else if (list.length) { rules.make(list[roll(list.length)]); deep++; } else break;
    const quick = bot.judge.judge(); again.rules.load(rules.toFen()); checked++;
    if (quick !== again.judge.judge()) different++;
  }
}
say(different === 0, `network: ${checked} positions judged in two ways, ${different} different`);

for (const [name, fen] of [['queen', '8/8/3k4/8/8/2K5/8/7Q w - - 0 1'], ['rook', '8/8/3k4/8/8/2K5/8/7R w - - 0 1'], ['two bishops', '8/8/3k4/8/8/2K5/8/5BB1 w - - 0 1'], ['bishop and knight', '8/8/3k4/8/8/2K5/8/6NB w - - 0 1'], ['pawn', '8/8/8/4k3/8/4K3/4P3/8 b - - 0 1']]) {
  rules.load(fen); bot.brain.forget();
  let end = ''; while (!(end = rules.ending())) rules.make(bot.brain.think({ seconds: 0.1 }).move);
  say(end === 'checkmate', `endgame, ${name} against a lone king: ${end} after ${Math.ceil(rules.played() / 2)} moves`);
}
console.log(wrong ? `${wrong} things are wrong` : 'Everything is right');
process.exit(wrong ? 1 : 0);
