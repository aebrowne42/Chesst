// Lets Stockfish play, another chess program, so that we can watch our bot against it. It is a program of its own (assets/stockfish),
// and our bot uses nothing of it. It runs on a thread of its own, and we talk to it in short lines of text: we send
// "position startpos moves e2e4 e7e5" and "go movetime 3000", and some time later it answers "bestmove g1f3".
import { createRules } from './rules.js';

let place;   // where the browser finds the program, once it is unpacked

async function unpack() {
  const { program, data } = await import('../assets/stockfish/stockfish.js');
  // It wants to load its data as a file, which an exported game is not allowed to do. So we answer that request ourselves.
  const answer = `self.fetch = async () => new Response(Uint8Array.from(atob(\`${data}\`), (letter) => letter.charCodeAt(0)), { headers: { 'Content-Type': 'application/wasm' } });\n`;
  return URL.createObjectURL(new Blob([answer, program], { type: 'text/javascript' }));
}

/** Can be asked for moves in the same way as the Thinker in thinker.js. */
export class Stockfish {
  id = 0;
  rules = createRules();   // to translate its moves into ours

  /** moves: the game so far. how: seconds, and elo: how strong it pretends to be (0: no limit). */
  async ask(moves, how, onAnswer, onThought) {
    const id = ++this.id, { rules } = this;
    const url = await (place ??= unpack());
    if (id !== this.id) return;   // a new game has begun in the meantime
    if (!this.worker) {
      this.worker = new Worker(url);
      this.worker.onerror = (e) => console.error(`Stockfish stumbled: ${e.message}`);
      this.worker.postMessage('setoption name Hash value 32');   // as much memory as our bot has
      if (how.elo) for (const line of ['UCI_LimitStrength value true', `UCI_Elo value ${how.elo}`]) this.worker.postMessage(`setoption name ${line}`);
    }
    const text = (move) => rules.squareName(move & 127) + rules.squareName((move >> 7) & 127) + ['', '', 'n', 'b', 'r', 'q'][(move >> 18) & 7];
    const find = (word) => rules.moves().find((move) => text(move) === word);
    rules.load();
    for (const move of moves) rules.make(move);

    this.worker.onmessage = ({ data }) => {
      const answer = /^bestmove (\S+)/.exec(data), info = /^info depth (\d+) .*score (cp|mate) (-?\d+) nodes .* pv (.+)/.exec(data);
      if (answer) onAnswer({ move: find(answer[1]) });
      if (!info) return;
      const [, depth, kind, value, words] = info, line = [];
      for (const word of words.split(' ').slice(0, 5)) { line.push(find(word)); rules.make(line.at(-1)); }
      line.forEach(() => rules.undo());
      onThought?.({ depth: Number(depth), line, score: kind === 'cp' ? Number(value) : value > 0 ? 30001 - 2 * value : -30000 - 2 * value });   // "mate": so many moves until then
    };
    this.worker.postMessage(`position startpos moves ${moves.map(text).join(' ')}`);
    this.worker.postMessage(`go movetime ${Math.round(how.seconds * 1000)}`);
  }

  /** Stop and forget everything. The next question starts it again. */
  end() { this.id++; this.worker?.terminate(); this.worker = null; }
  stop() { this.end(); }
}
