// The bot's thinking: tries out moves, answers to them, answers to those, and so on, and picks the move that is best
// when the other side also plays its best. It looks one move ahead first, then two, then three, until the time is up.
//
// The number of possible games explodes quickly, so the art is in what NOT to look at:
//  - once a move turns out worse than one we already have, stop looking at it (alpha-beta search)
//  - remember positions that were worked out before (`memory`)
//  - look at promising moves first, and only briefly at the rest (history, killers, reductions)
//  - never stop in the middle of a fight: finish the captures first (`calm`)
export function createBrain(rules, judge, bits = 21) {
  const { board, make, undo, pass, tryMove, inCheck, loudMoves, quietMoves, possible, trade, seen, bare, side, half, lo, hi, pawnKey } = rules;
  const MATE = 30000, WON = 29000, UNKNOWN = -32000, DEEPEST = 110;

  // Four numbers for each remembered position: fingerprint, best move, (score, depth, age, what the score means), judgement.
  const SLOTS = 1 << bits;
  const memory = new Int32Array(SLOTS * 4);
  const EXACT = 3, AT_LEAST = 1, AT_MOST = 2;
  let age = 0;

  // One stretch of each list for every step the bot looks ahead.
  const list = new Int32Array(256 * (DEEPEST + 2)), rank = new Int32Array(256 * (DEEPEST + 2));
  const losing = new Int32Array(64 * (DEEPEST + 2)), triedQuiet = new Int32Array(64 * (DEEPEST + 2)), triedLoud = new Int32Array(64 * (DEEPEST + 2));
  const judged = new Int32Array(DEEPEST + 4), checks = new Uint8Array(DEEPEST + 4), played = new Int32Array(DEEPEST + 8);
  const killers = new Int32Array(2 * (DEEPEST + 4));

  // What worked before. Moves that were good elsewhere are tried first.
  const habit = new Int32Array(2 * 16384);         // by side, from and to
  const reply = new Int16Array(1024 * 1024);       // by the move before (or the own one before that) and this move
  const takes = new Int32Array(1024 * 8);          // captures: by piece, square and what is taken
  const lesson = new Int32Array(2 * 16384);        // how wrong the judgement usually was with these pawns

  const WORTH = new Int32Array([0, 100, 310, 320, 500, 950, 0, 0]), VALUE = new Int32Array([0, 100, 310, 320, 500, 950, 20000, 0]);
  const shorter = new Int32Array(64 * 64);         // how much less deep to look at the n-th move
  for (let d = 1; d < 64; d++) for (let n = 1; n < 64; n++) shorter[d * 64 + n] = Math.floor((0.95 + Math.log(d) * Math.log(n) / 1.85) * 1024);

  let nodes = 0, halt = false, stopAt = 0, maxNodes = 0, rootMove = 0, rootDepth = 0;

  const kindOf = (move) => { const to = (move >> 7) & 127; return (board[move & 127] << 6) | ((to + (to & 7)) >> 1); };
  const isQuiet = (move) => (move >> 14 & 15) === 0 && (move >> 18 & 7) !== 5;

  function find() {
    const at = (lo() & (SLOTS - 2)) << 2, h = hi();
    if (memory[at] === h && memory[at + 2] !== 0) return at;
    if (memory[at + 4] === h && memory[at + 6] !== 0) return at + 4;
    return -1;
  }

  function remember(depth, score, meaning, move, judgement, ply) {
    let at = (lo() & (SLOTS - 2)) << 2;
    const h = hi();
    if (memory[at] !== h) {
      if (memory[at + 4] === h) at += 4;
      else {
        const a = memory[at + 2], b = memory[at + 6];
        const keepA = (a >> 8 & 255) - (((age - (a >> 2)) & 63) << 2), keepB = (b >> 8 & 255) - (((age - (b >> 2)) & 63) << 2);
        if (b === 0 || (a !== 0 && keepB < keepA)) at += 4;
      }
    }
    const old = memory[at + 2];
    if (memory[at] === h && old !== 0) {
      if (move === 0) move = memory[at + 1];
      if (meaning !== EXACT && depth + 3 < (old >> 8 & 255) && (old >> 2 & 63) === age) return;
    }
    if (score > WON) score += ply; else if (score < -WON) score -= ply;
    memory[at] = h; memory[at + 1] = move; memory[at + 2] = (score << 16) | (depth << 8) | (age << 2) | meaning; memory[at + 3] = judgement;
  }

  const lessonAt = () => (side() << 14) | (pawnKey() & 16383);
  /** The judgement, corrected by experience. It fades when nothing happens for long, so that the bot tries something before the 50 moves are over. */
  function corrected(raw) {
    const v = Math.trunc(raw * (200 - Math.min(100, half())) / 200) + (lesson[lessonAt()] >> 8);
    return v > 20000 ? 20000 : v < -20000 ? -20000 : v;
  }

  /** Does this move lose more than `limit` when both sides keep taking? A quick look often settles it. */
  function loses(move, limit) {
    const promo = move >> 18 & 7;
    if (promo === 0 && WORTH[move >> 14 & 7] - VALUE[board[move & 127] & 7] >= limit) return false;
    return trade(move) < limit;
  }

  const better = (table, i, bonus) => { table[i] += bonus - Math.trunc(table[i] * Math.abs(bonus) / 16384); };

  const outOfTime = () => (maxNodes > 0 ? nodes >= maxNodes : performance.now() >= stopAt);

  /** Only captures (or all ways out of a check), until nothing is hanging any more. */
  function calm(alpha, beta, ply) {
    if ((++nodes & 1023) === 0 && outOfTime()) halt = true;
    if (halt) return 0;
    const checked = checks[ply] !== 0;
    if (checked && (half() >= 100 || seen())) return 0;
    if (ply >= DEEPEST) return checked ? 0 : corrected(judge());

    const at = find();
    let known = 0, raw = UNKNOWN;
    if (at >= 0) {
      const info = memory[at + 2], meaning = info & 3;
      let score = info >> 16;
      if (score > WON) score -= ply; else if (score < -WON) score += ply;
      if (beta - alpha === 1 && (score >= beta ? (meaning & AT_LEAST) !== 0 : (meaning & AT_MOST) !== 0)) return score;
      known = memory[at + 1]; raw = memory[at + 3];
    }

    let best = -MATE + ply, stand = UNKNOWN;
    if (!checked) {
      if (raw === UNKNOWN) raw = judge();
      best = stand = corrected(raw);
      if (best >= beta) { if (at < 0) remember(0, best, AT_LEAST, 0, raw, ply); return best; }
    }
    const before = alpha;
    if (best > alpha) alpha = best;

    const start = ply << 8;
    let end = loudMoves(list, start), bestMove = 0;
    if (checked) end = quietMoves(list, end);
    for (let i = start; i < end; i++) {
      const move = list[i], taken = (move >> 14) & 7;
      rank[i] = move === known ? 1 << 30 : isQuiet(move) ? habit[(side() << 14) | (move & 16383)] - 1000000 : WORTH[taken] * 32 + (move >> 18 & 7) * 4000 + takes[(kindOf(move) << 3) | taken];
    }
    for (let i = start; i < end; i++) {
      let top = i;
      for (let j = i + 1; j < end; j++) if (rank[j] > rank[top]) top = j;
      const move = list[top];
      list[top] = list[i]; rank[top] = rank[i];
      if (best > -WON) {
        if (checked && isQuiet(move)) break;
        if (!checked) {
          // Even winning this piece for free would not be enough?
          const hope = stand + 170 + WORTH[(move >> 14) & 7];
          if (hope <= alpha && move >> 18 === 0) { if (hope > best) best = hope; continue; }
        }
        if (loses(move, 0)) continue;
      }
      if (!tryMove(move, checked)) continue;
      checks[ply + 1] = inCheck() ? 1 : 0;
      const score = -calm(-beta, -alpha, ply + 1);
      undo();
      if (halt) return 0;
      if (score > best) {
        best = score;
        if (score > alpha) { alpha = score; bestMove = move; if (score >= beta) break; }
      }
    }
    remember(0, best, best >= beta ? AT_LEAST : best > before ? EXACT : AT_MOST, bestMove, raw, ply);
    return best;
  }

  /** The best score the side to move can reach, looking `depth` moves ahead. `skip`: pretend this move does not exist. */
  function search(depth, alpha, beta, ply, cut, skip) {
    if (depth <= 0) return calm(alpha, beta, ply);
    if ((++nodes & 1023) === 0 && outOfTime()) halt = true;
    if (halt) return 0;
    const open = beta - alpha > 1, checked = checks[ply] !== 0;
    if (ply > 0) {
      if (seen() || bare()) return 0;
      if (half() >= 100 && (!checked || rules.moves().length > 0)) return 0;
      if (ply >= DEEPEST) return checked ? 0 : corrected(judge());
      // A mate that takes longer than one we already have is of no interest.
      if (alpha < -MATE + ply) alpha = -MATE + ply;
      if (beta > MATE - ply - 1) beta = MATE - ply - 1;
      if (alpha >= beta) return alpha;
    }

    const at = find();
    let known = 0, raw = UNKNOWN, oldScore = UNKNOWN, oldDepth = 0, oldMeaning = 0;
    if (at >= 0) {
      const info = memory[at + 2];
      oldMeaning = info & 3; oldDepth = info >> 8 & 255; oldScore = info >> 16;
      if (oldScore > WON) oldScore -= ply; else if (oldScore < -WON) oldScore += ply;
      if (!open && skip === 0 && oldDepth >= depth && half() < 90 && (oldScore >= beta ? (oldMeaning & AT_LEAST) !== 0 : (oldMeaning & AT_MOST) !== 0)) return oldScore;
      known = memory[at + 1]; raw = memory[at + 3];
    }
    if (ply === 0 && rootMove !== 0) known = rootMove;
    if (known !== 0 && !possible(known)) known = 0;
    const knownQuiet = known === 0 || isQuiet(known);

    // First guess without looking ahead.
    let guess = UNKNOWN;
    if (!checked) {
      if (raw === UNKNOWN) raw = judge();
      judged[ply] = guess = corrected(raw);
      if (oldScore !== UNKNOWN && (oldScore > guess ? (oldMeaning & AT_LEAST) !== 0 : (oldMeaning & AT_MOST) !== 0)) guess = oldScore;
    } else judged[ply] = UNKNOWN;
    const improving = !checked && (ply < 2 || (judged[ply - 2] !== UNKNOWN ? judged[ply] > judged[ply - 2] : ply < 4 || judged[ply] > judged[ply - 4]));
    killers[(ply + 1) * 2] = killers[(ply + 1) * 2 + 1] = 0;

    if (!open && !checked && skip === 0 && beta > -WON) {
      // Far ahead already: this will not turn around.
      if (depth <= 8 && guess < WON && guess - 78 * (depth - (improving ? 1 : 0)) >= beta) return (guess + beta) >> 1;
      // Far behind: only captures could help.
      if (depth <= 3 && guess + 260 + 200 * depth * depth < alpha) { const v = calm(alpha, alpha + 1, ply); if (v <= alpha) return v; }
      // So good that even doing nothing would be enough? (Not with only pawns left: there, having to move can lose.)
      if (depth >= 3 && guess >= beta && judged[ply] >= beta - 16 * depth + 60 && ply > 0 && played[ply + 3] !== 0 && hasPieces()) {
        const less = 3 + (depth / 3 | 0) + Math.min(3, (guess - beta) / 190 | 0);
        played[ply + 4] = 0;
        pass();
        checks[ply + 1] = 0;
        const v = -search(depth - less, -beta, -beta + 1, ply + 1, !cut, 0);
        undo();
        if (halt) return 0;
        if (v >= beta) {
          if (depth < 12) return v > WON ? beta : v;
          const sure = search(depth - less, beta - 1, beta, ply, false, -1);   // look again without passing, to be sure
          if (halt) return 0;
          if (sure >= beta) return v > WON ? beta : v;
        }
      }
    }
    if (depth >= 4 && known === 0 && skip === 0 && (open || cut)) depth--;   // nothing known here: a quicker look first

    const start = ply << 8, me = side(), before = alpha;
    const last = played[ply + 3] << 10, own = played[ply + 2] << 10;   // the move before, and the own one before that
    const k1 = killers[ply * 2], k2 = killers[ply * 2 + 1];
    let stage = known !== 0 ? 0 : 1, i = start, end = start, tail = 0, tailEnd = 0;
    let best = -MATE, bestMove = 0, tried = 0, quiets = 0, louds = 0, skipQuiet = false, listed = false;

    for (;;) {
      let move;
      // Which move is next: the remembered one, good captures, quiet moves, captures that lose something.
      if (stage === 0) { move = known; stage = 1; }
      else if (stage <= 2) {
        if (stage === 1 && !listed) { listed = true; end = loudMoves(list, start); rankLoud(start, end); }
        if (i === end) {
          if (stage === 1) {
            stage = 2; i = end = start;
            if (skipQuiet) continue;
            end = quietMoves(list, start);
            for (let j = start; j < end; j++) {
              const m = list[j], kind = kindOf(m);
              rank[j] = m === k1 ? 200000 : m === k2 ? 190000 : habit[(me << 14) | (m & 16383)] + reply[last | kind] + reply[own | kind];
              if (m >> 18 !== 0 && m >> 21 === 0) rank[j] -= 300000;   // turning a pawn into something other than a queen
            }
            continue;
          }
          stage = 3; tail = ply << 6;
          continue;
        }
        let top = i;
        for (let j = i + 1; j < end; j++) if (rank[j] > rank[top]) top = j;
        move = list[top];
        const r = rank[top];
        list[top] = list[i]; rank[top] = rank[i]; rank[i] = r; list[i] = move;
        i++;
        if (move === known) continue;
        if (stage === 1) { if (loses(move, 0) && tailEnd < 63) { losing[(ply << 6) + tailEnd++] = move; continue; } }
        else if (skipQuiet) continue;
      } else {
        if (tail === (ply << 6) + tailEnd) break;
        move = losing[tail++];
      }
      if (move === skip) continue;

      const quiet = isQuiet(move), kind = kindOf(move);
      const past = quiet ? habit[(me << 14) | (move & 16383)] + reply[last | kind] + reply[own | kind] : takes[(kind << 3) | (move >> 14 & 7)];
      let less = shorter[(depth > 63 ? 63 : depth) * 64 + (tried > 62 ? 63 : tried + 1)];

      // Moves that are very unlikely to matter are left out.
      if (ply > 0 && best > -WON) {
        const left = Math.max(0, depth - 1 - (less >> 10));
        if (quiet) {
          if (quiets > (3 + depth * depth) >> (improving ? 0 : 1)) { skipQuiet = true; continue; }
          if (!checked && left <= 7 && guess + 110 + 85 * left <= alpha) { skipQuiet = true; continue; }
          if (left <= 3 && past < -3500 * depth) continue;
          if (left <= 8 && loses(move, -18 * left * left)) continue;
        } else if (depth <= 7 && stage === 3 && loses(move, -75 * depth)) continue;
      }

      // Is the remembered move the only good one? Then look deeper at it.
      let more = 0;
      if (move === known && ply > 0 && depth >= 7 && skip === 0 && oldDepth >= depth - 3 && (oldMeaning & AT_LEAST) !== 0 && Math.abs(oldScore) < WON && ply < rootDepth * 2) {
        const bar = oldScore - 2 * depth, v = search((depth - 1) >> 1, bar - 1, bar, ply, cut, move);
        if (halt) return 0;
        if (v < bar) more = !open && v < bar - 25 ? 2 : 1;
        else if (bar >= beta) return bar;      // several moves are good enough
        else if (oldScore >= beta) more = -1;
      }

      if (!tryMove(move, checked)) continue;
      const check = inCheck();
      checks[ply + 1] = check ? 1 : 0;
      played[ply + 4] = kind;
      tried++;
      if (quiet) { if (quiets < 63) triedQuiet[(ply << 6) + quiets] = move; quiets++; } else if (louds < 63) triedLoud[(ply << 6) + louds++] = move;
      if (more === 0 && check && depth <= 8 && ply < rootDepth * 2 && stage !== 3) more = 1;

      const next = depth - 1 + more;
      let score = 0;
      if (depth >= 2 && tried > (open ? 2 : 1) && more <= 0) {
        // Later moves only get a short look, and a real one when they turn out better than expected.
        if (quiet) {
          less -= past >> 3 > 3072 ? 3072 : past >> 3 < -3072 ? -3072 : past >> 3;
          if (!improving) less += 600;
          if (cut) less += 1300;
          if (open) less -= 1000;
          if (!knownQuiet) less += 700;
          if (move === k1 || move === k2) less -= 1000;
          if (check) less -= 700;
        } else less = (less >> 1) - (past >> 4) + (cut ? 700 : 0) - (open ? 500 : 0);
        const shallow = Math.min(next, Math.max(1, next - (less >> 10)));
        score = -search(shallow, -alpha - 1, -alpha, ply + 1, true, 0);
        if (score > alpha && shallow < next) score = -search(next, -alpha - 1, -alpha, ply + 1, !cut, 0);
      } else if (!open || tried > 1) score = -search(next, -alpha - 1, -alpha, ply + 1, !cut, 0);
      if (open && (tried === 1 || score > alpha)) score = -search(next, -beta, -alpha, ply + 1, false, 0);
      undo();
      if (halt) return 0;

      if (score > best) {
        best = score;
        if (score > alpha) {
          alpha = score; bestMove = move;
          if (ply === 0) rootMove = move;
          if (score >= beta) break;
        }
      }
    }

    if (tried === 0) return skip > 0 ? before : checked ? -MATE + ply : 0;

    if (best >= beta) {
      // Learn from it: this move was good, the ones tried before it were not.
      const bonus = Math.min(1800, 150 * depth);
      if (isQuiet(bestMove)) {
        if (k1 !== bestMove) { killers[ply * 2 + 1] = k1; killers[ply * 2] = bestMove; }
        for (let j = 0, n = Math.min(63, quiets); j < n; j++) {
          const m = triedQuiet[(ply << 6) + j], b = m === bestMove ? bonus : -bonus, kind = kindOf(m);
          better(habit, (me << 14) | (m & 16383), b);
          if (last !== 0) better(reply, last | kind, b);
          if (own !== 0) better(reply, own | kind, b);
        }
      }
      for (let j = 0; j < louds; j++) {
        const m = triedLoud[(ply << 6) + j];
        better(takes, (kindOf(m) << 3) | (m >> 14 & 7), m === bestMove ? bonus : -bonus);
      }
    }
    if (skip === 0) {
      const meaning = best >= beta ? AT_LEAST : best > before ? EXACT : AT_MOST;
      remember(depth, best, meaning, bestMove, raw, ply);
      if (!checked && (bestMove === 0 || isQuiet(bestMove)) && Math.abs(best) < WON && (best > judged[ply] ? (meaning & AT_LEAST) !== 0 : (meaning & AT_MOST) !== 0)) {
        const j = lessonAt(), wrong = Math.max(-400, Math.min(400, best - judged[ply])) << 8;
        lesson[j] += Math.trunc((wrong * 0.5 - lesson[j] * 0.1) * Math.min(16, depth + 1) / 128);
        lesson[j] = Math.max(-80 << 8, Math.min(80 << 8, lesson[j]));
      }
    }
    return best;
  }

  function rankLoud(from, to) {
    for (let j = from; j < to; j++) {
      const m = list[j], taken = (m >> 14) & 7;
      rank[j] = WORTH[taken] * 32 + (m >> 18 & 7) * 4000 + takes[(kindOf(m) << 3) | taken];
    }
  }

  function hasPieces() {
    for (let j = side() << 4, last = j + rules.count[side()]; ++j < last;) if ((board[rules.men[j]] & 7) !== 1) return true;
    return false;
  }

  /** The moves the bot expects from here on. */
  function expected(first, longest = 8) {
    const line = [];
    let move = first;
    while (move !== 0 && possible(move) && line.length < longest && tryMove(move, true)) {
      line.push(move);
      const at = seen() ? -1 : find();
      move = at < 0 ? 0 : memory[at + 1];
    }
    for (let j = 0; j < line.length; j++) undo();
    return line;
  }

  /**
   * Find a move for the position in `rules`.
   * seconds: how long it may take at most · depth: how far to look at most · nodes: how many positions (for tests)
   * slip: how badly it misjudges moves now and then, in hundredths of a pawn. Makes the easy levels beatable.
   */
  function think({ seconds = 1, depth = 100, nodes: most = 0, slip = 0, tell } = {}) {
    const began = performance.now(), choices = rules.moves();
    nodes = 0; halt = false; maxNodes = most; stopAt = began + seconds * 1000; rootMove = 0;
    age = (age + 1) & 63;
    played.fill(0); killers.fill(0);
    for (let j = 0; j < habit.length; j++) habit[j] >>= 1;
    checks[0] = inCheck() ? 1 : 0;
    if (!choices.length) return null;
    if (slip > 0) return carelessly(choices, depth, slip);

    let score = 0, done = 0, steady = 0, line = [choices[0]];
    rootMove = 0;
    let answer = choices[0];
    for (let d = 1; d <= Math.min(depth, DEEPEST - 10); d++) {
      rootDepth = d;
      let margin = 14, low = d >= 5 ? Math.max(-MATE, score - margin) : -MATE, high = d >= 5 ? Math.min(MATE, score + margin) : MATE, look = d;
      let v;
      for (;;) {
        v = search(Math.max(1, look), low, high, 0, false, 0);
        if (halt) break;
        if (v <= low && low > -MATE) { high = (low + high) >> 1; low = Math.max(-MATE, v - margin); look = d; }
        else if (v >= high && high < MATE) { high = Math.min(MATE, v + margin); if (look > d - 2) look--; }
        else break;
        margin += margin;
        if (margin > 600) { low = -MATE; high = MATE; }
      }
      if (rootMove !== 0) { steady = rootMove === answer ? steady + 1 : 0; answer = rootMove; }
      if (halt) break;
      const drop = score - v;
      score = v; done = d;
      line = expected(answer);
      tell?.({ move: answer, score, depth: d, nodes, line });
      if (choices.length === 1 && d >= 4) break;
      if (Math.abs(score) > WON && MATE - Math.abs(score) <= d - 4) break;   // a certain mate
      // Starting one step deeper takes longer than all steps before: only do so when there is time, and less when the choice is clear.
      const share = (steady > 5 ? 0.35 : steady > 2 ? 0.45 : 0.6) * (d > 5 && drop > 30 ? 1.5 : 1);
      if (most === 0 && performance.now() - began > seconds * 1000 * Math.min(0.9, share)) break;
    }
    if (line[0] !== answer) line = expected(answer);
    return { move: answer, score, depth: done, nodes, line, seconds: (performance.now() - began) / 1000 };
  }

  /** Look at every move only briefly, and misjudge each a little. */
  function carelessly(choices, depth, slip) {
    let best = null;
    rootDepth = depth;
    for (const move of choices) {
      make(move);
      checks[1] = inCheck() ? 1 : 0;
      played[4] = 0;
      const score = -search(depth - 1, -MATE, MATE, 1, false, 0);
      undo();
      const felt = score + slip * (Math.random() + Math.random() + Math.random() - 1.5) * 2;
      if (!best || felt > best.felt) best = { move, score, felt };
    }
    return { move: best.move, score: best.score, depth, nodes, line: [best.move], seconds: 0 };
  }

  /** Forget everything, for a new game. */
  function forget() { memory.fill(0); habit.fill(0); reply.fill(0); takes.fill(0); lesson.fill(0); }

  return { think, forget };
}
