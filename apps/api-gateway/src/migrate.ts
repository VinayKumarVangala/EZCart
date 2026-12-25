import { fileURLToPath } from 'node:url';
import { Database, migrate } from '@ezcart/shared';

const db = new Database(process.env['DATABASE_URL']!, 1, 'ezcart-migrate');
const applied = await migrate(db, fileURLToPath(new URL('../../../infrastructure/database/migrations', import.meta.url)));
await db.close();
console.log(applied.length > 0 ? `applied: ${applied.join(', ')}` : 'database is up to date');
