import copy
import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import refresh


def point(day):
    return {'date': day, **dict.fromkeys(refresh.FIELDS, None)}


def seed():
    return {'version': 1, 'generatedAt': '2026-12-23T00:00:00Z', 'historicalThrough': '2026-12-22',
            'through': '2026-12-22', 'engineering': [{'month': '2026-12', 'opened': 1, 'merged': 1, 'publicMerged': 1, 'additions': 2, 'deletions': 3}],
            'agents': [{'month': '2026-12', 'codexTokens': 10, 'claudeTokens': None, 'mainThreads': 1, 'agentThreads': 2, 'claudeSessions': None, 'model': 'old'}],
            'unallocatedCodexTokens': 0, 'recentCodex': None,
            'services': {name: {'providerMonths': [], 'daily': [], 'current90': None} for name in refresh.SERVICES}}


def day_row(day):
    return {'date': day, 'engineering': {'opened': 2, 'merged': 1, 'publicMerged': 0, 'additions': 5, 'deletions': 1},
            'agents': {'codexTokens': 100, 'claudeTokens': 20, 'mainThreads': 2, 'agentThreads': 3, 'claudeSessions': 1, 'model': 'new'},
            'services': {name: {'provider': {'ready': 2, 'failed': 1, 'canceled': 1}, 'daily': point(day), 'current90': point(day)} for name in refresh.SERVICES}}


