"""Reconcile one authorized Tailscale-only preview on the preview host."""
import fcntl
import gzip
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import stat
import subprocess
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile


REPO = "Itakello/mstefan-dev"
INSTALL = Path(__file__).resolve().parent
STATE = Path("/var/lib/mstefan_private_previews")
CONFIG = Path("/etc/mstefan-private-previews/activation.json")
HEAD = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}\Z")
OWNER = "dev.mstefan.private-preview"
LEASE = 600
MAX_IMAGE_BYTES = 3 * 1024**3


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


class SocketHTTP(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("127.0.0.1", timeout=3)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(str(self.path))


def command(*args, data=None, env=None, timeout=25):
    return subprocess.run(args, input=data, env=env, check=True, timeout=timeout, capture_output=True).stdout


def safe_config():
    metadata = CONFIG.lstat()
    if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != 0 or metadata.st_mode & 0o022:
        raise ValueError("Unsafe activation file")
    config = json.loads(CONFIG.read_text())
    if (
        config.keys() != {"pr", "expires_at", "tool_image", "proxy_gid"}
        or type(config["pr"]) is not int
        or not 0 < config["pr"] < 1_000_000
        or type(config["expires_at"]) is not int
        or config["expires_at"] > time.time() + 7 * 86400
        or not DIGEST.fullmatch(config["tool_image"])
        or type(config["proxy_gid"]) is not int
        or config["proxy_gid"] < 1
    ):
        raise ValueError("Invalid preview activation")
    return config


def atomic_json(path, value, gid=0, mode=0o600):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            os.fchown(handle.fileno(), 0, gid)
            os.fchmod(handle.fileno(), mode)
            json.dump(value, handle)
            handle.flush()
            os.fsync(handle.fileno())
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def read_json(path):
    return json.loads(path.read_text()) if path.exists() else None


def git_request(path, token, method="GET", document=None):
    request = urllib.request.Request(
        f"https://api.github.com/repos/{REPO}{path}",
        method=method,
        headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
                 "Content-Type": "application/json"},
        data=None if document is None else json.dumps(document).encode(),
    )
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=20) as response:
        return json.load(response)


def download_image(artifact, token):
    if not HEAD.fullmatch(artifact["head"]) or not DIGEST.fullmatch(artifact["digest"]):
        raise ValueError("Invalid artifact")
    if type(artifact["id"]) is not int or artifact["id"] < 1 or not 0 < artifact["size"] <= 750 * 1024**2:
        raise ValueError("Artifact bounds exceeded")
    try:
        git_request(f"/actions/artifacts/{artifact['id']}/zip", token)
        raise ValueError("Expected artifact redirect")
    except urllib.error.HTTPError as error:
        if error.code != 302:
            raise
        url = error.headers["Location"]
    redirect = urllib.parse.urlsplit(url)
    if redirect.scheme != "https" or not (redirect.hostname or "").endswith(".blob.core.windows.net"):
        raise ValueError("Unknown artifact store")

    docker_dir = command("docker", "info", "--format", "{{.DockerRootDir}}").decode().strip()
    if not docker_dir.startswith("/") or min(shutil.disk_usage(path).free
        for path in ("/var/tmp", docker_dir)) < 8 * 1024**3:
        raise ValueError("Insufficient preview image disk headroom")
    with tempfile.TemporaryDirectory(prefix="preview-download-", dir="/var/tmp") as temp:
        archive = Path(temp) / "preview.zip"
        digest = hashlib.sha256()
        length = 0
        opener = urllib.request.build_opener(NoRedirect())
        with opener.open(url, timeout=40) as response, archive.open("wb") as out:
            while chunk := response.read(1024**2):
                length += len(chunk)
                if length > artifact["size"]:
                    raise ValueError("Unexpected artifact length")
                digest.update(chunk)
                out.write(chunk)
        if length != artifact["size"] or "sha256:" + digest.hexdigest() != artifact["digest"]:
            raise ValueError("Artifact integrity mismatch")

        image = Path(temp) / "preview.tar"
        with zipfile.ZipFile(archive) as zipped:
            if zipped.namelist() != ["preview-image.tar.gz"]:
                raise ValueError("Unexpected image archive")
            with zipped.open("preview-image.tar.gz") as packaged, gzip.GzipFile(fileobj=packaged) as unpacked:
                with image.open("wb") as output:
                    if copy_bounded(unpacked, output) == 0:
                        raise ValueError("Empty image archive")
        tag = "mstefan-dev-preview:" + artifact["head"]
        with tarfile.open(image, mode="r:") as exported:
            manifest = exported.getmember("manifest.json")
            if not manifest.isfile() or manifest.size > 32_768:
                raise ValueError("Unexpected Docker image manifest")
            entries = json.load(exported.extractfile(manifest))
            if len(entries) != 1 or entries[0].get("RepoTags") != [tag]:
                raise ValueError("Unexpected Docker image tag")
        command("docker", "load", "--input", str(image), timeout=120)
    raw = command("docker", "image", "inspect", "--format", "{{json .}}", tag)
    loaded = json.loads(raw)
    if loaded["Config"]["Labels"].get("org.opencontainers.image.revision") != artifact["head"]:
        raise ValueError("Loaded image revision mismatch")
    if (loaded["Config"]["User"] not in {"node", "1000"}
        or loaded["Config"].get("Volumes") or not DIGEST.fullmatch(loaded["Id"])):
        raise ValueError("Unsafe preview image")
    return loaded["Id"]


