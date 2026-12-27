// Full-strength Stockfish grades games that match.mjs saved, and shows where the bot (player A) gave points away:
//   node tools/review.mjs games.jsonl --stockfish C:/path/to/stockfish.exe      more: --nodes 30000  --threads 8  --show 10
import fs from 'node:fs';
import os from 'node:os';
import { createBot, folderOf, fromText } from './bot.mjs';
import { startStockfish } from './stockfish.mjs';

const o = { nodes: 30000, threads: Math.max(1, (os.cpus().length >> 1) - 1), show: 10 }; process.argv.slice(2).forEach((w, i, all) => { if (w.startsWith('--')) o[w.slice(2)] = all[i + 1]; });
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
const games = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map((line) => JSON.parse(line)), { rules } = await createBot(folderOf('now'), 10);

// The chance to win before and after every move, seen by white.
let next = 0;
await Promise.all(Array.from({ length: Number(o.threads) }, async () => {
  const fish = await startStockfish(o.stockfish ?? process.env.STOCKFISH, { Hash: 16 });
  while (next < games.length) {
    const g = games[next++]; g.grades = [];
    for (let i = g.opening; i <= g.moves.length; i++) { const { good, move } = await fish.think(g.moves.slice(0, i), `nodes ${o.nodes}`); g.grades.push({ white: i % 2 ? 1 - good : good, best: move }); }
  }
  fish.end();
}));

const stages = { 'many pieces': [0, 0], 'some traded': [0, 0], endgame: [0, 0] }, mistakes = [];
for (const g of games) {
  rules.load();
  g.moves.forEach((text, i) => {
    const move = fromText(rules, text), side = i % 2, mine = (side === 0) === (g.first === 0), n = i - g.opening;
    if (n >= 0 && mine) {
      const lost = Math.max(0, (g.grades[n].white - g.grades[n + 1].white) * (side === 0 ? 1 : -1)), men = rules.count[0] + rules.count[1];
      const s = stages[men > 22 ? 'many pieces' : men > 12 ? 'some traded' : 'endgame']; s[0]++; s[1] += lost;
      mistakes.push({ lost, fen: rules.toFen(), text: `played ${rules.write(move)}, better was ${rules.write(fromText(rules, g.grades[n].best) ?? move)}` });
    }
    rules.make(move);
  });
}
console.log(`${games.length} games, ${mistakes.length} moves of the bot. Chance to win that a move gives away on average:`);
for (const [name, [n, lost]] of Object.entries(stages)) console.log(`  ${name.padEnd(12)} ${(100 * lost / Math.max(1, n)).toFixed(2)}%   (${n} moves)`);
console.log(`Moves that gave away more than 15%: ${mistakes.filter((m) => m.lost > 0.15).length}. The worst:`);
for (const m of mistakes.sort((a, b) => b.lost - a.lost).slice(0, Number(o.show))) console.log(`  ${(100 * m.lost).toFixed(0)}%  ${m.text}   ${m.fen}`);
