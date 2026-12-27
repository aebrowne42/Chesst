// Step 1 of learning: the bot plays quick games against itself and writes down the positions, how good it found them, and who won.
//   node tools/selfplay.mjs C:/learning/round1 --minutes 30       more: --version now  --threads 8  --nodes 1024 (positions it looks at for each move)
// One position is 36 bytes, seen by the side to move: 64 squares of 4 bits (own pieces 1-6, the others 9-14), the score (16 bits),
// the end of the game for this side (0 lost, 1 draw, 2 won), and marks (1: in check, 2: the best move takes something).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBot, dice, folderOf } from './bot.mjs';
import { openings } from '../scripts/openings.js';

const SIZE = 36;
if (isMainThread) {
  const folder = process.argv[2], o = { minutes: 30, version: 'now', nodes: 1024, threads: Math.max(1, os.cpus().length * 0.7 | 0) }; process.argv.slice(3).forEach((w, i, all) => { if (w.startsWith('--')) o[w.slice(2)] = all[i + 1]; });
  if (!folder || folder.startsWith('--')) throw new Error('Say where the games should go, outside of the game folder: node tools/selfplay.mjs C:/learning/round1');
  fs.mkdirSync(folder, { recursive: true });
  os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
  const began = Date.now(), total = { games: 0, positions: 0 }, say = () => console.log(`${((Date.now() - began) / 60000).toFixed(0)} minutes: ${total.games} games, ${(total.positions / 1e6).toFixed(2)} million positions`);
  const timer = setInterval(say, 60000), from = Date.now() % 1e6;
  await Promise.all(Array.from({ length: Number(o.threads) }, (_, i) => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { bot: folderOf(o.version), nodes: Number(o.nodes), end: began + o.minutes * 60000, seed: from + i, file: path.join(folder, `${from + i}.bin`) } });
    worker.on('message', (m) => { total.games += m.games; total.positions += m.positions; }); worker.on('error', fail); worker.on('exit', done);
  })));
  clearInterval(timer); say();
} else {
  const { bot, nodes, end, seed, file } = workerData, { rules, brain } = await createBot(bot, 16), { board } = rules, { next, roll } = dice(seed), out = fs.openSync(file, 'w');
  let ready = [], count = { games: 0, positions: 0 }, said = Date.now();
  while (Date.now() < end) {
    // Start: random moves, often after a known opening, so that it sees all kinds of positions.
    rules.load(); brain.forget();
    let extra = 7 + roll(3);
    if (next() < 0.6) { const line = openings[roll(openings.length)], keep = 2 + roll(line.length - 1); for (let i = 0; i < keep; i++) rules.make(rules.moves().find((m) => rules.write(m) === line[i])); extra = 1 + roll(5); }
    for (; extra > 0; extra--) { const list = rules.moves(); if (list.length) rules.make(list[roll(list.length)]); }
    if (rules.ending() || Math.abs(brain.think({ seconds: 100, nodes: 1024 }).score) > 300) continue;

    const rows = [], toEnd = next() < 0.12;   // most games stop when they are decided, some are played to the end
    let clear = 0, even = 0, ahead = 0, result = null;   // for white: 2 won, 1 draw, 0 lost
    while (result === null) {
      const reason = rules.ending(), side = rules.side();
      if (reason) { result = reason === 'checkmate' ? (side === 0 ? 0 : 2) : 1; break; }
      if (rows.length >= 400) { result = 1; break; }
      const { move, score } = brain.think({ seconds: 100, nodes }), row = Buffer.alloc(SIZE), white = side === 0 ? score : -score;
      for (let sq = 0; sq < 120; sq++) {
        const piece = board[side === 0 ? sq : sq ^ 112], at = (sq + (sq & 7)) >> 1;
        if ((sq & 0x88) === 0 && piece !== 0) row[at >> 1] |= (side === 0 ? piece : piece ^ 8) << ((at & 1) * 4);
      }
      row.writeInt16LE(Math.max(-3000, Math.min(3000, score)), 32); row[34] = side; row[35] = (rules.inCheck() ? 1 : 0) | ((move >> 14 & 15) !== 0 || (move >> 18 & 7) !== 0 ? 2 : 0);
      rows.push(row);
      const now = white > 1200 ? 1 : white < -1200 ? -1 : 0;
      clear = now === 0 ? 0 : now === ahead ? clear + 1 : 1; ahead = now;
      even = rows.length > 80 && Math.abs(white) <= 4 ? even + 1 : 0;
      if (!toEnd && clear >= 6) result = ahead > 0 ? 2 : 0; else if (!toEnd && even >= 12) result = 1; else rules.make(move);
    }
    for (const row of rows) row[34] = row[34] === 0 ? result : 2 - result;
    ready.push(...rows); count.games++; count.positions += rows.length;
    if (Date.now() - said > 20000) { fs.writeSync(out, Buffer.concat(ready)); parentPort.postMessage(count); ready = []; count = { games: 0, positions: 0 }; said = Date.now(); }
  }
  if (ready.length) fs.writeSync(out, Buffer.concat(ready));
  parentPort.postMessage(count); fs.closeSync(out);
}
