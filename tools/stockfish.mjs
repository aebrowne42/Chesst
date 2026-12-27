// Talks to Stockfish, a separate program (free, from stockfishchess.org) that is not part of this game. It only plays and grades.
// Nothing of it is copied, and its opinions are never used to teach the bot.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

/** options: such as { UCI_LimitStrength: true, UCI_Elo: 2600 } */
export async function startStockfish(file, options = {}) {
  if (!file || !fs.existsSync(file)) throw new Error('Where is Stockfish? Download it from stockfishchess.org and add: --stockfish C:/path/to/stockfish.exe');
  const program = spawn(file, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let lines = [], rest = '', waiting = null;
  program.stdout.on('data', (data) => {
    const parts = (rest + data).split(/\r?\n/);
    rest = parts.pop();
    for (const line of parts) { lines.push(line); if (waiting && line.startsWith(waiting.word)) { const { done } = waiting, all = lines; waiting = null; lines = []; done(all); } }
  });
  const say = (text) => program.stdin.write(`${text}\n`), ask = (text, word) => new Promise((done) => { waiting = { word, done }; say(text); });
  await ask('uci', 'uciok');
  for (const [name, value] of Object.entries({ Threads: 1, Hash: 32, UCI_ShowWDL: true, ...options })) say(`setoption name ${name} value ${value}`);
  await ask('isready', 'readyok');
  return {
    newGame: () => { say('ucinewgame'); return ask('isready', 'readyok'); },
    /** go: such as 'movetime 100' or 'nodes 5000'. good: the chance to win for the side to move, 0 to 1. */
    async think(moves, go) {
      say(`position startpos moves ${moves.join(' ')}`);
      const all = await ask(`go ${go}`, 'bestmove'), info = all.findLast((l) => / score (cp|mate) /.test(l) && !/bound/.test(l)) ?? '';
      const [, kind, value] = / score (cp|mate) (-?\d+)/.exec(info) ?? [0, 'cp', 0], wdl = / wdl (\d+) (\d+)/.exec(info);
      const score = kind === 'cp' ? Number(value) : value > 0 ? 30000 - 2 * value : -30000 - 2 * value;
      return { move: all.at(-1).split(' ')[1], score, good: wdl ? (Number(wdl[1]) + wdl[2] / 2) / 1000 : score > 0 ? 1 : 0 };
    },
    end: () => { say('quit'); setTimeout(() => program.kill(), 500).unref(); },
  };
}
