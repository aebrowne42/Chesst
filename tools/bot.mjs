// Builds a bot outside the game, out of the same scripts and in the same way as scripts/thinker.js does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PROJECT = path.resolve(import.meta.dirname, '..'), FILES = ['rules.js', 'judge.js', 'brain.js', 'knowledge.js'];

/** Where the scripts of a version are: 'now' (as they are in the project), a folder, or a version saved in git, such as HEAD or c35debb. */
export function folderOf(version) {
  if (version === 'now') return path.join(PROJECT, 'scripts');
  if (fs.existsSync(version)) return path.resolve(version);
  const git = (...args) => execFileSync('git', args, { cwd: PROJECT, maxBuffer: 1 << 26 });
  const id = git('rev-parse', '--short', version).toString().trim(), folder = path.join(os.tmpdir(), `chesst-${id}`);
  fs.mkdirSync(folder, { recursive: true });
  for (const f of [...FILES, 'chess.js']) if (!fs.existsSync(path.join(folder, f))) fs.writeFileSync(path.join(folder, f), git('show', `${id}:scripts/${f}`));
  return folder;
}

/** The levels of a version: the list at the top of its chess.js. */
export function levelsOf(folder) {
  const file = [folder, folderOf('now')].map((f) => path.join(f, 'chess.js')).find((f) => fs.existsSync(f));
  return new Function(`return ${/const LEVELS = (\[[\s\S]*?\n\]);/.exec(fs.readFileSync(file, 'utf8'))[1]}`)();
}

/** memory: how many positions it can remember, as a power of 2 (21 is what the game uses). */
export async function createBot(folder, memory = 21) {
  const [{ createRules }, { createJudge }, { createBrain }, { knowledge }] = await Promise.all(FILES.map((f) => import(pathToFileURL(path.join(folder, f)).href)));
  return new Function(`
    const rules = (${createRules})();
    const judge = (${createJudge})(rules, ${JSON.stringify(knowledge)});
    const brain = (${createBrain})(rules, judge.judge, ${memory});
    return { rules, judge, brain };`)();
}

// Moves the way chess programs write them to each other, such as e2e4 or e7e8q.
const square = (sq) => 'abcdefgh'[sq & 7] + ((sq >> 4) + 1);
export const toText = (move) => square(move & 127) + square((move >> 7) & 127) + ['', '', 'n', 'b', 'r', 'q'][(move >> 18) & 7];
export const fromText = (rules, text) => rules.moves().find((move) => toText(move) === text);

/** Random numbers that are the same every time for the same seed, so that a test can be repeated. */
export function dice(seed) {
  let s = Math.imul(seed, 7919) | 0;
  const next = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, roll: (n) => Math.floor(next() * n) };
}

const { openings } = await import(pathToFileURL(path.join(PROJECT, 'scripts/openings.js')).href);

/** A different, fair start for every seed: a known opening up to some move, then a few random moves. Leaves the position on the board. */
export function start(bot, seed) {
  const { rules, brain } = bot, { next, roll } = dice(seed);
  for (;;) {
    rules.load();
    const line = openings[roll(openings.length)], keep = roll(Math.min(13, line.length)), extra = keep < 4 ? 4 + roll(4) : 2 + roll(3), moves = [];
    const play = (move) => { moves.push(toText(move)); rules.make(move); };
    for (let i = 0; i < keep; i++) play(rules.moves().find((m) => rules.write(m) === line[i]));
    for (let i = 0; i < extra; i++) { const list = rules.moves(); if (list.length) play(list[Math.floor(next() * list.length)]); }
    if (rules.ending()) continue;
    brain.forget();
    if (Math.abs(brain.think({ seconds: 100, nodes: 8000 }).score) < 70) return moves;
  }
}
