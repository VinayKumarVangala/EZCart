import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import type { Actor, Role } from '@ezcart/contracts';
import { AppError, Semaphore, audit, conflict, type Database } from '@ezcart/shared';

/** Argon2id at the OWASP-recommended 19 MiB / t=2 / p=1. (2 is Algorithm.Argon2id.) */
const ARGON = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
export const SESSION_DAYS = 7;
const digest = (token: string) => createHash('sha256').update(token).digest();

export class IdentityService {
  /** Verified against for unknown emails, so response time does not reveal which accounts exist. */
  private readonly decoy = hash(randomBytes(16).toString('hex'), ARGON);
  /** Each hash holds 19 MiB, so a login flood must queue rather than exhaust the memory limit. */
  private readonly hashing = new Semaphore(4, 60);

  constructor(private readonly db: Database) {}

  async register(input: { email: string; name: string; password: string; role: Role }): Promise<Actor> {
    const passwordHash = await this.hashing.run(() => hash(input.password, ARGON));
    const rows = await this.db.query<Actor>(
      `INSERT INTO identity.users (email, name, password_hash, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (lower(email)) DO NOTHING RETURNING id, name, email, role`,
      [input.email, input.name, passwordHash, input.role],
    );
    if (!rows[0]) throw conflict('email_taken', 'An account with this email already exists');
    await audit(this.db, rows[0].id, 'user.registered', rows[0].id, { role: input.role });
    return rows[0];
  }

  async login(email: string, password: string): Promise<Actor> {
    const [u] = await this.db.query<Actor & { password_hash: string }>(
      'SELECT id, name, email, role, password_hash FROM identity.users WHERE lower(email) = lower($1)',
      [email],
    );
    const reference = u?.password_hash ?? (await this.decoy);
    const ok = await this.hashing.run(() => verify(reference, password));
    if (!u || !ok) {
      await audit(this.db, u?.id ?? null, 'login.failed', u?.id ?? null);
      throw new AppError(401, 'invalid_credentials', 'Email or password is incorrect');
    }
    return { id: u.id, name: u.name, email: u.email, role: u.role };
  }

  /** Returns an opaque token. Only its hash is stored, so a database leak exposes no live session. */
  async createSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.db.query('INSERT INTO identity.sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))', [
      digest(token),
      userId,
      SESSION_DAYS,
    ]);
    return token;
  }

  async resolveSession(token: string): Promise<Actor | null> {
    if (token.length !== 43) return null;
    const [u] = await this.db.query<Actor>(
      'SELECT u.id, u.name, u.email, u.role FROM identity.sessions s JOIN identity.users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()',
      [digest(token)],
    );
    return u ?? null;
  }

  async endSession(token: string): Promise<void> {
    await this.db.query('DELETE FROM identity.sessions WHERE token_hash = $1', [digest(token)]);
  }

  async pruneSessions(): Promise<void> {
    await this.db.query('DELETE FROM identity.sessions WHERE expires_at < now()');
  }
}
