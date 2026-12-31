import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';

function startGame() {
  const game = new Game();
  game.categories = [
    { name: 'На карте', questions: [
      { points: 100, text: 'Столица Франции?', answer: 'Париж' },
      { points: 300, text: 'Столица Канады?', answer: 'Оттава' },
    ] },
  ];
  game.join('a', 'Анна');
  game.join('b', 'Борис');
  game.start();
  return game;
}

function openQuestion(game, column = 0) {
  assert.equal(game.select(0, column), true);
  game.open();
  return game.turn;
}

test('В лобби нельзя начать без вопросов или занять чужое имя', () => {
  const game = new Game();
  game.start();
  assert.equal(game.phase, 'lobby');
  assert.ok(game.join('a', '  \u200b '));
  assert.ok(game.join('a', 'я'.repeat(21)));
  game.join('a', '  Анна   Б. ');
  assert.ok(game.join('b', 'аННа Б.'));
  assert.equal(game.online.length, 1);
  game.leave('a');
  assert.equal(game.online.length, 0);
  game.join('b', 'Анна Б.');
  assert.equal(game.stateFor('b').name, 'Анна Б.');
});

test('Во время открытия вопроса пульты заблокированы', () => {
  const game = startGame();
  assert.equal(game.select(0, 3), false);
  assert.equal(game.select(0, 0), true);
  assert.equal(game.select(0, 1), false);
  assert.equal(game.buzz('a', game.turn), false);
  game.judge(true);
  assert.equal(game.phase, 'opening');
  assert.equal(game.stateFor('a').enabled, false);
  game.open();
  assert.equal(game.stateFor('a').enabled, true);
});

test('Первое доставленное нажатие выигрывает, повторная оценка не меняет счёт', () => {
  const game = startGame();
  const turn = openQuestion(game, 1);
  const results = ['b', 'a', 'b'].map(id => game.buzz(id, turn));
  assert.deepEqual(results, [true, false, false]);
  assert.equal(game.responder.name, 'Борис');
  game.judge(true);
  game.judge(true);
  game.judge(false);
  assert.equal(game.phase, 'reveal');
  assert.equal(game.stateFor('b').score, 300);
  assert.equal(game.stateFor('a').score, 0);
});

test('После штрафа принимается только новое нажатие другого игрока', () => {
  const game = startGame();
  const turn = openQuestion(game);
  game.buzz('a', turn);
  game.judge(false);
  assert.equal(game.phase, 'open');
  assert.notEqual(game.turn, turn);
  assert.equal(game.noAnswer(), false);
  assert.equal(game.stateFor('a').enabled, false);
  assert.equal(game.stateFor('b').enabled, true);
  assert.equal(game.stateFor('a').score, -100);
  assert.equal(game.buzz('b', turn), false);
  assert.equal(game.buzz('a', game.turn), false);
  assert.equal(game.buzz('b', game.turn), true);
  game.judge(false);
  assert.equal(game.stateFor('b').score, -100);
  assert.equal(game.phase, 'reveal');
});

test('«Нет ответа» во время открытия закрывает вопрос даже при позднем вызове open', () => {
  const game = startGame();
  assert.equal(game.noAnswer(), false);
  assert.equal(game.select(0, 0), true);
  game.next();
  assert.equal(game.phase, 'opening');
  assert.equal(game.noAnswer(), true);
  game.open();
  assert.equal(game.phase, 'reveal');
  assert.equal(game.buzz('a', game.turn), false);
  assert.equal(game.stateFor('a').score, 0);
  game.next();
  assert.equal(game.phase, 'board');
  assert.equal(game.select(0, 0), false);
  assert.equal(game.buzz('a', openQuestion(game, 1)), true);
});

test('«Нет ответа» до первого нажатия закрывает приём и сохраняет накопленные баллы', () => {
  const game = startGame();
  game.buzz('a', openQuestion(game));
  game.judge(false);
  game.buzz('b', game.turn);
  game.judge(true);
  game.next();

  const turn = openQuestion(game, 1);
  game.next();
  assert.equal(game.phase, 'open');
  assert.equal(game.noAnswer(), true);
  assert.equal(game.phase, 'reveal');
  assert.equal(game.responder, null);
  assert.equal(game.noAnswer(), false);
  assert.equal(game.buzz('a', turn), false);
  assert.equal(game.buzz('b', game.turn), false);
  assert.equal(game.stateFor('a').enabled, false);
  assert.equal(game.stateFor('b').enabled, false);
  assert.equal(game.stateFor('a').score, -100);
  assert.equal(game.stateFor('b').score, 100);
  game.next();
  assert.equal(game.phase, 'final');
  assert.equal(game.noAnswer(), false);
});

