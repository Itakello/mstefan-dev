import importlib.util
import io
import tarfile
import socket
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import Mock, patch


SPEC = importlib.util.spec_from_file_location("private_host", Path(__file__).with_name("private-host.py"))
host = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(host)


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.config = {"pr": 174, "expires_at": int(time.time()) + 3600, "proxy_gid": 123}
        with patch.object(host, "STATE", Path(self.temp.name)):
            self.pilot = host.Pilot(self.config, "dummy-test-value")
        self.effects = Mock()
        for method in ("resolve", "healthy", "withdraw", "drop_children", "drop_images", "cached_image", "start", "serve"):
            setattr(self.pilot, method, getattr(self.effects, method))
        self.artifact = {"state": "ready", "head": "a" * 40, "digest": "sha256:" + "b" * 64}
        self.effects.healthy.return_value = False
        self.effects.cached_image.return_value = None

    def test_publication_mount_survives_bootstrap_until_container_removal(self):
        head = self.artifact["head"]
        with patch.object(host, "STATE", Path(self.temp.name)), patch.object(host._snapshot, "DATA", Path(self.temp.name)), \
             patch.object(host._snapshot, "export"), patch.object(host.Pilot, "start_with_snapshot") as start:
            pilot = host.Pilot(self.config, "dummy-test-value")
            pilot.start(head, "image")
            source = Path(start.call_args.args[2])
            self.assertTrue(source.is_dir())
            pilot.start("b" * 40, "candidate")
            candidate = Path(start.call_args.args[2])
            self.assertNotEqual(source, candidate)
            with patch.object(pilot, "children", return_value=[]):
                pilot.drop_children(keep=head)
                self.assertTrue(source.is_dir())
                self.assertFalse(candidate.exists())
            child = {"Config": {"Labels": {host.OWNER + ".head": head}}, "State": {"Running": True}, "Id": "container"}
            with patch.object(pilot, "children", return_value=[child]), patch.object(host, "command") as command:
                command.side_effect = TimeoutError
                with self.assertRaises(TimeoutError):
                    pilot.drop_children()
                self.assertTrue(source.is_dir())
                command.side_effect = None
                command.return_value = b""
                pilot.drop_children()
                self.assertFalse(source.exists())

    def test_controller_makes_socket_ancestors_traversable_under_systemd_umask(self):
        state = Path(self.temp.name)
        (state / "github-token").write_text("dummy-test-value")
        umask = os.umask(0o077)
        try:
            with (
                patch.object(host, "STATE", state),
                patch.object(host, "safe_config", return_value=self.config),
                patch.object(host, "verify_socket_storage"),
                patch.object(host.os, "chown"),
                patch.object(host.Pilot, "reconcile", return_value="waiting"),
                patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(state)}),
                patch("builtins.print"),
            ):
                host.main()
        finally:
            os.umask(umask)
        for directory in (state / "sockets", state / "sockets" / "pr-174"):
            self.assertEqual(directory.stat().st_mode & 0o777, 0o750)

    def test_close_or_unlabel_withdraws_without_loading_an_image(self):
        self.effects.resolve.return_value = {"state": "withdraw"}
        with patch.object(host, "download_image") as download:
            self.assertEqual(self.pilot.reconcile(), "withdrawn")
            download.assert_not_called()
        self.effects.withdraw.assert_called_once()

    def test_replay_renews_the_healthy_current_head(self):
        self.pilot.manifest.write_text('{"head":"' + self.artifact["head"] + '"}')
        self.effects.resolve.return_value = self.artifact
        self.effects.healthy.return_value = True
        with patch.object(host, "download_image") as download:
            self.assertEqual(self.pilot.reconcile(), "current")
            download.assert_not_called()
        self.effects.serve.assert_called_once_with(self.artifact["head"])

    def test_labeled_head_must_still_be_current_after_start(self):
        self.effects.resolve.side_effect = [self.artifact, {"state": "pending", "head": "b" * 40}]
        with patch.object(host, "download_image", return_value="image"), patch.object(host, "atomic_json"):
            self.assertEqual(self.pilot.reconcile(), "PR moved during build")
        self.effects.start.assert_called_once_with(self.artifact["head"], "image")
        self.effects.serve.assert_not_called()

    def test_withdrawal_mid_build_never_publishes_the_new_route(self):
        self.effects.resolve.side_effect = [self.artifact, {"state": "withdraw"}]
        with patch.object(host, "download_image", return_value="image"), patch.object(host, "atomic_json"):
            self.assertEqual(self.pilot.reconcile(), "withdrawn during build")
        self.effects.withdraw.assert_called_once()
        self.effects.serve.assert_not_called()

    def test_failed_candidate_load_or_start_removes_its_image_and_preserves_working_head(self):
        old = "c" * 40
        self.pilot.manifest.write_text(host.json.dumps({"head": old}))
        self.effects.resolve.return_value = self.artifact
        self.effects.healthy.return_value = True
        for stage in ("load", "start"):
            with self.subTest(stage=stage):
                self.effects.drop_images.reset_mock()
                self.effects.start.side_effect = ValueError("failed start") if stage == "start" else None
                with patch.object(host, "download_image", return_value="image",
                                  side_effect=ValueError("failed load") if stage == "load" else None), \
                     patch.object(host, "atomic_json"):
                    with self.assertRaises(ValueError):
                        self.pilot.reconcile()
                self.effects.drop_children.assert_called_with(keep=old)
                self.effects.drop_images.assert_called_once_with(keep=old)
                self.assertEqual(host.read_json(self.pilot.manifest), {"head": old})
        self.assertEqual(self.effects.serve.call_args_list, [unittest.mock.call(old), unittest.mock.call(old)])

    def test_busy_preflight_preserves_running_preview(self):
        old = "c" * 40
        self.pilot.manifest.write_text(host.json.dumps({"head": old}))
        self.effects.resolve.return_value = self.artifact
        self.effects.healthy.return_value = True
        with patch.object(host, "download_image", side_effect=host.DownloadDeferred("lock_busy")):
            self.assertEqual(self.pilot.reconcile(), "waiting for Docker")
        self.assertEqual(host.read_json(self.pilot.manifest), {"head": old})
        self.effects.start.assert_not_called()
        self.effects.drop_images.assert_not_called()
        self.effects.serve.assert_called_once_with(old)

    def test_pending_build_renews_the_working_preview_without_loading_a_candidate(self):
        old = "c" * 40
        self.pilot.manifest.write_text(host.json.dumps({"head": old}))
        self.effects.resolve.return_value = {"state": "pending", "head": self.artifact["head"]}
        self.effects.healthy.return_value = True
        with patch.object(host, "download_image") as download:
            self.assertEqual(self.pilot.reconcile(), "waiting for trusted artifact")
        download.assert_not_called()
        self.effects.serve.assert_called_once_with(old)

    def test_expired_healthy_preview_survives_pending_renewal_gateway_failure(self):
        old = "c" * 40
        previous = {"head": old, "expiresAt": (time.time() - 60) * 1000}
        self.pilot.manifest.write_text(host.json.dumps(previous))
        self.effects.resolve.return_value = {"state": "pending", "head": self.artifact["head"]}
        self.effects.healthy.return_value = True
        self.pilot.serve = host.Pilot.serve.__get__(self.pilot)
        with patch.object(host.os, "fchown"), \
             patch.object(host.http.client, "HTTPConnection", side_effect=OSError("gateway unavailable")), \
             patch.object(host, "download_image") as download:
            with self.assertRaises(OSError):
                self.pilot.reconcile()
        download.assert_not_called()
        self.assertEqual(host.read_json(self.pilot.manifest), previous)
        self.effects.drop_children.assert_called_once_with(keep=old)
        self.effects.drop_images.assert_called_once_with(keep=old)

    def test_first_preview_gateway_failure_removes_its_candidate(self):
        self.pilot.serve = host.Pilot.serve.__get__(self.pilot)
        with patch.object(host.os, "fchown"), \
             patch.object(host.http.client, "HTTPConnection", side_effect=OSError("gateway unavailable")):
            with self.assertRaises(OSError):
                self.pilot.serve(self.artifact["head"])
        self.assertFalse(self.pilot.manifest.exists())
        self.effects.drop_children.assert_called_once_with()
        self.effects.drop_images.assert_called_once_with()

    def test_failed_gateway_removes_candidate_image_after_restoring_old_route(self):
        old = "c" * 40
        self.pilot.serve = host.Pilot.serve.__get__(self.pilot)
        for seconds in (-60, 60):
            with self.subTest(previous_lease_seconds=seconds):
                self.effects.drop_children.reset_mock()
                self.effects.drop_images.reset_mock()
                previous = {"head": old, "expiresAt": (time.time() + seconds) * 1000}
                self.pilot.manifest.write_text(host.json.dumps(previous))
                with patch.object(host.os, "fchown"), \
                     patch.object(host.http.client, "HTTPConnection", side_effect=OSError("gateway unavailable")):
                    with self.assertRaises(OSError):
                        self.pilot.serve(self.artifact["head"])
                self.assertEqual(host.read_json(self.pilot.manifest), previous)
                self.effects.drop_children.assert_called_once_with(keep=old)
                self.effects.drop_images.assert_called_once_with(keep=old)

    def test_successful_gateway_switch_removes_old_containers_before_old_images(self):
        head = self.artifact["head"]
        self.pilot.serve = host.Pilot.serve.__get__(self.pilot)
        response = Mock(status=200)
        response.getheader.return_value = head
        with patch.object(host.os, "fchown"), patch.object(host.http.client, "HTTPConnection") as connection, \
             patch.object(self.pilot, "deployment_status") as status:
            connection.return_value.getresponse.return_value = response
            self.pilot.serve(head)
        self.assertEqual(self.effects.mock_calls, [
            unittest.mock.call.drop_children(keep=head), unittest.mock.call.drop_images(keep=head)])
        status.assert_called_once_with(head)

    def test_recover_current_head_from_verified_image_after_artifact_expires(self):
        pending = {"state": "pending", "head": self.artifact["head"]}
        self.effects.resolve.return_value = pending
        self.effects.cached_image.return_value = "image"
        with patch.object(host, "download_image") as download:
            self.assertEqual(self.pilot.reconcile(), "ready")
            download.assert_not_called()
        self.effects.start.assert_called_once_with(self.artifact["head"], "image")
        self.effects.serve.assert_called_once_with(self.artifact["head"])

    def test_expired_registry_receipt_reuses_only_verified_same_head_cache(self):
        head = self.artifact["head"]
        image = "sha256:" + "c" * 64
        self.pilot.config["mode"] = "opt-in"
        self.effects.resolve.return_value = {"state": "pending", "head": head}
        self.pilot.cached_image = host.Pilot.cached_image.__get__(self.pilot)
        with patch.object(host, "STATE", Path(self.temp.name)), patch.object(host, "command", return_value=image.encode()), \
             patch.object(host, "download_image") as download, patch.dict(host.os.environ, {"MSTEFAN_PRIVATE_PREVIEW_IMAGE_SOURCE": "registry"}):
            self.pilot.image_proof(head).write_text('{"image":"' + image + '","digest":"sha256:' + "b" * 64 + '"}')
            self.assertEqual(self.pilot.reconcile(), "ready")
            download.assert_not_called()
        self.effects.start.assert_called_once_with(head, image)
        self.effects.serve.assert_called_once_with(head)

    def test_withdraw_recovers_owned_github_link_after_local_record_loss(self):
        head = self.artifact["head"]
        row = {"id": 44, "environment": "pr-174-private-preview", "sha": head,
               "payload": {"purpose": host.OWNER, "pr": 174, "head": head}}
        unrelated = {**row, "id": 45, "payload": {}}
        with patch.object(host, "git_request", side_effect=[[row, unrelated], [{"state": "success"}], {}]) as request:
            self.pilot.deployment_status()
        request.assert_called_with("/deployments/44/statuses", "dummy-test-value", "POST", {"state": "inactive"})
        self.assertFalse(self.pilot.deployment.exists())

    def test_lease_has_a_hard_end_without_a_provider_read(self):
        self.config["expires_at"] = 0
        self.assertEqual(self.pilot.reconcile(), "expired")
        self.effects.resolve.assert_not_called()
        self.effects.withdraw.assert_called_once()




class PersistentTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        (self.state / 'sockets').mkdir()
        self.config = {'mode': 'opt-in', 'proxy_gid': 123, 'tool_image': 'sha256:' + 'a' * 64}
        self.patchers = [patch.object(host, 'STATE', self.state), patch.object(host, 'command', return_value=b''),
                         patch.object(host.os, 'chown'), patch.object(host.os, 'fchown'), patch.object(host.Pilot, 'reconcile', return_value='ready')]
        for patcher in self.patchers:
            patcher.start()
            self.addCleanup(patcher.stop)

    def pr(self, number, state='open', labels=True):
        return {'number': number, 'state': state, 'base': {'ref': 'master', 'repo': {'full_name': host.REPO, 'id': 1036248352}},
                'head': {'sha': 'a' * 40, 'ref': 'topic', 'repo': {'full_name': host.REPO, 'id': 1036248352}},
                'labels': [{'name': 'preview'}] if labels else []}

    def test_selects_oldest_and_records_before_mutation(self):
        def reconcile():
            self.assertEqual(host.read_json(self.state / 'active.json'), {'pr': 3})
            return 'ready'
        with patch.object(host, 'git_request', side_effect=[[self.pr(8), self.pr(3)], self.pr(3)]), \
             patch.object(host.Pilot, 'reconcile', side_effect=reconcile):
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), 'ready')

    def test_replay_retains_selection_without_listing(self):
        host.atomic_json(self.state / 'active.json', {'pr': 8})
        with patch.object(host, 'git_request', return_value=self.pr(8)) as github:
            host.persistent_reconcile(self.config, 'test')
        github.assert_called_once_with('/pulls/8', 'test')

    def test_withdraw_failure_keeps_durable_selection(self):
        host.atomic_json(self.state / 'active.json', {'pr': 8})
        with patch.object(host, 'git_request', return_value=self.pr(8, labels=False)), \
             patch.object(host.Pilot, 'withdraw', side_effect=RuntimeError('provider')):
            with self.assertRaises(RuntimeError):
                host.persistent_reconcile(self.config, 'test')
        self.assertEqual(host.read_json(self.state / 'active.json'), {'pr': 8})

    def test_close_withdraws_before_handoff(self):
        host.atomic_json(self.state / 'active.json', {'pr': 8})
        def withdraw(pilot):
            self.assertTrue((self.state / 'active.json').exists())
        with patch.object(host, 'git_request', side_effect=[self.pr(8, 'closed'), [self.pr(3)], self.pr(3)]), \
             patch.object(host.Pilot, 'withdraw', autospec=True, side_effect=withdraw):
            host.persistent_reconcile(self.config, 'test')
        self.assertEqual(host.read_json(self.state / 'active.json'), {'pr': 3})

    def test_withdraw_waits_for_auto_removal_before_removing_image(self):
        pilot = host.Pilot(dict(self.config, pr=8), 'test')
        head = 'a' * 40
        container = 'b' * 64
        image = 'sha256:' + 'c' * 64
        child = {'Id': container, 'Config': {'Labels': {f'{host.OWNER}.head': head}},
                 'State': {'Running': True}}
        proof = pilot.image_proof(head)
        proof.write_text(host.json.dumps({'image': image}))
        responses = [b'', container.encode(), b'', image.encode(), b'', b'']
        with patch.object(pilot, 'children', return_value=[child]), \
             patch.object(pilot, 'deployment_status'), \
             patch.object(host.time, 'sleep') as sleep, \
             patch.object(host, 'command', side_effect=responses) as command:
            pilot.withdraw()
        sleep.assert_called_once_with(0.25)
        calls = [call.args for call in command.call_args_list]
        self.assertEqual(calls, [
            ('docker', 'stop', '-t', '5', container),
            ('docker', 'ps', '-aq', '--no-trunc', '--filter', f'id={container}'),
            ('docker', 'ps', '-aq', '--no-trunc', '--filter', f'id={container}'),
            ('docker', 'image', 'inspect', '--format', '{{.Id}}', f'mstefan-dev-preview:pr-8-{head}'),
            ('docker', 'image', 'rm', '--no-prune', f'mstefan-dev-preview:pr-8-{head}'),
        ])
        self.assertFalse(proof.exists())

    def test_withdraw_preserves_image_proof_when_removal_times_out(self):
        pilot = host.Pilot(dict(self.config, pr=8), 'test')
        head = 'a' * 40
        container = 'b' * 64
        child = {'Id': container, 'Config': {'Labels': {f'{host.OWNER}.head': head}},
                 'State': {'Running': True}}
        proof = pilot.image_proof(head)
        proof.write_text(host.json.dumps({'image': 'sha256:' + 'c' * 64}))
        with patch.object(pilot, 'children', return_value=[child]), \
             patch.object(pilot, 'deployment_status'), \
             patch.object(host.time, 'monotonic', side_effect=[0, 15]), \
             patch.object(host, 'command', side_effect=[b'', container.encode()]) as command:
            with self.assertRaisesRegex(ValueError, 'Preview container removal timed out'):
                pilot.withdraw()
        self.assertEqual(command.call_count, 2)
        self.assertTrue(proof.exists())

    def test_ambiguous_or_truncated_inventory_never_selects(self):
        for rows in ([self.pr(3), self.pr(3)], [self.pr(n) for n in range(1, 101)], [{'number': 1}]):
            with self.subTest(rows=len(rows)), patch.object(host, 'git_request', return_value=rows):
                with self.assertRaises(ValueError):
                    host.persistent_reconcile(self.config, 'test')
                self.assertFalse((self.state / 'active.json').exists())

    def test_untracked_proof_or_container_fails_closed(self):
        (self.state / 'pr-3.deployment.json').write_text('{}')
        with patch.object(host, 'git_request') as github:
            with self.assertRaises(ValueError):
                host.persistent_reconcile(self.config, 'test')
            github.assert_not_called()

    def test_provider_failure_never_clears_selection_or_renews_route(self):
        host.atomic_json(self.state / 'active.json', {'pr': 8})
        with patch.object(host, 'git_request', side_effect=OSError('provider')), \
             patch.object(host.Pilot, 'reconcile') as reconcile:
            with self.assertRaises(OSError):
                host.persistent_reconcile(self.config, 'test')
            reconcile.assert_not_called()
        self.assertEqual(host.read_json(self.state / 'active.json'), {'pr': 8})

    def test_opt_in_and_pilot_config_remain_accepted(self):
        config_file = self.state / 'activation.json'
        for config in (self.config, dict(self.config, mode="disabled"), dict(pr=174, expires_at=int(time.time()) + 600,
                                        tool_image=self.config['tool_image'], proxy_gid=123)):
            config_file.write_text(host.json.dumps(config))
            with patch.object(host, 'CONFIG', config_file), \
                 patch.object(Path, 'lstat', return_value=Mock(st_mode=0o100600, st_uid=0)):
                self.assertEqual(host.safe_config(), config)

    def test_persistent_main_sets_socket_root_group_and_permissions(self):
        root = self.state / 'sockets'
        root.chmod(0o700)
        (self.state / 'github-token').write_text('test')
        with patch.object(host, 'safe_config', return_value=self.config), \
             patch.object(host, 'verify_socket_storage'), \
             patch.object(host, 'persistent_reconcile', return_value='idle'), \
             patch.dict(os.environ, {'CREDENTIALS_DIRECTORY': str(self.state)}), \
             patch.object(host.os, 'chown') as chown, patch('builtins.print'):
            host.main()
        chown.assert_any_call(root, 0, self.config['proxy_gid'])
        self.assertEqual(root.stat().st_mode & 0o777, 0o750)

    def test_interrupted_load_has_exact_recoverable_proof_for_withdrawal(self):
        head = 'a' * 40
        raw = host.json.dumps({'config': {'User': 'node', 'Labels': {
            'org.opencontainers.image.revision': head}}}).encode()
        def blob(data, media):
            encoded = host.json.dumps(data).encode() if isinstance(data, dict) else data
            digest = 'sha256:' + host.hashlib.sha256(encoded).hexdigest()
            blobs['blobs/sha256/' + digest.removeprefix('sha256:')] = encoded
            return {'mediaType': media, 'digest': digest, 'size': len(encoded)}
        blobs = {}
        config = blob(raw, 'application/vnd.oci.image.config.v1+json')
        manifest = blob({'schemaVersion': 2, 'config': config, 'layers': []},
                        'application/vnd.oci.image.manifest.v1+json')
        manifest['platform'] = {'architecture': 'amd64', 'os': 'linux'}
        payload = blob({'_type': 'https://in-toto.io/Statement/v0.1'}, 'application/vnd.in-toto+json')
        attestation_config = blob({'architecture': 'unknown', 'os': 'unknown', 'config': {},
                                   'rootfs': {'type': 'layers', 'diff_ids': [payload['digest']]}},
                                  'application/vnd.oci.image.config.v1+json')
        attestation = blob({'schemaVersion': 2, 'config': attestation_config, 'layers': [payload]},
                           'application/vnd.oci.image.manifest.v1+json')
        attestation['platform'] = {'architecture': 'unknown', 'os': 'unknown'}
        attestation['annotations'] = {'vnd.docker.reference.type': 'attestation-manifest',
                                      'vnd.docker.reference.digest': manifest['digest']}
        root = blob({'schemaVersion': 2, 'manifests': [manifest, attestation]}, 'application/vnd.oci.image.index.v1+json')
        root['annotations'] = {'io.containerd.image.name': 'docker.io/library/mstefan-dev-preview:' + head}
        image = root['digest']
        self.assertNotEqual(image, config['digest'])
        blobs['index.json'] = host.json.dumps({'schemaVersion': 2, 'manifests': [root]}).encode()
        blobs['config.json'] = raw
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive, mode='w') as exported:
            for name in ('blobs', 'blobs/sha256'):
                directory = tarfile.TarInfo(name)
                directory.type = tarfile.DIRTYPE
                exported.addfile(directory)
            for name, data in blobs.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                exported.addfile(info, io.BytesIO(data))
        archive.seek(0)
        pilot = host.Pilot(dict(self.config, pr=8), 'test')
        with tarfile.open(fileobj=archive) as exported:
            host.prepare_load_proof(exported, {'Config': 'config.json'}, head,
                                    'sha256:' + 'b' * 64, pilot.image_proof(head))
            with self.assertRaises(ValueError):
                host.runtime_child(exported, [manifest, manifest, attestation])
            wrong_reference = dict(attestation, annotations={**attestation['annotations'],
                                   'vnd.docker.reference.digest': 'sha256:' + 'e' * 64})
            with self.assertRaises(ValueError):
                host.runtime_child(exported, [manifest, wrong_reference])
        self.assertEqual(host.read_json(pilot.image_proof(head))['image'], image)
        # Docker load succeeded, then the process died before returning to reconcile.
        with patch.object(host, 'command', side_effect=[image.encode(), b'', b'']) as command:
            pilot.drop_images()
        command.assert_called_with('docker', 'image', 'rm', '--no-prune', 'mstefan-dev-preview:pr-8-' + head, timeout=90)
        self.assertFalse(pilot.image_proof(head).exists())
        # The normal Docker save form tags the manifest directly, not an index.
        manifest['annotations'] = root['annotations']
        blobs['index.json'] = host.json.dumps({'schemaVersion': 2, 'manifests': [manifest]}).encode()
        def open_archive():
            contents = io.BytesIO()
            with tarfile.open(fileobj=contents, mode='w') as output:
                for name, data in blobs.items():
                    info = tarfile.TarInfo(name)
                    info.size = len(data)
                    output.addfile(info, io.BytesIO(data))
            contents.seek(0)
            return tarfile.open(fileobj=contents)
        with open_archive() as exported:
            self.assertEqual(host.archive_image_id(exported, {'Config': 'config.json'}, head)[0], manifest['digest'])
        # Config-only legacy archives and ambiguous roots must fail before a proof/write.
        for bad_index in ({'schemaVersion': 2, 'manifests': [manifest, manifest]}, None):
            if bad_index is None:
                blobs.pop('index.json')
            else:
                blobs['index.json'] = host.json.dumps(bad_index).encode()
            with open_archive() as exported, self.assertRaises(ValueError):
                host.archive_image_id(exported, {'Config': 'config.json'}, head)

    def test_recovery_never_removes_an_image_with_changed_identity(self):
        head = 'a' * 40
        pilot = host.Pilot(dict(self.config, pr=8), 'test')
        host.atomic_json(pilot.image_proof(head), {'image': 'sha256:' + 'b' * 64, 'digest': 'sha256:' + 'c' * 64})
        with patch.object(host, 'command', return_value=('sha256:' + 'd' * 64).encode()) as command:
            with self.assertRaises(ValueError):
                pilot.drop_images()
        self.assertEqual(command.call_count, 1)
        self.assertTrue(pilot.image_proof(head).exists())

    def test_disabled_withdraws_tracked_preview_without_selecting_or_reading_prs(self):
        host.atomic_json(self.state / 'active.json', {'pr': 8})
        with patch.object(host.Pilot, 'withdraw') as withdraw, patch.object(host, 'git_request') as github:
            self.assertEqual(host.persistent_reconcile(dict(self.config, mode='disabled'), 'test'), 'idle')
        withdraw.assert_called_once()
        github.assert_not_called()
        self.assertFalse((self.state / 'active.json').exists())
        with patch.object(host, 'git_request') as github:
            self.assertEqual(host.persistent_reconcile(dict(self.config, mode='disabled'), 'test'), 'idle')
            github.assert_not_called()

    def test_closed_pr_cleans_orphan_socket_then_selects_next(self):
        host.atomic_json(self.state / 'active.json', {'pr': 8})
        parent = self.state / 'sockets' / 'pr-8'
        orphan = parent / ('a' * 40)
        orphan.mkdir(parents=True)
        connection = socket.socket(socket.AF_UNIX)
        self.addCleanup(connection.close)
        previous = os.getcwd()
        try:
            os.chdir(orphan)
            connection.bind('http.sock')
        finally:
            os.chdir(previous)
        real_lstat = Path.lstat
        def root_metadata(path, **kwargs):
            original = real_lstat(path, **kwargs)
            return Mock(st_mode=original.st_mode, st_uid=0)
        with patch.object(Path, 'lstat', root_metadata), \
             patch.object(host.Pilot, 'deployment_status'), \
             patch.object(host, 'git_request', side_effect=[self.pr(8, 'closed'), [self.pr(3)], self.pr(3)]):
            host.persistent_reconcile(self.config, 'test')
        self.assertFalse(parent.exists())
        self.assertEqual(host.read_json(self.state / 'active.json'), {'pr': 3})

    def test_orphan_cleanup_rejects_unknown_or_symlink_entries(self):
        pilot = host.Pilot(dict(self.config, pr=8), 'test')
        pilot.directory.mkdir(parents=True)
        unknown = pilot.directory / ('a' * 40)
        unknown.symlink_to(self.state, target_is_directory=True)
        original = Path.lstat
        def root_metadata(path, **kwargs):
            info = original(path, **kwargs)
            return Mock(st_mode=info.st_mode, st_uid=0)
        with patch.object(Path, 'lstat', root_metadata), self.assertRaises(ValueError):
            pilot.drop_orphan_sockets()
        self.assertTrue(unknown.is_symlink())

    def test_orphan_cleanup_allows_only_exact_readonly_proxy_state_mount(self):
        pilot = host.Pilot(dict(self.config, pr=8), 'test')
        orphan = pilot.directory / ('a' * 40)
        orphan.mkdir(parents=True)
        mount = {'Type': 'bind', 'Source': str(self.state), 'Destination': '/state', 'RW': False}
        original = Path.lstat
        def root_metadata(path, **kwargs):
            info = original(path, **kwargs)
            return Mock(st_mode=info.st_mode, st_uid=0)
        for name, binding, permitted in (
            ('/unrelated', dict(mount, RW=True), False),
            ('/mstefan-private-preview-proxy', dict(mount, RW=True), False),
            ('/unrelated', mount, False),
            ('/mstefan-private-preview-proxy', mount, True),
        ):
            inventory = [{'Name': name, 'Mounts': [binding]}]
            with self.subTest(name=name, binding=binding), \
                 patch.object(Path, 'lstat', root_metadata), \
                 patch.object(host, 'command', side_effect=[b'proxy', host.json.dumps(inventory).encode()]):
                if permitted:
                    pilot.drop_orphan_sockets()
                    self.assertFalse(orphan.exists())
                else:
                    with self.assertRaises(ValueError):
                        pilot.drop_orphan_sockets()
                    self.assertTrue(orphan.exists())

    def layer_archive(self, data, compressed=True):
        layer = io.BytesIO()
        with tarfile.open(fileobj=layer, mode='w') as output:
            entry = tarfile.TarInfo('file')
            entry.size = len(data)
            output.addfile(entry, io.BytesIO(data))
        raw = host.gzip.compress(layer.getvalue()) if compressed else layer.getvalue()
        digest = 'sha256:' + host.hashlib.sha256(raw).hexdigest()
        descriptor = {'mediaType': 'application/vnd.oci.image.layer.v1.tar' + ('+gzip' if compressed else ''),
                      'size': len(raw), 'digest': digest}
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive, mode='w') as output:
            entry = tarfile.TarInfo('blobs/sha256/' + digest.removeprefix('sha256:'))
            entry.size = len(raw)
            output.addfile(entry, io.BytesIO(raw))
        archive.seek(0)
        return tarfile.open(fileobj=archive), descriptor

    def test_compressed_layer_expansion_is_bounded_before_load(self):
        archive, descriptor = self.layer_archive(b'0' * (256 * 1024))
        with archive, patch.object(host._validation, 'MAX_IMAGE_ALLOCATION', 128 * 1024):
            with self.assertRaises(ValueError):
                host.image_allocation(archive, {'layers': [descriptor]})

    def test_small_layers_include_content_and_snapshot_block_allocation(self):
        for compressed in (True, False):
            archive, descriptor = self.layer_archive(b'hello', compressed)
            with archive:
                estimate = host.image_allocation(archive, {'layers': [descriptor]})
            self.assertGreaterEqual(estimate, 8192 + 10240)
            self.assertLess(estimate, 128 * 1024)

    def test_containerd_reserve_and_mount_are_required(self):
        allocation = 4142342144
        threshold = 16 * 1024**3 + allocation
        for mounted, free in ((False, threshold + 1), (True, threshold - 1)):
            with patch.object(Path, 'is_mount', return_value=mounted), \
                 patch.object(host.shutil, 'disk_usage', return_value=Mock(free=free)):
                with self.assertRaises(ValueError):
                    host.image_headroom(allocation)
        with patch.object(Path, 'is_mount', return_value=True), \
             patch.object(host.shutil, 'disk_usage', return_value=Mock(free=threshold)):
            host.image_headroom(allocation)
        with patch.object(Path, 'is_mount', return_value=True), \
             patch.object(host.shutil, 'disk_usage', return_value=Mock(free=16 * 1024**3)):
            host.image_headroom(0)
            with self.assertRaises(ValueError):
                host.image_headroom(host.MAX_IMAGE_ALLOCATION + 1)



