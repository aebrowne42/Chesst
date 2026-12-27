// The game: draws the board, lets people move pieces, and asks the bots for their moves.
import { Script, ui, audio, save, time } from 'spritez';
import { createRules } from './rules.js';
import { Thinker } from './thinker.js';
import { Stockfish } from './stockfish.js';
import { openingMove } from './openings.js';
import { picture } from './pieces.js';
import { looks } from './looks.js';

// depth: how many moves it looks ahead. slip: how badly it misjudges moves (100 is about one pawn).
// The last level has no limit but time: the setting `bestSeconds`. book: starts with openings it knows.
const LEVELS = [
  { name: 'Beginner', depth: 1, slip: 220 },
  { name: 'Easy', depth: 2, slip: 105 },
  { name: 'Medium', depth: 3, slip: 95 },
  { name: 'Hard', depth: 4, slip: 40, book: true },
  { name: 'Expert', depth: 4, book: true },
  { name: 'Master', depth: 6, book: true },
  { name: 'Full strength', book: true },
];
// Another chess program, to watch our bot play against. elo: how strong it pretends to be (1320 to 3190; 0: as strong as it can).
// It always thinks for `bestSeconds`, like our strongest bot.
const STOCKFISH = [
  { name: 'Stockfish 1400', elo: 1400 },
  { name: 'Stockfish 1800', elo: 1800 },
  { name: 'Stockfish 2200', elo: 2200 },
  { name: 'Stockfish 2600', elo: 2600 },
  { name: 'Stockfish 3000', elo: 3000 },
  { name: 'Stockfish 3190', elo: 3190 },
  { name: 'Stockfish, no limit', elo: 0 },
];
const PLAYERS = [...LEVELS, ...STOCKFISH];
const SIDES = ['White', 'Black'];
const from = (move) => move & 127, to = (move) => (move >> 7) & 127, taken = (move) => (move >> 14) & 15, promotion = (move) => (move >> 18) & 7;

export default class Chess extends Script {
  static props = { bestSeconds: 3, pause: 0.5, sounds: true };   // bestSeconds: how long the strongest bot and Stockfish may think. pause: shortest time between moves

  start() {
    this.rules = createRules();
    this.thinkers = [new Thinker(), new Thinker()];   // one for white, one for black
    this.setup = { who: 'white', white: 6, black: 6, bot: 6, ...save.get('setup', {}) };
    this.men = [];         // the pictures on the board: { el, piece, sq }
    this.played = [];      // the game so far: { move, text }
    this.bots = [null, null];
    this.build();
    this.reset();
    this.showMenu(true);
  }

  onDestroy() { for (const t of this.thinkers) t.end(); }

  // ---- Building the screen ----

