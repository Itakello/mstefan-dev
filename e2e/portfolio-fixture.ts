import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
const execute = promisify(execFile);

export async function seedPortfolio(mode: string) {
  await execute(process.execPath, ['--import', 'tsx', 'tests/cms/seed-visual-portfolio.mts', mode], {
    env: process.env, timeout: 60_000,
  });
}
