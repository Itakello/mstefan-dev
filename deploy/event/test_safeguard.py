import os
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch, call

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'payload-production'))
import safeguard  # noqa: E402


class RestoreProofTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name).resolve()
        self.data, self.out = root / 'data', root / 'out'
        self.data.mkdir()
        self.out.mkdir(mode=0o700)
        (self.data / '.payload-media').mkdir()
        (self.data / '.payload-media' / 'photo.jpg').write_bytes(b'jpeg')
        with closing(sqlite3.connect(self.data / '.payload-local.db')) as db:
            db.execute('create table payload_migrations (name text)')
            db.executemany('insert into payload_migrations values (?)', [('dev',), ('20260917_initial',)])
            db.commit()

    def archive(self):
        return Path(safeguard.backup.backup(self.data, self.out, 'run', runtime_stopped=True)['archive'])

    def test_restored_archive_reports_migrations(self):
        with tempfile.TemporaryDirectory(dir=self.out) as scratch:
            self.assertEqual(safeguard.restore_proof(self.archive(), Path(scratch)), ['20260917_initial'])

    def test_corrupted_member_is_refused(self):
        archive = self.archive()
        raw = bytearray(archive.read_bytes())
        offset = raw.index(b'jpeg')
        raw[offset:offset + 4] = b'JPEG'
        archive.write_bytes(raw)
        with tempfile.TemporaryDirectory(dir=self.out) as scratch, self.assertRaises(safeguard.Blocked):
            safeguard.restore_proof(archive, Path(scratch))


class RetentionTests(unittest.TestCase):
    def test_keeps_five_data_backups_without_retiring_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)
            for index in range(7):
                archive = output / f'payload-{index}.tar'
                archive.write_bytes(b'backup')
                os.utime(archive, (index, index))
            (output / 'other.tar').write_bytes(b'keep')
            with patch.object(safeguard, 'OUTPUT', output), patch.object(safeguard, 'docker') as docker:
                safeguard.prune_backups()
            self.assertEqual({path.name for path in output.iterdir()},
                             {f'payload-{index}.tar' for index in range(2, 7)} | {'other.tar'})
            docker.assert_not_called()

    def test_safeguard_tags_current_image_and_reports_retention_owner(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)
            archive = output / 'payload-current.tar'
            archive.write_bytes(b'verified backup')
            image_id = 'sha256:' + 'a' * 64
            deployment = 'dep_current'

            def docker(*args):
                if args[:2] == ('volume', 'inspect'):
                    return str(output)
                if args[:3] == ('inspect', '--format', '{{.Image}}'):
                    return image_id
                return ''

            with patch.object(safeguard, 'OUTPUT', output), \
                    patch.object(safeguard, 'read_activation', return_value={}), \
                    patch.object(safeguard, 'storage_config'), \
                    patch.object(safeguard, 'running_deployment', return_value=(deployment, 'container')), \
                    patch.object(safeguard, 'docker', side_effect=docker) as cli, \
                    patch.object(safeguard.backup, 'backup', return_value={'archive': str(archive)}), \
                    patch.object(safeguard, 'restore_proof', return_value=['initial']):
                result = safeguard.safeguard()
            self.assertIn(call('tag', image_id, 'mstefan/payload-retained:' + deployment), cli.call_args_list)
            self.assertFalse(any(c.args[0] in ('rmi', 'images') for c in cli.call_args_list))
            self.assertEqual(result['image'], 'mstefan/payload-retained:' + deployment)
            self.assertEqual(result['imageRetentionOwner'], 'docker-versioned-image-retention')
            self.assertTrue(archive.exists())


if __name__ == '__main__':
    unittest.main()