class FakeSources:
    def __init__(self, fail=None):
        self.calls = []
        self.fail = fail

    def collect(self, day):
        self.calls.append(day)
        if day == self.fail:
            raise refresh.SourceError('test failure')
        return day_row(day)


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name)
        refresh.atomic_json(self.path / 'seed.json', seed())

    def tearDown(self):
        self.temp.cleanup()

    def test_replay_does_not_duplicate_and_output_can_be_separate(self):
        source = FakeSources()
        output = self.path / 'public' / 'activity.json'
        args = (self.path, source, dt.date(2026, 12, 24), '2026-12-25T01:00:00Z', output)
        first = refresh.refresh(*args)
        second = refresh.refresh(*args)
        self.assertEqual(first, second)
        self.assertEqual(source.calls, ['2026-12-23', '2026-12-24'] * 2)
        self.assertEqual(first['engineering'][0]['merged'], 3)
        self.assertEqual(first['agents'][0]['codexTokens'], 210)
        self.assertEqual(first['agents'][0]['claudeTokens'], 40)
        self.assertEqual(first['agents'][0]['model'], 'old')
        self.assertEqual(first, json.loads(output.read_text()))
        self.assertEqual((output.stat().st_mode & 0o777), 0o640)
        self.assertEqual(refresh.read_json(self.path / 'seed.json'), seed())

    def test_failure_retains_snapshot_then_resumes_partial_journal(self):
        refresh.atomic_json(self.path / 'activity.json', {'previous': True})
        with self.assertRaises(refresh.SourceError):
            refresh.refresh(self.path, FakeSources('2026-12-24'), dt.date(2026, 12, 24), '2026-12-25T01:00:00Z')
        self.assertEqual(refresh.read_json(self.path / 'activity.json'), {'previous': True})
        self.assertTrue((self.path / 'days' / '2026-12-23.json').exists())
        source = FakeSources()
        result = refresh.refresh(self.path, source, dt.date(2026, 12, 24), '2026-12-25T01:00:00Z')
        self.assertEqual(source.calls, ['2026-12-23', '2026-12-24'])
        self.assertEqual(result['through'], '2026-12-24')

    def test_new_year_preserves_past_and_unknown_days(self):
        baseline = seed()
        baseline['historicalThrough'] = baseline['through'] = '2026-12-31'
        rows = [day_row('2027-01-01'), day_row('2027-01-02')]
        rows[1]['agents']['codexTokens'] = None
        result = refresh.materialize(baseline, rows, '2027-01-03T00:00:00Z')
        self.assertEqual(result['engineering'][0], baseline['engineering'][0])
        self.assertEqual(result['engineering'][1]['merged'], 2)
        self.assertEqual(result['agents'][1]['model'], 'new')
        self.assertEqual(result['agents'][1]['codexTokens'], 100)
        self.assertEqual(len(result['services']['website']['daily']), 2)
        self.assertIsNone(result['recentCodex']['tokens'])
        self.assertEqual(len(result['recentCodex']['daily']), 2)

    def test_late_correction_replaces_day_without_changing_seed(self):
        source = FakeSources()
        refresh.refresh(self.path, source, dt.date(2026, 12, 24), '2026-12-25T01:00:00Z')
        row = day_row('2026-12-23')
        row['agents']['codexTokens'] = 150
        row['engineering']['merged'] = 4
        def corrected(day):
            return row if day == row['date'] else day_row(day)
        with patch.object(source, 'collect', side_effect=corrected):
            result = refresh.refresh(self.path, source, dt.date(2026, 12, 24), '2026-12-25T02:00:00Z')
            journal = (self.path / 'days' / '2026-12-23.json').read_bytes()
            replay = refresh.refresh(self.path, source, dt.date(2026, 12, 24), '2026-12-25T02:00:00Z')
        self.assertEqual(result, replay)
        self.assertEqual(journal, (self.path / 'days' / '2026-12-23.json').read_bytes())
        self.assertEqual(result['agents'][0]['codexTokens'], 260)
        self.assertEqual(result['engineering'][0]['merged'], 6)
        self.assertEqual(refresh.read_json(self.path / 'seed.json'), seed())

    def test_failed_reconciliation_preserves_all_existing_records(self):
        source = FakeSources()
        refresh.refresh(self.path, source, dt.date(2026, 12, 24), '2026-12-25T01:00:00Z')
        before = {p.name: p.read_bytes() for p in (self.path / 'days').glob('*.json')}
        published = (self.path / 'activity.json').read_bytes()
        def corrected(day):
            if day == '2026-12-24':
                raise refresh.SourceError('unavailable')
            row = day_row(day)
            row['agents']['codexTokens'] = 999
            return row
        with patch.object(source, 'collect', side_effect=corrected):
            with self.assertRaises(refresh.SourceError):
                refresh.refresh(self.path, source, dt.date(2026, 12, 24), '2026-12-25T02:00:00Z')
        self.assertEqual(published, (self.path / 'activity.json').read_bytes())
        self.assertEqual(before, {p.name: p.read_bytes() for p in (self.path / 'days').glob('*.json')})

    def test_missing_reread_retains_known_observation(self):
        source = FakeSources()
        refresh.refresh(self.path, source, dt.date(2026, 12, 23), '2026-12-24T01:00:00Z')
        row = day_row('2026-12-23')
        row['agents']['codexTokens'] = None
        with patch.object(source, 'collect', return_value=row):
            result = refresh.refresh(self.path, source, dt.date(2026, 12, 23), '2026-12-24T02:00:00Z')
        self.assertEqual(result['agents'][0]['codexTokens'], 110)
        self.assertEqual(result['recentCodex']['tokens'], 100)

    def test_delivery_correction_replaces_whole_point(self):
        previous = day_row('2026-12-23')
        current = day_row('2026-12-23')
        previous['services']['website']['daily'].update(
            deployments=2, classified=2, leadTimeSeconds=10, changeFailureRate=0.5)
        current['services']['website']['daily'].update(
            deployments=3, classified=2, leadTimeSeconds=None, changeFailureRate=None)
        result = refresh.preserve_observed(previous, current)
        refresh.validate_day(result)
        point = result['services']['website']['daily']
        self.assertEqual(point['deployments'], 3)
        self.assertIsNone(point['leadTimeSeconds'])
        self.assertIsNone(point['changeFailureRate'])

    def test_missing_delivery_scrape_preserves_entire_point(self):
        previous = day_row('2026-12-23')
        current = day_row('2026-12-23')
        previous['services']['website']['daily'].update(
            deployments=2, classified=2, leadTimeSeconds=10, changeFailureRate=0.5)
        result = refresh.preserve_observed(previous, current)
        self.assertEqual(result['services']['website']['daily'],
                         previous['services']['website']['daily'])
        self.assertEqual(current['services']['website']['daily'], point('2026-12-23'))

    def test_partial_classification_and_legacy_points(self):
        legacy = point('2026-12-22')
        for key in refresh.OPTIONAL_FIELDS:
            del legacy[key]
        refresh.validate_point(legacy)
        partial = point('2026-12-23')
        partial.update(deployments=4, classified=2, classifiedChangeFailureRate=0.5, recoveries=1)
        refresh.validate_point(partial)
        self.assertIsNone(partial['changeFailureRate'])
        with self.assertRaises(refresh.SourceError):
            refresh.validate_point(dict(partial, classified=0))
        with self.assertRaises(refresh.SourceError):
            refresh.validate_point(dict(partial, recoveries=3))

    def test_seed_sensitive_fields_and_invalid_classification_rejected(self):
        baseline = seed()
        baseline['envVars'] = {'SECRET': 'private'}
        with self.assertRaises(refresh.SourceError):
            refresh.materialize(baseline, [], '2026-12-23T00:00:00Z')
        row = day_row('2026-12-23')
        row['services']['website']['daily'].update(deployments=2, classified=1, changeFailureRate=0.5)
        with self.assertRaises(refresh.SourceError):
            refresh.materialize(seed(), [row], '2026-12-24T00:00:00Z')
        row = day_row('2026-12-23')
        row['agents']['model'] = 'model with spaces'
        with self.assertRaises(refresh.SourceError):
            refresh.materialize(seed(), [row], '2026-12-24T00:00:00Z')

    def test_missing_day_retains_known_month_and_recent_history(self):
        rows = [day_row('2026-12-23'), day_row('2026-12-24')]
        rows[1]['agents']['codexTokens'] = None
        result = refresh.materialize(seed(), rows, '2026-12-25T00:00:00Z')
        self.assertEqual(result['agents'][0]['codexTokens'], 110)
        self.assertIsNone(result['recentCodex']['tokens'])
        self.assertEqual(result['recentCodex']['daily'], [
            {'date': '2026-12-23', 'tokens': 100}, {'date': '2026-12-24', 'tokens': None}])

    def test_invalid_source_count_never_enters_journal(self):
        source = FakeSources()
        row = day_row('2026-12-23')
        row['engineering']['merged'] = -1
        with patch.object(source, 'collect', return_value=row):
            with self.assertRaises(refresh.SourceError):
                refresh.refresh(self.path, source, dt.date(2026, 12, 23), '2026-12-24T00:00:00Z')
        self.assertFalse((self.path / 'days' / '2026-12-23.json').exists())

    def test_gap_duplicate_and_long_catchup_fail(self):
        for rows in [[day_row('2026-12-24')], [day_row('2026-12-23')] * 2]:
            with self.assertRaises(refresh.SourceError):
                refresh.materialize(seed(), rows, '2026-12-25T00:00:00Z')
        with self.assertRaises(refresh.SourceError):
            refresh.refresh(self.path, FakeSources(), dt.date(2027, 2, 1), '2027-02-02T00:00:00Z')


