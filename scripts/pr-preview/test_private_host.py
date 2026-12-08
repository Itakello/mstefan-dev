import importlib.util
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
        for method in ("resolve", "healthy", "withdraw", "drop_children", "start", "serve"):
            setattr(self.pilot, method, getattr(self.effects, method))
        self.artifact = {"state": "ready", "head": "a" * 40}
        self.effects.healthy.return_value = False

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
        with patch.object(host, "download_image", return_value="image"):
            self.assertEqual(self.pilot.reconcile(), "PR moved during build")
        self.effects.start.assert_called_once_with(self.artifact["head"], "image")
        self.effects.serve.assert_not_called()

    def test_withdrawal_mid_build_never_publishes_the_new_route(self):
        self.effects.resolve.side_effect = [self.artifact, {"state": "withdraw"}]
        with patch.object(host, "download_image", return_value="image"):
            self.assertEqual(self.pilot.reconcile(), "withdrawn during build")
        self.effects.withdraw.assert_called_once()
        self.effects.serve.assert_not_called()

    def test_lease_has_a_hard_end_without_a_provider_read(self):
        self.config["expires_at"] = 0
        self.assertEqual(self.pilot.reconcile(), "expired")
        self.effects.resolve.assert_not_called()
        self.effects.withdraw.assert_called_once()


if __name__ == "__main__":
    unittest.main()
