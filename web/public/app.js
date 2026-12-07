const API = '/api/v1';

const loginForm = document.getElementById('login');
const balanceForm = document.getElementById('starting-balance');
const account = document.getElementById('account');
const errorBox = document.getElementById('error');
const monthsInput = document.getElementById('months');
const monthInput = document.getElementById('month');
const transactionsBody = document.getElementById('transactions');
const seeMore = document.getElementById('see-more');
const transactionForm = document.getElementById('transaction-form');
const transactionSave = document.getElementById('transaction-save');
const transactionCancel = document.getElementById('transaction-cancel');
const categoryForm = document.getElementById('add-category');

let token;
let money;
let signed;
let categoryById;
let nextPage;
let editingId;

async function request(method, path, body, retry = true) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  if (res.status === 401 && token && retry) {
    try {
      await refresh();
    } catch {
      showLogin();
      throw new Error('Your session has expired: please log in again');
    }
    return request(method, path, body, false);
  }
  if (!res.ok) throw new Error((await res.json()).message);
  return res.status === 204 ? null : res.json();
}

async function refresh() {
  token = (await request('POST', '/auth/refresh', undefined, false))
    .accessToken;
}

async function change(method, path, body) {
  await request(method, path, body);
  await showAccount();
}

// Strings become text, never HTML, so a label cannot inject markup
function row(cells) {
  const tr = document.createElement('tr');
  for (const cell of cells) {
    const td = document.createElement('td');
    td.append(cell ?? '');
    tr.append(td);
  }
  return tr;
}

function bar(percent, color) {
  const cell = document
    .getElementById('bar')
    .content.cloneNode(true).firstElementChild;
  const fill = cell.querySelector('.progress-bar');
  fill.classList.add(color);
  fill.style.width = `${Math.min(percent, 100)}%`;
  cell.querySelector('span').textContent = `${percent} %`;
  return cell;
}

function handle(action) {
  return async (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      await action(event);
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  };
}

function button(text, style, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = `btn btn-sm ${style}`;
  element.textContent = text;
  element.addEventListener('click', handle(action));
  return element;
}

function group(...elements) {
  const span = document.createElement('span');
  span.className = 'd-inline-flex gap-1';
  span.append(...elements);
  return span;
}

function input(properties) {
  return Object.assign(
    document.createElement('input'),
    { className: 'form-control form-control-sm' },
    properties,
  );
}

async function showMonthly() {
  if (!monthsInput.reportValidity()) return;
  const months = await request(
    'GET',
    `/stats/monthly?months=${monthsInput.value}`,
  );
  document.getElementById('monthly').replaceChildren(
    ...months.map((m) => {
      const tr = row([
        m.month,
        money.format(m.income),
        money.format(m.expenses),
        signed.format(m.net),
      ]);
      if (m.net) {
        tr.cells[3].classList.add(m.net > 0 ? 'text-success' : 'text-danger');
      }
      return tr;
    }),
  );
}

async function showStats() {
  const month = monthInput.value;
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate(); // day 0 of the next month
  const [spending, incomes] = await Promise.all([
    request('GET', `/stats/by-category?month=${month}`),
    request(
      'GET',
      `/transactions?type=income&from=${month}-01&to=${month}-${lastDay}&limit=100`,
    ),
  ]);

  document.getElementById('spending').replaceChildren(
    ...spending.map((s) => {
      const limit = categoryById.get(s.categoryId)?.monthlyLimit;
      return row([
        s.name,
        money.format(s.spent),
        bar(s.share, 'bg-primary'),
        limit == null ? '' : money.format(limit),
        s.percentUsed === undefined
          ? ''
          : bar(
              s.percentUsed,
              s.percentUsed > 100
                ? 'bg-danger'
                : s.percentUsed >= 80
                  ? 'bg-warning'
                  : 'bg-success',
            ),
      ]);
    }),
  );

  // The API has stats for expenses only, so the page sums incomes per category
  const totals = new Map();
  let sum = 0;
  for (const t of incomes.items) {
    totals.set(t.categoryId, (totals.get(t.categoryId) ?? 0) + t.amount);
    sum += t.amount;
  }
  document
    .getElementById('income')
    .replaceChildren(
      ...[...totals]
        .sort((a, b) => b[1] - a[1])
        .map(([id, total]) =>
          row([
            categoryById.get(id)?.name,
            money.format(total),
            bar(Math.round((total / sum) * 10000) / 100, 'bg-success'),
          ]),
        ),
    );
}