class SourcesTests(unittest.TestCase):
    def source(self):
        with patch.dict('os.environ', {'ACTIVITY_GITHUB_TOKEN': 'test', 'ACTIVITY_OPENSHIP_TOKEN': 'test'}):
            return refresh.Sources()

    def test_provider_projects_sensitive_rows_to_counts(self):
        rows = [{'id': str(i), 'projectId': 'project', 'environment': 'production', 'createdAt': '2026-12-23T01:00:00Z', 'status': status, 'envVars': {'PRIVATE': 'must-never-copy'}} for i, status in enumerate(['ready', 'failed', 'partial_failure', 'cancelled'])]
        with patch.object(refresh, 'request_json', return_value={'data': rows, 'page': 1, 'total': 4}):
            result = self.source().provider('2026-12-23', 'project')
        self.assertEqual(result, {'ready': 1, 'failed': 2, 'canceled': 1})
        self.assertNotIn('must-never-copy', json.dumps(result))
        rows[0]['status'] = 'building'
        with patch.object(refresh, 'request_json', return_value={'data': rows, 'page': 1, 'total': 4}):
            with self.assertRaises(refresh.SourceError):
                self.source().provider('2026-12-23', 'project')

    def test_scalar_empty_is_unknown_and_duplicates_rejected(self):
        source = self.source()
        with patch.object(source, 'prom', return_value=[]):
            self.assertIsNone(source.scalar('query', 'time'))
        with patch.object(source, 'prom', return_value=[{'value': [1, '2']}] * 2):
            with self.assertRaises(refresh.SourceError):
                source.scalar('query', 'time')

    def test_github_rejects_another_account(self):
        with patch.object(refresh, 'request_json', return_value={'data': {'viewer': {'login': 'someone-else'}}}):
            with self.assertRaises(refresh.SourceError):
                self.source().github('2026-12-23')

    def test_github_reconciles_count_and_identity(self):
        page = {'issueCount': 1, 'nodes': [{'id': 'pr', 'additions': 5, 'deletions': 2, 'repository': {'isPrivate': False}}], 'pageInfo': {'hasNextPage': False, 'endCursor': None}}
        with patch.object(refresh, 'request_json', return_value={'data': {'viewer': {'login': 'Itakello'}, 'search': page}}):
            self.assertEqual(self.source().github('2026-12-23'), {'opened': 1, 'merged': 1, 'publicMerged': 1, 'additions': 5, 'deletions': 2})
        page['issueCount'] = 2
        with patch.object(refresh, 'request_json', return_value={'data': {'viewer': {'login': 'Itakello'}, 'search': page}}):
            with self.assertRaises(refresh.SourceError):
                self.source().github('2026-12-23')

    def test_missing_dora_and_agent_values_stay_unknown(self):
        source = self.source()
        with patch.object(source, 'prom', return_value=[]), patch.object(source, 'provider', return_value={'ready': 0, 'failed': 0, 'canceled': 0}), patch.object(source, 'github', return_value={}):
            result = source.collect('2026-12-23')
        self.assertTrue(all(v is None for v in result['agents'].values()))
        self.assertIsNone(result['services']['website']['daily']['changeFailureRate'])
        self.assertIsNone(result['services']['website']['daily']['deployments'])


if __name__ == '__main__':
    unittest.main()
