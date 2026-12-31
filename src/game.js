// Ведущий — единственный источник состояния. Идентификатор игрока берём
// из уже принятого соединения, а не из сообщения о нажатии.
export function cleanName(value) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().replace(/\s+/g, ' ')
    : '';
}

export class Game {
  players = new Map();
  phase = 'lobby';
  categories = [];
  used = new Set();
  current = null;
  responder = null;
  tried = new Set();
  turn = 0;

  get total() {
    return this.categories.reduce((sum, row) => sum + row.questions.length, 0);
  }

  get online() {
    return [...this.players.values()].filter(player => player.online);
  }

  join(id, rawName) {
    const name = cleanName(rawName);
    if (!name || name.length > 20) return 'Введите имя длиной до 20 символов.';
    const existing = this.players.get(id);
    if (existing) {
      existing.online = true;
      return;
    }
    if (this.phase === 'final') return 'Игра уже закончилась.';
    for (const player of this.players.values()) {
      if (player.name.toLowerCase() === name.toLowerCase()) return 'Это имя уже занято. Выберите другое.';
    }
    if (this.players.size >= 32) return 'В комнате уже 32 игрока.';
    this.players.set(id, { id, name, score: 0, online: true });
  }

  leave(id) {
    if (this.phase === 'lobby') this.players.delete(id);
    else if (this.players.has(id)) this.players.get(id).online = false;
  }

  start() {
    if (this.phase !== 'lobby' || !this.total) return;
    this.phase = 'board';
  }

  select(row, column) {
    const category = this.categories[row];
    const question = category?.questions[column];
    if (this.phase !== 'board' || !question || this.used.has(question)) return false;
    this.used.add(question);
    this.current = { ...question, category: category.name };
    this.tried.clear();
    this.responder = null;
    this.phase = 'opening';
    return true;
  }

  open() {
    if (this.phase !== 'opening') return;
    this.turn++;
    this.phase = 'open';
  }

  canBuzz(id) {
    return this.phase === 'open' && this.players.get(id)?.online && !this.tried.has(id);
  }

  buzz(id, turn) {
    // Проверка и блокировка выполняются синхронно. Запоздалое нажатие
    // не должно выигрывать после передачи хода или на следующем вопросе.
    if (turn !== this.turn || !this.canBuzz(id)) return false;
    this.responder = this.players.get(id);
    this.phase = 'judge';
    return true;
  }

  get awaitingFirstBuzz() {
    return this.phase === 'opening' || (this.phase === 'open' && !this.tried.size);
  }

  noAnswer() {
    if (!this.awaitingFirstBuzz) return false;
    this.phase = 'reveal';
    return true;
  }

  judge(correct) {
    if (this.phase !== 'judge') return;
    this.responder.score += (correct ? 1 : -1) * this.current.points;
    if (correct) {
      this.phase = 'reveal';
      return;
    }
    this.tried.add(this.responder.id);
    this.responder = null;
    this.turn++;
    this.phase = this.online.some(p => !this.tried.has(p.id)) ? 'open' : 'reveal';
  }

  reveal() {
    if (this.phase !== 'open') return false;
    this.phase = 'reveal';
    return true;
  }

  next() {
    // После ошибки ведущий может закрыть вопрос, пока никто не перехватил ход.
    const waitingAfterError = this.phase === 'open' && this.tried.size > 0;
    if (this.phase !== 'reveal' && !waitingAfterError) return false;
    this.phase = this.used.size === this.total ? 'final' : 'board';
    this.current = null;
    this.responder = null;
    return true;
  }

  reset() {
    this.phase = 'lobby';
    this.current = this.responder = null;
    this.used.clear();
    this.tried.clear();
    for (const player of this.players.values()) {
      if (player.online) player.score = 0;
      else this.players.delete(player.id);
    }
  }

  // Белый список полей. Ни вопросов, ни ответов, ни чужих данных на пульте.
  stateFor(id) {
    const player = this.players.get(id);
    return {
      name: player.name, score: player.score, phase: this.phase, turn: this.turn,
      enabled: this.canBuzz(id), selected: this.responder === player,
    };
  }
}