async function showMoreTransactions() {
  const { items, total } = await request(
    'GET',
    `/transactions?page=${nextPage}`,
  );
  nextPage++;
  transactionsBody.append(
    ...items.map((t) => {
      const income = t.type === 'income';
      const tr = row([
        t.date,
        t.label,
        categoryById.get(t.categoryId)?.name,
        t.type,
        signed.format(income ? t.amount : -t.amount),
        group(
          button('Edit', 'btn-outline-secondary', () => editTransaction(t)),
          button('Delete', 'btn-outline-danger', () => deleteTransaction(t)),
        ),
      ]);
      tr.cells[4].classList.add(income ? 'text-success' : 'text-danger');
      return tr;
    }),
  );
  seeMore.hidden = transactionsBody.rows.length >= total;
  return items;
}

function editTransaction(t) {
  editingId = t.id;
  for (const field of ['date', 'label', 'categoryId', 'amount']) {
    transactionForm.elements[field].value = t[field];
  }
  transactionSave.textContent = 'Save';
  transactionCancel.hidden = false;
  transactionForm.scrollIntoView({ block: 'center' });
}

function resetTransactionForm() {
  editingId = undefined;
  transactionForm.reset();
  transactionSave.textContent = 'Add';
  transactionCancel.hidden = true;
}

async function deleteTransaction(t) {
  if (!confirm(`Delete "${t.label}" of ${t.date}?`)) return;
  await change('DELETE', `/transactions/${t.id}`);
  if (editingId === t.id) resetTransactionForm();
}

function showCategories() {
  const categories = [...categoryById.values()];

  const select = transactionForm.elements.categoryId;
  const chosen = select.value;
  select.replaceChildren(
    ...['expense', 'income'].map((kind) => {
      const optgroup = document.createElement('optgroup');
      optgroup.label = kind === 'expense' ? 'Expenses' : 'Incomes';
      optgroup.append(
        ...categories
          .filter((c) => c.kind === kind)
          .map((c) => new Option(c.name, c.id)),
      );
      return optgroup;
    }),
  );
  select.value = chosen;

  document.getElementById('category-list').replaceChildren(
    ...categories.map((c) => {
      const name = input({ value: c.name, required: true, maxLength: 50 });
      const limit = input({
        type: 'number',
        step: '0.01',
        min: '0.01',
        max: '9999999999.99',
        value: c.monthlyLimit ?? '',
        placeholder: 'None',
        disabled: c.kind === 'income',
      });
      return row([
        name,
        c.kind,
        limit,
        group(
          button('Save', 'btn-outline-primary', () =>
            saveCategory(c, name, limit),
          ),
          button('Delete', 'btn-outline-danger', () => deleteCategory(c)),
        ),
      ]);
    }),
  );
}

async function saveCategory(c, name, limit) {
  if (![name, limit].every((field) => field.reportValidity())) return;
  const body = { name: name.value };
  if (!limit.disabled) {
    body.monthlyLimit = limit.value === '' ? null : Number(limit.value);
  }
  await change('PATCH', `/categories/${c.id}`, body);
}

async function deleteCategory(c) {
  if (!confirm(`Delete the category "${c.name}"?`)) return;
  await change('DELETE', `/categories/${c.id}`);
}