  build() {
    const options = (list) => list.map((l) => `<option value="${PLAYERS.indexOf(l)}">${l.name}</option>`).join(''), levels = options(LEVELS);
    const players = `<optgroup label="Our bot">${levels}</optgroup><optgroup label="Stockfish">${options(STOCKFISH)}</optgroup>`;
    this.page = ui.html('chess', `${looks}<div class="chess">
      <div class="board"></div>
      <div class="side">
        <div><div class="status"></div><div class="players"></div></div>
        <div class="moves"></div>
        <div class="thought"></div>
        <div class="buttons"><button data-do="back">Take back</button><button data-do="pause">Pause</button><button data-do="flip">Flip board</button><button data-do="menu" class="wide main">New game</button></div>
      </div>
      <div class="cover menu"><div class="box"><h1>New game</h1>
        <div class="who"><button data-who="white">Play white</button><button data-who="black">Play black</button><button data-who="watch" class="wide">Watch two bots</button></div>
        <label data-for="play">Bot <select name="bot">${levels}</select></label>
        <label data-for="watch">White bot <select name="white">${players}</select></label>
        <label data-for="watch">Black bot <select name="black">${players}</select></label>
        <button data-do="start" class="main">Start</button><button data-do="close">Back to the game</button></div></div>
      <div class="cover choose off"><div class="promo"></div></div>
    </div>`, { at: 'screen' });
    this.$ = (what) => this.page.querySelector(what);
    this.boardEl = this.$('.board');
    this.squares = [];
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) continue;
      const el = document.createElement('div');
      el.className = `sq${((sq >> 4) + sq) & 1 ? '' : ' dark'}`;
      this.boardEl.append(el);
      this.squares[sq] = el;
    }
    const actions = {
      menu: () => this.showMenu(true), close: () => this.showMenu(false), start: () => this.newGame(),
      flip: () => { this.flipped = !this.flipped; this.draw(); },
      back: () => this.takeBack(),
      pause: () => { this.paused = !this.paused; this.draw(); },
    };
    this.page.onclick = (e) => {
      const button = e.target.closest('button');
      if (button?.dataset.who) { this.setup.who = button.dataset.who; this.showMenu(true); }
      else if (button?.dataset.do) actions[button.dataset.do]();
      else if (button?.dataset.promo) { this.$('.choose').classList.add('off'); this.play(Number(button.dataset.promo)); }
      else if (e.target.matches('.choose')) { e.target.classList.add('off'); this.draw(); }
    };
    this.page.onchange = (e) => { this.setup[e.target.name] = Number(e.target.value); };
    this.boardEl.onpointerdown = (e) => this.grab(e);
    this.boardEl.onpointermove = (e) => this.drag(e);
    this.boardEl.onpointerup = (e) => this.drop(e);
    this.boardEl.onpointercancel = () => { this.held = null; this.draw(); };
  }

  showMenu(open) {
    const { who } = this.setup, watch = who === 'watch';
    this.menuOpen = open;
    this.$('.menu').classList.toggle('off', !open);
    for (const b of this.page.querySelectorAll('[data-who]')) b.classList.toggle('on', b.dataset.who === who);
    for (const l of this.page.querySelectorAll('label')) l.classList.toggle('off', (l.dataset.for === 'watch') !== watch);
    for (const s of this.page.querySelectorAll('select')) s.value = this.setup[s.name];
    this.$('[data-do=close]').style.display = this.started ? '' : 'none';
  }

  // ---- The game ----

  reset() {
    for (const t of this.thinkers) t.end();
    this.rules.load();
    this.played = [];
    this.answer = this.held = this.chosen = this.thought = null;
    this.asked = this.paused = false;
    this.ready = time.now;
    this.over = '';
    this.draw();
  }

  newGame() {
    const { who, bot, white, black } = this.setup;
    save.set('setup', this.setup);
    this.bots = who === 'watch' ? [white, black] : who === 'white' ? [null, bot] : [bot, null];   // null: a person
    this.watching = who === 'watch';
    this.flipped = who === 'black';
    this.started = true;
    this.reset();
    this.thinkers = this.bots.map((bot) => (STOCKFISH.includes(PLAYERS[bot]) ? new Stockfish() : new Thinker()));
    this.showMenu(false);
  }

  /** Whose turn is it: the number of the bot's level, or null for a person. */
  get mover() { return this.bots[this.rules.side()]; }

  update() {
    if (!this.started || this.over || this.menuOpen || this.paused || this.mover === null) return;
    if (!this.asked) this.askBot();
    if (this.answer && time.now >= this.ready) this.play(this.answer);
  }

  askBot() {
    const level = PLAYERS[this.mover], moves = this.played.map((p) => p.move);
    this.asked = true;
    this.ready = time.now + this.pause;
    const known = level.book && openingMove(this.played.map((p) => p.text));
    if (known) {
      this.thought = { known: true, side: this.rules.side() };
      this.answer = this.rules.moves().find((m) => this.rules.write(m) === known);
      this.showThought();
      if (this.answer) return;
    }
    const side = this.rules.side(), how = { depth: level.depth ?? 100, slip: level.slip ?? 0, elo: level.elo, seconds: this.bestSeconds };
    this.thinkers[side].ask(moves, how, (answer) => { this.answer = answer.move; }, (thought) => {
      this.thought = { ...thought, side, line: this.inWords(thought.line) };
      this.showThought();
    });
  }

  inWords(line) {
    const words = [];
    for (const move of line.slice(0, 5)) { words.push(this.rules.write(move)); this.rules.make(move); }
    for (let i = 0; i < words.length; i++) this.rules.undo();
    return words.join(' ');
  }

  play(move) {
    const text = this.rules.write(move);
    this.rules.make(move);
    this.played.push({ move, text });
    this.answer = this.chosen = this.held = null;
    this.asked = false;
    this.over = this.rules.ending();
    if (this.sounds) {
      audio.beep(taken(move) ? { from: 240, to: 120, time: 0.09, volume: 0.25, wave: 'triangle' } : { from: 330, to: 220, time: 0.06, volume: 0.2, wave: 'triangle' });
      if (this.over || this.rules.inCheck()) this.after(0.09, () => audio.beep({ from: 520, to: 620, time: 0.12, volume: 0.15, wave: 'sine' }));
    }
    this.draw();
  }

  /** Undo the last move of the person, and the bot's answer to it. */
  takeBack() {
    if (!this.canTakeBack()) return;
    for (const t of this.thinkers) t.stop();
    do { this.rules.undo(); this.played.pop(); } while (this.mover !== null);
    this.answer = this.chosen = null;
    this.asked = false;
    this.over = '';
    this.draw();
  }

  canTakeBack() { return this.started && !this.watching && this.played.length > (this.bots[0] === null ? 0 : 1); }

  // ---- Moving pieces: drag them, or click the piece and then the square ----

  squareAt(e) {
    const box = this.boardEl.getBoundingClientRect(), col = Math.floor((e.clientX - box.left) / box.width * 8), row = 7 - Math.floor((e.clientY - box.top) / box.height * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
    return this.flipped ? (7 - row) * 16 + 7 - col : row * 16 + col;
  }

  myTurn() { return this.started && !this.over && this.mover === null; }

  grab(e) {
    if (e.button !== 0 || !this.myTurn()) return;
    const sq = this.squareAt(e), piece = this.rules.board[sq];
    if (this.chosen !== null && this.tryPlay(this.chosen, sq)) return;
    if (piece && piece >> 3 === this.rules.side()) {
      this.held = { sq, again: this.chosen === sq, x: e.clientX, y: e.clientY };
      this.chosen = sq;
      this.boardEl.setPointerCapture(e.pointerId);
    } else this.chosen = null;
    this.draw();
  }

  drag(e) {
    if (!this.held) return;
    if (!this.held.moving && Math.hypot(e.clientX - this.held.x, e.clientY - this.held.y) < 5) return;
    this.held.moving = true;
    const box = this.boardEl.getBoundingClientRect(), size = box.width / 8, man = this.men.find((m) => m.sq === this.held.sq);
    man.el.classList.add('drag');
    man.el.style.transform = `translate(${e.clientX - box.left - size / 2}px, ${e.clientY - box.top - size / 2}px)`;
  }

  drop(e) {
    if (!this.held) return;
    const { sq, moving, again } = this.held;
    this.held = null;
    if (moving && this.tryPlay(sq, this.squareAt(e))) return;
    if (!moving && again) this.chosen = null;   // a second click on the same piece lets go of it
    this.draw();
  }

  tryPlay(a, b) {
    const fits = this.rules.moves().filter((m) => from(m) === a && to(m) === b);
    if (!fits.length) return false;
    if (fits.length === 1) { this.play(fits[0]); return true; }
    // A pawn reached the last row: ask what it should become.
    const best = [5, 4, 3, 2].map((type) => fits.find((m) => promotion(m) === type)), color = this.rules.side() << 3;
    this.$('.promo').innerHTML = best.map((m) => `<button data-promo="${m}">${picture(promotion(m) | color)}</button>`).join('');
    this.$('.choose').classList.remove('off');
    this.chosen = null;
    this.draw();
    return true;
  }

  // ---- Drawing ----

  place(sq) {
    const col = sq & 7, row = sq >> 4;
    return this.flipped ? [7 - col, row] : [col, 7 - row];
  }

  draw() {
    const { rules } = this, last = this.played.at(-1)?.move, choices = this.myTurn() ? rules.moves() : [];
    const danger = rules.inCheck() ? rules.men[rules.side() << 4] : -1;
    this.boardEl.classList.toggle('mine', this.myTurn());
    this.squares.forEach((el, sq) => {
      const [x, y] = this.place(sq), can = this.chosen !== null && choices.some((m) => from(m) === this.chosen && to(m) === sq);
      el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
      el.classList.toggle('last', last !== undefined && (from(last) === sq || to(last) === sq));
      el.classList.toggle('chosen', this.chosen === sq);
      el.classList.toggle('check', danger === sq);
      el.classList.toggle('can', can);
      el.classList.toggle('full', can && rules.board[sq] !== 0);
      el.innerHTML = (x === 0 ? `<i class="row">${(sq >> 4) + 1}</i>` : '') + (y === 7 ? `<i class="col">${'abcdefgh'[sq & 7]}</i>` : '');
    });
    this.drawMen();

    const turn = SIDES[rules.side()], other = SIDES[rules.side() ^ 1];
    this.$('.status').textContent = this.over === 'checkmate' ? `Checkmate, ${other.toLowerCase()} wins`
      : this.over ? `Draw: ${this.over}`
      : !this.started ? 'Chess'
      : this.paused ? 'Paused'
      : this.mover !== null ? `${this.watching ? turn : 'The bot'} is thinking…`
      : rules.inCheck() ? 'You are in check' : 'Your move';
    const name = (level) => (level === null ? 'You' : PLAYERS[level].name);
    this.$('.players').textContent = this.started ? `White: ${name(this.bots[0])} · Black: ${name(this.bots[1])}` : '';
    const list = this.$('.moves');
    list.innerHTML = this.played.map(({ text }, i) => `${i % 2 ? '' : `<i>${i / 2 + 1}.</i>`}<span${i === this.played.length - 1 ? ' class="now"' : ''}>${text}</span>`).join('');
    list.scrollTop = list.scrollHeight;
    this.$('[data-do=back]').style.display = this.watching ? 'none' : '';
    this.$('[data-do=back]').disabled = !this.canTakeBack();
    this.$('[data-do=pause]').style.display = this.watching ? '' : 'none';
    this.$('[data-do=pause]').disabled = !!this.over;
    this.$('[data-do=pause]').textContent = this.paused ? 'Go on' : 'Pause';
    this.showThought();
  }

  /** Move the pictures to where the pieces are. A picture that fits is used again, so that it slides to its new square. */
  drawMen() {
    const { board } = this.rules, left = new Set(this.men), missing = [];
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88 || !board[sq]) continue;
      const man = this.men.find((m) => m.sq === sq && m.piece === board[sq]);
      if (man) left.delete(man); else missing.push(sq);
    }
    for (const sq of missing) {
      let man = [...left].find((m) => m.piece === board[sq]);
      if (man) left.delete(man);
      else {
        man = { el: document.createElement('div'), piece: board[sq] };
        man.el.className = 'man';
        man.el.innerHTML = picture(man.piece);
        this.boardEl.append(man.el);
        this.men.push(man);
      }
      man.sq = sq;
    }
    for (const man of left) man.el.remove();
    this.men = this.men.filter((m) => !left.has(m));
    for (const { el, sq } of this.men) {
      const [x, y] = this.place(sq);
      el.classList.remove('drag');
      el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
    }
  }

  /** While watching, show what the bots think. In a game against the bot that would be a hint, so there it stays secret. */
  showThought() {
    const t = this.thought;
    let html = '';
    if (this.watching && t) {
      const who = SIDES[t.side];
      if (t.known) html = `${who} plays an opening it knows`;
      else {
        const score = t.side ? -t.score : t.score, pawns = Math.abs(score / 100).toFixed(1), leader = SIDES[score > 0 ? 0 : 1];
        const verdict = Math.abs(t.score) > 29000 ? `${leader} mates in ${Math.ceil((30000 - Math.abs(t.score)) / 2)}` : pawns === '0.0' ? 'Even game' : `${leader} is better by ${pawns}`;
        html = `<b>${verdict}</b><br>${who} looked ${t.depth} moves ahead and expects<br>${t.line}`;
      }
    }
    this.$('.thought').innerHTML = html;
    this.$('.thought').style.display = this.watching ? '' : 'none';
  }
}
