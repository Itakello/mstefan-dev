import contextlib
import importlib.util
import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import registry_image as registry
import preview_image

HEAD = 'a' * 40


def encoded(value):
    return json.dumps(value).encode()


def descriptor(raw, media):
    return {'digest': 'sha256:' + hashlib.sha256(raw).hexdigest(), 'size': len(raw), 'mediaType': media}


def fixture(payload=b'hello'):
    layer = io.BytesIO()
    with tarfile.open(fileobj=layer, mode='w') as archive:
        item = tarfile.TarInfo('hello.txt')
        item.size = len(payload)
        archive.addfile(item, io.BytesIO(payload))
    layer = layer.getvalue()
    config = encoded({'architecture': 'amd64', 'os': 'linux', 'config': {'User': 'node', 'Labels': {'org.opencontainers.image.revision': HEAD}},
                      'rootfs': {'type': 'layers', 'diff_ids': ['sha256:' + hashlib.sha256(layer).hexdigest()]}})
    config_ref = descriptor(config, 'application/vnd.oci.image.config.v1+json')
    layer_ref = descriptor(layer, 'application/vnd.oci.image.layer.v1.tar')
    manifest = encoded({'schemaVersion': 2, 'mediaType': 'application/vnd.oci.image.manifest.v1+json', 'config': config_ref, 'layers': [layer_ref]})
    root = descriptor(manifest, 'application/vnd.oci.image.manifest.v1+json')
    return {root['digest']: manifest, config_ref['digest']: config, layer_ref['digest']: layer}, root, layer_ref


class Response(io.BytesIO):
    headers = {}


