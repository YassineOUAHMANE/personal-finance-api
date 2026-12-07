-- Up Migration

CREATE TABLE users (
  id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  email            VARCHAR(254)  NOT NULL,
  password_hash    VARCHAR(60)   NOT NULL,
  currency         CHAR(3)       NOT NULL DEFAULT 'EUR',
  starting_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT users_email_key UNIQUE (email),
  CONSTRAINT users_email_lowercase_check CHECK (email = lower(email))
);

-- transactions is created before categories on purpose because when a user is deleted PostgreSQL will delete the two foreign keys to users in the order they were created, so transactions must be deleted first, otherwise the RESTRICT rule would block the deletion of the user's categories because transactions still use them.
CREATE TABLE transactions (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID          NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category_id UUID          NOT NULL,
  amount      NUMERIC(12,2) NOT NULL,
  date        DATE          NOT NULL,
  label       VARCHAR(100)  NOT NULL,
  CONSTRAINT transactions_amount_check CHECK (amount > 0)
);

CREATE TABLE categories (
  id            UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID          NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name          VARCHAR(50)   NOT NULL,
  kind          VARCHAR(7)    NOT NULL,
  monthly_limit NUMERIC(12,2),
  CONSTRAINT categories_user_id_name_key UNIQUE (user_id, name),
  -- needed by the composite foreign key of transactions
  CONSTRAINT categories_id_user_id_key UNIQUE (id, user_id),
  CONSTRAINT categories_kind_check CHECK (kind IN ('income', 'expense')),
  CONSTRAINT categories_monthly_limit_check
    CHECK (monthly_limit IS NULL OR (monthly_limit > 0 AND kind = 'expense'))
);

-- A transaction's category must exist, belong to the same user, and cannot be deleted while transactions use it.
ALTER TABLE transactions
  ADD CONSTRAINT transactions_category_user_fkey
  FOREIGN KEY (category_id, user_id)
  REFERENCES categories (id, user_id)
  ON DELETE RESTRICT;

CREATE INDEX transactions_user_id_date_idx ON transactions (user_id, date);
CREATE INDEX transactions_category_id_idx ON transactions (category_id);

-- Down Migration
DROP TABLE transactions;
DROP TABLE categories;
DROP TABLE users;
