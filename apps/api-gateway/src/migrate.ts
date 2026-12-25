import { fileURLToPath } from 'node:url';
import { Database, migrate } from '@ezcart/shared';

const db = new Database(process.env['DATABASE_URL']!, 1, 'ezcart-migrate');
const applied = await migrate(db, fileURLToPath(new URL('../../../infrastructure/database/migrations', import.meta.url)));
const [users] = await db.query<{ present: boolean }>('SELECT EXISTS (SELECT 1 FROM identity.users) AS present');
await db.close();
console.log(applied.length > 0 ? `applied: ${applied.join(', ')}` : 'database is up to date');

// Checked here, in the process that is already running, so later starts do not pay for loading the seed.
if (process.env['SEED_DEMO_DATA'] === 'true' && !users?.present) await import('./seed.js');
