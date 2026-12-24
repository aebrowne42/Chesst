// The pictures of the pieces, drawn with simple shapes on a field of 100 x 100.
const foot = '<path d="M24 88 q0 -12 12 -12 h28 q12 0 12 12 z"/>';
const SHAPES = {
  1: `<path d="M38 76 q8 -10 6 -26 h12 q-2 16 6 26 z"/><rect x="36" y="45" width="28" height="7" rx="3.5"/><circle cx="50" cy="33" r="13"/>${foot}`,
  2: `<path d="M34 76 C34 60 50 56 49 45 C42 51 36 52 31 57 C27 60 20 55 22 49 L33 30 C34 25 37 21 41 19 L41 10 L50 17 C68 19 76 36 74 54 C73 64 69 70 69 76 z"/><circle class="mark" cx="42" cy="30" r="2.6"/><path class="line" d="M57 27 C65 34 66 46 63 58"/>${foot}`,
  3: `<path d="M38 76 q6 -8 5 -16 h14 q-1 8 5 16 z"/><path d="M50 17 C64 28 69 40 64 50 Q60 56 50 56 Q40 56 36 50 C31 40 36 28 50 17 z"/><circle cx="50" cy="13" r="5"/><path class="line" d="M50 30 v16 M42 38 h16"/><rect x="36" y="55" width="28" height="7" rx="3.5"/>${foot}`,
  4: `<path d="M35 76 l3 -36 h24 l3 36 z"/><path d="M29 18 h10 v7 h6 v-7 h10 v7 h6 v-7 h10 v18 q0 5 -5 5 h-32 q-5 0 -5 -5 z"/>${foot}`,
  5: `<path d="M31 76 L20 34 L35 50 L38 26 L50 48 L62 26 L65 50 L80 34 L69 76 z"/><circle cx="19" cy="30" r="5"/><circle cx="37" cy="21" r="5"/><circle cx="63" cy="21" r="5"/><circle cx="81" cy="30" r="5"/><path class="line" d="M33 66 h34"/>${foot}`,
  6: `<path d="M50 8 v18 M42 15 h16" class="cross"/><path d="M33 76 C16 58 20 36 36 36 Q46 36 50 46 Q54 36 64 36 C80 36 84 58 67 76 z"/><path d="M50 46 q-9 -12 0 -20 q9 8 0 20 z"/><path class="line" d="M34 67 h32"/>${foot}`,
};

/** The picture of a piece: 1-6 pawn to king, 8 more for black. */
export const picture = (piece) => `<svg viewBox="0 0 100 100" class="${piece & 8 ? 'black' : 'white'}">${SHAPES[piece & 7]}</svg>`;