class PublicSnapshotTests(unittest.TestCase):
    def test_only_published_content_and_reachable_files_cross_the_boundary(self):
        import sqlite3
        import subprocess
        import secrets
        import json

        with tempfile.TemporaryDirectory() as root:
            data = Path(root)
            subprocess.run(["pnpm", "migrate"], check=True, stdout=subprocess.PIPE,
                           cwd=Path(__file__).resolve().parents[2],
                           env=dict(os.environ, PAYLOAD_SECRET=secrets.token_hex(32),
                                    PAYLOAD_DATA_DIR=str(data), NODE_ENV="production"))
            for folder in (".payload-media", ".payload-documents"):
                (data / folder).mkdir(exist_ok=True)
            db = sqlite3.connect(data / ".payload-local.db")
            for slug in ("home", "career", "about"):
                db.execute(f"INSERT INTO {slug} (id,_status) VALUES (1,'published')")
                db.execute(f"INSERT INTO {slug}_locales (_parent_id,_locale) VALUES (1,'it'),(1,'en')")
            db.executescript("""
                INSERT INTO technologies (id,name,_status,source_id) VALUES (1,'Python','published','private'),(2,'private','draft',NULL);
                INSERT INTO projects (id,title,_status) VALUES (1,'Site','published'),(2,'private','draft');
                INSERT INTO projects_locales (_parent_id,_locale,summary) VALUES (2,'it','private');
                INSERT INTO projects_preview_images (_parent_id,_order,id,url) VALUES
                    (1,1,'a','/api/media/file/site.png'),(2,1,'b','/api/media/file/private.png');
                INSERT INTO media (id,filename,filesize) VALUES (1,'site.png',3),(2,'private.png',1);
                INSERT INTO career_jobs (_parent_id,_order,_locale,id,branch_name) VALUES (1,1,'it','c','work/dev');
                INSERT INTO career_assets (_parent_id,_order,id,branch_name,photo_id) VALUES
                    (1,1,'d','work/dev',2),(1,2,'e','private',2);
                INSERT INTO documents (id,filename) VALUES (1,'private.pdf');
                INSERT INTO career_assets_documents (_parent_id,_order,id,file_id) VALUES ('e',1,'f',1);
            """)
            (data / ".payload-media/site.png").write_bytes(b"png")
            target = data / "snapshot"
            target.mkdir()
            host._snapshot.export(target, data)
            text = (target / "publication.json").read_text()
            self.assertNotIn("private", text)
            rows = json.loads(text)
            self.assertEqual([row["name"] for row in rows["technologies"]], ["Python"])
            self.assertEqual(rows["career_assets"][0]["photo_id"], None)
            self.assertEqual((target / ".payload-media/site.png").read_bytes(), b"png")
            self.assertEqual(rows["documents"], [])
            db.execute("UPDATE career SET _status='draft'")
            with self.assertRaisesRegex(ValueError, "Missing published career"):
                host._snapshot.publication(db)
            db.close()


