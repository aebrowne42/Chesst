// The rules of chess: where the pieces are, which moves are allowed, doing and undoing moves.
// The game uses this for the board on the screen, and the bot uses it to try out moves in its head.
//
// Squares are numbers: row * 16 + column, so a1 = 0, h1 = 7, a2 = 16 and h8 = 119. Rows are 16 wide instead of 8, because
// then (square & 0x88) is not 0 exactly when a step went off the board. That one quick check saves the bot a lot of time.
// Pieces are numbers too: 1 pawn, 2 knight, 3 bishop, 4 rook, 5 queen, 6 king, and 8 more for black.
// Moves are one number: from + (to << 7) + (taken piece << 14) + (promotion << 18) + (kind << 21).
// Kinds: 0 normal, 1 en passant, 2 castling, 3 a pawn's double step.
//
// Everything sits inside one function, because the bot's own thread gets a copy of it (see thinker.js).
export function createRules() {
  const board = new Uint8Array(256);
  const men = new Uint8Array(32);       // squares of all pieces: white 0-15, black 16-31, the king always first
  const slot = new Uint8Array(128);     // where in `men` the piece on a square is
  const count = new Int32Array(2);
  const past = new Int32Array(16 * 8192);  // what is needed to undo each move, see `note`
  let side = 0, rights = 0, ep = 0, half = 0, lo = 0, hi = 0, pawnKey = 0, pawnCheck = 0, now = 0, firstMove = 1;
  const menKey = new Int32Array(2);   // a fingerprint of the pieces of each side, without pawns
  let fresh = 0;   // moves since the last one that cannot be taken back (or a pass): only those can repeat a position

  // Steps: 0-3 straight, 4-7 diagonal, 8-15 knight.
  const STEPS = new Int32Array([16, -16, 1, -1, 17, 15, -17, -15, 33, 31, 18, 14, -33, -31, -18, -14]);
  const FIRST = new Int32Array([0, 0, 8, 4, 0, 0, 0, 0]);
  const LAST = new Int32Array([0, 0, 16, 8, 4, 8, 8, 0]);

  // For every distance between two squares: which pieces could make that step, and in which direction a slider would go.
  const reach = new Uint8Array(240), toward = new Int32Array(240);
  for (let type = 2; type <= 6; type++) {
    for (let s = FIRST[type]; s < LAST[type]; s++) {
      const far = type === 2 || type === 6 ? 1 : 7;
      for (let n = 1; n <= far; n++) {
        reach[STEPS[s] * n + 119] |= 1 << type;
        if (type !== 2) toward[STEPS[s] * n + 119] = STEPS[s];
      }
    }
  }
  reach[119 + 15] |= 2; reach[119 + 17] |= 2;   // white pawns take upward
  reach[119 - 15] |= 1; reach[119 - 17] |= 1;   // black pawns downward

  // A fingerprint of the position made of random numbers, to recognise positions that were seen before.
  let seed = 20240611;
  const chance = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) | 0; };
  const numbers = (n) => Int32Array.from({ length: n }, chance);
  const manLo = numbers(2048), manHi = numbers(2048), rightsLo = numbers(16), rightsHi = numbers(16), epLo = numbers(128), epHi = numbers(128);
  const sideLo = chance(), sideHi = chance();

  // Castling is lost when a king or rook leaves its corner, or is taken there. Bits: 1 white short, 2 white long, 4 black short, 8 black long.
  const keeps = new Uint8Array(128).fill(15);
  keeps[4] = 12; keeps[7] = 14; keeps[0] = 13; keeps[116] = 3; keeps[119] = 11; keeps[112] = 7;

  function put(piece, sq) {
    const place = ((piece & 8) << 1) + count[piece >> 3]++;
    board[sq] = piece; men[place] = sq; slot[sq] = place;
  }

  /** Writes down how things are before a move. The judge reads this too, to see what the last moves changed. */
  function note(move, piece) {
    const row = now++ * 16;
    past[row] = rights | (ep << 4) | (piece << 12); past[row + 1] = pawnCheck; past[row + 2] = half; past[row + 3] = lo; past[row + 4] = hi;
    past[row + 5] = pawnKey; past[row + 6] = move; past[row + 7] = fresh; past[row + 8] = menKey[0]; past[row + 9] = menKey[1];
  }

  function make(move) {
    const from = move & 127, to = (move >> 7) & 127, taken = (move >> 14) & 15, promo = (move >> 18) & 7, kind = move >> 21;
    const piece = board[from];
    note(move, piece);
    half++;
    fresh++;
    if (ep !== 0) { lo ^= epLo[ep]; hi ^= epHi[ep]; ep = 0; }

    if (taken !== 0) {
      const at = kind === 1 ? to + (side === 0 ? -16 : 16) : to;
      const z = (taken << 7) | at;
      lo ^= manLo[z]; hi ^= manHi[z];
      if ((taken & 7) === 1) { pawnKey ^= manLo[z]; pawnCheck ^= manHi[z]; } else menKey[side ^ 1] ^= manLo[z];
      const other = side ^ 1, last = men[(other << 4) + --count[other]], hole = slot[at];
      men[hole] = last; slot[last] = hole;
      board[at] = 0;
      half = fresh = 0;
    }

    const placed = promo === 0 ? piece : (piece & 8) | promo;
    const a = (piece << 7) | from, b = (placed << 7) | to;
    lo ^= manLo[a] ^ manLo[b]; hi ^= manHi[a] ^ manHi[b];
    board[from] = 0; board[to] = placed;
    const place = slot[from];
    men[place] = to; slot[to] = place;

    if ((piece & 7) === 1) {
      half = fresh = 0;
      pawnKey ^= manLo[a]; pawnCheck ^= manHi[a];
      if (promo === 0) { pawnKey ^= manLo[b]; pawnCheck ^= manHi[b]; } else menKey[side] ^= manLo[b];
      if (kind === 3) {
        // Only remember en passant when there is a pawn that could do it, or equal positions would look different.
        const enemy = piece ^ 8;
        if (board[(to - 1) & 255] === enemy || board[to + 1] === enemy) { ep = (from + to) >> 1; lo ^= epLo[ep]; hi ^= epHi[ep]; }
      }
    } else menKey[side] ^= manLo[a] ^ manLo[b];
    if (kind === 2) {
      const rookFrom = to > from ? to + 1 : to - 2, rookTo = to > from ? to - 1 : to + 1, rook = board[rookFrom];
      const c = (rook << 7) | rookFrom, d = (rook << 7) | rookTo;
      lo ^= manLo[c] ^ manLo[d]; hi ^= manHi[c] ^ manHi[d]; menKey[side] ^= manLo[c] ^ manLo[d];
      board[rookFrom] = 0; board[rookTo] = rook;
      const p = slot[rookFrom];
      men[p] = rookTo; slot[rookTo] = p;
    }

    const kept = rights & keeps[from] & keeps[to];
    if (kept !== rights) { lo ^= rightsLo[rights] ^ rightsLo[kept]; hi ^= rightsHi[rights] ^ rightsHi[kept]; rights = kept; }
    lo ^= sideLo; hi ^= sideHi;
    side ^= 1;
  }

  function undo() {
    const row = --now * 16, move = past[row + 6];
    rights = past[row] & 15; ep = (past[row] >> 4) & 127; pawnCheck = past[row + 1]; half = past[row + 2]; lo = past[row + 3]; hi = past[row + 4];
    pawnKey = past[row + 5]; fresh = past[row + 7]; menKey[0] = past[row + 8]; menKey[1] = past[row + 9];
    side ^= 1;
    if (move === 0) return;   // it was a pass
    const from = move & 127, to = (move >> 7) & 127, taken = (move >> 14) & 15, promo = (move >> 18) & 7, kind = move >> 21;
    board[from] = promo === 0 ? board[to] : (side << 3) | 1;
    board[to] = 0;
    const place = slot[to];
    men[place] = from; slot[from] = place;
    if (taken !== 0) put(taken, kind === 1 ? to + (side === 0 ? -16 : 16) : to);
    if (kind === 2) {
      const rookFrom = to > from ? to + 1 : to - 2, rookTo = to > from ? to - 1 : to + 1, p = slot[rookTo];
      board[rookFrom] = board[rookTo]; board[rookTo] = 0;
      men[p] = rookFrom; slot[rookFrom] = p;
    }
  }

  /** Give the turn away without moving. Not allowed in chess, but the bot learns a lot from imagining it. */
  function pass() {
    note(0, 0);
    if (ep !== 0) { lo ^= epLo[ep]; hi ^= epHi[ep]; ep = 0; }
    half++;
    fresh = 0;
    lo ^= sideLo; hi ^= sideHi;
    side ^= 1;
  }

  /** Nothing in between two squares that are on one line? */
  function clear(from, to, step) {
    for (let sq = from + step; sq !== to; sq += step) if (board[sq] !== 0) return false;
    return true;
  }

  /** Could a piece of side `by` take something on this square? */
  function attacked(sq, by) {
    const base = by << 4;
    for (let i = base, end = base + count[by]; i < end; i++) {
      const from = men[i], type = board[from] & 7, d = sq - from + 119;
      if (type === 1) { if ((reach[d] & (2 >> by)) !== 0) return true; continue; }
      if ((reach[d] & (1 << type)) === 0) continue;
      if (type === 2 || type === 6 || clear(from, sq, toward[d])) return true;
    }
    return false;
  }

  const inCheck = () => attacked(men[side << 4], side ^ 1);

  /** Does a slider of side `by` look at the king from behind square `from`, now that nothing stands there any more? */
  function uncovered(king, from, by) {
    if ((reach[from - king + 119] & 32) === 0) return false;
    const step = toward[from - king + 119];
    let sq = king + step;
    while ((sq & 0x88) === 0 && board[sq] === 0) sq += step;
    if ((sq & 0x88) !== 0) return false;
    const type = board[sq] & 7;
    return board[sq] >> 3 === by && type >= 3 && type <= 5 && (reach[king - sq + 119] & (1 << type)) !== 0;
  }

  /** Do a move, unless it would leave the own king in check. */
  function tryMove(move, checked) {
    const from = move & 127, me = side, king = men[me << 4];
    make(move);
    // Most moves cannot expose the king: only when it is in check already, moves itself, or the piece stood on a line with it.
    if (checked || from === king || move >> 21 === 1 ? attacked(men[me << 4], me ^ 1) : uncovered(king, from, me ^ 1)) { undo(); return false; }
    return true;
  }

  /** Is the side to move in check, now that this move was made? Only the piece that moved, or one behind it, can give check. */
  function gaveCheck(move) {
    const from = move & 127, to = (move >> 7) & 127, king = men[side << 4], by = side ^ 1, d = king - to + 119, type = board[to] & 7;
    if (move >> 21 === 1 || move >> 21 === 2) return attacked(king, by);
    if (type === 1 ? (reach[d] & (2 >> by)) !== 0 : (reach[d] & (1 << type)) !== 0 && (type === 2 || clear(to, king, toward[d]))) return true;
    return uncovered(king, from, by);
  }

  /** Writes all captures and promotions to a queen into the list, from place n on. Returns where the list ends. The king may still be in check. */
  function loudMoves(list, n) {
    const mine = side << 3, up = side === 0 ? 16 : -16, lastRow = side === 0 ? 6 : 1;
    for (let i = side << 4, end = i + count[side]; i < end; i++) {
      const from = men[i], type = board[from] & 7;
      if (type === 1) {
        const promo = from >> 4 === lastRow ? 5 << 18 : 0;
        for (let d = up - 1; d <= up + 1; d += 2) {
          const to = from + d;
          if ((to & 0x88) !== 0) continue;
          const t = board[to];
          if (t !== 0) { if ((t & 8) !== mine) list[n++] = from | (to << 7) | (t << 14) | promo; }
          else if (to === ep && ep !== 0) list[n++] = from | (to << 7) | ((9 - mine) << 14) | (1 << 21);
        }
        if (promo !== 0 && board[from + up] === 0) list[n++] = from | ((from + up) << 7) | promo;
        continue;
      }
      const slides = type >= 3 && type <= 5;
      for (let s = FIRST[type], last = LAST[type]; s < last; s++) {
        const step = STEPS[s];
        for (let to = from + step; (to & 0x88) === 0; to += step) {
          const t = board[to];
          if (t !== 0) { if ((t & 8) !== mine) list[n++] = from | (to << 7) | (t << 14); break; }
          if (!slides) break;
        }
      }
    }
    return n;
  }

  /** Writes all other moves into the list. */
  function quietMoves(list, n) {
    const mine = side << 3, up = side === 0 ? 16 : -16, lastRow = side === 0 ? 6 : 1, firstRow = 7 - lastRow;
    for (let i = side << 4, end = i + count[side]; i < end; i++) {
      const from = men[i], type = board[from] & 7;
      if (type === 1) {
        const to = from + up;
        if (from >> 4 === lastRow) {
          for (let d = -1; d <= 1; d++) {
            const at = to + d, t = board[at & 255];
            if ((at & 0x88) !== 0 || (d === 0 ? t !== 0 : t === 0 || (t & 8) === mine)) continue;
            for (let promo = 2; promo <= 4; promo++) list[n++] = from | (at << 7) | (t << 14) | (promo << 18);
          }
        } else if (board[to] === 0) {
          list[n++] = from | (to << 7);
          if (from >> 4 === firstRow && board[to + up] === 0) list[n++] = from | ((to + up) << 7) | (3 << 21);
        }
        continue;
      }
      const slides = type >= 3 && type <= 5;
      for (let s = FIRST[type], last = LAST[type]; s < last; s++) {
        const step = STEPS[s];
        for (let to = from + step; (to & 0x88) === 0 && board[to] === 0; to += step) {
          list[n++] = from | (to << 7);
          if (!slides) break;
        }
      }
    }
    const mineRights = side === 0 ? rights & 3 : rights >> 2;
    if (mineRights !== 0) {
      const king = side === 0 ? 4 : 116, enemy = side ^ 1;
      const short = (mineRights & 1) !== 0 && board[king + 1] === 0 && board[king + 2] === 0;
      const long = (mineRights & 2) !== 0 && board[king - 1] === 0 && board[king - 2] === 0 && board[king - 3] === 0;
      if ((short || long) && !attacked(king, enemy)) {
        if (short && !attacked(king + 1, enemy)) list[n++] = king | ((king + 2) << 7) | (2 << 21);
        if (long && !attacked(king - 1, enemy)) list[n++] = king | ((king - 2) << 7) | (2 << 21);
      }
    }
    return n;
  }

  const scratch = new Int32Array(256);

  /** Could this remembered move be played here? (Two positions can share a fingerprint, though that is very rare.) */
  function possible(move) {
    if (move === 0) return false;
    const from = move & 127, to = (move >> 7) & 127, taken = (move >> 14) & 15, kind = move >> 21, piece = board[from], type = piece & 7;
    if (piece === 0 || piece >> 3 !== side) return false;
    if (type === 1 || kind !== 0) {
      const end = taken !== 0 || (move >> 18 & 7) === 5 ? loudMoves(scratch, 0) : 0, all = quietMoves(scratch, end);
      for (let i = 0; i < all; i++) if (scratch[i] === move) return true;
      return false;
    }
    if (board[to] !== taken || (taken !== 0 && taken >> 3 === side) || (move >> 18) !== 0) return false;
    const d = to - from + 119;
    return (reach[d] & (1 << type)) !== 0 && (type === 2 || type === 6 || clear(from, to, toward[d]));
  }

  // What a trade on one square wins or loses, when both sides keep taking back with their cheapest piece.
  const WORTH = new Int32Array([0, 100, 310, 320, 500, 950, 20000, 0]);
  const lifted = new Int32Array(80), near = new Int32Array(32);

  /** Adds to `near` all pieces of a side (but not the one on `from`) that could come to a square if nothing stood in the way. */
  function gather(by, from, to, n) {
    for (let i = by << 4, end = i + count[by]; i < end; i++) {
      const sq = men[i], type = board[sq] & 7;
      if ((reach[to - sq + 119] & (type === 1 ? 2 >> by : 1 << type)) !== 0 && sq !== from) near[n++] = sq;
    }
    return n;
  }

  /** Where the cheapest of these stands that can really get there, or -1. */
  function cheapest(by, to, n) {
    let best = 7, at = -1;
    for (let i = 0; i < n; i++) {
      const sq = near[i], piece = board[sq], type = piece & 7;
      if (type === 0 || type >= best || piece >> 3 !== by || (type >= 3 && type <= 5 && !clear(sq, to, toward[to - sq + 119]))) continue;
      best = type; at = sq;
    }
    return at;
  }

  /** Does this move bring less than `limit` that way? (0: does it lose something?) Stops as soon as that is clear. */
  function loses(move, limit) {
    const from = move & 127, to = (move >> 7) & 127, promo = (move >> 18) & 7, me = side;
    // `sum`: what the side that took last has won if its piece is lost too, compared with the limit.
    let sum = WORTH[(move >> 14) & 7] + (promo === 0 ? 0 : WORTH[promo] - 100) - limit;
    if (sum < 0) return true;       // not enough, even if nobody takes back
    sum -= WORTH[promo === 0 ? board[from] & 7 : promo];
    if (sum >= 0) return false;     // enough, even if the piece is lost
    let n = gather(me ^ 1, from, to, 0), up = 0, by = me, bad = false, both = false;
    if (n === 0) return false;      // nobody is even near
    lifted[up++] = from; lifted[up++] = board[from]; board[from] = 0;
    if (move >> 21 === 1) { const e = to + (me === 0 ? -16 : 16); lifted[up++] = e; lifted[up++] = board[e]; board[e] = 0; }
    for (;;) {
      by ^= 1;
      if (by === me && !both) { n = gather(me, from, to, n); both = true; }
      const at = cheapest(by, to, n);
      if (at < 0) break;            // nobody can take back: the last one to take keeps it
      const piece = board[at];
      lifted[up++] = at; lifted[up++] = piece; board[at] = 0;
      bad = !bad;
      sum = -sum - 1 - WORTH[piece & 7];
      if (sum < 0) continue;
      // Enough, even if this piece is lost too. Only a king must not take when the square is protected.
      if ((piece & 7) === 6) { if (!both) n = gather(me, from, to, n); if (cheapest(by ^ 1, to, n) >= 0) bad = !bad; }
      break;
    }
    while (up > 0) { up -= 2; board[lifted[up]] = lifted[up + 1]; }
    return bad;
  }

  /** How often this exact position was on the board before. */
  function repeats() {
    let n = 0;
    for (let i = now - 4, end = Math.max(0, now - fresh); i >= end; i -= 2) if (past[i * 16 + 3] === lo && past[i * 16 + 4] === hi) n++;
    return n;
  }

  /** Was this exact position on the board before? */
  function seen() {
    for (let i = now - 4, end = Math.max(0, now - fresh); i >= end; i -= 2) if (past[i * 16 + 3] === lo && past[i * 16 + 4] === hi) return true;
    return false;
  }

  /** Too few pieces left for anyone to give mate? */
  function bare() {
    if (count[0] + count[1] > 4) return false;
    let light = 0, shades = 0;
    for (let c = 0; c < 2; c++) {
      for (let i = (c << 4) + 1, end = (c << 4) + count[c]; i < end; i++) {
        const sq = men[i], type = board[sq] & 7;
        if (type !== 2 && type !== 3) return false;
        light++;
        shades |= type === 2 ? 4 : 1 << (((sq >> 4) + sq) & 1);
      }
    }
    return light < 2 || (shades < 3 && count[0] === 2);   // one knight or bishop, or two bishops on squares of the same colour
  }

  // ---- Everything below is for people rather than for speed ----

  const LETTERS = '.PNBRQK..pnbrqk.';
  const squareName = (sq) => 'abcdefgh'[sq & 7] + ((sq >> 4) + 1);

  /** All allowed moves. */
  function moves() {
    const list = new Int32Array(256), end = quietMoves(list, loudMoves(list, 0)), checked = inCheck(), fine = [];
    for (let i = 0; i < end; i++) if (tryMove(list[i], checked)) { undo(); fine.push(list[i]); }
    return fine;
  }

  /** Set up a position from its usual one-line description (FEN). */
  function load(fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') {
    const [rows, turn, castling = '-', passant = '-', since = '0', number = '1'] = fen.trim().split(/\s+/);
    board.fill(0); count.fill(0); now = 0;
    const found = [];
    rows.split('/').forEach((line, i) => {
      let sq = (7 - i) * 16;
      for (const letter of line) { if (letter >= '1' && letter <= '8') sq += Number(letter); else found.push([LETTERS.indexOf(letter), sq++]); }
    });
    for (const [piece, sq] of found) if ((piece & 7) === 6) put(piece, sq);   // kings first
    for (const [piece, sq] of found) if ((piece & 7) !== 6) put(piece, sq);
    side = turn === 'b' ? 1 : 0;
    rights = [...'KQkq'].reduce((sum, letter, i) => sum | (castling.includes(letter) ? 1 << i : 0), 0);
    ep = passant === '-' ? 0 : passant.charCodeAt(0) - 97 + (Number(passant[1]) - 1) * 16;
    if (ep !== 0) {
      const pawn = side << 3 | 1, behind = ep + (side === 0 ? -16 : 16);
      if (board[(behind - 1) & 255] !== pawn && board[behind + 1] !== pawn) ep = 0;
    }
    half = Number(since); fresh = 0; firstMove = Number(number);
    lo = rightsLo[rights]; hi = rightsHi[rights]; pawnKey = pawnCheck = 0; menKey.fill(0);
    if (ep !== 0) { lo ^= epLo[ep]; hi ^= epHi[ep]; }
    if (side === 1) { lo ^= sideLo; hi ^= sideHi; }
    for (const [piece, sq] of found) { const z = (piece << 7) | sq; lo ^= manLo[z]; hi ^= manHi[z]; if ((piece & 7) === 1) { pawnKey ^= manLo[z]; pawnCheck ^= manHi[z]; } else menKey[piece >> 3] ^= manLo[z]; }
  }

  function toFen() {
    const rows = [];
    for (let r = 7; r >= 0; r--) {
      let line = '';
      for (let c = 0; c < 8; c++) line += LETTERS[board[r * 16 + c]];
      rows.push(line.replace(/\.+/g, (gap) => gap.length));
    }
    const castling = [...'KQkq'].filter((_, i) => rights & (1 << i)).join('') || '-';
    return `${rows.join('/')} ${side ? 'b' : 'w'} ${castling} ${ep ? squareName(ep) : '-'} ${half} ${firstMove + ((now + side) >> 1)}`;
  }

  /** How a move is written, such as Nf3, exd5, O-O or e8=Q#. */
  function write(move) {
    const from = move & 127, to = (move >> 7) & 127, taken = (move >> 14) & 15, promo = (move >> 18) & 7, kind = move >> 21, type = board[from] & 7;
    let text;
    if (kind === 2) text = to > from ? 'O-O' : 'O-O-O';
    else if (type === 1) text = (taken ? `${squareName(from)[0]}x` : '') + squareName(to) + (promo ? `=${LETTERS[promo]}` : '');
    else {
      const twins = moves().filter((m) => m !== move && ((m >> 7) & 127) === to && board[m & 127] === board[from]).map((m) => m & 127);
      let which = '';
      if (twins.length) which = twins.every((sq) => (sq & 7) !== (from & 7)) ? squareName(from)[0] : twins.every((sq) => sq >> 4 !== from >> 4) ? squareName(from)[1] : squareName(from);
      text = LETTERS[type] + which + (taken ? 'x' : '') + squareName(to);
    }
    make(move);
    if (inCheck()) text += moves().length ? '+' : '#';
    undo();
    return text;
  }

  /** Why the game is over, or '' when it goes on. */
  function ending() {
    if (!moves().length) return inCheck() ? 'checkmate' : 'stalemate';
    if (bare()) return 'not enough pieces';
    if (repeats() >= 2) return 'same position three times';
    if (half >= 100) return 'fifty moves without progress';
    return '';
  }

  load();
  return {
    board, men, count, past, menKey, reach, toward, STEPS, FIRST, LAST,
    make, undo, pass, tryMove, attacked, inCheck, gaveCheck, loudMoves, quietMoves, possible, loses, repeats, seen, bare,
    moves, load, toFen, write, ending, squareName,
    side: () => side, half: () => half, lo: () => lo, hi: () => hi, pawnKey: () => pawnKey, pawnCheck: () => pawnCheck, played: () => now,
  };
}
