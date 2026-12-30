import { readSheet, unzipSync } from '../vendor/read-excel-file.js';

const MiB = 1024 * 1024;
const MAX_CATEGORIES = 10;
const MAX_QUESTIONS = 10;

export async function readQuiz(file) {
  if (!file?.size || (file.name && !/\.xlsx$/i.test(file.name))) {
    throw new Error('Выберите непустой файл Excel в формате .xlsx.');
  }
  if (file.size > 5 * MiB) throw new Error('Выберите файл .xlsx размером до 5 МБ.');

  let rows;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Проверяем размеры по оглавлению ZIP до распаковки книги.
    let size = 0;
    unzipSync(bytes, {
      filter(entry) {
        size += entry.originalSize;
        return false;
      },
    });
    if (size <= 20 * MiB) rows = await readSheet(bytes, 1);
  } catch (cause) {
    throw new Error('Не удалось прочитать книгу. Сохраните её в формате .xlsx без пароля.', { cause });
  }
  if (!rows) throw new Error('Книга слишком велика. Удалите лишние листы и изображения.');
  return parseQuizRows(rows);
}

function cellText(value) {
  if (value instanceof Date) return value.toLocaleDateString('ru-RU', { timeZone: 'UTC' });
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  return String(value ?? '').trim();
}

export function parseQuizRows(rows) {
  const headers = (rows[0] ?? []).map(cell => cellText(cell).toLowerCase());
  const columns = ['категория', 'баллы', 'вопрос', 'ответ'].map(title => {
    const index = headers.indexOf(title);
    if (index === -1 && title !== 'ответ') {
      throw new Error('В первой строке первого листа нужны заголовки «Категория», «Баллы» и «Вопрос».');
    }
    if (index !== headers.lastIndexOf(title)) {
      throw new Error(`Заголовок «${title}» повторяется. Оставьте только один такой столбец.`);
    }
    return index;
  });

  const categories = new Map();
  for (let i = 1; i < rows.length; i++) {
    const [category, cost, text, answer] = columns.map(col => cellText(rows[i][col]));
    if (!category && !cost && !text && !answer) continue;

    const name = category.replace(/\s+/gu, ' ');
    const points = Number(cost);
    const fail = message => { throw new Error(`Строка ${i + 1}. ${message}`); };
    if (!name) fail('Укажите категорию.');
    if (name.length > 48) fail('Сократите название категории до 48 знаков.');
    if (!/^\d+$/.test(cost) || points < 1 || points > 99999) {
      fail('В столбце «Баллы» укажите целое число от 1 до 99999.');
    }
    if (!text) fail('Заполните столбец «Вопрос».');
    if (text.length > 600) fail('Сократите вопрос до 600 знаков.');
    if (answer.length > 300) fail('Сократите ответ до 300 знаков.');

    const key = name.toLowerCase();
    if (!categories.has(key)) {
      if (categories.size >= MAX_CATEGORIES) fail(`На табло помещается до ${MAX_CATEGORIES} категорий.`);
      categories.set(key, { name, questions: [] });
    }
    const { questions } = categories.get(key);
    if (questions.some(q => q.points === points)) {
      fail(`В категории «${name}» уже есть вопрос за ${points}. Укажите другую стоимость.`);
    }
    if (questions.length >= MAX_QUESTIONS) fail(`В категории может быть до ${MAX_QUESTIONS} вопросов.`);
    questions.push({ points, text, answer });
  }

  if (!categories.size) throw new Error('Добавьте хотя бы один вопрос под заголовками.');
  for (const { questions } of categories.values()) {
    questions.sort((a, b) => a.points - b.points);
  }
  return [...categories.values()];
}
