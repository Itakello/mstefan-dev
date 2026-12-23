#!/usr/bin/env python3
"""Collect sanitized daily portfolio aggregates into a durable local journal."""
import argparse
import copy
import datetime as dt
import fcntl
import json
import math
import os
import re
from pathlib import Path
import tempfile
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler
from urllib.parse import urlencode

UTC = dt.timezone.utc
PROJECTS = {'website': 'proj_w1kqcgR7eY2EZhht', 'notion': 'proj_zHmuh4Rx2fksynC_'}
SERVICES = {'website': 'mstefan-dev', 'notion': 'notion-os'}
FIELDS = {'observedDays': 'observed_days', 'deployments': 'deployments', 'changes': 'changes',
          'frequencyPerDay': 'frequency_per_day', 'leadTimeSeconds': 'change_lead_time_seconds',
          'classified': 'classified_deployments', 'changeFailureRate': 'change_fail_ratio',
          'recoveryTimeSeconds': 'recovery_time_seconds',
          'classifiedChangeFailureRate': 'classified_change_fail_ratio', 'recoveries': 'recoveries'}
OPTIONAL_FIELDS = {'classifiedChangeFailureRate', 'recoveries'}
AVAILABLE = {'frequencyPerDay', 'leadTimeSeconds', 'changeFailureRate', 'classifiedChangeFailureRate', 'recoveryTimeSeconds'}

class SourceError(Exception):
    pass

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise SourceError('source redirect refused')


