// The bot's judgement: looks at a position without thinking ahead and says how good it is, in hundredths of a pawn.
//
// It is a small neural network. Every kind of piece on every square is worth a row of small numbers (they are in knowledge.js; the
// bot learned them from games against itself). The rows of all pieces on the board are added up, once as white sees the board and
// once as black does. Each of the sums is one "neuron": something the bot learned to look out for. A last list of numbers says
// how much each neuron counts, with a list of its own for full, half empty and nearly empty boards.
//
// A move changes only two to four rows, so the sums of the position before are used again: that is what makes it fast.
export function createJudge(rules, knowledge) {
  const { men, count, board, past, side, lo, hi, played } = rules;
  const { neurons: N, top, scale, numbers } = knowledge;
  const bytes = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

  // The adding is done by a tiny WebAssembly program, 8 numbers at a time; in plain JavaScript it would take 15 times as long.
  // It is the long text further down; tools/adder.wat shows it in a form that people can read.
  //   step(to, from, plus, minus, N)               sums `to` = sums `from` + row `plus` - row `minus`
  //   move(to, from, plus, minus, plus, minus, N)  the same with two of each
  //   sum(own, foe, ownWeights, foeWeights, N, top)  cuts every neuron to 0..top, squares it, weighs it, and adds all of them up
  const KEEP = 128, ROWS = 0, NOTHING = 768 * N, BASE = 769 * N, WEIGHTS = 771 * N, SUMS = 803 * N;   // where things are in its memory
  const memory = new WebAssembly.Memory({ initial: Math.ceil((SUMS + KEEP * 4 * N) / 65536) });
  const { step, move, sum } = new WebAssembly.Instance(new WebAssembly.Module(bytes('AGFzbQEAAAABHQNgB39/f39/f38AYAV/f39/fwBgBn9/f39/fwF/AggBAW0BbQIAAQMEAwABAgcVAwRtb3ZlAAAEc3RlcAABA3N1bQACCv4CA20BAX8gAiAGaiEHA0AgACAB/QAEACAC/QEDAP2OASAD/QEDAP2RASAE/QEDAP2OASAF/QEDAP2RAf0LBAAgAEEQaiEAIAFBEGohASADQQhqIQMgBEEIaiEEIAVBCGohBSACQQhqIgIgB0kNAAsLTQEBfyACIARqIQUDQCAAIAH9AAQAIAL9AQMA/Y4BIAP9AQMA/ZEB/QsEACAAQRBqIQAgAUEQaiEBIANBCGohAyACQQhqIgIgBUkNAAsLvwECAX8EeyAF/RAhCiAAIARBAXRqIQYDQCAA/QAEACAK/ZYB/QwAAAAAAAAAAAAAAAAAAAAA/ZgBIQcgAf0ABAAgCv2WAf0MAAAAAAAAAAAAAAAAAAAAAP2YASEIIAkgByAC/QAEAP2VASAH/boBIAggA/0ABAD9lQEgCP26Af2uAf2uASEJIAFBEGohASACQRBqIQIgA0EQaiEDIABBEGoiACAGSQ0ACyAJ/RsAIAn9GwFqIAn9GwIgCf0bA2pqCw==')), { m: { m: memory } }).exports;
  const learned = bytes(numbers), space = new Uint8Array(memory.buffer), extra = new Int32Array(learned.slice(802 * N).buffer);
  space.set(learned.subarray(0, 768 * N), ROWS);
  space.set(learned.subarray(768 * N, 802 * N), BASE);

  // Which row belongs to a piece on a square. Both sides see the board from their own side, mirrored if needed so that their king is on the right half.
  const rowOf = new Int32Array(8192);
  for (let view = 0; view < 2; view++) for (let mirror = 0; mirror < 2; mirror++) for (let piece = 1; piece < 15; piece++) for (let sq = 0; sq < 120; sq++) {
    const kind = (piece & 7) - 1 + (piece >> 3 === view ? 0 : 6), place = ((sq + (sq & 7)) >> 1) ^ (view === 1 ? 56 : 0) ^ (mirror === 1 ? 7 : 0);
    if ((sq & 0x88) === 0 && (piece & 7) !== 0 && (piece & 7) !== 7) rowOf[(view << 12) | (mirror << 11) | (piece << 7) | sq] = ROWS + (kind * 64 + place) * N;
  }

  // The sums of the last positions, for each side, and the fingerprints of the positions they belong to.
  const ownLo = new Int32Array(2 * KEEP), ownHi = new Int32Array(2 * KEEP);
  const sumsAt = (view, n) => SUMS + ((view * KEEP + (n & (KEEP - 1))) * 2 * N);

  /** Add up the rows of all pieces from nothing. */
  function rebuild(view, n) {
    const at = sumsAt(view, n), base = (view << 12) | ((men[view << 4] & 4) === 0 ? 1 << 11 : 0);
    let from = BASE;
    for (let c = 0; c < 2; c++) for (let i = c << 4, end = i + count[c]; i < end; i++) { step(at, from, rowOf[base | (board[men[i]] << 7) | men[i]], NOTHING, N); from = at; }
    ownLo[view * KEEP + (n & (KEEP - 1))] = lo(); ownHi[view * KEEP + (n & (KEEP - 1))] = hi();
  }

  /** Makes sure that the sums of one side fit the position on the board. */
  function update(view) {
    const now = played(), king = (view << 3) | 6;
    let n = now, l = lo(), h = hi();
    // Go back to the last position whose sums are known.
    for (;;) {
      const slot = view * KEEP + (n & (KEEP - 1));
      if (ownLo[slot] === l && ownHi[slot] === h) break;
      if (n === 0 || now - n > 6) return rebuild(view, now);
      const row = --n * 16, m = past[row + 6];
      if (past[row] >> 12 === king && ((m ^ (m >> 7)) & 4) !== 0) return rebuild(view, now);   // the king changed sides: everything is mirrored
      l = past[row + 3]; h = past[row + 4];
    }
    // And from there on, change what the moves changed.
    const base = (view << 12) | ((men[view << 4] & 4) === 0 ? 1 << 11 : 0);
    for (; n < now; n++) {
      const row = n * 16, m = past[row + 6], piece = past[row] >> 12, at = sumsAt(view, n + 1), before = sumsAt(view, n), slot = view * KEEP + ((n + 1) & (KEEP - 1));
      const from = m & 127, to = (m >> 7) & 127, taken = (m >> 14) & 15, promo = (m >> 18) & 7, kind = m >> 21, placed = promo === 0 ? piece : (piece & 8) | promo;
      if (m === 0) step(at, before, NOTHING, NOTHING, N);
      else if (kind === 2) {
        const rook = (piece & 8) | 4, right = to > from;
        move(at, before, rowOf[base | (piece << 7) | to], rowOf[base | (piece << 7) | from], rowOf[base | (rook << 7) | (right ? to - 1 : to + 1)], rowOf[base | (rook << 7) | (right ? to + 1 : to - 2)], N);
      } else if (taken !== 0) move(at, before, rowOf[base | (placed << 7) | to], rowOf[base | (piece << 7) | from], NOTHING, rowOf[base | (taken << 7) | (kind === 1 ? (from & 112) | (to & 7) : to)], N);
      else step(at, before, rowOf[base | (placed << 7) | to], rowOf[base | (piece << 7) | from], N);
      ownLo[slot] = n + 1 === now ? lo() : past[row + 19]; ownHi[slot] = n + 1 === now ? hi() : past[row + 20];
    }
  }

  const WORTH = [0, 100, 310, 320, 500, 950, 0], far = (a, b) => Math.max(Math.abs((a >> 4) - (b >> 4)), Math.abs((a & 7) - (b & 7)));

  /** A king alone has to be driven to the edge, and with bishop and knight to a corner that the bishop can reach. The network is too vague for that. */
  function chase(winner) {
    const king = men[(winner ^ 1) << 4], row = king >> 4, col = king & 7, found = [0, 0, 0, 0, 0, 0, 0];
    let worth = 0, shades = 0;
    for (let i = (winner << 4) + 1, end = (winner << 4) + count[winner]; i < end; i++) {
      const sq = men[i], type = board[sq] & 7;
      found[type]++; worth += WORTH[type];
      if (type === 3) shades |= 1 << (((sq >> 4) + sq) & 1);
    }
    const mate = found[4] + found[5] > 0 || shades === 3 || (shades > 0 && found[2] > 0);
    if (found[1] > 0 || !mate) return 0;
    let push = (Math.max(3 - row, row - 4) + Math.max(3 - col, col - 4)) * 15;
    if (found[4] + found[5] === 0 && shades !== 3) push = (7 - (shades === 1 ? Math.min(far(king, 0), far(king, 119)) : Math.min(far(king, 7), far(king, 112)))) * 40;
    return worth + push + (7 - far(king, men[winner << 4])) * 12;
  }

  /** How good the position is for the side to move. */
  function judge() {
    if (count[0] === 1 || count[1] === 1) {
      const winner = count[0] === 1 ? 1 : 0, score = chase(winner);
      if (score !== 0) return winner === side() ? score : -score;
    }
    update(0); update(1);
    const me = side(), n = played(), part = (count[0] + count[1] - 2) >> 2, weights = WEIGHTS + part * 4 * N;
    return ((sum(sumsAt(me, n), sumsAt(me ^ 1, n), weights, weights + 2 * N, N, top) / top + extra[part]) * scale[part]) | 0;
  }

  return { judge };
}