test('После нажатия нельзя пропустить оценку через «Нет ответа» или переход к табло', () => {
  const game = startGame();
  game.buzz('a', openQuestion(game));
  assert.equal(game.noAnswer(), false);
  game.next();
  assert.equal(game.phase, 'judge');
  assert.equal(game.responder.id, 'a');
  game.judge(true);
  assert.equal(game.stateFor('a').score, 100);
});

test('После ошибки ведущий может сразу вернуться к табло или подвести итоги', () => {
  const game = startGame();
  game.buzz('a', openQuestion(game));
  game.judge(false);
  const retryTurn = game.turn;
  assert.equal(game.stateFor('b').enabled, true);
  game.next();
  assert.equal(game.phase, 'board');
  assert.equal(game.current, null);
  assert.equal(game.buzz('b', retryTurn), false);
  assert.equal(game.select(0, 0), false);

  const turn = openQuestion(game, 1);
  assert.equal(game.buzz('b', retryTurn), false);
  assert.equal(game.buzz('b', turn), true);
  game.judge(false);
  assert.equal(game.stateFor('a').enabled, true);
  game.next();
  assert.equal(game.phase, 'final');
  assert.equal(game.buzz('a', game.turn), false);
  assert.equal(game.stateFor('a').score, -100);
  assert.equal(game.stateFor('b').score, -300);
});

test('На следующем вопросе разрешена новая попытка, старые нажатия отброшены', () => {
  const game = startGame();
  game.buzz('a', openQuestion(game));
  game.judge(false);
  const retryTurn = game.turn;
  game.reveal();
  assert.equal(game.phase, 'reveal');
  assert.equal(game.buzz('b', retryTurn), false);
  game.next();
  assert.equal(game.select(0, 0), false);
  const newTurn = openQuestion(game, 1);
  assert.equal(game.buzz('b', retryTurn), false);
  assert.equal(game.buzz('a', newTurn), true);
  game.judge(true);
  assert.equal(game.stateFor('a').score, 200);
});

test('Пульт не получает вопрос, ответ или данные соперника даже после показа ответа', () => {
  const game = startGame();
  const turn = openQuestion(game);
  game.buzz('b', turn);
  for (const phase of ['judge', 'reveal']) {
    assert.deepEqual(game.stateFor('a'), {
      name: 'Анна', score: 0, phase, turn, enabled: false, selected: false,
    });
    if (phase === 'judge') game.judge(true);
  }
});

test('Переподключение сохраняет счёт и не даёт второй попытки', () => {
  const game = startGame();
  const turn = openQuestion(game);
  game.leave('a');
  assert.equal(game.buzz('a', turn), false);
  assert.equal(game.buzz('unknown', turn), false);
  game.join('a', 'Анна');
  assert.equal(game.buzz('a', turn), true);
  game.leave('a');
  game.judge(false);
  assert.ok(game.join('c', 'Анна'));
  game.join('a', 'Анна');
  assert.equal(game.online.length, 2);
  assert.equal(game.stateFor('a').score, -100);
  assert.equal(game.buzz('a', game.turn), false);
  assert.equal(game.buzz('b', game.turn), true);
});

test('Финал наступает после последнего вопроса, новая партия не принимает старые нажатия', () => {
  const game = startGame();
  const firstTurn = openQuestion(game);
  game.buzz('a', firstTurn);
  game.judge(true);
  game.next();
  assert.equal(game.phase, 'board');
  openQuestion(game, 1);
  game.reveal();
  game.next();
  assert.equal(game.phase, 'final');
  assert.equal(game.stateFor('a').score, 100);
  assert.ok(game.join('c', 'Вера'));
  game.leave('b');
  game.reset();
  assert.equal(game.phase, 'lobby');
  assert.equal(game.players.size, 1);
  assert.equal(game.stateFor('a').score, 0);
  game.start();
  openQuestion(game);
  assert.equal(game.buzz('a', firstTurn), false);
  assert.equal(game.buzz('a', game.turn), true);
});