def number(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        raise SourceError('invalid numeric source') from None
    if not math.isfinite(result) or result < 0:
        raise SourceError('invalid numeric source')
    return int(result) if result.is_integer() else result


def request_json(url, headers=None, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = Request(url, data=data, headers={'Content-Type': 'application/json', **(headers or {})})
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=20) as response:
            raw = response.read(16 * 1024 * 1024 + 1)
        if len(raw) > 16 * 1024 * 1024:
            raise SourceError('source response too large')
        return json.loads(raw)
    except Exception:
        raise SourceError('source request failed') from None


class Sources:
    def __init__(self):
        self.github_token = os.environ['ACTIVITY_GITHUB_TOKEN']
        self.openship_token = os.environ['ACTIVITY_OPENSHIP_TOKEN']
        self.github_verified = False
        self.prometheus = os.environ.get('ACTIVITY_PROMETHEUS_URL', 'http://100.75.16.125:9090').rstrip('/')
        self.openship = os.environ.get('ACTIVITY_OPENSHIP_URL', 'http://127.0.0.1:4000').rstrip('/')

    def github(self, day):
        headers = {'Authorization': 'Bearer ' + self.github_token}
        if not self.github_verified:
            identity = request_json('https://api.github.com/graphql', headers, {'query': '{viewer{login}}'})
            if identity.get('errors') or identity.get('data', {}).get('viewer', {}).get('login') != 'Itakello':
                raise SourceError('GitHub account identity mismatch')
            self.github_verified = True
        def search(query, cursor=None):
            selection = 'issueCount pageInfo{hasNextPage endCursor} nodes{... on PullRequest{id additions deletions repository{isPrivate}}}'
            result = request_json('https://api.github.com/graphql', headers, {'query': 'query($q:String!,$c:String){search(query:$q,type:ISSUE,first:100,after:$c){' + selection + '}}', 'variables': {'q': query, 'c': cursor}})
            if result.get('errors') or not result.get('data', {}).get('search'):
                raise SourceError('GitHub search unavailable')
            return result['data']['search']
        opened = search('is:pr author:Itakello created:' + day)['issueCount']
        query = 'is:pr author:Itakello is:merged merged:' + day
        cursor = None
        seen = set()
        totals = dict(merged=0, publicMerged=0, additions=0, deletions=0)
        expected = None
        for _ in range(10):
            result = search(query, cursor)
            count = result['issueCount']
            if count > 1000 or (expected is not None and count != expected):
                raise SourceError('GitHub search changed or exceeded bounds')
            expected = count
            for row in result['nodes']:
                if not row or row.get('id') in seen:
                    raise SourceError('GitHub page identity mismatch')
                seen.add(row['id'])
                totals['merged'] += 1
                private = row['repository']['isPrivate']
                if type(private) is not bool:
                    raise SourceError('GitHub visibility unavailable')
                totals['publicMerged'] += not private
                for key in ('additions', 'deletions'):
                    totals[key] += number(row[key])
            page = result['pageInfo']
            if not page['hasNextPage']:
                if len(seen) != expected:
                    raise SourceError('GitHub search incomplete')
                return {'opened': number(opened), **totals}
            if not page['endCursor'] or page['endCursor'] == cursor:
                raise SourceError('GitHub pagination stalled')
            cursor = page['endCursor']
        raise SourceError('GitHub pagination exceeded bounds')

    def provider(self, day, project):
        headers = {'Authorization': 'Bearer ' + self.openship_token,
                   'X-Organization-Id': 'org_bf9659df-3efc-4659-8893-13baf6533b28', 'X-Openship-Scope': 'fixed'}
        totals = dict(ready=0, failed=0, canceled=0)
        seen = set()
        expected = None
        for page in range(1, 101):
            result = request_json(self.openship + '/api/deployments?' + urlencode(dict(projectId=project, environment='production', page=page, perPage=100)), headers)
            if not isinstance(result.get('data'), list) or result.get('page') != page:
                raise SourceError('OpenShip page unavailable')
            if expected is not None and result['total'] != expected:
                raise SourceError('OpenShip history changed')
            expected = result['total']
            for row in result['data']:
                if row.get('projectId') != project or row.get('environment') != 'production' or row.get('id') in seen:
                    raise SourceError('OpenShip deployment identity mismatch')
                seen.add(row['id'])
                if row['createdAt'][:10] != day:
                    continue
                status = row['status']
                key = {'ready': 'ready', 'failed': 'failed', 'partial_failure': 'failed', 'cancelled': 'canceled', 'canceled': 'canceled'}.get(status)
                if key is None:
                    raise SourceError('OpenShip day has unfinished deployments')
                totals[key] += 1
            if len(seen) == expected:
                return totals
            if not result['data'] or len(seen) > expected:
                raise SourceError('OpenShip history incomplete')
        raise SourceError('OpenShip pagination exceeded bounds')

    def prom(self, query, when):
        result = request_json(self.prometheus + '/api/v1/query?' + urlencode(dict(query=query, time=when)))
        if result.get('status') != 'success' or result.get('data', {}).get('resultType') != 'vector':
            raise SourceError('Prometheus query unavailable')
        return result['data']['result']

    def scalar(self, query, when):
        rows = self.prom(query, when)
        if not rows:
            return None
        if len(rows) != 1:
            raise SourceError('ambiguous Prometheus aggregate')
        return number(rows[0]['value'][1])

    def collect(self, day):
        end = (dt.date.fromisoformat(day) + dt.timedelta(days=1)).isoformat() + 'T00:00:00Z'
        agents = {}
        queries = {
            'codexTokens': 'sum(sum_over_time(codex_turn_token_usage_sum{token_type="total",session_source=~"vscode|exec|cli|subagent_thread_spawn_.*|subagent_review"}[1d]))',
            'claudeTokens': 'sum(sum_over_time(claude_code_token_usage_tokens[1d]))',
            'mainThreads': 'sum(sum_over_time(codex_thread_started{session_source=~"vscode|exec|cli"}[1d]))',
            'agentThreads': 'sum(sum_over_time(codex_thread_started{session_source=~"subagent_thread_spawn_.*|subagent_review"}[1d]))',
            'claudeSessions': 'sum(sum_over_time(claude_code_session_count[1d]))'}
        for key, query in queries.items():
            agents[key] = self.scalar(query, end)
        models = self.prom('sum by(model)(sum_over_time(codex_thread_started{session_source=~"vscode|exec|cli"}[1d]))', end)
        agents['model'] = None
        if models:
            dominant = max(models, key=lambda row: number(row['value'][1]))
            model = dominant['metric'].get('model')
            if isinstance(model, str) and re.fullmatch(r'[a-zA-Z0-9._-]{1,64}', model):
                agents['model'] = model
        services = {}
        for name, service in SERVICES.items():
            snapshots = {}
            for period in (30, 90):
                query = '{__name__=~"ops_delivery_.*",service="' + service + '",period="' + str(period) + '"} and on(job,instance) (up{job=~"website-delivery|notion-delivery"} == 1)'
                metrics = {}
                for row in self.prom(query, end):
                    key = row['metric']['__name__'].removeprefix('ops_delivery_')
                    if key in metrics:
                        raise SourceError('duplicate delivery series')
                    metrics[key] = number(row['value'][1])
                snapshots[str(period)] = {'date': day, **{key: metrics.get(metric) if key not in AVAILABLE or metrics.get(metric + '_available') == 1 else None for key, metric in FIELDS.items()}}
            services[name] = {'provider': self.provider(day, PROJECTS[name]), 'daily': snapshots['30'], 'current90': snapshots['90']}
        return {'date': day, 'engineering': self.github(day), 'agents': agents, 'services': services}


def read_json(path):
    return json.loads(path.read_text())


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix='.' + path.name, dir=path.parent)
    try:
        os.fchmod(fd, 0o640)
        with os.fdopen(fd, 'w') as stream:
            json.dump(value, stream, separators=(',', ':'), allow_nan=False)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def validate_day(entry):
    if set(entry) != {'date', 'engineering', 'agents', 'services'}:
        raise SourceError('invalid daily record fields')
    dt.date.fromisoformat(entry['date'])
    expected_engineering = {'opened', 'merged', 'publicMerged', 'additions', 'deletions'}
    expected_agents = {'codexTokens', 'claudeTokens', 'mainThreads', 'agentThreads', 'claudeSessions', 'model'}
    for key, fields in [('engineering', expected_engineering), ('agents', expected_agents)]:
        if set(entry[key]) != fields:
            raise SourceError('invalid daily aggregate fields')
        for field, value in entry[key].items():
            if field == 'model':
                if value is not None and (not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9._-]{1,64}', value)):
                    raise SourceError('invalid model name')
            elif value is None and key == 'agents':
                continue
            elif type(value) is not int or value < 0 or value > 9007199254740991:
                raise SourceError('invalid daily aggregate value')
    if set(entry['services']) != set(SERVICES):
        raise SourceError('invalid delivery services')
    for service in entry['services'].values():
        if set(service) != {'provider', 'daily', 'current90'} or set(service['provider']) != {'ready', 'failed', 'canceled'}:
            raise SourceError('invalid delivery aggregate fields')
        for value in service['provider'].values():
            if type(value) is not int or value < 0:
                raise SourceError('invalid deployment count')
        for key in ('daily', 'current90'):
            validate_point(service[key])
            if service[key]['date'] != entry['date']:
                raise SourceError('invalid delivery observation date')


