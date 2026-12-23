import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function groupActivityEvidence(root = '.artifacts/playwright') {
  const raw = path.join(root, 'activity-states-raw');
  const target = path.join(root, 'test-results', 'activity-groups');
  const modes = [1280, 390];
  const themes = ['light', 'dark'];
  const groups = [
    ...modes.map(width => ({ name: `activity-home-focus-${width}-light-dark.png`, raw: themes.map(theme => `activity-home-focus-${theme}-${width}.png`) })),
    ...modes.map(width => ({ name: `activity-home-italian-focus-${width}-light-dark.png`, raw: themes.map(theme => `activity-home-italian-focus-${theme}-${width}.png`) })),
    ...['en', 'it'].flatMap(locale => modes.map(width => ({ name: `activity-home-unavailable-${locale}-${width}-light-dark.png`, raw: themes.map(theme => `activity-home-unavailable-${locale}-${theme}-${width}.png`) }))),
    ...['en', 'it'].flatMap(locale => modes.map(width => ({ name: `activity-expanded-${locale}-${width}-light-dark.png`, raw: themes.map(theme => `activity-expanded-${locale}-${theme}-${width}.png`) }))),
    { name: 'activity-forced-chart-focus.png', raw: ['activity-forced-chart-focus.png'] },
    { name: 'activity-forced-monthly-and-year-focus.png', raw: ['activity-forced-control-focus.png', 'activity-forced-year-focus.png'] },
    ...['en', 'it'].flatMap(locale => modes.map(width => ({ name: `activity-unavailable-${locale}-${width}-light-dark.png`, raw: themes.map(theme => `activity-unavailable-${locale}-${theme}-${width}.png`) }))),
  ];
  const expected = groups.flatMap(group => group.raw).sort();
  assert.equal(expected.length, 35);
  assert.deepEqual((await readdir(raw)).filter(name => name.endsWith('.png')).sort(), expected);
  await mkdir(target, { recursive: true });
  const manifest = [];
  for (const group of groups) {
    const panels = [];
    for (const name of group.raw) {
      const file = path.join(raw, name);
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', file], { encoding: 'utf8' })).streams[0];
      const mode = name.match(/-(en|it)-(light|dark)-(1280|390)\.png$/);
      const selected = mode?.[1] === 'en' && mode?.[2] === 'light' || mode?.[1] === 'it' && mode?.[2] === 'dark';
      const token = name === 'activity-expanded-en-dark-1280.png';
      const state = name.includes('-expanded-')
        ? { disclosure: 'keyboard expanded', series: selected ? 'cumulative' : 'monthly', service: selected ? 'Notion OS' : 'Website', focus: selected ? 'recovery chart' : token ? 'token chart' : 'disclosure summary', tooltip: selected ? '2 min' : token ? '4M' : null }
        : name.includes('-unavailable-') ? { snapshot: 'missing', route: name.includes('-home-') ? 'Home without Activity summary' : 'Activity' }
          : name.includes('-home-') ? { focus: 'Home summary chart', tooltip: '38' }
            : { forcedColors: true, focus: name.includes('-year-') ? 'Year selector' : name.includes('-control-') ? 'unselected Monthly; selected Cumulative' : 'token chart', tooltip: name.includes('-chart-') ? '4M' : null };
      panels.push({ name, locale: mode?.[1] ?? (name.includes('-italian-') ? 'it' : 'en'), theme: mode?.[2] ?? (name.includes('-dark-') ? 'dark' : 'light'),
        viewportWidth: Number(mode?.[3] ?? name.match(/-(1280|390)\.png$/)?.[1] ?? 1280),
        state,
        width: probe.width, height: probe.height, sha256: createHash('sha256').update(await readFile(file)).digest('hex') });
    }
    const height = Math.max(...panels.map(panel => panel.height));
    const output = path.join(target, group.name);
    const filters = panels.map((_, index) => `[${index}:v]format=rgba,pad=iw:${height}:0:0:color=black@0[p${index}]`);
    filters.push(panels.length === 1 ? '[p0]null[out]' : `${panels.map((_, index) => `[p${index}]`).join('')}hstack=inputs=${panels.length}[out]`);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...panels.flatMap(panel => ['-i', path.join(raw, panel.name)]), '-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', '-threads', '1', output]);
    let x = 0;
    for (const panel of panels) {
      const decode = (file, filter) => execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, ...(filter ? ['-vf', filter] : []), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-threads', '1', '-'], { maxBuffer: 64 * 1024 * 1024 });
      assert(decode(output, `crop=${panel.width}:${panel.height}:${x}:0`).equals(decode(path.join(raw, panel.name))), `Unchanged native pixels: ${panel.name}`);
      x += panel.width;
    }
    manifest.push({ name: group.name, width: x, height, panels });
  }
  assert.equal(manifest.length, 18);
  const evidenceBytes = (await Promise.all([...expected.map(name => path.join(raw, name)), ...groups.map(group => path.join(target, group.name))].map(file => readFile(file)))).reduce((total, data) => total + data.length, 0);
  assert(evidenceBytes <= 60 * 1024 * 1024, 'Activity raw and grouped evidence exceeds 60MiB');
  await writeFile(path.join(raw, 'manifest.json'), JSON.stringify({ evidenceBytes, composition: 'native RGBA panels, top-aligned, transparent padding only; ordered left to right', groups: manifest }, null, 2));
}
