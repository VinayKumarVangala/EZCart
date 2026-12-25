// Creates .env from .env.example with random local secrets. Never overwrites an existing file.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env already exists; leaving it unchanged.');
  process.exit(0);
}
const secret = () => randomBytes(18).toString('hex');
const pg = secret();
const mq = secret();
const out = readFileSync('.env.example', 'utf8')
  .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${pg}`)
  .replace(/^RABBITMQ_PASSWORD=.*$/m, `RABBITMQ_PASSWORD=${mq}`)
  .replace(/^DEMO_PASSWORD=.*$/m, `DEMO_PASSWORD=${secret()}`)
  .replace(/^PSEUDONYM_SECRET=.*$/m, `PSEUDONYM_SECRET=${secret()}`)
  .replace('postgres://ezcart:PASSWORD@', `postgres://ezcart:${pg}@`)
  .replace('amqp://ezcart:PASSWORD@', `amqp://ezcart:${mq}@`);
writeFileSync('.env', out);
console.log('Created .env with random local secrets.');
