import type pg from 'pg';
import { passwordHash } from '../src/auth.ts';

// Existing users may predate both email verification and the schema upgrade.
export async function existingAccount(db: pg.Pool, {email, password}: {email: string; password: string}) {
  const result = await db.query('INSERT INTO accounts(email,password_hash) VALUES ($1,$2) RETURNING id',
    [email, await passwordHash(password)]);
  return result.rows[0] as {id: string};
}