def count(value):
    if type(value) is not int or not 0 <= value <= 9007199254740991:
        raise SourceError('invalid aggregate count')


def date_string(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        raise SourceError('invalid aggregate date')
    dt.date.fromisoformat(value)


def instant(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z', value):
        raise SourceError('invalid aggregate timestamp')
    dt.datetime.fromisoformat(value.replace('Z', '+00:00'))


def validate_point(point):
    required = {'date', *(FIELDS.keys() - OPTIONAL_FIELDS)}
    if not isinstance(point, dict) or not required <= set(point) <= {'date', *FIELDS}:
        raise SourceError('invalid delivery observation fields')
    date_string(point['date'])
    for key in FIELDS:
        value = point.get(key)
        if value is None:
            continue
        if key in {'deployments', 'changes', 'classified', 'recoveries'}:
            count(value)
        elif type(value) not in (int, float) or number(value) != value:
            raise SourceError('invalid delivery metric')
    deployments, classified = point['deployments'], point['classified']
    if deployments is not None and classified is not None and classified > deployments:
        raise SourceError('invalid classified count')
    ratio = point['changeFailureRate']
    if ratio is not None and (ratio > 1 or not deployments or classified != deployments):
        raise SourceError('incomplete failure classification')
    partial_ratio = point.get('classifiedChangeFailureRate')
    if partial_ratio is not None and (partial_ratio > 1 or not classified or (ratio is not None and partial_ratio != ratio)):
        raise SourceError('invalid classified failure ratio')
    recoveries = point.get('recoveries')
    if recoveries is not None and classified is not None and recoveries > classified:
        raise SourceError('invalid recovery evidence count')


def ordered(rows, key):
    if not isinstance(rows, list):
        raise SourceError('invalid aggregate series')
    previous = None
    for row in rows:
        value = row[key]
        if previous is not None and value <= previous:
            raise SourceError('unordered aggregate series')
        previous = value


def validate_snapshot(data):
    fields = {'version', 'generatedAt', 'historicalThrough', 'through', 'engineering', 'agents', 'unallocatedCodexTokens', 'recentCodex', 'services'}
    if not isinstance(data, dict) or set(data) != fields or type(data['version']) is not int or data['version'] != 1:
        raise SourceError('invalid snapshot fields')
    instant(data['generatedAt'])
    for key in ('historicalThrough', 'through'):
        date_string(data[key])
    if data['historicalThrough'] > data['through']:
        raise SourceError('invalid snapshot coverage')
    count(data['unallocatedCodexTokens'])
    series = [('engineering', {'opened', 'merged', 'publicMerged', 'additions', 'deletions'}),
              ('agents', {'codexTokens', 'claudeTokens', 'mainThreads', 'agentThreads', 'claudeSessions', 'model'})]
    for key, numeric in series:
        ordered(data[key], 'month')
        for row in data[key]:
            if set(row) != {'month', *numeric} or not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', row['month']) or row['month'] > data['through'][:7]:
                raise SourceError('invalid monthly aggregate')
            for field in numeric:
                value = row[field]
                if field == 'model':
                    if value is not None and (not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9._-]{1,64}', value)):
                        raise SourceError('invalid model name')
                elif value is not None or key == 'engineering':
                    count(value)
            if key == 'engineering' and row['publicMerged'] > row['merged']:
                raise SourceError('invalid public PR count')
    if set(data['services']) != set(SERVICES):
        raise SourceError('invalid snapshot services')
    for service in data['services'].values():
        if set(service) != {'providerMonths', 'daily', 'current90'}:
            raise SourceError('invalid service fields')
        ordered(service['providerMonths'], 'month')
        for row in service['providerMonths']:
            if set(row) != {'month', 'ready', 'failed', 'canceled'} or not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', row['month']) or row['month'] > data['through'][:7]:
                raise SourceError('invalid provider month')
            for key in ('ready', 'failed', 'canceled'):
                count(row[key])
        ordered(service['daily'], 'date')
        for point in service['daily'] + ([service['current90']] if service['current90'] is not None else []):
            validate_point(point)
            if point['date'] > data['through']:
                raise SourceError('delivery exceeds coverage')
    recent = data['recentCodex']
    if recent is not None:
        if set(recent) not in ({'tokens', 'observedAt'}, {'tokens', 'observedAt', 'daily'}):
            raise SourceError('invalid recent fields')
        instant(recent['observedAt'])
        if recent['tokens'] is not None:
            count(recent['tokens'])
        ordered(recent.get('daily', []), 'date')
        for row in recent.get('daily', []):
            if set(row) != {'date', 'tokens'}:
                raise SourceError('invalid recent day fields')
            date_string(row['date'])
            if row['date'] > data['through']:
                raise SourceError('recent day exceeds coverage')
            if row['tokens'] is not None:
                count(row['tokens'])


def materialize(seed, days, now):
    validate_snapshot(seed)
    data = copy.deepcopy(seed)
    cutoff = dt.date.fromisoformat(data['historicalThrough'])
    expected = cutoff + dt.timedelta(days=1)
    data['generatedAt'] = now
    if dt.date.fromisoformat(data['through']) != cutoff:
        raise SourceError('seed cutoff and through differ')
    for entry in sorted(days, key=lambda row: row['date']):
        validate_day(entry)
        date = dt.date.fromisoformat(entry['date'])
        if date != expected:
            raise SourceError('daily journal has a gap or duplicate')
        expected += dt.timedelta(days=1)
        month = entry['date'][:7]
        for collection in ('engineering', 'agents'):
            source = entry[collection]
            matching = next((row for row in data[collection] if row['month'] == month), None)
            if matching is None:
                matching = {'month': month, **{key: None if collection == 'agents' else 0 for key in source}}
                data[collection].append(matching)
            for key, value in source.items():
                if key == 'model':
                    if month > data['historicalThrough'][:7] and value:
                        matching[key] = value
                elif value is not None:
                    matching[key] = (matching.get(key) or 0) + value
        for name, service in entry['services'].items():
            target = data['services'][name]
            matching = next((row for row in target['providerMonths'] if row['month'] == month), None)
            if matching is None:
                matching = {'month': month, 'ready': 0, 'failed': 0, 'canceled': 0}
                target['providerMonths'].append(matching)
            for key, value in service['provider'].items():
                matching[key] += value
            target['daily'].append(service['daily'])
            target['current90'] = service['current90']
        data['through'] = entry['date']
        recent_days = []
        if data.get('recentCodex'):
            recent_days = data['recentCodex'].get('daily', [])
        recent_days = (recent_days + [{'date': entry['date'], 'tokens': entry['agents']['codexTokens']}])[-7:]
        data['recentCodex'] = {'tokens': entry['agents']['codexTokens'],
                               'observedAt': (date + dt.timedelta(days=1)).isoformat() + 'T00:00:00Z',
                               'daily': recent_days}
    validate_snapshot(data)
    return data


def preserve_observed(previous, current):
    """Keep absent agent samples and wholly missing delivery scrapes."""
    result = copy.deepcopy(current)
    for key, value in result['agents'].items():
        if value is None:
            result['agents'][key] = previous['agents'][key]
    for name in SERVICES:
        for period in ('daily', 'current90'):
            point = current['services'][name][period]
            if all(point.get(key) is None for key in FIELDS):
                result['services'][name][period] = copy.deepcopy(previous['services'][name][period])
    return result


def refresh(directory, sources, through, now, output=None):
    seed = read_json(directory / 'seed.json')
    cutoff = dt.date.fromisoformat(seed['historicalThrough'])
    days_dir = directory / 'days'
    days_dir.mkdir(exist_ok=True)
    entries = [read_json(path) for path in sorted(days_dir.glob('*.json'))]
    materialize(seed, entries, now)  # Reject corrupt or discontinuous history before collecting.
    start = dt.date.fromisoformat(entries[-1]['date']) + dt.timedelta(days=1) if entries else cutoff + dt.timedelta(days=1)
    if (through - start).days >= 31:
        raise SourceError('catch-up exceeds 31 days; refresh bounded historical windows first')
    reconcile_start = max(cutoff + dt.timedelta(days=1), through - dt.timedelta(days=2))
    corrections = []
    for index, existing in enumerate(entries):
        date = dt.date.fromisoformat(existing['date'])
        if reconcile_start <= date <= through:
            corrected = sources.collect(existing['date'])
            validate_day(corrected)
            if corrected['date'] != existing['date']:
                raise SourceError('collector date mismatch')
            corrections.append((index, preserve_observed(existing, corrected)))
    # Complete and validate rereads before changing any recorded day.
    prospective = list(entries)
    for index, corrected in corrections:
        prospective[index] = corrected
    materialize(seed, prospective, now)
    for index, corrected in corrections:
        if entries[index] != corrected:
            atomic_json(days_dir / (corrected['date'] + '.json'), corrected)
            entries[index] = corrected
    for offset in range(max(0, (through - start).days + 1)):
        day = (start + dt.timedelta(days=offset)).isoformat()
        row = sources.collect(day)
        if row.get('date') != day:
            raise SourceError('collector date mismatch')
        materialize(seed, entries + [row], now)
        atomic_json(days_dir / (day + '.json'), row)
        entries.append(row)
    result = materialize(seed, entries, now)
    atomic_json(output or directory / 'activity.json', result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['materialize', 'refresh'])
    parser.add_argument('--directory', type=Path, required=True)
    parser.add_argument('--through', type=dt.date.fromisoformat)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    now = dt.datetime.now(UTC)
    through = args.through or (now.date() - dt.timedelta(days=1))
    if through >= now.date():
        parser.error('only completed UTC days can be collected')
    args.directory.mkdir(parents=True, exist_ok=True)
    with (args.directory / '.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if args.command == 'materialize':
                seed = read_json(args.directory / 'seed.json')
                rows = [read_json(p) for p in sorted((args.directory / 'days').glob('*.json'))]
                result = materialize(seed, rows, now.isoformat().replace('+00:00', 'Z'))
                atomic_json(args.output or args.directory / 'activity.json', result)
            else:
                result = refresh(args.directory, Sources(), through, now.isoformat().replace('+00:00', 'Z'), args.output)
            print('Activity snapshot through ' + result['through'])
        except Exception:
            print('Activity refresh failed; retained last published snapshot', file=__import__('sys').stderr)
            return 1
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
