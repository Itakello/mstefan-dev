import importlib.util
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('publisher', Path(__file__).with_name('publish-private-image.py'))
publisher = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(publisher)


class PublisherTests(unittest.TestCase):
    def test_publisher_concurrency_is_scoped_to_its_destination_pr_and_head(self):
        workflow = (Path(__file__).resolve().parents[2] / '.github/workflows/publish-private-preview-image.yml').read_text()
        group = next(line.strip() for line in workflow.splitlines() if line.strip().startswith('group:'))
        self.assertEqual(group, 'group: private-preview-ghcr-publisher-${{ github.event.workflow_run.display_title }}')
        self.assertIn('cancel-in-progress: false', workflow)

    def test_publisher_checks_out_its_own_trusted_workflow_run_revision(self):
        workflow = (Path(__file__).resolve().parents[2] / '.github/workflows/publish-private-preview-image.yml').read_text()
        self.assertIn('ref: ${{ github.sha }}', workflow)
        self.assertNotIn('ref: ${{ github.event.workflow_run.head_sha }}', workflow)

    def test_dispatch_binds_exact_head(self):
        head = 'a' * 40
        run = {'id': 12, 'head_sha': 'b' * 40, 'head_branch': 'master', 'event': 'workflow_dispatch',
               'conclusion': 'success', 'status': 'completed', 'repository': {'full_name': publisher.REPO, 'id': 1036248352},
               'head_repository': {'full_name': publisher.REPO, 'id': 1036248352}, 'path': '.github/workflows/private-preview-image.yml',
               'pull_requests': [], 'display_title': 'private-preview-pr-173-' + head}
        result = subprocess.CompletedProcess([], 0, json.dumps({'state': 'ready', 'head': head}), '')
        with patch.object(publisher, 'github', return_value=run), patch.object(publisher.subprocess, 'run', return_value=result):
            self.assertEqual(publisher.resolve({'workflow_run': run})['head'], head)
        result.stdout = json.dumps({'state': 'ready', 'head': 'c' * 40})
        with patch.object(publisher, 'github', return_value=run), patch.object(publisher.subprocess, 'run', return_value=result):
            with self.assertRaises(ValueError): publisher.resolve({'workflow_run': run})

    def test_exact_image_and_remote_digest_proof_without_execution(self):
        manifest = b'{"schemaVersion":2}'
        receipt = {'image': publisher.PACKAGE + ':pr-173-' + 'a' * 40,
                   'imageDigest': 'sha256:' + hashlib.sha256(manifest).hexdigest()}
        missing = subprocess.CompletedProcess([], 1, b'', b'manifest unknown')
        good = subprocess.CompletedProcess([], 0, manifest, b'')
        with patch.object(publisher.subprocess, 'run', side_effect=[missing, good, good]) as run:
            publisher.publish(receipt, Path('/tmp/test'))
        self.assertIn('--preserve-digests', run.call_args_list[1].args[0])
        self.assertIn('--all', run.call_args_list[1].args[0])
        self.assertTrue(all(call.args[0][0] == 'skopeo' for call in run.call_args_list))

    def test_existing_tag_mismatch_fails_without_overwriting(self):
        receipt = {'image': 'registry/test:fixed', 'imageDigest': 'sha256:' + 'b' * 64}
        present = subprocess.CompletedProcess([], 0, b'different manifest', b'')
        with patch.object(publisher.subprocess, 'run', return_value=present) as run:
            with self.assertRaises(ValueError):
                publisher.publish(receipt, Path('/tmp/test'))
        self.assertEqual(len(run.call_args_list), 2)
        self.assertTrue(all('copy' not in call.args[0] for call in run.call_args_list))

    def test_registry_auth_failure_never_authorizes_push(self):
        denied = subprocess.CompletedProcess([], 1, b'', b'authentication denied')
        with patch.object(publisher.subprocess, 'run', return_value=denied) as run:
            with self.assertRaises(ValueError):
                publisher.publish({'image': 'registry/test:fixed'}, Path('/tmp/test'))
        run.assert_called_once()

    def test_registry_failures_report_only_fixed_categories(self):
        missing = subprocess.CompletedProcess([], 1, b'', b'manifest unknown')
        present = subprocess.CompletedProcess([], 0, b'{}', b'')
        for prior, stage, diagnostic, category in (
            ([], 'Tag lookup', b'name unknown', 'unknown repository'),
            ([missing], 'OCI copy', b'cannot preserve digest', 'digest preservation failed'),
            ([present], 'Final digest lookup', b'authentication denied', 'authorization refused'),
            ([missing], 'OCI copy', b'opaque response', 'unclassified registry error'),
        ):
            with self.subTest(stage=stage, category=category):
                failed = subprocess.CompletedProcess([], 1, b'', diagnostic + b' sensitive-value')
                with patch.object(publisher.subprocess, 'run', side_effect=[*prior, failed]) as run:
                    with self.assertRaises(publisher.RegistryFailure) as result:
                        publisher.publish({'image': 'registry/test:fixed'}, Path('/tmp/test'))
                self.assertEqual(str(result.exception), f'{stage}: {category}')
                self.assertEqual(run.call_count, len(prior) + 1)

    def test_registry_launch_and_timeout_failures_are_sanitized(self):
        for failure, category in ((OSError('sensitive-value'), 'could not start skopeo'),
                                  (subprocess.TimeoutExpired('sensitive-value', 60), 'timed out')):
            with self.subTest(category=category), patch.object(publisher.subprocess, 'run', side_effect=failure):
                with self.assertRaises(publisher.RegistryFailure) as result:
                    publisher.publish({'image': 'registry/test:fixed'}, Path('/tmp/test'))
                self.assertEqual(str(result.exception), f'Tag lookup: {category}')

    def test_untrusted_or_ambiguous_build_run_is_rejected(self):
        run = {'id': 42, 'head_sha': 'a' * 40, 'event': 'pull_request', 'conclusion': 'success',
               'status': 'completed', 'repository': {'full_name': publisher.REPO, 'id': 1036248352},
               'head_repository': {'full_name': publisher.REPO, 'id': 1036248352},
               'path': '.github/workflows/private-preview-image.yml', 'pull_requests': []}
        with patch.object(publisher, 'github', return_value=run), patch.object(publisher.subprocess, 'run') as execute:
            with self.assertRaises(ValueError):
                publisher.resolve({'workflow_run': {'id': 42, 'head_sha': 'a' * 40}})
        execute.assert_not_called()

    def test_oci_archive_creates_parents_before_blobs_without_changing_content(self):
        head = 'a' * 40
        blob = b'{"schemaVersion":2}'
        digest = hashlib.sha256(blob).hexdigest()
        path = 'blobs/sha256/' + digest
        index = json.dumps({'manifests': [{'digest': 'sha256:' + digest}]}).encode()
        manifest = json.dumps([{'RepoTags': ['mstefan-dev-preview:' + head]}]).encode()
        config = {'Labels': {'org.opencontainers.image.revision': head}, 'User': 'node'}
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / 'source.tar'
            destination = Path(temp) / 'target.tar'
            with tarfile.open(source, 'w') as archive:
                for name, data in [('manifest.json', manifest), (path, blob), ('index.json', index)]:
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    archive.addfile(member, io.BytesIO(data))
            with patch.object(publisher, 'archive_image_id', return_value=('sha256:' + digest, config, 0)):
                self.assertEqual(publisher.prepare_oci(source, destination, head), 'sha256:' + digest)
            with tarfile.open(destination) as archive:
                self.assertEqual(archive.getnames(), ['oci-layout', 'blobs', 'blobs/sha256', path, 'index.json'])
                for name in ('blobs', 'blobs/sha256'):
                    self.assertTrue(archive.getmember(name).isdir())
                self.assertEqual(archive.extractfile(path).read(), blob)
                self.assertEqual(archive.extractfile('index.json').read(), index)

    def test_image_metadata_checks_precede_writing_oci_archive(self):
        head = 'a' * 40
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / 'source.tar'
            destination = Path(temp) / 'target.tar'
            with tarfile.open(source, 'w') as archive:
                raw = json.dumps([{'RepoTags': ['mstefan-dev-preview:' + head], 'Config': 'config'}]).encode()
                member = tarfile.TarInfo('manifest.json')
                member.size = len(raw)
                archive.addfile(member, io.BytesIO(raw))
            with patch.object(publisher, 'archive_image_id', return_value=('sha256:' + 'b' * 64,
                    {'Labels': {'org.opencontainers.image.revision': head}, 'User': 'root'}, 0)):
                with self.assertRaises(ValueError):
                    publisher.prepare_oci(source, destination, head)
            self.assertFalse(destination.exists())


if __name__ == '__main__':
    unittest.main()
