import bcrypt from 'bcrypt';
import createError from 'http-errors';

const BCRYPT_ROUNDS = 12;
// bcrypt ignores everything after the 72nd byte
const MAX_PASSWORD_BYTES = 72;

export function assertPasswordLength(password) {
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw createError(400, 'Invalid request', {
      errors: [
        {
          path: '/body/password',
          message: `must be at most ${MAX_PASSWORD_BYTES} bytes in UTF-8`,
        },
      ],
    });
  }
}

export function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

// Hash compared against when the email is unknown, so that an unknown email and a wrong password take the same time to answer.
let dummyHash;

//Compares a password with a stored hash
export async function verifyPassword(password, hash) {
  dummyHash ??= hashPassword('dummy password');
  const ok = await bcrypt.compare(password, hash ?? (await dummyHash));
  return hash !== undefined && ok;
}
