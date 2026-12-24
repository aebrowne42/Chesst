// Lets a bot think on a thread of its own (a "worker"), so that the game never freezes while it does.
import { createRules } from './rules.js';
import { createJudge } from './judge.js';
import { createBrain } from './brain.js';
import { knowledge } from './knowledge.js';

// A worker starts empty, so it gets the text of the three functions it needs. In an exported game the code is squeezed, and
// functions are wrapped in a small helper with a changing name. The worker does not have that helper: find its name and pass on a stand-in.
const sample = String(() => { const inner = () => 12345; return inner; });
const helper = /([\w$]+)\(\(\)\s*=>\s*12345/.exec(sample)?.[1];

const code = () => `
${helper ? `const ${helper} = (f) => f;` : ''}
const rules = (${createRules})();
const judge = (${createJudge})(rules, ${JSON.stringify(knowledge)});
const brain = (${createBrain})(rules, judge.judge);
onmessage = ({ data }) => {
  rules.load();
  for (const move of data.moves) rules.make(move);
  postMessage({ id: data.id, answer: brain.think({ ...data.how, tell: (thought) => postMessage({ id: data.id, thought }) }) });
};`;

export class Thinker {
  id = 0;

  /** moves: the game so far. how: see think() in brain.js. */
  ask(moves, how, onAnswer, onThought) {
    if (!this.worker) {
      const url = URL.createObjectURL(new Blob([code()], { type: 'text/javascript' }));
      this.worker = new Worker(url);
      this.worker.onerror = (e) => console.error(`The bot stumbled: ${e.message}`);
    }
    const id = ++this.id;
    this.busy = true;
    this.worker.onmessage = ({ data }) => {
      if (data.id !== id) return;
      if (data.thought) return onThought?.(data.thought);
      this.busy = false;
      onAnswer(data.answer);
    };
    this.worker.postMessage({ id, moves, how });
  }

  /** Stop thinking. A thread that is busy does not listen, so it is ended; the next question starts a new one. */
  stop() {
    if (this.busy) { this.worker.terminate(); this.worker = null; }
    this.busy = false;
  }

  /** Stop and forget everything, for a new game. */
  end() { this.worker?.terminate(); this.worker = null; this.busy = false; }
}
