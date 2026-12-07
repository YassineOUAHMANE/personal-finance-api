import { createRandom } from './random.js';

export const SEED = 20261102;
export const DEFAULT_REFERENCE_DATE = '2026-10-31';
export const USER_COUNT = 10;
export const TRANSACTIONS_PER_USER = 1000;
// Every seed user has this password (the API requires at least 10 characters)
export const SEED_PASSWORD = 'seed-password';

export const SEED_EMAILS = Array.from(
  { length: USER_COUNT },
  (_, i) => `seed-user-${String(i + 1).padStart(2, '0')}@example.com`,
);

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 365;

const CATEGORIES = [
  {
    name: 'Salary',
    kind: 'income',
    monthly: { day: 28, min: 180000, max: 320000 },
    labels: ['Monthly salary'],
  },
  {
    name: 'Freelance',
    kind: 'income',
    weight: 2,
    min: 5000,
    max: 45000,
    labels: ['Website project', 'Consulting', 'Translation', 'Tutoring'],
  },
  {
    name: 'Rent',
    kind: 'expense',
    monthly: { day: 1, min: 55000, max: 120000 },
    labels: ['Monthly rent'],
  },
  {
    name: 'Groceries',
    kind: 'expense',
    limit: 40000,
    weight: 30,
    min: 300,
    max: 2700,
    labels: ['Supermarket', 'Bakery', 'Market', 'Butcher', 'Organic shop'],
  },
  {
    name: 'Restaurants',
    kind: 'expense',
    limit: 15000,
    weight: 15,
    min: 400,
    max: 1800,
    labels: ['Lunch', 'Dinner out', 'Coffee', 'Takeaway', 'Pizza'],
  },
  {
    name: 'Transport',
    kind: 'expense',
    limit: 10000,
    weight: 20,
    min: 150,
    max: 1000,
    labels: ['Tram ticket', 'Fuel', 'Train ticket', 'Bike repair', 'Parking'],
  },
  {
    name: 'Leisure',
    kind: 'expense',
    limit: 12000,
    weight: 10,
    min: 300,
    max: 2500,
    labels: ['Cinema', 'Concert', 'Books', 'Streaming', 'Sports club'],
  },
  {
    name: 'Utilities',
    kind: 'expense',
    weight: 5,
    min: 1000,
    max: 4000,
    labels: ['Electricity', 'Internet', 'Water', 'Phone plan'],
  },
  {
    name: 'Health',
    kind: 'expense',
    weight: 5,
    min: 500,
    max: 2500,
    labels: ['Pharmacy', 'Doctor', 'Dentist', 'Optician'],
  },
  {
    name: 'Shopping',
    kind: 'expense',
    weight: 13,
    min: 500,
    max: 3500,
    labels: ['Clothes', 'Electronics', 'Home supplies', 'Gift'],
  },
];

// Formats integer cents as a NUMERIC(12,2) string, without float arithmetic
export function formatCents(cents) {
  const digits = String(cents).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid reference date "${value}": expected YYYY-MM-DD`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const time = Date.UTC(year, month - 1, day);
  if (new Date(time).toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid reference date "${value}": no such day`);
  }
  return time;
}

const formatDate = (time) => new Date(time).toISOString().slice(0, 10);

function monthlyDates(referenceTime, day) {
  const reference = new Date(referenceTime);
  const windowStart = referenceTime - WINDOW_DAYS * DAY_MS;
  const dates = [];
  for (let back = 0; back <= 12; back++) {
    const year = reference.getUTCFullYear();
    const month = reference.getUTCMonth() - back;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const time = Date.UTC(year, month, Math.min(day, lastDay));
    if (time <= referenceTime && time > windowStart) dates.push(time);
  }
  return dates.slice(0, 12);
}

export function buildDataset({
  seed = SEED,
  referenceDate = DEFAULT_REFERENCE_DATE,
} = {}) {
  const referenceTime = parseDate(referenceDate);
  const random = createRandom(seed);
  const occasional = CATEGORIES.filter((c) => !c.monthly);

  const users = [];
  const categories = [];
  const transactions = [];

  for (const email of SEED_EMAILS) {
    const user = {
      id: random.uuid(),
      email,
      currency: 'EUR',
      startingBalance: formatCents(random.int(0, 500000)),
      // fixed, so that it is identical on every run (the column defaults to now())
      createdAt: `${formatDate(referenceTime - WINDOW_DAYS * DAY_MS)}T00:00:00.000Z`,
    };
    users.push(user);

    const idByName = new Map();
    for (const category of CATEGORIES) {
      const id = random.uuid();
      idByName.set(category.name, id);
      categories.push({
        id,
        userId: user.id,
        name: category.name,
        kind: category.kind,
        monthlyLimit:
          category.limit === undefined ? null : formatCents(category.limit),
      });
    }

    const addTransaction = (category, cents, time) =>
      transactions.push({
        id: random.uuid(),
        userId: user.id,
        categoryId: idByName.get(category.name),
        amount: formatCents(cents),
        date: formatDate(time),
        label: random.pick(category.labels),
      });

    let count = 0;
    for (const category of CATEGORIES.filter((c) => c.monthly)) {
      const { day, min, max } = category.monthly;
      const cents = random.int(min, max);
      for (const time of monthlyDates(referenceTime, day)) {
        addTransaction(category, cents, time);
        count++;
      }
    }

    for (; count < TRANSACTIONS_PER_USER; count++) {
      const category = random.weighted(occasional);
      const daysBack = random.int(0, WINDOW_DAYS - 1);
      addTransaction(
        category,
        random.int(category.min, category.max),
        referenceTime - daysBack * DAY_MS,
      );
    }
  }

  return { users, categories, transactions };
}
