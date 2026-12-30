import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseQuizRows, readQuiz } from '../src/quiz.js';

const headers = ['Категория', 'Баллы', 'Вопрос', 'Ответ'];

test('тестовая книга открывается как загруженный файл и как Blob', async () => {
  const contents = await readFile(new URL('../examples/quiz.xlsx', import.meta.url));
  const board = await readQuiz(new File([contents], 'Вопросы.XLSX'));
  assert.deepEqual(await readQuiz(new Blob([contents])), board);
  assert.equal(board.length, 5);
  for (const { name, questions } of board) {
    assert.ok(name);
    assert.deepEqual(questions.map(q => q.points), [100, 200, 300, 400, 500]);
    assert.ok(questions.every(q => q.text && q.answer));
  }
});

test('категории идут в порядке появления, вопросы внутри них сортируются по цене', () => {
  const board = parseQuizRows([
    [' ВОПРОС ', 'Баллы', 'категория', 'Ответ', 'Заметки'],
    ['Столица Италии?', '1000', 'На карте', 'Рим'],
    [],
    ['Дважды два?', 200, 'Арифметика', 4],
    ['Столица Франции?', 50, ' на  КАРТЕ ', 'Париж'],
    [null, null, null, null, 'Заметка'],
  ]);
  assert.deepEqual(board, [
    { name: 'На карте', questions: [
      { points: 50, text: 'Столица Франции?', answer: 'Париж' },
      { points: 1000, text: 'Столица Италии?', answer: 'Рим' },
    ] },
    { name: 'Арифметика', questions: [{ points: 200, text: 'Дважды два?', answer: '4' }] },
  ]);
});

test('столбец «Ответ» можно пропустить', () => {
  const [category] = parseQuizRows([headers.slice(0, 3), ['Счёт', 1, '1 + 1?']]);
  assert.equal(category.questions[0].answer, '');
});

test('у ошибок в вопросах есть номер исходной строки с учётом пропусков', () => {
  const parse = row => parseQuizRows([headers, ['Спорт', 100, 'Кто?'], [], row]);
  assert.throws(() => parse(['спорт', '100', 'Когда?']), /Строка 4.*уже есть/);
  assert.throws(() => parse([' ', 200, 'Кто?']), /Строка 4.*категорию/);
  assert.throws(() => parse(['Спорт', 200, ' ']), /Строка 4.*Вопрос/);
  for (const cost of [-100, 0, 0.1, 100000, null, '1e3', '100 руб.']) {
    assert.throws(() => parse(['Спорт', cost, 'Где?']), /Строка 4.*Баллы/);
  }
});

test('неверные заголовки, пустые и слишком большие наборы отклоняются', () => {
  assert.throws(() => parseQuizRows([['Категория', 'Вопрос']]), /Баллы/);
  assert.throws(() => parseQuizRows([[...headers, 'баллы']]), /повторяется/);
  assert.throws(() => parseQuizRows([headers, []]), /хотя бы один вопрос/);
  const rows = Array.from({ length: 11 }, (_, i) => ['Спорт', i + 1, 'Когда?']);
  assert.throws(() => parseQuizRows([headers, ...rows]), /10 вопросов/);
  assert.throws(() => parseQuizRows([headers, ...rows.map((row, i) => [i, ...row.slice(1)])]), /10 категорий/);
});

test('ошибки чтения файлов описаны по-русски', async () => {
  await assert.rejects(readQuiz(new Blob([])), /непустой файл/);
  await assert.rejects(readQuiz(new File(['данные'], 'таблица.xls')), /\.xlsx/);
  await assert.rejects(readQuiz(new Blob(['повреждённая книга'])), /Не удалось прочитать/);
  await assert.rejects(readQuiz(new Blob([new Uint8Array(5 * 1024 * 1024 + 1)])), /5 МБ/);
});