def copy_bounded(source, target):
    length = 0
    while chunk := source.read(1024**2):
        length += len(chunk)
        if length > MAX_IMAGE_BYTES:
            raise ValueError("Image exceeds unpacked limit")
        target.write(chunk)
    return length


class Pilot:
    def __init__(self, config, token):
        self.config = config
        self.token = token
        self.number = config["pr"]
        self.key = f"pr-{self.number}"
        self.directory = STATE / "sockets" / self.key
        self.manifest = STATE / f"{self.key}.json"
        self.deployment = STATE / f"{self.key}.deployment.json"
        self.hostname = f"{self.key}.preview.mstefan.dev"

    def resolve(self):
        tool = self.config["tool_image"]
        env = dict(os.environ, GITHUB_TOKEN=self.token)
        raw = command("docker", "run", "--rm", "--pull", "never", "--memory", "128m",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--mount", f"type=bind,source={INSTALL},target=/opt/preview,readonly",
            "--entrypoint", "node", "-e", "GITHUB_TOKEN", tool,
            "/opt/preview/private-artifact.mjs", str(self.number), env=env, timeout=80)
        return json.loads(raw)

    def children(self):
        ids = command("docker", "ps", "-aq", "--filter", f"label={OWNER}={self.key}").decode().split()
        if len(ids) > 3:
            raise ValueError("Preview container bound exceeded")
        rows = json.loads(command("docker", "inspect", *ids)) if ids else []
        for child in rows:
            head = child["Config"]["Labels"].get(f"{OWNER}.head", "")
            if not HEAD.fullmatch(head) or child["Name"] != f"/mstefan-preview-{self.key}-{head}":
                raise ValueError("Preview ownership mismatch")
            if child["HostConfig"]["NetworkMode"] != "none" or child["HostConfig"]["PortBindings"]:
                raise ValueError("Preview networking changed")
        return rows

    def drop_children(self, keep=None):
        for child in self.children():
            head = child["Config"]["Labels"][f"{OWNER}.head"]
            if head != keep:
                if child["State"]["Running"]:
                    command("docker", "stop", "-t", "5", child["Id"])
                else:
                    command("docker", "rm", child["Id"])
                shutil.rmtree(self.directory / head, ignore_errors=True)

    def image_proof(self, head):
        return STATE / f"{self.key}-{head}.image.json"

    def cached_image(self, head):
        proof = read_json(self.image_proof(head))
        if not proof:
            return None
        try:
            actual = command("docker", "image", "inspect", "--format",
                             "{{.Id}}", f"mstefan-dev-preview:{head}").decode().strip()
        except subprocess.CalledProcessError:
            return None
        if actual != proof["image"] or not DIGEST.fullmatch(actual):
            raise ValueError("Preview image ownership changed")
        return actual

    def drop_images(self, keep=None):
        for proof in STATE.glob(f"{self.key}-*.image.json"):
            head = proof.name.removeprefix(f"{self.key}-").removesuffix(".image.json")
            if not HEAD.fullmatch(head) or head == keep:
                continue
            image = self.cached_image(head)
            if image:
                users = command("docker", "ps", "-aq", "--filter", f"ancestor={image}").strip()
                if users:
                    continue
                command("docker", "image", "rm", f"mstefan-dev-preview:{head}", timeout=90)
            proof.unlink()

    def start(self, head, image):
        target = self.directory / head
        # A crash can leave a socket directory after Docker has removed its container.
        if target.exists():
            shutil.rmtree(target)
        target.mkdir(mode=0o2750)
        # The app gets one writable directory during bootstrap. Seal it before serving requests.
        os.chown(target, 1000, self.config["proxy_gid"])
        target.chmod(0o2750)
        env = dict(os.environ, PAYLOAD_SECRET=secrets.token_hex(32))
        command("docker", "run", "-d", "--rm", "--pull", "never",
            "--name", f"mstefan-preview-{self.key}-{head}",
            "--label", f"{OWNER}={self.key}", "--label", f"{OWNER}.head={head}",
            "--network", "none", "--user", "1000:1000", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--cpus", "1", "--memory", "768m", "--pids-limit", "128", "--read-only",
            "--log-driver", "json-file", "--log-opt", "max-size=5m", "--log-opt", "max-file=2",
            "--tmpfs", "/data:rw,nosuid,nodev,noexec,uid=1000,gid=1000,mode=0700,size=96m",
            "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,uid=1000,gid=1000,mode=0700,size=64m",
            "--tmpfs", "/app/.next/cache:rw,nosuid,nodev,noexec,uid=1000,gid=1000,mode=0700,size=48m",
            "--mount", f"type=bind,source={target},target=/run/preview",
            "--mount", f"type=bind,source={INSTALL / 'private-start.mjs'},target=/run/private-start.mjs,readonly",
            "--entrypoint", "node", "-e", "PAYLOAD_SECRET", "-e", "SITE_DEPLOYMENT=private",
            image, "/run/private-start.mjs", env=env)
        for _ in range(35):
            if self.healthy(head):
                os.chown(target, 0, self.config["proxy_gid"])
                target.chmod(0o750)
                socket_path = target / "http.sock"
                if not stat.S_ISSOCK(socket_path.lstat().st_mode):
                    raise ValueError("Invalid preview socket")
                os.chown(socket_path, 0, self.config["proxy_gid"], follow_symlinks=False)
                if self.healthy(head):
                    return
                raise ValueError("Sealed socket is unavailable")
            time.sleep(1)
        raise ValueError("Preview did not become healthy")

    def healthy(self, head):
        for locale in ("en", "it"):
            client = SocketHTTP(self.directory / head / "http.sock")
            try:
                client.request("HEAD", f"/{locale}/about", headers={"Host": self.hostname})
                if client.getresponse().status != 200:
                    return False
            except OSError:
                return False
            finally:
                client.close()
        return True

    def owned_deployments(self, head=None):
        env_name = f"{self.key}-private-preview"
        where = f"environment={env_name}&per_page=20"
        if head:
            where += f"&sha={head}"
        rows = git_request("/deployments?" + where, self.token)
        owned = []
        for row in rows:
            revision = row.get("sha")
            if not isinstance(revision, str) or not HEAD.fullmatch(revision):
                continue
            payload = row.get("payload")
            if isinstance(payload, str):
                try:
                    payload = json.loads(payload)
                except ValueError:
                    continue
            if row.get("environment") == env_name and payload == {
                "purpose": OWNER, "pr": self.number, "head": revision,
            } and type(row.get("id")) is int and row["id"] > 0:
                owned.append(row)
        return owned

    def deployment_status(self, head=None):
        seen = read_json(self.deployment)
        if head is None:
            for deploy in self.owned_deployments():
                url = f"/deployments/{deploy['id']}/statuses"
                existing = git_request(url + "?per_page=1", self.token)
                if not existing or existing[0].get("state") != "inactive":
                    git_request(url, self.token, "POST", {"state":"inactive"})
            self.deployment.unlink(missing_ok=True)
            return
        if seen and seen["head"] == head and seen.get("ready"):
            return
        if seen and seen["head"] != head:
            self.deployment_status()
            seen = None
        matches = self.owned_deployments(head)
        if len(matches) > 1:
            raise ValueError("Ambiguous preview deployment")
        if seen and (not matches or matches[0]["id"] != seen["id"]):
            raise ValueError("Preview deployment record changed")
        deploy = matches[0] if matches else git_request("/deployments", self.token, "POST", {
            "ref": head, "environment": f"{self.key}-private-preview",
            "payload": {"purpose": OWNER, "pr": self.number, "head": head},
            "auto_merge": False, "required_contexts": [],
            "transient_environment": True, "production_environment": False,
        })
        if deploy.get("sha") != head or type(deploy.get("id")) is not int or deploy["id"] < 1:
            raise ValueError("Preview deployment identity mismatch")
        record = {"id": deploy["id"], "head": head, "ready": False}
        atomic_json(self.deployment, record)
        statuses = f"/deployments/{deploy['id']}/statuses"
        existing = git_request(statuses + "?per_page=1", self.token)
        url = f"https://{self.hostname}/en/about"
        if not existing or existing[0].get("state") != "success" or existing[0].get("environment_url") != url:
            git_request(statuses, self.token, "POST", {
                "state":"success", "environment_url": url,
                "description": "Private preview over Tailscale",
            })
        atomic_json(self.deployment, dict(record, ready=True))

    def withdraw(self):
        self.manifest.unlink(missing_ok=True)
        self.drop_children()
        self.drop_images()
        self.deployment_status()

    def serve(self, head):
        valid_until = min(self.config["expires_at"], int(time.time()) + LEASE)
        previous = read_json(self.manifest)
        atomic_json(self.manifest, {"head": head, "expiresAt": valid_until * 1000},
                    gid=self.config["proxy_gid"], mode=0o640)
        try:
            for locale in ("en", "it"):
                client = http.client.HTTPConnection("127.0.0.1", 3150, timeout=4)
                try:
                    client.request("HEAD", f"/{locale}/about", headers={"Host": self.hostname})
                    response = client.getresponse()
                    if response.status != 200 or response.getheader("X-Preview-Revision") != head:
                        raise ValueError("Private gateway smoke check failed")
                finally:
                    client.close()
        except Exception:
            if previous and previous["expiresAt"] > time.time() * 1000:
                atomic_json(self.manifest, previous, gid=self.config["proxy_gid"], mode=0o640)
                self.drop_children(keep=previous["head"])
            else:
                self.manifest.unlink(missing_ok=True)
                self.drop_children()
            raise
        self.drop_children(keep=head)
        self.drop_images(keep=head)
        self.deployment_status(head)

    def reconcile(self):
        if self.config["expires_at"] <= time.time():
            self.withdraw()
            return "expired"
        desired = self.resolve()
        if desired["state"] == "withdraw":
            self.withdraw()
            return "withdrawn"
        live = read_json(self.manifest)
        head = desired.get("head")
        if not isinstance(head, str) or not HEAD.fullmatch(head):
            raise ValueError("Invalid resolved commit")
        if live and live["head"] == head and self.healthy(head):
            self.serve(head)
            return "current"
        if desired["state"] not in {"pending", "ready"}:
            raise ValueError("Unknown artifact state")
        image = self.cached_image(head)
        if image is None and desired["state"] == "pending":
            return "waiting for trusted artifact"
        old = live["head"] if live and self.healthy(live["head"]) else None
        if old is None:
            self.manifest.unlink(missing_ok=True)
        self.drop_children(keep=old)
        if image is None:
            image = download_image(desired, self.token)
            atomic_json(self.image_proof(head), {"image": image, "digest": desired["digest"]})
        try:
            self.start(head, image)
            if self.config["expires_at"] <= time.time():
                self.withdraw()
                return "expired during build"
            updated = self.resolve()
            if updated["state"] == "withdraw":
                self.withdraw()
                return "withdrawn during build"
            if updated.get("head") != head or updated["state"] not in {"ready", "pending"}:
                self.drop_children(keep=old)
                self.drop_images(keep=old)
                return "PR moved during build"
        except Exception:
            self.drop_children(keep=old)
            shutil.rmtree(self.directory / head, ignore_errors=True)
            raise
        self.serve(head)
        return "ready"


def verify_socket_storage():
    path = STATE / "sockets"
    info = command("findmnt", "--mountpoint", str(path), "--noheadings", "--output", "FSTYPE").decode().strip()
    quota = os.statvfs(path)
    if (info != "tmpfs" or quota.f_blocks * quota.f_frsize > 16 * 1024**2
        or not 0 < quota.f_files <= 256):
        raise ValueError("Unbounded preview socket directory")


def main():
    cfg = safe_config()
    verify_socket_storage()
    token = (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "github-token").read_text().strip()
    if not token:
        raise ValueError("Empty GitHub credential")
    with (STATE / "reconcile.lock").open("a") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        pilot = Pilot(cfg, token)
        for path in (STATE / "sockets", pilot.directory):
            path.mkdir(exist_ok=True, mode=0o750)
            os.chown(path, 0, cfg["proxy_gid"])
            path.chmod(0o750)
        print(f"Private preview {pilot.key}: {pilot.reconcile()}")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Provider bodies, command arguments and signed download URLs stay out of logs.
        print(f"Private preview reconciliation failed: {type(error).__name__}")
        raise SystemExit(1)
