const path = require('node:path');
const { spawn } = require('node:child_process');

require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const requiredSettings = [
  'OCD_DB_USER',
  'OCD_DB_HOST',
  'OCD_DB_NAME',
  'OCD_DB_PASSWORD',
  'OCD_DB_PORT',
];
const missingSettings = requiredSettings.filter((key) => !process.env[key]);

if (missingSettings.length > 0) {
  console.error(`Missing PostgreSQL settings: ${missingSettings.join(', ')}`);
  process.exit(1);
}

const dsn = new URL('postgresql://localhost');
dsn.username = process.env.OCD_DB_USER;
dsn.password = process.env.OCD_DB_PASSWORD;
dsn.hostname = process.env.OCD_DB_HOST;
dsn.port = process.env.OCD_DB_PORT;
dsn.pathname = `/${process.env.OCD_DB_NAME}`;
dsn.searchParams.set('sslmode', 'require');
process.env.DSN = dsn.toString();

const server = spawn(
  'npx',
  ['--yes', '@bytebase/dbhub@2.4.0', '--config', path.join(__dirname, 'dbhub.toml')],
  { env: process.env, stdio: 'inherit' },
);

server.on('error', (error) => {
  console.error(`Unable to start DBHub: ${error.message}`);
  process.exitCode = 1;
});

server.on('exit', (code) => {
  process.exitCode = code ?? 1;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal));
}