if __name__ == "__main__":
    unittest.main()


class AutomaticTests(unittest.TestCase):
    pr = PersistentTests.pr

    def setUp(self):
        PersistentTests.setUp(self)
        self.config['mode'] = 'automatic'
        self.resolver = patch.object(host.Pilot, 'resolve', return_value={'state': 'pending'})
        self.addCleanup(self.resolver.stop)
        self.resolver.start()

    def github(self, rows):
        mapping = {r['number']: r for r in rows}
        return lambda url, token: rows if url.startswith('/pulls?') else mapping[int(url.split('/')[-1])]

    def test_multiple_unlabelled_prs_are_recorded_and_reconciled(self):
        rows = [self.pr(3, labels=False), self.pr(8, labels=False)]
        with patch.object(host, 'git_request', side_effect=self.github(rows)), patch.object(host.Pilot, 'reconcile', return_value='ready') as reconcile:
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {3: 'ready'})
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {8: 'ready'})
            self.assertEqual(reconcile.call_count, 2)
        self.assertEqual(host.read_json(self.state / 'actives.json'), {'prs': [3, 8]})

    def test_ready_queue_requests_new_pass_after_one_admission(self):
        rows = [self.pr(3), self.pr(8)]
        with patch.object(host, 'git_request', side_effect=self.github(rows)), \
             patch.object(host.Pilot, 'reconcile', return_value='ready') as admit, \
             patch.object(host.Pilot, 'resolve', return_value={'state': 'ready'}):
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {3: 'ready', 8: 'queued'})
            admit.assert_called_once()
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {8: 'ready'})
            self.assertFalse((self.state / 'queue-burst.json').exists())
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {3: 'ready', 8: 'queued'})

    def test_retained_archive_takes_precedence_over_rotation(self):
        rows = [self.pr(3), self.pr(8)]
        host.atomic_json(self.state / 'last-attempt.json', {'pr': 3})
        receipt = {'identity': {'pr': 3, 'head': 'a' * 40}, 'expires_at': int(time.time()) + 60,
                   'allocation': 1, 'checksum': 'sha256:' + 'b' * 64}
        with patch.object(host, 'git_request', side_effect=self.github(rows)), \
             patch.object(host, 'retry_cache_metadata', return_value=receipt), \
             patch.object(host.Pilot, 'reconcile', side_effect=[BlockingIOError(), 'ready']) as admit:
            with self.assertRaisesRegex(ValueError, r'PRs \[3\]'):
                host.persistent_reconcile(self.config, 'test')
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {3: 'ready'})
            self.assertEqual(admit.call_count, 2)

    def test_busy_docker_defers_one_candidate_per_timer_cycle(self):
        rows = [self.pr(3), self.pr(8)]
        with patch.object(host, 'git_request', side_effect=self.github(rows)), \
             patch.object(host.Pilot, 'reconcile', return_value='waiting for Docker') as admit:
            for number in (3, 8, 3):
                self.assertEqual(host.persistent_reconcile(self.config, 'test'), {number: 'waiting for Docker'})
            self.assertEqual(admit.call_count, 3)

    def test_waiting_first_does_not_delay_ready_candidate(self):
        rows = [self.pr(3), self.pr(8)]
        with patch.object(host, 'git_request', side_effect=self.github(rows)), \
             patch.object(host.Pilot, 'reconcile', side_effect=['waiting for trusted artifact', 'ready']):
            self.assertEqual(host.persistent_reconcile(self.config, 'test'),
                             {3: 'waiting for trusted artifact', 8: 'ready'})

    def test_interrupted_load_consumes_the_admission_slot(self):
        rows = [self.pr(3), self.pr(8)]
        for status in ('PR moved during build', 'withdrawn during build', 'expired during build'):
            with self.subTest(status=status), patch.object(host, 'git_request', side_effect=self.github(rows)), \
                 patch.object(host.Pilot, 'reconcile', return_value=status) as admit:
                result = host.persistent_reconcile(self.config, 'test')
                self.assertEqual(list(result.values()), [status])
                admit.assert_called_once()

    def test_only_waiting_candidates_do_not_restart(self):
        rows = [self.pr(3), self.pr(8)]
        with patch.object(host, 'git_request', side_effect=self.github(rows)), \
             patch.object(host.Pilot, 'reconcile', return_value='waiting for trusted artifact') as admit:
            result = host.persistent_reconcile(self.config, 'test')
            self.assertNotIn('queued', result.values())
            self.assertEqual(admit.call_count, 2)

    def test_service_exit_requests_restart_only_for_ready_queue(self):
        (self.state / 'github-token').write_text('test')
        with patch.dict(os.environ, CREDENTIALS_DIRECTORY=str(self.state)), \
             patch.object(host, 'safe_config', return_value=self.config), \
             patch.object(host, 'verify_socket_storage'), \
             patch.object(host, 'persistent_reconcile', side_effect=[{3: 'ready', 8: 'queued'}, {8: 'ready'}]):
            self.assertEqual(host.main(), host.CONTINUE_QUEUE)
            self.assertIsNone(host.main())

    def test_failure_log_identifies_pr_and_stage_without_provider_details(self):
        rows = [self.pr(3)]
        error = host.subprocess.CalledProcessError(2, ["docker", "secret-argument"], stderr=b"secret-body")
        with patch.object(host, 'git_request', side_effect=self.github(rows)), \
             patch.object(host.Pilot, 'reconcile', side_effect=error), patch('builtins.print') as output:
            with self.assertRaisesRegex(ValueError, r'PRs \[3\]'):
                host.persistent_reconcile(self.config, 'test')
        message = output.call_args.args[0]
        self.assertIn('pr=3 phase=admission error=CalledProcessError', message)
        self.assertIn('reason=exit_2', message)
        self.assertNotIn('secret', message)

    def test_failure_log_reports_queue_contention_and_redacts_unknown_messages(self):
        with patch('builtins.print') as output:
            host.log_failure(ValueError('Host build queue busy'), 8, 'admission')
            host.log_failure(ValueError('secret-url'), 8, 'refresh')
        self.assertIn('reason=queue_busy', output.call_args_list[0].args[0])
        self.assertNotIn('secret-url', output.call_args_list[1].args[0])

    def test_failed_pr_does_not_block_other_previews(self):
        rows = [self.pr(3), self.pr(8)]
        with patch.object(host, 'git_request', side_effect=self.github(rows)), patch.object(host.Pilot, 'reconcile', side_effect=[ValueError('failed'), 'ready']) as reconcile:
            with self.assertRaisesRegex(ValueError, r'PRs \[3\]'):
                host.persistent_reconcile(self.config, 'test')
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {8: 'ready'})
            self.assertEqual(reconcile.call_count, 2)

    def test_legacy_selection_migrates_before_reconcile(self):
        host.atomic_json(self.state / 'active.json', {'pr': 8})
        rows = [self.pr(3), self.pr(8)]
        with patch.object(host, 'git_request', side_effect=self.github(rows)):
            host.persistent_reconcile(self.config, 'test')
        self.assertFalse((self.state / 'active.json').exists())
        self.assertEqual(host.read_json(self.state / 'actives.json'), {'prs': [3, 8]})

    def test_close_withdraws_only_closed_pr(self):
        host.atomic_json(self.state / 'actives.json', {'prs': [3, 8]})
        def github(url, token):
            return [self.pr(8)] if url.startswith('/pulls?') else self.pr(int(url.split('/')[-1]), 'closed' if url.endswith('/3') else 'open')
        with patch.object(host, 'git_request', side_effect=github), patch.object(host.Pilot, 'withdraw') as withdraw, patch.object(host.Pilot, 'children', return_value=[]):
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {3: 'withdrawn', 8: 'ready'})
            withdraw.assert_called_once()
        self.assertEqual(host.read_json(self.state / 'actives.json'), {'prs': [8]})

    def test_forks_and_wrong_base_are_not_selected(self):
        fork = self.pr(3)
        fork['head']['repo']['full_name'] = 'other/repo'
        wrong = self.pr(8)
        wrong['base']['ref'] = 'other'
        with patch.object(host, 'git_request', return_value=[fork, wrong]), patch.object(host.Pilot, 'reconcile') as reconcile:
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {})
            reconcile.assert_not_called()

    def test_unknown_proof_blocks_changes(self):
        (self.state / 'pr-9.json').write_text('{}')
        with patch.object(host.Pilot, 'reconcile') as reconcile:
            with self.assertRaisesRegex(ValueError, 'Untracked preview state'):
                host.persistent_reconcile(self.config, 'test')
            reconcile.assert_not_called()

    def test_disabled_withdraws_all_tracked_prs(self):
        host.atomic_json(self.state / 'actives.json', {'prs': [3, 8]})
        with patch.object(host, 'git_request') as github, patch.object(host.Pilot, 'withdraw') as withdraw, patch.object(host.Pilot, 'children', return_value=[]):
            self.assertEqual(host.persistent_reconcile(dict(self.config, mode='disabled'), 'test'), {3: 'withdrawn', 8: 'withdrawn'})
            self.assertEqual(withdraw.call_count, 2)
            github.assert_not_called()
        self.assertEqual(host.read_json(self.state / 'actives.json'), {'prs': []})

    def test_current_heads_renew_without_artifact_resolution(self):
        rows = [self.pr(3), self.pr(8)]
        host.atomic_json(self.state / 'actives.json', {'prs': [3, 8]})
        for number in (3, 8):
            host.atomic_json(self.state / f'pr-{number}.json', {'head': 'a' * 40, 'expiresAt': 0})
        with patch.object(host, 'git_request', side_effect=self.github(rows)), patch.object(host.Pilot, 'healthy', return_value=True), patch.object(host.Pilot, 'children', return_value=[]), patch.object(host.Pilot, 'serve') as serve, patch.object(host.Pilot, 'reconcile') as reconcile:
            self.assertEqual(host.persistent_reconcile(self.config, 'test'), {3: 'current', 8: 'current'})
            self.assertEqual(serve.call_count, 2)
            reconcile.assert_not_called()

    def test_old_head_is_renewed_before_slow_admission(self):
        rows = [self.pr(3), self.pr(8)]
        host.atomic_json(self.state / 'actives.json', {'prs': [8]})
        host.atomic_json(self.state / 'pr-8.json', {'head': 'b' * 40, 'expiresAt': 0})
        order = []
        with patch.object(host, 'git_request', side_effect=self.github(rows)), patch.object(host.Pilot, 'healthy', return_value=True), patch.object(host.Pilot, 'children', return_value=[]), patch.object(host.Pilot, 'serve', side_effect=lambda h: order.append('renew')), patch.object(host.Pilot, 'reconcile', side_effect=lambda: order.append('admit') or 'ready'):
            host.persistent_reconcile(self.config, 'test')
        self.assertEqual(order, ['renew', 'admit'])


class ScopedImageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        self.patch = patch.object(host, 'STATE', self.state)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.head = 'a' * 40
        self.image = 'sha256:' + 'b' * 64
        self.config = {'mode': 'automatic', 'tool_image': self.image, 'proxy_gid': 123}

    def test_same_head_has_distinct_tags_and_withdraw_removes_only_own_tag(self):
        one = host.Pilot(dict(self.config, pr=1), 'test')
        two = host.Pilot(dict(self.config, pr=2), 'test')
        self.assertNotEqual(one.image_tag(self.head), two.image_tag(self.head))
        one.image_proof(self.head).write_text(host.json.dumps({'image': self.image}))
        two.image_proof(self.head).write_text(host.json.dumps({'image': self.image}))
        with patch.object(host, 'command', side_effect=[self.image.encode(), b'']) as command:
            one.drop_images()
        command.assert_called_with('docker', 'image', 'rm', '--no-prune', one.image_tag(self.head), timeout=90)
        self.assertTrue(two.image_proof(self.head).exists())

    def test_verified_legacy_tag_is_migrated(self):
        pilot = host.Pilot(dict(self.config, pr=1), 'test')
        pilot.image_proof(self.head).write_text(host.json.dumps({'image': self.image}))
        missing = host.subprocess.CalledProcessError(1, 'docker')
        with patch.object(host, 'command', side_effect=[missing, self.image.encode(), b'', b'']) as command:
            self.assertEqual(pilot.cached_image(self.head), self.image)
        command.assert_any_call('docker', 'image', 'tag', self.image, pilot.image_tag(self.head))
        command.assert_called_with('docker', 'image', 'rm', '--no-prune', 'mstefan-dev-preview:' + self.head, timeout=90)

    def test_changed_legacy_image_is_never_migrated(self):
        pilot = host.Pilot(dict(self.config, pr=1), 'test')
        pilot.image_proof(self.head).write_text(host.json.dumps({'image': self.image}))
        with patch.object(host, 'command', side_effect=[host.subprocess.CalledProcessError(1, 'docker'), ('sha256:'+'c'*64).encode()]) as command:
            with self.assertRaisesRegex(ValueError, 'Legacy preview image ownership changed'):
                pilot.cached_image(self.head)
        self.assertEqual(command.call_count, 2)
