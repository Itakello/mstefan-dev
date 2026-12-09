import importlib.util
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

    def test_recover_current_head_from_verified_image_after_artifact_expires(self):
        pending = {"state": "pending", "head": self.artifact["head"]}
        self.effects.resolve.return_value = pending
        self.effects.cached_image.return_value = "image"
        with patch.object(host, "download_image") as download:
            self.assertEqual(self.pilot.reconcile(), "ready")
            download.assert_not_called()
        self.effects.start.assert_called_once_with(self.artifact["head"], "image")
        self.effects.serve.assert_called_once_with(self.artifact["head"])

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


if __name__ == "__main__":
    unittest.main()
