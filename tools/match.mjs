// Lets two versions of the bot play each other, or the bot against Stockfish. Examples:
//   node tools/match.mjs --a now --b HEAD                       the project as it is now against the last version saved in git
//   node tools/match.mjs --a now --b stockfish --elo 2800 --stockfish C:/path/to/stockfish.exe
// More: --games 400  --ms 50 (time for each move)  --bms 50 (only for B)  --nodes 5000 (positions instead of time)  --level 2 (0 Beginner to 6 Full strength)
//       --threads 8  --save games.jsonl (to look at them with review.mjs)
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import { createBot, folderOf, fromText, levelsOf, start, toText } from './bot.mjs';
import { startStockfish } from './stockfish.mjs';

const options = () => { const o = { a: 'now', b: 'HEAD', games: '400', ms: '50', threads: String(Math.max(1, (os.cpus().length >> 1) - 1)), save: '' }; process.argv.slice(2).forEach((word, i, all) => { if (word.startsWith('--')) o[word.slice(2)] = all[i + 1]; }); return o; };
const percent = (x) => `${(100 * x).toFixed(1)}%`, elo = (p) => (p <= 0.001 ? -999 : p >= 0.999 ? 999 : -400 * Math.log10(1 / p - 1));

if (isMainThread) {
  const o = options(), pairs = Math.ceil(o.games / 2), threads = Math.min(pairs, Number(o.threads)), out = o.save ? fs.createWriteStream(o.save) : null;
  os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);   // so that the computer stays usable
  const folder = (v) => (v === 'stockfish' ? v : folderOf(v)), data = { ...o, a: folder(o.a), b: folder(o.b) }, points = [], count = { won: 0, drawn: 0, lost: 0 };
  let next = 0, said = Date.now();
  const say = () => {
    // The games come in pairs with the same start and swapped colours. How much the pairs differ from each other says how sure the result is.
    const n = points.length, mean = points.reduce((a, b) => a + b, 0) / n, spread = 1.96 * Math.sqrt(points.reduce((a, p) => a + (p - mean) ** 2, 0) / n / n);
    console.log(`${n * 2} games: A won ${count.won}, drew ${count.drawn}, lost ${count.lost}. That is ${percent(mean)}, or ${elo(mean).toFixed(0)} Elo (surely between ${elo(mean - spread).toFixed(0)} and ${elo(mean + spread).toFixed(0)})`);
  };
  await Promise.all(Array.from({ length: threads }, () => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: data }), give = () => worker.postMessage(next < pairs ? next++ : null);
    worker.on('error', fail); worker.on('exit', done);
    worker.on('message', (games) => {
      if (games) {
        for (const g of games) { count[g.points === 1 ? 'won' : g.points === 0 ? 'lost' : 'drawn']++; out?.write(`${JSON.stringify(g)}\n`); }
        points.push((games[0].points + games[1].points) / 2);
        if (Date.now() - said > 20000) { said = Date.now(); say(); }
      }
      give();
    });
  })));
  say(); out?.end();
} else {
  const o = workerData, judge = await createBot(o.a === 'stockfish' ? folderOf('now') : o.a, 16), { rules } = judge;
  // Both players answer with { move, score } when they get the moves so far.
  async function player(folder, ms) {
    if (folder === 'stockfish') {
      const fish = await startStockfish(o.stockfish ?? process.env.STOCKFISH, o.elo ? { UCI_LimitStrength: true, UCI_Elo: o.elo } : {});
      return { newGame: fish.newGame, move: (moves) => fish.think(moves, `movetime ${ms}`), end: fish.end };
    }
    const bot = await createBot(folder), level = o.level && levelsOf(folder)[o.level];   // every version plays the level as it was at the time
    const how = level ? { seconds: 3, depth: level.depth ?? 100, slip: level.slip ?? 0 } : o.nodes ? { seconds: 1000, nodes: Number(o.nodes) } : { seconds: ms / 1000 };
    bot.brain.think({ seconds: 1 });   // the first second is slower
    return { newGame: () => bot.brain.forget(), end() {}, move(moves) { bot.rules.load(); for (const m of moves) bot.rules.make(fromText(bot.rules, m)); const { move, score } = bot.brain.think(how); return { move: toText(move), score }; } };
  }
  const players = [await player(o.a, Number(o.ams ?? o.ms)), await player(o.b, Number(o.bms ?? o.ms))];

  /** first: who has white, 0 (A) or 1 (B). The result is in points for A. */
  async function game(seed, first) {
    const moves = start(judge, seed), opening = moves.length, scores = [];
    for (const p of players) await p.newGame();
    for (let clear = 0, even = 0, ahead = 0, result = null, reason = ''; ;) {
      reason = rules.ending();
      const side = rules.side(), who = side === 0 ? first : first ^ 1;
      if (reason) result = reason === 'checkmate' ? (who === 0 ? 0 : 1) : 0.5;
      else if (moves.length > 500) { result = 0.5; reason = 'too long'; }
      else if (clear >= 6) { result = (ahead > 0) === (first === 0) ? 1 : 0; reason = 'clearly won'; }     // both agree for a while: the rest is not played
      else if (even >= 14) { result = 0.5; reason = 'clearly even'; }
      if (result !== null) return { seed, first, opening, moves, scores, points: result, reason };
      const answer = await players[who].move(moves), score = side === 0 ? answer.score : -answer.score, now = score > 1000 ? 1 : score < -1000 ? -1 : 0;
      clear = now === 0 ? 0 : now === ahead ? clear + 1 : 1; ahead = now;
      even = moves.length > 70 && Math.abs(score) <= 5 ? even + 1 : 0;
      rules.make(fromText(rules, answer.move)); moves.push(answer.move); scores.push(score);
    }
  }
  parentPort.on('message', async (seed) => {
    if (seed === null) { for (const p of players) p.end(); parentPort.close(); return; }
    parentPort.postMessage([await game(seed + 1, 0), await game(seed + 1, 1)]);
  });
  parentPort.postMessage(null);
}
