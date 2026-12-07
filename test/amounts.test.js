import assert from 'node:assert';
import { assertAmount } from '../src/amounts.js';

function isAmountError(field = 'amount') {
  return (err) =>
    err.status === 400 &&
    err.message === 'Invalid request' &&
    err.errors.length === 1 &&
    err.errors[0].path === `/body/${field}` &&
    err.errors[0].message === 'must have at most two decimal places';
}

describe('assertAmount()', function () {
  it('accepts an amount with at most two decimal places', function () {
    // 19.99 and 4.35 are not multiples of 0.01 in floating point
    const amounts = [1, 20, 20.5, 19.99, 4.35, 0.01, 1e6, 9999999999.99];
    for (const amount of amounts) {
      assert.doesNotThrow(() => assertAmount(amount), String(amount));
    }
  });

  it('accepts a negative value, such as a starting balance', function () {
    for (const amount of [-1, -20.35, -0.01, -9999999999.99]) {
      assert.doesNotThrow(() => assertAmount(amount), String(amount));
    }
  });

  it('refuses a value with more than two decimal places', function () {
    for (const amount of [20.355, 1.005, 0.001, 10.0001, 1.2345, -10.555]) {
      assert.throws(
        () => assertAmount(amount),
        isAmountError(),
        String(amount),
      );
    }
  });

  it('refuses the result of a floating-point sum', function () {
    // 0.1 + 0.2 is 0.30000000000000004: it was not typed by a client
    assert.throws(() => assertAmount(0.1 + 0.2), isAmountError());
  });

  it('refuses numbers that JavaScript writes with an exponent', function () {
    for (const amount of [1e-7, 1e21]) {
      assert.throws(
        () => assertAmount(amount),
        isAmountError(),
        String(amount),
      );
    }
  });

  it('names the field it was given in the error', function () {
    assert.throws(
      () => assertAmount(10.555, 'startingBalance'),
      isAmountError('startingBalance'),
    );
  });
});
