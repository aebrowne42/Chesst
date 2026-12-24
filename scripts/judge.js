// The bot's judgement: looks at a position without thinking ahead and says how good it is, in hundredths of a pawn.
// WHAT it looks at is written here. HOW MUCH each thing counts is in knowledge.js; the bot learned those numbers
// from games against itself.
//
// Every number exists twice: one for the middle of the game and one for the endgame (a king should hide early on, but
// fight at the end). Both are packed into one whole number, so that they can be added up in one go.
export function createJudge(rules, knowledge) {
  const { board, men, count, STEPS, FIRST, LAST, side, pawnKey, pawnCheck } = rules;

  // Where in knowledge.js each kind of number starts.
  let size = 0;
  const part = (n) => { const at = size; size += n; return at; };
  const AT = {
    worth: part(8),            // what each kind of piece is worth
    place: part(7 * 64),       // a little more or less for each square it can stand on
    freedom: part(4 * 28),     // how many squares it can go to (knight, bishop, rook, queen)
    threat: part(7 * 8),       // what it attacks: attacker * 8 + victim
    lonely: part(8),           // a pawn without pawns next to it, for each column
    doubled: part(1), weak: part(1),
    beside: part(8), backed: part(8),   // pawns side by side, or protecting each other, for each row
    passed: part(8),           // nothing can stop this pawn any more except pieces, for each row
    freeWay: part(8),          // ... and the square in front of it is empty
    kingNear: part(8), foeNear: part(8),   // ... and how far away both kings are
    pair: part(1),             // two bishops
    outpost: part(8),          // a protected knight or bishop that no pawn can chase away
    openLine: part(2),         // a rook with no pawns in its column, or only the other side's
    shelter: part(16), storm: part(16),    // pawns in front of the own king, and the ones running at it
    danger: part(40),          // how many pieces look at the squares around the king
    turn: part(1),
  };
  const K = new Int32Array(size), square = new Int32Array(2048);

  /** Take over a list of numbers: middle game, endgame, middle game, endgame, ... */
  function learn(numbers) {
    for (let i = 0; i < size; i++) K[i] = (numbers[i * 2] << 16) + numbers[i * 2 + 1];
    for (let type = 1; type <= 6; type++) {
      for (let sq = 0; sq < 128; sq++) {
        if ((sq & 0x88) !== 0) continue;
        square[(type << 7) | sq] = K[AT.worth + type] + K[AT.place + type * 64 + (sq >> 4) * 8 + (sq & 7)];
        square[((type | 8) << 7) | (sq ^ 0x70)] = square[(type << 7) | sq];
      }
    }
    pawnTable.fill(0);
  }

  // Pawns move rarely, so what was worked out about them is kept: fingerprint, score, and in 3 bits for each column the row of
  // the pawn furthest back (white, black), furthest ahead (white, black) and of passed pawns (white, black).
  const pawnTable = new Int32Array(8 * 16384);
  const { worth, place, freedom, threat, lonely, doubled, weak, beside, backed, passed, freeWay, kingNear, foeNear, pair, outpost, openLine, shelter, storm, danger, turn } = AT;

  const FREEDOM = new Int32Array([0, 0, freedom, freedom + 28, freedom + 56, freedom + 84, 0, 0]);
  const PRESSURE = new Int32Array([0, 0, 2, 1, 2, 4, 0, 0]);
  const PHASE = new Int32Array([0, 0, 1, 1, 2, 4, 0, 0]);

  // Is a square close to a king? Around it, and one row further ahead of it.
  const zone = new Uint8Array(512);
  for (let c = 0; c < 2; c++) for (let row = -1; row <= 1; row++) for (let col = -1; col <= 1; col++) {
    zone[(c << 8) + 119 + row * 16 + col] = 1;
    zone[(c << 8) + 119 + (row + (c === 0 ? 1 : -1)) * 16 + col] = 1;
  }
  const distance = new Uint8Array(240);
  for (let row = -7; row <= 7; row++) for (let col = -7; col <= 7; col++) distance[119 + row * 16 + col] = Math.max(Math.abs(row), Math.abs(col));

  function studyPawns(at) {
    const back = [0, 0], front = [0, 0], through = [0, 0];
    let score = 0;
    for (let c = 0; c < 2; c++) {
      for (let i = c << 4, end = i + count[c]; i < end; i++) {
        const sq = men[i];
        if ((board[sq] & 7) !== 1) continue;
        const col = (sq & 7) * 3, row = c === 0 ? sq >> 4 : 7 - (sq >> 4), b = (back[c] >> col) & 7, f = (front[c] >> col) & 7;
        if (b === 0 || row < b) back[c] = (back[c] & ~(7 << col)) | (row << col);
        if (row > f) front[c] = (front[c] & ~(7 << col)) | (row << col);
      }
    }
    for (let c = 0; c < 2; c++) {
      const pawn = c << 3 | 1, up = c === 0 ? 16 : -16;
      let sum = 0;
      for (let i = c << 4, end = i + count[c]; i < end; i++) {
        const sq = men[i];
        if (board[sq] !== pawn) continue;
        const col = sq & 7, row = c === 0 ? sq >> 4 : 7 - (sq >> 4);
        const left = col > 0 ? (back[c] >> (col * 3 - 3)) & 7 : 0, right = col < 7 ? (back[c] >> (col * 3 + 3)) & 7 : 0;
        const besides = board[(sq - 1) & 255] === pawn || board[sq + 1] === pawn;
        const backing = board[(sq - up - 1) & 255] === pawn || board[(sq - up + 1) & 255] === pawn;
        if (besides) sum += K[beside + row];
        if (backing) sum += K[backed + row];
        if (left === 0 && right === 0) sum += K[lonely + col];
        else if (!besides && !backing && (left === 0 || left > row) && (right === 0 || right > row)) sum += K[weak];
        if (((front[c] >> (col * 3)) & 7) > row) { sum += K[doubled]; continue; }
        // Passed: no enemy pawn further ahead in this column or the ones next to it.
        let free = true;
        for (let x = Math.max(0, col - 1); x <= Math.min(7, col + 1); x++) {
          const enemy = (back[c ^ 1] >> (x * 3)) & 7;
          if (enemy !== 0 && 7 - enemy > row) free = false;
        }
        if (free) { sum += K[passed + row]; through[c] |= row << (col * 3); }
      }
      score += c === 0 ? sum : -sum;
    }
    pawnTable[at] = pawnCheck(); pawnTable[at + 1] = score;
    pawnTable[at + 2] = back[0]; pawnTable[at + 3] = back[1]; pawnTable[at + 4] = front[0]; pawnTable[at + 5] = front[1];
    pawnTable[at + 6] = through[0]; pawnTable[at + 7] = through[1];
  }

  const strength = new Int32Array(2), pawns = new Int32Array(2), bishops = new Int32Array(2), knights = new Int32Array(2), shade = new Int32Array(2);

  function halfOf(c, at) {
    const foe = c ^ 1, mine = c << 3, up = c === 0 ? 16 : -16, foePawn = (foe << 3) | 1, ownPawn = mine | 1;
    const king = men[c << 4], foeKing = men[foe << 4], ring = (foe << 8) + 119 - foeKing;
    const ownBack = pawnTable[at + 2 + c], foeBack = pawnTable[at + 2 + foe];
    let sum = square[((mine | 6) << 7) | king], attackers = 0, pressure = 0, power = 0, pawnCount = 0, bishopCount = 0, knightCount = 0;

    for (let i = (c << 4) + 1, end = (c << 4) + count[c]; i < end; i++) {
      const sq = men[i], piece = board[sq], type = piece & 7;
      sum += square[(piece << 7) | sq];
      if (type === 1) {
        pawnCount++;
        const a = board[(sq + up - 1) & 255], b = board[(sq + up + 1) & 255];
        if (a !== 0 && (a & 8) !== mine) sum += K[threat + 8 + (a & 7)];
        if (b !== 0 && (b & 8) !== mine) sum += K[threat + 8 + (b & 7)];
        continue;
      }
      power += PHASE[type];
      const slides = type !== 2;
      let free = 0, hits = 0;
      for (let s = FIRST[type], last = LAST[type]; s < last; s++) {
        const step = STEPS[s];
        for (let to = sq + step; (to & 0x88) === 0; to += step) {
          const t = board[to];
          hits += zone[ring + to];
          if (t !== 0) {
            if ((t & 8) !== mine) { free++; sum += K[threat + type * 8 + (t & 7)]; }
            break;
          }
          // A square that an enemy pawn guards is of no use.
          if (board[(to + up - 1) & 255] !== foePawn && board[(to + up + 1) & 255] !== foePawn) free++;
          if (!slides) break;
        }
      }
      sum += K[FREEDOM[type] + free];
      if (hits !== 0) { attackers++; pressure += PRESSURE[type] + hits; }

      const col = sq & 7;
      if (type === 4) {
        if (((ownBack >> (col * 3)) & 7) === 0) sum += K[openLine + (((foeBack >> (col * 3)) & 7) === 0 ? 0 : 1)];
      } else if (type !== 5) {
        if (type === 3) { bishopCount++; shade[c] = ((sq >> 4) + sq) & 1; } else knightCount++;
        const row = c === 0 ? sq >> 4 : 7 - (sq >> 4);
        if (row >= 3 && row <= 5 && (board[(sq - up - 1) & 255] === ownPawn || board[(sq - up + 1) & 255] === ownPawn)) {
          const l = col > 0 ? (foeBack >> (col * 3 - 3)) & 7 : 0, r = col < 7 ? (foeBack >> (col * 3 + 3)) & 7 : 0;
          if ((l === 0 || 7 - l <= row) && (r === 0 || 7 - r <= row)) sum += K[outpost + (type - 2) * 4 + row - 3];
        }
      }
    }
    if (bishopCount > 1) sum += K[pair];
    sum += K[danger + (attackers > 1 ? Math.min(39, pressure + 6) : Math.min(7, pressure))];

    // The pawns around the own king.
    const kingCol = king & 7, foeFront = pawnTable[at + 4 + foe];
    for (let d = -1; d <= 1; d++) {
      const col = kingCol + d;
      if (col < 0 || col > 7) continue;
      const which = d === 0 ? 0 : 8;
      sum += K[shelter + which + ((ownBack >> (col * 3)) & 7)] + K[storm + which + ((foeFront >> (col * 3)) & 7)];
    }

    // Passed pawns.
    let through = pawnTable[at + 6 + c];
    for (let col = 0; through !== 0; col++, through >>= 3) {
      const row = through & 7;
      if (row < 3) continue;
      const ahead = ((c === 0 ? row + 1 : 6 - row) << 4) | col;
      if (board[ahead] === 0) sum += K[freeWay + row];
      // The closer to the end, the more it matters where the kings are.
      const own = K[kingNear + distance[ahead - king + 119]], other = K[foeNear + distance[ahead - foeKing + 119]];
      sum += own + other;
      if (row >= 5) sum += own + other;
    }
    strength[c] = power; pawns[c] = pawnCount; bishops[c] = bishopCount; knights[c] = knightCount;
    return sum;
  }

  /** A king alone has to be driven to the edge, and with bishop and knight to a corner the bishop can reach. */
  function chase(winner) {
    const king = men[(winner ^ 1) << 4], own = men[winner << 4], row = king >> 4, col = king & 7;
    let push = (Math.max(3 - row, row - 4) + Math.max(3 - col, col - 4)) * 15;
    if (strength[winner] === 2 && bishops[winner] === 1 && knights[winner] === 1) {
      const corner = shade[winner] === 0 ? Math.min(distance[king + 119], distance[119 - king + 119]) : Math.min(distance[king - 7 + 119], distance[king - 112 + 119]);
      push = (7 - corner) * 40;
    }
    return 200 + push + (7 - distance[king - own + 119]) * 12;
  }

  /** How good the position is for the side to move. */
  function judge() {
    const key = pawnCheck(), at = (pawnKey() & 16383) << 3;   // one fingerprint says where to look, another whether it is the same
    if (pawnTable[at] !== key) studyPawns(at);
    const packed = pawnTable[at + 1] + halfOf(0, at) - halfOf(1, at) + (side() === 0 ? K[turn] : -K[turn]);
    const middle = (packed + 0x8000) >> 16;
    let end = (packed << 16) >> 16;

    // Some endgames cannot be won even with more pieces.
    const ahead = end > 0 ? 0 : 1, behind = ahead ^ 1;
    if (pawns[ahead] === 0) {
      if (strength[ahead] - strength[behind] <= 1 || (pawns[behind] === 0 && knights[ahead] === 2 && strength[ahead] === 2)) end = end / 8;
    } else if (strength[0] === 1 && strength[1] === 1 && bishops[0] === 1 && bishops[1] === 1 && shade[0] !== shade[1]) end = end * 0.55;
    if (count[behind] === 1 && pawns[ahead] === 0 && strength[ahead] > 1 && !(strength[ahead] === 2 && knights[ahead] === 2)) end += ahead === 0 ? chase(0) : -chase(1);

    const phase = Math.min(24, strength[0] + strength[1]);
    const score = Math.trunc((middle * phase + end * (24 - phase)) / 24);
    return side() === 0 ? score : -score;
  }

  if (knowledge) learn(knowledge);
  return { judge, learn, size, AT, strength };
}
