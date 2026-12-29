import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import mock_open, patch

import controller as c
import release_observations as ledger
from test_controller import attestation, project_fixture, writer_fixture, OLD, NEW, Fake
from test_release_observations import Client as CompareClient


class VerificationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'delivery' / 'releases.json'
        ledger.init(self.path)
        ledger.activate(self.path)
        ledger.mark_pending(self.path)
        ledger.record(self.path, CompareClient(), 'dep_new', NEW, OLD)
        self.client = c.Client({'OPENSHIP_TOKEN': ''})
        self.client.probe = lambda: writer_fixture()
        project = project_fixture()
        project['data'].update(serverId=None, port=3000, runtimeMode=None, activeDeploymentId='dep_new')
        self.runtime = {'containerId': '1' * 64, 'hostPortByContainerPort': {'3000': 20001}, 'status': 'running'}
        self.record_container = '1' * 64
        def ship(method, path, body=None):
            self.assertEqual(method, 'GET')
            if path.startswith('/api/projects/'):
                return project
            if path.endswith('/info'):
                return dict(self.runtime)
            return {'data': {'id': 'dep_new', 'environment': 'production', 'projectId': c.PROJECT, 'commitSha': NEW, 'status': 'ready', 'updatedAt': '2026-01-01T00:00:00Z', 'containerId': self.record_container}}
        self.client.ship = ship
        self.public_status = 200
        self.local_status = 200
        self.client.request = self.request

    def request(self, method, url, **kwargs):
        if url.startswith('http://127.0.0.1:'):
            return self.local_status
        return self.public_status if url.removeprefix('https://www.mstefan.dev') in c.PUBLIC else 404

    def data(self):
        return json.loads(self.path.read_text())['deployments']

    def test_exact_ready_smoke_normal_and_replay(self):
        with patch.dict(os.environ, {'MSTEFAN_AUTO_RELEASE_CLASSIFICATION': '1', 'MSTEFAN_RELEASE_OBSERVATIONS': str(self.path)}):
            c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
            before = self.path.read_bytes()
            c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
        self.assertEqual(self.data()[0]['classification'], 'verified-normal')
        self.assertEqual(before, self.path.read_bytes())

    def test_corroborated_failure_then_same_release_recovery(self):
        self.public_status = self.local_status = 500
        with patch.dict(os.environ, {'MSTEFAN_AUTO_RELEASE_CLASSIFICATION': '1', 'MSTEFAN_RELEASE_OBSERVATIONS': str(self.path)}):
            with self.assertRaises(c.VerifiedApplicationFailure):
                c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
            incident = self.data()[0]['incidentStartedAt']
            with self.assertRaises(c.VerifiedApplicationFailure):
                c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
            self.assertEqual(self.data()[0]['incidentStartedAt'], incident)
            self.public_status = self.local_status = 200
            before_state = Path(self.temp.name) / 'state.json'
            c.observe_recovery(self.client, attestation())
            recovered = self.data()[0]['recoveredAt']
            self.assertIsNotNone(recovered)
            c.observe_recovery(self.client, attestation())
            self.assertEqual(self.data()[0]['recoveredAt'], recovered)
            self.assertFalse(before_state.exists())

    def test_unknown_transport_public_edge_and_identity_race(self):
        with patch.dict(os.environ, {'MSTEFAN_AUTO_RELEASE_CLASSIFICATION': '1', 'MSTEFAN_RELEASE_OBSERVATIONS': str(self.path)}):
            self.public_status = 500
            with self.assertRaises(c.Blocked):
                c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
            self.assertEqual(self.data()[0]['classification'], 'unknown')
            self.client.request = lambda *a, **k: (_ for _ in ()).throw(c.Blocked('transport unavailable'))
            with self.assertRaises(c.Blocked):
                c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
            self.client.request = self.request
            self.local_status = 500
            original = self.client.runtime_identity
            observations = 0
            def race(*args):
                nonlocal observations
                observations += 1
                result = original(*args)
                return result if observations == 1 else ('2' * 64, result[1], result[2])
            self.client.runtime_identity = race
            with self.assertRaises(c.Blocked):
                c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
            self.assertEqual(self.data()[0]['classification'], 'unknown')

    def test_healthy_historical_unknown_and_manual_classification_untouched(self):
        now = ledger.now_utc()
        ledger.record_verification(self.path, 'dep_new', NEW, True, now, False)
        self.assertEqual(self.data()[0]['classification'], 'unknown')
        ledger.classify(self.path, 'dep_new', 'failed', ledger.now_utc())
        before = self.path.read_bytes()
        ledger.record_verification(self.path, 'dep_new', NEW, True, ledger.now_utc())
        self.assertEqual(before, self.path.read_bytes())
        with self.assertRaises(ledger.ObservationError):
            ledger.classify(self.path, 'dep_new', 'verified-normal')

    def test_replacement_can_recover_without_classifying_unknown_replacement(self):
        ledger.record_verification(self.path, 'dep_new', NEW, False, ledger.now_utc())
        ledger.mark_pending(self.path)
        ledger.record(self.path, CompareClient(), 'dep_replacement', OLD, NEW)
        ledger.record_verification(self.path, 'dep_replacement', OLD, True, ledger.now_utc(), False)
        self.assertIsNotNone(self.data()[0]['recoveredAt'])
        self.assertEqual(self.data()[1]['classification'], 'unknown')

    def test_recovery_with_no_open_incident_does_not_read_provider(self):
        self.client.ship = lambda *a, **k: self.fail('unexpected provider read')
        with patch.dict(os.environ, {'MSTEFAN_AUTO_RELEASE_CLASSIFICATION': '1', 'MSTEFAN_RELEASE_OBSERVATIONS': str(self.path)}):
            c.observe_recovery(self.client, attestation())

    def test_pre_activation_failure_never_classifies(self):
        client = Fake()
        client.error = 'observe'
        state_path = Path(self.temp.name) / 'state.json'
        state = c.load(state_path)
        with patch.dict(os.environ, {'MSTEFAN_AUTO_RELEASE_CLASSIFICATION': '1', 'MSTEFAN_RELEASE_OBSERVATIONS': str(self.path)}):
            with self.assertRaises(c.Blocked):
                c.run(client, state, state_path, NEW, 5, {}, clock=lambda: 10, sleep=lambda _: None)
        self.assertEqual(self.data()[0]['classification'], 'unknown')

    def test_missing_binding_and_privacy_are_unknown(self):
        with patch.dict(os.environ, {'MSTEFAN_AUTO_RELEASE_CLASSIFICATION': '1', 'MSTEFAN_RELEASE_OBSERVATIONS': str(self.path)}):
            self.runtime['hostPortByContainerPort'] = {'3001': 20001}
            with self.assertRaises(c.Blocked):
                c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
            self.runtime['hostPortByContainerPort'] = {'3000': 20001}
            self.client.request = lambda *a, **k: 200
            with self.assertRaises(c.Blocked):
                c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
            self.assertEqual(self.data()[0]['classification'], 'unknown')

    def test_runtime_volume_writer_mismatch_stays_unknown(self):
        self.runtime['containerId'] = '2' * 64
        self.record_container = '2' * 64
        with patch.dict(os.environ, {'MSTEFAN_AUTO_RELEASE_CLASSIFICATION': '1', 'MSTEFAN_RELEASE_OBSERVATIONS': str(self.path)}):
            with self.assertRaisesRegex(c.Blocked, 'runtime container and volume writer differ'):
                c.verify_release(self.client, 'dep_new', NEW, attestation(), True)
        self.assertEqual(self.data()[0]['classification'], 'unknown')

    def test_verification_persistence_failure_pauses_submitted_release(self):
        state_path = Path(self.temp.name) / 'state.json'
        state = c.load(state_path)
        state.update(phase='smoke', sha=NEW, run_id=5, deadline=100, deployment_id='dep_new')
        with patch.object(c, 'tick', side_effect=ledger.ObservationError('write failed')):
            with self.assertRaises(ledger.ObservationError):
                c.run(self.client, state, state_path, NEW, 5, attestation())
        self.assertEqual(state['phase'], 'paused')
        self.assertIn(NEW, state['failed_shas'])
        self.assertEqual(json.loads(state_path.read_text())['phase'], 'paused')

    def test_controller_lock_contention_defers_only_recovery_observer(self):
        for arguments, expected in [(['controller.py', '--observe-recovery'], 0),
                                    (['controller.py', NEW, '5'], 1)]:
            with self.subTest(arguments=arguments), patch('sys.argv', arguments), \
                    patch.object(c, 'read_activation') as activation, \
                    patch('builtins.open', mock_open()), \
                    patch.object(c.fcntl, 'flock', side_effect=BlockingIOError), \
                    patch.object(c.time, 'monotonic', side_effect=[0, 30]), \
                    patch.object(c, 'observe_recovery') as observer, patch.object(c, 'run') as deploy:
                self.assertEqual(c.main(), expected)
                activation.assert_not_called()
                observer.assert_not_called()
                deploy.assert_not_called()

    def test_deployment_waits_for_lock_before_reading_activation_and_state(self):
        calls = []
        def acquire(*_):
            calls.append('lock')
            if len(calls) == 1:
                raise BlockingIOError
        with patch('sys.argv', ['controller.py', NEW, '5']), \
                patch('builtins.open', mock_open()), \
                patch.object(c.fcntl, 'flock', side_effect=acquire), \
                patch.object(c.time, 'monotonic', side_effect=[0, 1]), \
                patch.object(c.time, 'sleep') as sleep, \
                patch.object(c, 'read_activation', side_effect=lambda: calls.append('activation') or attestation()), \
                patch.object(c, 'load', side_effect=lambda _: calls.append('state') or {}), \
                patch.object(c, 'Client'), patch.object(c, 'run', return_value='verified') as deploy:
            self.assertEqual(c.main(), 0)
        self.assertEqual(calls, ['lock', 'lock', 'activation', 'state'])
        sleep.assert_called_once_with(1)
        deploy.assert_called_once()

    def test_recovery_blocking_io_error_after_lock_is_failure(self):
        with patch('sys.argv', ['controller.py', '--observe-recovery']), \
                patch.object(c, 'read_activation', return_value=attestation()), \
                patch('builtins.open', mock_open()), patch.object(c.fcntl, 'flock'), \
                patch.dict(os.environ, {'OPENSHIP_TOKEN': 'synthetic-test'}), \
                patch.object(c, 'observe_recovery', side_effect=BlockingIOError):
            self.assertEqual(c.main(), 1)


if __name__ == '__main__':
    unittest.main()
