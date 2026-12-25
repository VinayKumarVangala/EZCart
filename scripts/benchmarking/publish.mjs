// Copies saved benchmark results into component READMEs, between the markers
// <!-- results:NAME --> and <!-- /results -->. Run after "npm run bench".
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const cell = (v) =>
  v === null || v === undefined
    ? 'not measured'
    : v === true
      ? 'yes'
      : v === false
        ? 'no'
        : typeof v === 'number'
          ? v.toLocaleString('en-US', { maximumFractionDigits: 3 })
          : String(v);
const files = ['ad-pack', 'dup-check', 'nearest-place-finder', 'cache-policy-analyzer', 'api-rate-manager'].map((n) => `packages/${n}/README.md`);
for (const f of [...files, 'docs/BENCHMARKING.md']) {
  if (!existsSync(f)) continue;
  const text = readFileSync(f, 'utf8');
  const out = text.replace(/<!-- results:([a-z-]+) -->[\s\S]*?<!-- \/results -->/g, (block, name) => {
    const src = `benchmarks/results/${name}.json`;
    if (!existsSync(src)) return block;
    const { environment: e, sections } = JSON.parse(readFileSync(src, 'utf8'));
    const tables = sections.map((s) => {
      const cols = Object.keys(s.rows[0]);
      return [
        `**${s.title[0].toUpperCase()}${s.title.slice(1)}**`,
        '',
        `| ${cols.join(' | ')} |`,
        `|${cols.map(() => '---').join('|')}|`,
        ...s.rows.map((r) => `| ${cols.map((c) => cell(r[c])).join(' | ')} |`),
      ].join('\n');
    });
    return `<!-- results:${name} -->\n${tables.join('\n\n')}\n\nMeasured ${e.date.slice(0, 10)} on ${e.cpu}, ${e.logicalCpus} logical CPUs, ${e.memoryGb} GB, ${e.os}, Node.js ${e.node}, with the project's containers running.\n<!-- /results -->`;
  });
  if (out !== text) writeFileSync(f, out);
}
