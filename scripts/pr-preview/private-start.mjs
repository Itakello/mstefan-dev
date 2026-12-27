import { spawn } from 'node:child_process';
import { chmod, cp, readFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { once } from 'node:events';

const socket = '/run/preview/http.sock';
let child;
let relay;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    relay?.close();
    child?.kill(signal);
  });
}

try {
  child = spawn('pnpm', ['migrate'], { stdio: 'inherit' });
  const [status] = await once(child, 'exit');
  if (status !== 0) throw new Error('Preview database migration failed');

  const tables = JSON.parse(await readFile('/run/publication/publication.json', 'utf8'));
  for (const folder of ['.payload-media', '.payload-documents']) {
    await cp(`/run/publication/${folder}`, `/data/${folder}`, { recursive: true });
  }
  if (existsSync('/run/publication/activity.json')) {
    await cp('/run/publication/activity.json', '/data/activity/activity.json');
  }
  const db = new DatabaseSync('/data/.payload-local.db');
  try {
    db.exec('BEGIN; PRAGMA defer_foreign_keys = ON');
    for (const [table, rows] of Object.entries(tables)) {
      if (!rows.length) continue;
      const fields = Object.keys(rows[0]);
      const insert = db.prepare(`INSERT INTO ${table} (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`);
      for (const row of rows) insert.run(...fields.map(key => row[key]));
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  const scenario = `/app/scripts/pr-preview/scenarios/${process.argv[2]}.mjs`;
  if (existsSync(scenario)) await import(scenario);

  child = spawn('pnpm', ['exec', 'next', 'start', '--hostname', '127.0.0.1', '--port', '3000'], {
    stdio: 'inherit',
  });
  const exit = once(child, 'exit');
  relay = createServer(client => {
    const upstream = connect(3000, '127.0.0.1');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  relay.listen(socket);
  await once(relay, 'listening');
  await chmod(socket, 0o660);
  const [code] = await exit;
  process.exitCode = code ?? 1;
} catch (error) {
  console.error(error.message);
  child?.kill();
  process.exitCode = 1;
} finally {
  relay?.close();
}
