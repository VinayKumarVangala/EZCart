// Usage: backup.mjs            write a compressed dump to backups/, keep the newest 14
//        backup.mjs --verify   restore the newest dump into a scratch database and compare row counts
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';

const exec = (args, opts = {}) => execFileSync('docker', ['compose', 'exec', '-T', 'postgres', ...args], { encoding: 'utf8', ...opts });
const psql = (db, sql) => exec(['psql', '-U', 'ezcart', '-d', db, '-v', 'ON_ERROR_STOP=1', '-Atc', sql]).trim();
mkdirSync('backups', { recursive: true });
const dumps = () =>
  readdirSync('backups')
    .filter((f) => /^ezcart-[\dTZ-]+\.dump$/.test(f))
    .sort();

if (process.argv[2] === '--verify') {
  const file = dumps().at(-1);
  if (!file) throw new Error('no backup to verify; run npm run backup');
  const scratch = 'ezcart_restore_check';
  psql('postgres', `DROP DATABASE IF EXISTS ${scratch}`);
  psql('postgres', `CREATE DATABASE ${scratch}`);
  try {
    const fd = openSync(`backups/${file}`, 'r');
    const r = spawnSync('docker', ['compose', 'exec', '-T', 'postgres', 'pg_restore', '-U', 'ezcart', '-d', scratch, '--exit-on-error'], {
      stdio: [fd, 'inherit', 'inherit'],
    });
    closeSync(fd);
    if (r.status !== 0) throw new Error('restore failed');
    for (const t of ['identity.users', 'catalogue.products', 'catalogue.offers', 'orders.orders', 'promotion.campaigns']) {
      const [live, restored] = ['ezcart', scratch].map((d) => Number(psql(d, `SELECT count(*) FROM ${t}`)));
      console.log(`${t}: ${restored} restored, ${live} live`);
      if (restored === 0 && live > 0) throw new Error(`${t} is empty in the backup`);
    }
    console.log(`${file} restores cleanly`);
  } finally {
    psql('postgres', `DROP DATABASE IF EXISTS ${scratch}`);
  }
} else {
  const name = `ezcart-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}Z.dump`;
  const fd = openSync(`backups/${name}.partial`, 'w');
  const r = spawnSync('docker', ['compose', 'exec', '-T', 'postgres', 'pg_dump', '-U', 'ezcart', '-d', 'ezcart', '-Fc'], { stdio: ['ignore', fd, 'inherit'] });
  closeSync(fd);
  if (r.status !== 0) throw new Error('backup failed'); // the .partial file is left for inspection
  renameSync(`backups/${name}.partial`, `backups/${name}`);
  for (const old of dumps().slice(0, -14)) rmSync(`backups/${old}`);
  console.log(`backups/${name} (${Math.round(statSync(`backups/${name}`).size / 1024)} KB)`);
}
