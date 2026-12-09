import { spawn } from 'node:child_process';
import { chmod } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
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
