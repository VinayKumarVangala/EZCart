// Runs component benchmarks one at a time: running them together would distort every timing.
import { spawnSync } from 'node:child_process';
const names = ['ad-pack', 'dup-check', 'nearest-place-finder', 'cache-policy-analyzer', 'api-rate-manager'];
for (const n of process.argv[2] ? [process.argv[2]] : names) {
  const r = spawnSync(
    process.execPath,
    ['--expose-gc', ...(n === 'api-rate-manager' ? ['--env-file-if-exists=.env'] : []), `packages/${n}/benchmarks/run.mjs`],
    { stdio: 'inherit' },
  );
  if (r.status !== 0) process.exit(r.status ?? 1);
}