async function showAccount() {
  const [me, categories] = await Promise.all([
    request('GET', '/me'),
    request('GET', '/categories?limit=100'),
  ]);
  const currency = { style: 'currency', currency: me.currency };
  money = new Intl.NumberFormat(undefined, currency);
  signed = new Intl.NumberFormat(undefined, {
    ...currency,
    signDisplay: 'exceptZero',
  });
  categoryById = new Map(categories.items.map((c) => [c.id, c]));
  showCategories();
  document.getElementById('email').textContent = me.email;
  document.getElementById('balance').textContent = money.format(
    me.currentBalance,
  );
  balanceForm.startingBalance.value = me.startingBalance;
  transactionsBody.replaceChildren();
  nextPage = 1;
  const newest = await showMoreTransactions();
  // Stats open on the newest transaction's month, so past data shows up
  monthInput.value = (newest[0]?.date ?? new Date().toISOString()).slice(0, 7);
  await Promise.all([showMonthly(), showStats()]);
}

function showLogin() {
  token = undefined;
  loginForm.reset();
  // An edit left open must not be saved later under another account
  resetTransactionForm();
  account.hidden = true;
  loginForm.hidden = false;
}

// Only here, so a reload still running after logout cannot show the account again
async function openAccount() {
  await showAccount();
  loginForm.hidden = true;
  account.hidden = false;
}

loginForm.addEventListener(
  'submit',
  handle(async (event) => {
    const credentials = Object.fromEntries(new FormData(loginForm));
    if (event.submitter.id === 'register') {
      await request('POST', '/auth/register', credentials);
    }
    token = (await request('POST', '/auth/login', credentials)).accessToken;
    await openAccount();
  }),
);

balanceForm.addEventListener(
  'submit',
  handle(() =>
    change('PATCH', '/me', {
      startingBalance: Number(balanceForm.startingBalance.value),
    }),
  ),
);

monthsInput.addEventListener('change', handle(showMonthly));
monthInput.addEventListener('change', handle(showStats));

seeMore.addEventListener(
  'click',
  handle(async () => {
    seeMore.disabled = true;
    try {
      await showMoreTransactions();
    } finally {
      seeMore.disabled = false;
    }
  }),
);

transactionForm.addEventListener(
  'submit',
  handle(async () => {
    const body = Object.fromEntries(new FormData(transactionForm));
    body.amount = Number(body.amount);
    if (editingId) {
      await change('PATCH', `/transactions/${editingId}`, body);
    } else {
      await change('POST', '/transactions', body);
    }
    resetTransactionForm();
  }),
);

transactionCancel.addEventListener('click', resetTransactionForm);

categoryForm.elements.kind.addEventListener('change', () => {
  categoryForm.elements.monthlyLimit.disabled =
    categoryForm.elements.kind.value === 'income';
});

categoryForm.addEventListener(
  'submit',
  handle(async () => {
    const { name, kind, monthlyLimit } = Object.fromEntries(
      new FormData(categoryForm),
    );
    const body = { name, kind };
    if (monthlyLimit) body.monthlyLimit = Number(monthlyLimit);
    await change('POST', '/categories', body);
    categoryForm.reset();
    categoryForm.elements.monthlyLimit.disabled = false;
  }),
);

const tabs = document.querySelectorAll('[data-view]');
for (const tab of tabs) {
  tab.addEventListener('click', () => {
    for (const other of tabs) {
      other.classList.toggle('active', other === tab);
      document.getElementById(other.dataset.view).hidden = other !== tab;
    }
  });
}

document.getElementById('logout').addEventListener(
  'click',
  handle(async () => {
    await request('POST', '/auth/logout');
    showLogin();
  }),
);

document.getElementById('delete').addEventListener(
  'click',
  handle(async () => {
    if (!confirm('Delete your account and all its data?')) return;
    await request('DELETE', '/me');
    showLogin();
  }),
);

// A refresh cookie from an earlier login opens the account without logging in
try {
  await refresh();
  await openAccount();
} catch {
  token = undefined;
}