class RegistryTests(unittest.TestCase):
    def test_digest_bound_registry_archive_reuses_the_existing_validator(self):
        values, root, _layer = fixture()
        class Source:
            def open(self, kind, digest):
                return Response(values[digest])
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / 'image.tar'
            registry.download_registry_image({'imageDigest': root['digest'], 'head': HEAD}, output, Source())
            with tarfile.open(output) as archive:
                entries = json.loads(preview_image.archive_bytes(archive, 'manifest.json'))
                image, config, allocation = preview_image.archive_image_id(archive, entries[0], HEAD)
            self.assertEqual(image, root['digest'])
            self.assertEqual(config['User'], 'node')
            self.assertLess(allocation, preview_image.MAX_IMAGE_ALLOCATION)

    def test_registry_index_preserves_runtime_and_attestation_digests(self):
        values, runtime, _layer = fixture()
        payload = encoded({'predicateType': 'test'})
        payload_ref = descriptor(payload, 'application/vnd.in-toto+json')
        config = encoded({'architecture': 'unknown', 'os': 'unknown', 'config': {},
                          'rootfs': {'type': 'layers', 'diff_ids': [payload_ref['digest']]}})
        config_ref = descriptor(config, 'application/vnd.oci.image.config.v1+json')
        attestation = encoded({'schemaVersion': 2, 'mediaType': 'application/vnd.oci.image.manifest.v1+json',
                               'config': config_ref, 'layers': [payload_ref]})
        attestation_ref = descriptor(attestation, 'application/vnd.oci.image.manifest.v1+json')
        runtime['platform'] = {'architecture': 'amd64', 'os': 'linux'}
        attestation_ref.update(platform={'architecture': 'unknown', 'os': 'unknown'},
                               annotations={'vnd.docker.reference.type': 'attestation-manifest', 'vnd.docker.reference.digest': runtime['digest']})
        index = encoded({'schemaVersion': 2, 'mediaType': 'application/vnd.oci.image.index.v1+json', 'manifests': [runtime, attestation_ref]})
        root = descriptor(index, 'application/vnd.oci.image.index.v1+json')
        for ref, raw in [(payload_ref, payload), (config_ref, config), (attestation_ref, attestation), (root, index)]:
            values[ref['digest']] = raw
        class Source:
            def open(self, kind, digest):
                return Response(values[digest])
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / 'image.tar'
            registry.download_registry_image({'imageDigest': root['digest'], 'head': HEAD}, output, Source())
            with tarfile.open(output) as archive:
                entries = json.loads(preview_image.archive_bytes(archive, 'manifest.json'))
                exported_root = json.loads(preview_image.archive_bytes(archive, 'index.json'))['manifests'][0]
                self.assertEqual(exported_root['annotations'], {
                    'io.containerd.image.name': 'docker.io/library/mstefan-dev-preview:' + HEAD,
                    'org.opencontainers.image.ref.name': HEAD,
                })
                self.assertEqual(preview_image.archive_image_id(archive, entries[0], HEAD)[0], root['digest'])
            scoped = 'mstefan-dev-preview:pr-272-' + HEAD
            registry.download_registry_image({'imageDigest': root['digest'], 'head': HEAD}, output, Source(), local_tag=scoped)
            with tarfile.open(output) as archive:
                entry = json.loads(preview_image.archive_bytes(archive, 'manifest.json'))[0]
                self.assertEqual(entry['RepoTags'], [scoped])
                self.assertEqual(preview_image.archive_image_id(archive, entry, HEAD, local_tag=scoped)[0], root['digest'])
                with self.assertRaisesRegex(ValueError, 'OCI root tag mismatch'):
                    preview_image.archive_image_id(archive, entry, HEAD, local_tag='mstefan-dev-preview:pr-273-' + HEAD)

    def test_mismatched_metadata_or_blob_digest_is_rejected(self):
        for corrupt in ['root', 'layer']:
            values, root, layer = fixture()
            target = root['digest'] if corrupt == 'root' else layer['digest']
            values[target] = b'x' * len(values[target])
            class Source:
                def open(self, kind, digest):
                    return Response(values[digest])
            with tempfile.TemporaryDirectory() as temp:
                with self.assertRaises((ValueError, json.JSONDecodeError)):
                    registry.download_registry_image({'imageDigest': root['digest'], 'head': HEAD}, Path(temp) / 'image.tar', Source())

    def test_total_budget_refuses_transfer_before_any_layer_download(self):
        values, root, layer = fixture()
        calls = []
        class Source:
            def open(self, kind, digest):
                calls.append(digest)
                return Response(values[digest])
        with tempfile.TemporaryDirectory() as temp, patch.object(registry, 'MAX_IMAGE_BYTES', 16000):
            with self.assertRaises(ValueError):
                registry.download_registry_image({'imageDigest': root['digest'], 'head': HEAD}, Path(temp) / 'image.tar', Source())
        self.assertNotIn(layer['digest'], calls)

    def test_registry_expansion_is_checked_before_docker_load(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('registry_test_host', Path(__file__).with_name('private-host.py'))
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        values, root, _layer = fixture(b'0' * (256 * 1024))
        class Source:
            def open(self, kind, digest):
                return Response(values[digest])
        artifact = {'head': HEAD, 'id': 12, 'size': 100, 'digest': 'sha256:' + 'b' * 64,
                    'source': 'registry', 'imageDigest': root['digest']}
        with tempfile.TemporaryDirectory() as temp, patch.object(host, 'STATE', Path(temp)), patch.object(host, 'check_download_slot'), \
             patch.object(host, 'image_headroom'), \
             patch.object(host.shutil, 'disk_usage') as space, patch.object(host, 'command', return_value=b'/private/tmp') as command, \
             patch.object(host._validation, 'MAX_IMAGE_ALLOCATION', 128 * 1024), \
             patch.object(host._registry, 'Registry', return_value=Source()):
            space.return_value.free = 64 * 1024**3
            with self.assertRaises(ValueError):
                host.download_image(artifact, 'test-github-reader', persistent=True, proof_path=Path(temp) / 'proof.json')
            self.assertFalse(any('load' in call.args for call in command.call_args_list))
            self.assertFalse((Path(temp) / 'proof.json').exists())

    def test_same_head_registry_mismatch_never_renews_a_live_route(self):
        import importlib.util
        import time
        from unittest.mock import Mock
        spec = importlib.util.spec_from_file_location('registry_cache_host', Path(__file__).with_name('private-host.py'))
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        with tempfile.TemporaryDirectory() as temp, patch.object(host, 'STATE', Path(temp)):
            pilot = host.Pilot({'pr': 173, 'expires_at': time.time() + 600, 'proxy_gid': 1}, 'test-reader')
            pilot.manifest.write_text(json.dumps({'head': HEAD}))
            pilot.resolve = Mock(return_value={'state': 'ready', 'source': 'registry', 'head': HEAD, 'imageDigest': 'sha256:' + 'b' * 64})
            pilot.cached_image = Mock(return_value='sha256:' + 'a' * 64)
            pilot.serve = Mock()
            with self.assertRaisesRegex(ValueError, 'Cached image differs'):
                pilot.reconcile()
            pilot.serve.assert_not_called()

    def test_unhealthy_same_head_is_replaced_from_new_verified_run(self):
        import importlib.util
        import time
        from unittest.mock import Mock
        spec = importlib.util.spec_from_file_location('registry_cache_host', Path(__file__).with_name('private-host.py'))
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        with tempfile.TemporaryDirectory() as temp, patch.object(host, 'STATE', Path(temp)):
            pilot = host.Pilot({'mode': 'automatic', 'pr': 173, 'expires_at': time.time() + 600, 'proxy_gid': 1}, 'test')
            pilot.manifest.write_text(json.dumps({'head': HEAD}))
            new_image = 'sha256:' + 'b' * 64
            pilot.resolve = Mock(return_value={'state': 'ready', 'source': 'registry', 'head': HEAD,
                'imageDigest': new_image, 'pr': 173, 'runId': 42, 'digest': 'sha256:' + 'c' * 64})
            pilot.cached_image = Mock(return_value='sha256:' + 'a' * 64)
            pilot.healthy = Mock(return_value=False)
            actions = []
            pilot.drop_children = lambda keep: actions.append('stop')
            pilot.drop_images = lambda keep: actions.append('untag')
            pilot.start = Mock()
            pilot.serve = Mock()
            with patch.object(host.os, 'fchown'), patch.object(host, 'download_image', side_effect=lambda *a, **kw: actions.append('load') or new_image):
                self.assertEqual(pilot.reconcile(), 'ready')
            self.assertEqual(actions, ['stop', 'untag', 'load'])
            pilot.start.assert_called_once_with(HEAD, new_image)
            pilot.serve.assert_called_once_with(HEAD)

    def test_registry_root_mismatch_cannot_create_load_proof(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('registry_proof_host', Path(__file__).with_name('private-host.py'))
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        with patch.object(host, 'archive_image_id', return_value=('sha256:' + 'a' * 64, {}, 0)), patch.object(host, 'command') as command:
            with self.assertRaisesRegex(ValueError, 'root differs'):
                host.prepare_load_proof(None, {}, HEAD, 'sha256:' + 'b' * 64, Path('/unused'), expected_image='sha256:' + 'c' * 64)
            command.assert_not_called()

    def test_blob_extra_bytes_are_refused(self):
        values, root, layer = fixture()
        values[layer['digest']] += b'extra'
        class Source:
            def open(self, kind, digest):
                return Response(values[digest])
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaisesRegex(ValueError, 'blob integrity'):
                registry.download_registry_image({'imageDigest': root['digest'], 'head': HEAD}, Path(temp) / 'image.tar', Source())

    def test_receipt_rejects_other_pr_head_run_package_and_malformed_fields(self):
        desired = {'head': HEAD, 'pr': 173, 'runId': 42}
        receipt = {'repository': 'mstefan-dev/mstefan-dev', 'state': 'ready', 'id': 12, 'digest': 'sha256:' + 'b' * 64,
                   'head': HEAD, 'size': 100, 'runId': 42, 'pr': 173, 'imageDigest': 'sha256:' + 'c' * 64,
                   'image': registry.PACKAGE + ':pr-173-' + HEAD + '-42'}
        registry.validate_receipt(receipt, desired)
        for override in [{'head': 'd' * 40}, {'pr': 174}, {'runId': 43}, {'id': True}, {'size': 2**32},
                         {'image': receipt['image'] + '1'}, {'image': 'ghcr.io/other/private:tag'}, {'imageDigest': 'mutable-tag'}, {'extra': 'untrusted'}]:
            with self.assertRaises(ValueError):
                registry.validate_receipt({**receipt, **override}, desired)

    def test_registry_redirect_never_receives_authorization(self):
        source = object.__new__(registry.Registry)
        source.token = 'test-only-reader'
        from unittest.mock import Mock
        from urllib.error import HTTPError
        source.opener = Mock()
        source.opener.open.side_effect = [HTTPError('https://ghcr.io', 307, '', {'Location': 'https://pkg-containers.githubusercontent.com/blob?sig=test'}, None), Response(b'')]
        source.open('blobs', 'sha256:' + 'a' * 64)
        self.assertIsInstance(source.opener.open.call_args_list[1].args[0], str)
        source.opener.open.side_effect = HTTPError('https://ghcr.io', 307, '', {'Location': 'https://attacker.example/blob'}, None)
        with self.assertRaises(ValueError):
            source.open('blobs', 'sha256:' + 'a' * 64)


class RegistryRetryTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('retry_host', Path(__file__).with_name('private-host.py'))
        self.host = host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.state = Path(tmp.name)
        self.cache = self.state / 'verified-download'
        self.proof = self.state / 'proof.json'
        self.tag = 'mstefan-dev-preview:pr-173-' + HEAD
        values, root, _ = fixture()
        self.artifact = {'head': HEAD, 'id': 12, 'size': 100, 'digest': 'sha256:' + 'b' * 64,
                         'pr': 173, 'runId': 42, 'source': 'registry', 'imageDigest': root['digest']}
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(host, 'STATE', self.state))
        original = Path.lstat
        def root_metadata(path, **kwargs):
            info = original(path, **kwargs)
            return unittest.mock.Mock(st_mode=info.st_mode, st_uid=0, st_size=info.st_size)
        stack.enter_context(patch.object(Path, 'lstat', root_metadata))
        stack.enter_context(patch.object(host.os, 'fchown'))
        stack.enter_context(patch.object(host.shutil, 'disk_usage')).return_value.free = 64 * 1024**3
        self.capacity = stack.enter_context(patch.object(host, 'image_headroom'))
        self.source = stack.enter_context(patch.object(host._registry, 'Registry'))
        self.source.return_value.open.side_effect = lambda kind, digest: Response(values[digest])
        self.verify = stack.enter_context(patch.object(host, 'archive_image_id', wraps=host.archive_image_id))
        self.controller = stack.enter_context(patch.object(host, 'controller_lock'))
        self.controller.return_value.__enter__.return_value.queue_idle.return_value = True
        self.lease = stack.enter_context(patch.object(host, 'image_load_lease'))
        self.lease.return_value.__enter__.return_value = '/socket'
        self.command = stack.enter_context(patch.object(host, 'command', side_effect=self.docker))

    def docker(self, *args, **kwargs):
        if 'info' in args:
            return b'/var/tmp'
        if 'ls' in args or 'load' in args:
            return b''
        return encoded({'Id': self.artifact['imageDigest'],
                        'Config': {'User': 'node', 'Labels': {'org.opencontainers.image.revision': HEAD}}})

    def load(self):
        return self.host.download_image(self.artifact, 'test', persistent=True,
                                        proof_path=self.proof, local_tag=self.tag)

    def contend(self, error):
        self.lease.return_value.__enter__.side_effect = error
        with self.assertRaises(type(error)):
            self.load()
        self.lease.return_value.__enter__.side_effect = None
        self.assertTrue((self.cache / 'preview.tar').is_file())

    def test_busy_lock_or_queue_prevents_download_even_after_expiry(self):
        self.contend(BlockingIOError())
        self.source.reset_mock()
        with patch.object(self.host.time, 'time', return_value=self.host.time.time() + 601):
            self.controller.return_value.__enter__.side_effect = BlockingIOError()
            with self.assertRaisesRegex(self.host.DownloadDeferred, 'lock_busy'):
                self.load()
            self.controller.return_value.__enter__.side_effect = None
            self.controller.return_value.__enter__.return_value.queue_idle.return_value = False
            with self.assertRaisesRegex(self.host.DownloadDeferred, 'queue_busy'):
                self.load()
        self.source.assert_not_called()
        self.assertFalse(self.cache.exists())
        self.verify.assert_called_once()

    def test_controller_lock_is_released_before_download(self):
        events = []
        self.controller.return_value.__exit__.side_effect = lambda *args: events.append('released')
        open_blob = self.source.return_value.open.side_effect
        def read(*args):
            self.assertEqual(events, ['released'])
            return open_blob(*args)
        self.source.return_value.open.side_effect = read
        self.load()
        self.lease.assert_called_once()

    def test_lock_retry_reuses_verified_archive_and_rechecks_capacity(self):
        self.contend(BlockingIOError())
        self.source.reset_mock()
        self.capacity.reset_mock()
        self.assertEqual(self.load(), self.artifact['imageDigest'])
        self.source.assert_not_called()
        self.verify.assert_called_once()
        self.assertGreater(self.capacity.call_args.args[0], 0)
        self.assertFalse((self.cache / 'preview.tar').exists())

    def test_retry_skips_staging_reserve_but_checks_docker_capacity(self):
        self.contend(BlockingIOError())
        def disk_usage(path):
            return unittest.mock.Mock(free=(7 if path == self.state else 12) * 1024**3)
        with patch.object(self.host.shutil, 'disk_usage', side_effect=disk_usage):
            self.assertEqual(self.load(), self.artifact['imageDigest'])
            with self.assertRaisesRegex(ValueError, 'preview image disk headroom'):
                self.load()
        self.contend(BlockingIOError())
        with patch.object(self.host.shutil, 'disk_usage', return_value=unittest.mock.Mock(free=7 * 1024**3)):
            with self.assertRaisesRegex(ValueError, 'Docker image disk headroom'):
                self.load()

    def test_registry_staging_uses_cache_filesystem(self):
        with patch.object(self.host._registry, 'download_registry_image',
                          wraps=self.host._registry.download_registry_image) as download:
            self.contend(BlockingIOError())
            self.assertEqual(download.call_args.args[1], self.cache / 'preview.tar')

    def test_incomplete_download_is_removed_before_next_cycle(self):
        self.cache.mkdir(mode=0o700)
        (self.cache / 'preview.tar').write_bytes(b'partial')
        self.host.prune_retry_cache({173: HEAD})
        self.assertFalse(self.cache.exists())

    def test_interrupted_receipt_write_recovers_on_next_cycle(self):
        self.cache.mkdir(mode=0o700)
        (self.cache / 'preview.tar').write_bytes(b'archive')
        (self.cache / 'receipt.tmp').write_bytes(b'{')
        self.host.prune_retry_cache({173: HEAD})
        self.assertFalse(self.cache.exists())
        self.contend(BlockingIOError())
        self.assertEqual(self.load(), self.artifact['imageDigest'])

    def test_repeated_busy_lock_does_not_extend_lifetime(self):
        self.contend(BlockingIOError())
        receipt = self.cache / 'receipt.json'
        original = receipt.read_bytes()
        with patch.object(self.host.time, 'time', return_value=self.host.time.time() + 30):
            self.contend(BlockingIOError())
        self.assertEqual(receipt.read_bytes(), original)
        self.verify.assert_called_once()

    def test_corrupt_archive_never_reaches_docker(self):
        self.contend(ValueError('Host build queue busy'))
        path = self.cache / 'preview.tar'
        path.write_bytes(b'x' * path.stat().st_size)
        self.source.side_effect = ValueError('offline')
        with self.assertRaises(ValueError):
            self.load()
        self.assertFalse(any('load' in call.args for call in self.command.call_args_list))

    def test_changed_publication_requires_fresh_verification(self):
        self.contend(BlockingIOError())
        self.artifact.update(id=13, runId=43, digest='sha256:' + 'c' * 64)
        self.proof.unlink(missing_ok=True)
        self.load()
        self.assertEqual(self.verify.call_count, 2)

    def test_other_failures_do_not_retain_archive(self):
        self.lease.return_value.__enter__.side_effect = ValueError('unrelated')
        with self.assertRaises(ValueError):
            self.load()
        self.assertFalse((self.cache / 'preview.tar').exists())

    def test_expiry_and_closed_pr_purge_retained_archive(self):
        self.contend(BlockingIOError())
        with patch.object(self.host.time, 'time', return_value=self.host.time.time() + 601):
            self.host.prune_retry_cache({173: HEAD})
        self.assertFalse((self.cache / 'preview.tar').exists())
        self.contend(BlockingIOError())
        self.host.prune_retry_cache({})
        self.assertFalse((self.cache / 'preview.tar').exists())


if __name__ == '__main__':
    unittest.main()
