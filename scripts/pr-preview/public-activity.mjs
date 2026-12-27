import { readFileSync } from 'node:fs';
import { activityView, parseActivityData } from '../../lib/activityData.ts';

const view = activityView(parseActivityData(JSON.parse(readFileSync(0, 'utf8'))));
for (const agent of view.agents) Object.assign(agent, { claudeTokens: null, claudeSessions: null, model: null });
for (const service of Object.values(view.services)) {
  for (const point of [...service.daily, service.current90]) {
    if (point) Object.assign(point, { changes: null, leadTimeSeconds: null });
  }
}
process.stdout.write(JSON.stringify(parseActivityData(view)));
