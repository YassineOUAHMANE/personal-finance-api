import createError from 'http-errors';

const AT_MOST_TWO_DECIMALS = /^-?\d+(\.\d{1,2})?$/;

export function assertAmount(amount, field = 'amount') {
  if (AT_MOST_TWO_DECIMALS.test(String(amount))) return;

  throw createError(400, 'Invalid request', {
    errors: [
      {
        path: `/body/${field}`,
        message: 'must have at most two decimal places',
      },
    ],
  });
}
