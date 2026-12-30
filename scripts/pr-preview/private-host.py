"""Reconcile one authorized Tailscale-only preview on the preview host."""
import fcntl
import gzip
import hashlib
import http.client
import contextlib
import importlib.machinery
import importlib.util
import sys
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


REPO = "mstefan-dev/mstefan-dev"
INSTALL = Path(__file__).resolve().parent
STATE = Path("/var/lib/mstefan_private_previews")
CONFIG = Path("/etc/mstefan-private-previews/activation.json")
HEAD = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}\Z")
OWNER = "dev.mstefan.private-preview"
LEASE = 600
CONTINUE_QUEUE = 75
RETRY_TTL = 600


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
        not (
            (config.keys() == {"pr", "expires_at", "tool_image", "proxy_gid"}
             and type(config["pr"]) is int and 0 < config["pr"] < 1_000_000
             and type(config["expires_at"]) is int
             and config["expires_at"] <= time.time() + 7 * 86400)
            or (config.keys() == {"mode", "tool_image", "proxy_gid"} and config["mode"] in {"opt-in", "automatic", "disabled"})
        )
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


def image_headroom(allocation):
    path = Path("/var/lib/containerd")
    if (type(allocation) is not int or not 0 <= allocation <= MAX_IMAGE_ALLOCATION
        or not path.is_mount() or shutil.disk_usage(path).free < 16 * 1024**3 + allocation):
        raise ValueError("Insufficient containerd preview reserve")


@contextlib.contextmanager
def controller_lock():
    # The installed controller is the authority for the host queue and its lock.
    sys.dont_write_bytecode = True
    loader = importlib.machinery.SourceFileLoader("preview_ghcr_cache", "/usr/local/sbin/mstefan-ghcr-cache-retention")
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    sys.modules[loader.name] = module
    loader.exec_module(module)
    with Path(module.CONTROLLER_LOCK).open("r") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield module


class DownloadDeferred(Exception):
    pass


def check_download_slot():
    # Only sample availability. Release the lock before any network transfer.
    try:
        with controller_lock() as controller:
            if not controller.queue_idle():
                raise DownloadDeferred("queue_busy")
    except BlockingIOError as error:
        raise DownloadDeferred("lock_busy") from error


@contextlib.contextmanager
def image_load_lease():
    with controller_lock() as module:
        with module.idle_lease() as endpoint:
            if not endpoint:
                raise ValueError("Host build queue busy")
            yield endpoint


# Load the adjacent trusted helper when the script is imported by host tests too.
_validation_spec = importlib.util.spec_from_file_location("preview_image", INSTALL / "preview_image.py")
_validation = importlib.util.module_from_spec(_validation_spec)
_validation_spec.loader.exec_module(_validation)
archive_image_id = _validation.archive_image_id
runtime_child = _validation.runtime_child
image_allocation = _validation.image_allocation
MAX_IMAGE_BYTES = _validation.MAX_IMAGE_BYTES
MAX_IMAGE_ALLOCATION = _validation.MAX_IMAGE_ALLOCATION
_registry_spec = importlib.util.spec_from_file_location("registry_image", INSTALL / "registry_image.py")
_registry = importlib.util.module_from_spec(_registry_spec)
_registry_spec.loader.exec_module(_registry)
_snapshot_spec = importlib.util.spec_from_file_location("public_snapshot", INSTALL / "public_snapshot.py")
_snapshot = importlib.util.module_from_spec(_snapshot_spec)
_snapshot_spec.loader.exec_module(_snapshot)


def prepare_load_proof(exported, entry, head, artifact_digest, proof_path, expected_image=None, local_tag=None):
    image, config, allocation = archive_image_id(exported, entry, head, local_tag=local_tag)
    if expected_image is not None and image != expected_image:
        raise ValueError("Registry root differs from verified publication")
    if (config.get("Labels", {}).get("org.opencontainers.image.revision") != head
        or config.get("User") not in {"node", "1000"} or config.get("Volumes")):
        raise ValueError("Unsafe preview image configuration")
    record_load_proof(image, head, artifact_digest, proof_path, local_tag)
    return allocation


def record_load_proof(image, head, artifact_digest, proof_path, local_tag):
    # Refuse to replace a tag whose identity was not established by this artifact.
    tag = local_tag or "mstefan-dev-preview:" + head
    rows = command("docker", "image", "ls", "--no-trunc", "--format", "{{.ID}}", tag).decode().split()
    if rows and rows != [image]:
        raise ValueError("Preview image tag already owned")
    previous = read_json(proof_path)
    proof = {"image": image, "digest": artifact_digest}
    if previous is not None and previous != proof:
        raise ValueError("Preview load proof changed")
    atomic_json(proof_path, proof)


def retry_cache_metadata():
    directory = STATE / "verified-download"
    if not directory.exists() and not directory.is_symlink():
        return None
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise ValueError("Unsafe verified download directory")
    if any(path.name not in {"preview.tar", "receipt.json", "receipt.tmp"} for path in directory.iterdir()):
        raise ValueError("Unexpected verified download contents")
    receipt = directory / "receipt.json"
    if not receipt.exists():
        return None
    info = receipt.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077
        or not 0 < info.st_size <= 16384):
        raise ValueError("Unsafe verified download receipt")
    return read_json(receipt)


def clear_retry_cache():
    directory = STATE / "verified-download"
    if directory.exists() or directory.is_symlink():
        info = directory.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
            raise ValueError("Unsafe verified download directory")
        if any(path.name not in {"preview.tar", "receipt.json", "receipt.tmp"} for path in directory.iterdir()):
            raise ValueError("Unexpected verified download contents")
        for name in ("receipt.tmp", "receipt.json", "preview.tar"):
            (directory / name).unlink(missing_ok=True)
        directory.rmdir()


def prune_retry_cache(heads=None):
    try:
        receipt = retry_cache_metadata()
    except (ValueError, OSError):
        clear_retry_cache()
        raise
    if receipt is None:
        clear_retry_cache()
        return
    if (not isinstance(receipt, dict)
        or receipt.keys() != {"identity", "expires_at", "checksum", "allocation"}
        or not isinstance(receipt["identity"], dict)
        or type(receipt["expires_at"]) is not int
        or receipt["expires_at"] <= time.time()
        or receipt["expires_at"] > time.time() + RETRY_TTL
        or (heads is not None and heads.get(receipt["identity"].get("pr")) != receipt["identity"].get("head"))):
        clear_retry_cache()


def retry_identity(artifact, tag):
    return {key: artifact[key] for key in ("pr", "head", "digest", "imageDigest")} | {"tag": tag}


def archive_checksum(path):
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077
        or not 0 < info.st_size <= MAX_IMAGE_BYTES):
        raise ValueError("Unsafe verified download archive")
    checksum = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024**2):
            checksum.update(chunk)
    return "sha256:" + checksum.hexdigest()


def read_retry_cache(artifact, tag):
    prune_retry_cache()
    receipt = retry_cache_metadata()
    if receipt is None:
        return None
    if receipt["identity"] != retry_identity(artifact, tag):
        clear_retry_cache()
        return None
    try:
        if (type(receipt["allocation"]) is not int or not 0 <= receipt["allocation"] <= MAX_IMAGE_ALLOCATION
            or not isinstance(receipt["checksum"], str) or not DIGEST.fullmatch(receipt["checksum"])
            or archive_checksum(STATE / "verified-download" / "preview.tar") != receipt["checksum"]):
            raise ValueError("Verified download integrity mismatch")
    except Exception:
        clear_retry_cache()
        raise
    print(f"Private preview archive reused pr={artifact['pr']} head={artifact['head']}", flush=True)
    return receipt


def save_retry_cache(image, artifact, tag, allocation):
    directory = image.parent
    image.chmod(0o600)
    receipt = {"identity": retry_identity(artifact, tag), "expires_at": int(time.time()) + RETRY_TTL,
               "checksum": archive_checksum(image), "allocation": allocation}
    # A fixed staging name lets the next cycle discard an interrupted write.
    staging = directory / "receipt.tmp"
    with staging.open("x") as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(receipt, stream)
        stream.flush()
        os.fsync(stream.fileno())
    staging.replace(directory / "receipt.json")


@contextlib.contextmanager
def registry_staging(cached):
    directory = STATE / "verified-download"
    if not cached:
        directory.mkdir(mode=0o700)
    try:
        yield directory
    finally:
        # An interrupted download has no receipt and is pruned on the next cycle.
        if directory.exists() and not (directory / "receipt.json").exists():
            clear_retry_cache()


def download_image(artifact, token, *, persistent=False, proof_path=None, local_tag=None):
    if not HEAD.fullmatch(artifact["head"]) or not DIGEST.fullmatch(artifact["digest"]):
        raise ValueError("Invalid artifact")
    if type(artifact["id"]) is not int or artifact["id"] < 1 or not 0 < artifact["size"] <= 750 * 1024**2:
        raise ValueError("Artifact bounds exceeded")
    cacheable = persistent and artifact.get("source") == "registry"
    tag = local_tag if artifact.get("source") == "registry" and local_tag else "mstefan-dev-preview:" + artifact["head"]
    cached = read_retry_cache(artifact, tag) if cacheable else None
    if persistent and not cached:
        check_download_slot()
    if artifact.get("source") != "registry":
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

    if persistent:
        image_headroom(0)
    scratch = STATE if cacheable else Path("/var/tmp")
    docker_dir = command("docker", "info", "--format", "{{.DockerRootDir}}").decode().strip()
    if not docker_dir.startswith("/") or shutil.disk_usage(docker_dir).free < 8 * 1024**3:
        raise ValueError("Insufficient Docker image disk headroom")
    if not cached and shutil.disk_usage(scratch).free < 8 * 1024**3:
        raise ValueError("Insufficient preview image disk headroom")
    staging = registry_staging(cached) if cacheable else tempfile.TemporaryDirectory(prefix="preview-download-", dir=scratch)
    with staging as temp:
        image = Path(temp) / "preview.tar"
        if cached:
            allocation = cached["allocation"]
            try:
                record_load_proof(artifact["imageDigest"], artifact["head"], artifact["digest"], proof_path, tag)
            except Exception:
                clear_retry_cache()
                raise
        elif artifact.get("source") == "registry":
            _registry.download_registry_image(artifact, image, local_tag=local_tag)
        else:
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

            with zipfile.ZipFile(archive) as zipped:
                if zipped.namelist() != ["preview-image.tar.gz"]:
                    raise ValueError("Unexpected image archive")
                with zipped.open("preview-image.tar.gz") as packaged, gzip.GzipFile(fileobj=packaged) as unpacked:
                    with image.open("wb") as output:
                        if copy_bounded(unpacked, output) == 0:
                            raise ValueError("Empty image archive")
        if not cached:
            with tarfile.open(image, mode="r:") as exported:
                manifest = exported.getmember("manifest.json")
                if not manifest.isfile() or manifest.size > 32_768:
                    raise ValueError("Unexpected Docker image manifest")
                entries = json.load(exported.extractfile(manifest))
                if len(entries) != 1 or entries[0].get("RepoTags") != [tag]:
                    raise ValueError("Unexpected Docker image tag")
                if persistent:
                    if proof_path is None:
                        raise ValueError("Missing durable image proof")
                    # Persist the exact verified config ID before Docker can create the tag.
                    allocation = prepare_load_proof(exported, entries[0], artifact["head"], artifact["digest"], proof_path,
                        expected_image=artifact.get("imageDigest") if artifact.get("source") == "registry" else None, local_tag=tag)
        acquired = False
        try:
            with image_load_lease() if persistent else contextlib.nullcontext() as endpoint:
                acquired = True
                if persistent:
                    image_headroom(allocation)
                args = ("--host", "unix://" + str(endpoint)) if persistent else ()
                command("docker", *args, "load", "--input", str(image), timeout=120)
        except Exception as error:
            busy = isinstance(error, BlockingIOError) or (type(error) is ValueError and error.args == ("Host build queue busy",))
            if cacheable and not acquired and busy:
                if not cached:
                    save_retry_cache(image, artifact, tag, allocation)
                print(f"Private preview archive retained pr={artifact['pr']} head={artifact['head']}", flush=True)
            elif cacheable:
                clear_retry_cache()
            raise
        if cacheable:
            clear_retry_cache()
    raw = command("docker", "image", "inspect", "--format", "{{json .}}", tag)
    loaded = json.loads(raw)
    if loaded["Config"]["Labels"].get("org.opencontainers.image.revision") != artifact["head"]:
        raise ValueError("Loaded image revision mismatch")
    if (loaded["Config"]["User"] not in {"node", "1000"}
        or loaded["Config"].get("Volumes") or not DIGEST.fullmatch(loaded["Id"])):
        raise ValueError("Unsafe preview image")
    if persistent and loaded["Id"] != read_json(proof_path)["image"]:
        raise ValueError("Loaded image differs from durable proof")
    if persistent and local_tag and local_tag != tag:
        command("docker", "image", "tag", loaded["Id"], local_tag)
        command("docker", "image", "rm", "--no-prune", tag, timeout=90)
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
        registry = os.environ.get("MSTEFAN_PRIVATE_PREVIEW_IMAGE_SOURCE") == "registry"
        if registry and self.config.get("mode") not in {"opt-in", "automatic"}:
            raise ValueError("Registry images require the persistent preview service")
        script = "private-registry.mjs" if registry else "private-artifact.mjs"
        env = dict(os.environ, GITHUB_TOKEN=self.token)
        raw = command("docker", "run", "--rm", "--pull", "never", "--memory", "128m",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--mount", f"type=bind,source={INSTALL},target=/opt/preview,readonly",
            "--entrypoint", "node", "-e", "GITHUB_TOKEN", tool,
            f"/opt/preview/{script}", str(self.number), env=env, timeout=180 if registry else 80)
        result = json.loads(raw)
        if registry and result.get("state") == "ready":
            return _registry.read_receipt(result, self.token)
        return result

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
                # Docker may return from stop before an auto-remove container is gone.
                deadline = time.monotonic() + 15
                while command("docker", "ps", "-aq", "--no-trunc", "--filter",
                              f"id={child['Id']}", timeout=5).strip():
                    if time.monotonic() >= deadline:
                        raise ValueError("Preview container removal timed out")
                    time.sleep(0.25)
                shutil.rmtree(self.directory / head, ignore_errors=True)

        # A failed export or a crashed container can leave a publication without a child.
        prefix = f"public-{self.key}-"
        for path in STATE.glob(f"{prefix}*"):
            head = path.name.removeprefix(prefix)
            if HEAD.fullmatch(head) and head != keep:
                shutil.rmtree(path)

    def drop_orphan_sockets(self):
        if not self.directory.exists():
            return
        parent = self.directory.lstat()
        if (not stat.S_ISDIR(parent.st_mode) or parent.st_uid != 0 or parent.st_mode & 0o022):
            raise ValueError("Unsafe preview socket parent")
        paths = list(self.directory.iterdir())
        if len(paths) > 3:
            raise ValueError("Orphan socket bound exceeded")
        ids = command("docker", "ps", "-aq").decode().split()
        if len(ids) > 256:
            raise ValueError("Container inventory bound exceeded")
        rows = json.loads(command("docker", "inspect", *ids)) if ids else []
        mounts = [(row, mount) for row in rows for mount in row["Mounts"] if mount.get("Source")]
        for path in paths:
            info = path.lstat()
            if (not HEAD.fullmatch(path.name) or not stat.S_ISDIR(info.st_mode)
                or info.st_uid not in {0, 1000} or info.st_mode & 0o022):
                raise ValueError("Unsafe orphan socket directory")
            for row, mount in mounts:
                source = Path(mount["Source"])
                if source == path or source in path.parents or path in source.parents:
                    proxy_reader = (row.get("Name") == "/mstefan-private-preview-proxy"
                        and source == STATE and mount.get("Destination") == "/state"
                        and mount.get("Type") == "bind" and mount.get("RW") is False)
                    if not proxy_reader:
                        raise ValueError("Orphan socket directory still mounted")
            # Bootstrap uses UID 1000; reclaim only after proving no container can write it.
            os.chown(path, 0, self.config["proxy_gid"])
            path.chmod(0o750)
            entries = list(path.iterdir())
            if len(entries) > 1 or any(entry.name != "http.sock" or not stat.S_ISSOCK(entry.lstat().st_mode) for entry in entries):
                raise ValueError("Unexpected orphan socket contents")
            for entry in entries:
                entry.unlink()
            path.rmdir()

    def image_proof(self, head):
        return STATE / f"{self.key}-{head}.image.json"

    def image_tag(self, head):
        return f"mstefan-dev-preview:{self.key}-{head}"

    def cached_image(self, head):
        proof = read_json(self.image_proof(head))
        if not proof:
            return None
        try:
            actual = command("docker", "image", "inspect", "--format",
                             "{{.Id}}", self.image_tag(head)).decode().strip()
        except subprocess.CalledProcessError:
            try:
                actual = command("docker", "image", "inspect", "--format", "{{.Id}}",
                                 f"mstefan-dev-preview:{head}").decode().strip()
            except subprocess.CalledProcessError:
                return None
            if actual != proof["image"] or not DIGEST.fullmatch(actual):
                raise ValueError("Legacy preview image ownership changed")
            command("docker", "image", "tag", actual, self.image_tag(head))
            command("docker", "image", "rm", "--no-prune", f"mstefan-dev-preview:{head}", timeout=90)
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
                command("docker", "image", "rm", "--no-prune", self.image_tag(head), timeout=90)
            proof.unlink()

    def start(self, head, image):
        directory = STATE / f"public-{self.key}-{head}"
        directory.mkdir(mode=0o700)
        _snapshot.export(directory)
        activity = _snapshot.DATA / "activity/activity.json"
        if activity.is_file():
            with activity.open("rb") as stream:
                raw = stream.read(10 * 1024 * 1024 + 1)
            if len(raw) > 10 * 1024 * 1024:
                raise ValueError("Oversized Activity snapshot")
            public = command("docker", "run", "--rm", "-i", "--pull", "never", "--network", "none",
                "--memory", "128m", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                "--mount", f"type=bind,source={INSTALL}/public-activity.mjs,target=/opt/scripts/pr-preview/public-activity.mjs,readonly",
                "--mount", f"type=bind,source={INSTALL}/activityData.ts,target=/opt/lib/activityData.ts,readonly",
                "--entrypoint", "node", self.config["tool_image"], "/opt/scripts/pr-preview/public-activity.mjs", data=raw)
            output = directory / "activity.json"
            output.write_bytes(public)
            output.chmod(0o444)
        self.start_with_snapshot(head, image, directory)

    def start_with_snapshot(self, head, image, directory):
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
            "--mount", f"type=bind,source={directory},target=/run/publication,readonly",
            "--mount", f"type=bind,source={INSTALL / 'private-start.mjs'},target=/run/private-start.mjs,readonly",
            "--entrypoint", "node", "-e", "PAYLOAD_SECRET", "-e", "SITE_DEPLOYMENT=private",
            image, "/run/private-start.mjs", self.key, env=env)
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
        receipt = retry_cache_metadata()
        if receipt is not None and receipt.get("identity", {}).get("pr") == self.number:
            clear_retry_cache()
        self.manifest.unlink(missing_ok=True)
        self.drop_children()
        self.drop_orphan_sockets()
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
            if previous:
                # The gateway enforces lease expiry. A failed renewal must retain the working build.
                atomic_json(self.manifest, previous, gid=self.config["proxy_gid"], mode=0o640)
                self.drop_children(keep=previous["head"])
                self.drop_images(keep=previous["head"])
            else:
                self.manifest.unlink(missing_ok=True)
                self.drop_children()
                self.drop_images()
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
        receipt = retry_cache_metadata()
        if receipt is not None and receipt.get("identity", {}).get("pr") == self.number:
            prune_retry_cache({self.number: head})
        replace_cached = False
        if desired.get("source") == "registry":
            cached = self.cached_image(head)
            if (cached is not None or (live and live["head"] == head)) and cached != desired["imageDigest"]:
                if (desired["state"] != "ready" or desired.get("pr") != self.number
                    or type(desired.get("runId")) is not int or desired["runId"] < 1
                    or (live and live["head"] == head and self.healthy(head))):
                    raise ValueError("Cached image differs from current registry publication")
                replace_cached = True
        if live and live["head"] == head and self.healthy(head):
            self.serve(head)
            return "current"
        if desired["state"] not in {"pending", "ready"}:
            raise ValueError("Unknown artifact state")
        image = self.cached_image(head)
        if image is None and desired["state"] == "pending":
            if live and self.healthy(live["head"]):
                self.serve(live["head"])
            return "waiting for trusted artifact"
        old = live["head"] if live and self.healthy(live["head"]) else None
        if old is None:
            self.manifest.unlink(missing_ok=True)
        self.drop_children(keep=old)
        if replace_cached:
            # A new run for the same commit can have a different OCI root.
            self.drop_images(keep=old)
            image = None
        try:
            if image is None:
                image = (download_image(desired, self.token, persistent=True, proof_path=self.image_proof(head), local_tag=self.image_tag(head))
                         if self.config.get("mode") in {"opt-in", "automatic"} else download_image(desired, self.token))
                atomic_json(self.image_proof(head), {"image": image, "digest": desired["digest"]})
            self.start(head, image)
            if self.config["expires_at"] <= time.time():
                self.withdraw()
                return "expired during build"
            updated = self.resolve()
            if updated["state"] == "withdraw":
                self.withdraw()
                return "withdrawn during build"
            if updated.get("source") == "registry" and updated["imageDigest"] != image:
                raise ValueError("Registry publication changed during start")
            if updated.get("head") != head or updated["state"] not in {"ready", "pending"}:
                self.drop_children(keep=old)
                self.drop_images(keep=old)
                return "PR moved during build"
        except DownloadDeferred as error:
            if old and self.config.get("mode") != "automatic":
                self.serve(old)
            print(f"Private preview download deferred pr={self.number} reason={error}", flush=True)
            return "waiting for Docker"
        except Exception:
            self.drop_children(keep=old)
            shutil.rmtree(self.directory / head, ignore_errors=True)
            self.drop_images(keep=old)
            if old:
                self.serve(old)
            raise
        self.serve(head)
        return "ready"


def eligible_pr(row, number, automatic=False):
    if (not isinstance(row, dict) or row.get("number") != number
        or row.get("state") not in {"open", "closed"}
        or row.get("base", {}).get("repo", {}).get("full_name") != REPO
        or row.get("base", {}).get("repo", {}).get("id") != 1036248352):
        raise ValueError("Invalid PR inventory identity")
    if ((row.get("head", {}).get("repo") or {}).get("full_name") != REPO
        or (row.get("head", {}).get("repo") or {}).get("id") != 1036248352):
        return False
    if (not isinstance(row["base"].get("ref"), str) or not row["base"]["ref"]
        or not isinstance(row["head"].get("sha"), str) or not HEAD.fullmatch(row["head"]["sha"])
        or not isinstance(row["head"].get("ref"), str) or not row["head"]["ref"]
        or not isinstance(row.get("labels"), list)
        or any(not isinstance(label, dict) or not isinstance(label.get("name"), str) for label in row["labels"])):
        raise ValueError("Malformed PR inventory")
    return row["state"] == "open" and row["base"]["ref"] == "master" and (automatic or any(
        label["name"] == "preview" for label in row["labels"]))


def persistent_reconcile(config, token):
    if config["mode"] == "automatic" or (STATE / "actives.json").exists():
        return automatic_reconcile(config, token)
    active_path = STATE / "active.json"
    active = read_json(active_path)
    if active is not None and (not isinstance(active, dict) or active.keys() != {"pr"}
        or type(active["pr"]) is not int or not 0 < active["pr"] < 1_000_000):
        raise ValueError("Malformed active preview")
    # Every durable proof and route must belong to the single tracked PR.
    for path in STATE.glob("pr-*.json"):
        if not active or not re.fullmatch(rf"pr-{active['pr']}(?:-[0-9a-f]{{40}}\.image|\.deployment)?\.json", path.name):
            raise ValueError("Untracked preview state")
    sockets = STATE / "sockets"
    for path in sockets.iterdir():
        if not path.is_dir() or path.is_symlink() or not active or path.name != f"pr-{active['pr']}":
            raise ValueError("Untracked preview sockets")
    ids = command("docker", "ps", "-aq", "--filter", f"label={OWNER}").decode().split()
    rows = json.loads(command("docker", "inspect", *ids)) if ids else []
    if len(rows) > 3 or any(not active or row["Config"]["Labels"].get(OWNER) != f"pr-{active['pr']}" for row in rows):
        raise ValueError("Untracked preview containers")
    if active:
        number = active["pr"]
        if config["mode"] == "disabled" or not eligible_pr(git_request(f"/pulls/{number}", token), number):
            pilot = Pilot(dict(config, pr=number, expires_at=int(time.time()) + LEASE), token)
            pilot.withdraw()
            if pilot.children() or list(STATE.glob(f"pr-{number}-*.image.json")):
                raise ValueError("Preview withdrawal incomplete")
            if pilot.directory.exists():
                pilot.directory.rmdir()
            active_path.unlink()
            active = None
    if config["mode"] == "disabled":
        return "idle"
    if active is None:
        rows = git_request("/pulls?state=open&sort=created&direction=asc&per_page=100", token)
        if not isinstance(rows, list) or len(rows) >= 100:
            raise ValueError("PR inventory bound exceeded")
        numbers = set()
        eligible = []
        for row in rows:
            number = row.get("number") if isinstance(row, dict) else None
            if type(number) is not int or not 0 < number < 1_000_000 or number in numbers:
                raise ValueError("Ambiguous PR inventory")
            numbers.add(number)
            if eligible_pr(row, number):
                eligible.append(number)
        if not eligible:
            return "idle"
        number = min(eligible)
        if not eligible_pr(git_request(f"/pulls/{number}", token), number):
            return "selection changed"
        active = {"pr": number}
        atomic_json(active_path, active)
    pilot = Pilot(dict(config, pr=active["pr"], expires_at=int(time.time()) + LEASE), token)
    pilot.directory.mkdir(exist_ok=True, mode=0o750)
    os.chown(pilot.directory, 0, config["proxy_gid"])
    pilot.directory.chmod(0o750)
    return pilot.reconcile()


def log_failure(error, number=None, phase="service"):
    # Never log raw exception strings, subprocess arguments or provider responses.
    trace = error.__traceback__
    location = "unknown"
    while trace:
        code = trace.tb_frame.f_code
        if Path(code.co_filename).parent == INSTALL:
            location = f"{Path(code.co_filename).name}:{trace.tb_lineno}:{code.co_name}"
        trace = trace.tb_next
    reasons = {
        "Host build queue busy": "queue_busy",
        "Insufficient containerd preview reserve": "disk_reserve",
        "Registry blob integrity mismatch": "blob_integrity",
        "Preview layer allocation exceeds image budget": "image_budget",
        "Expanded preview layers exceed image budget": "image_budget",
        "Private gateway smoke check failed": "gateway_check",
        "Registry publication changed during start": "publication_changed",
    }
    reason = "unknown"
    if type(error) is ValueError and len(error.args) == 1 and isinstance(error.args[0], str):
        reason = reasons.get(error.args[0], reason)
    if isinstance(error, BlockingIOError):
        reason = "lock_busy"
    elif isinstance(error, urllib.error.HTTPError):
        reason = f"http_{error.code}"
    elif isinstance(error, subprocess.CalledProcessError):
        reason = f"exit_{error.returncode}"
    print(f"Private preview failure pr={number} phase={phase} error={type(error).__name__} "
          f"location={location} reason={reason}", flush=True)


def automatic_reconcile(config, token):
    path = STATE / "actives.json"
    legacy_path = STATE / "active.json"
    active = read_json(path)
    legacy = read_json(legacy_path)
    if active is None:
        active = {"prs": []}
    if (not isinstance(active, dict) or active.keys() != {"prs"}
        or not isinstance(active["prs"], list) or len(active["prs"]) > 100
        or any(type(n) is not int or not 0 < n < 1_000_000 for n in active["prs"])
        or len(set(active["prs"])) != len(active["prs"])):
        raise ValueError("Malformed active previews")
    if legacy is not None:
        if (not isinstance(legacy, dict) or legacy.keys() != {"pr"}
            or type(legacy["pr"]) is not int or not 0 < legacy["pr"] < 1_000_000):
            raise ValueError("Malformed legacy preview")
        if legacy["pr"] not in active["prs"]:
            active["prs"].append(legacy["pr"])
        atomic_json(path, active)
        legacy_path.unlink()
    tracked = set(active["prs"])
    for proof in STATE.glob("pr-*.json"):
        match = re.fullmatch(r"pr-([1-9]\d*)(?:-[0-9a-f]{40}\.image|\.deployment)?\.json", proof.name)
        if not match or int(match[1]) not in tracked:
            raise ValueError("Untracked preview state")
    for directory in (STATE / "sockets").iterdir():
        if (directory.is_symlink() or not directory.is_dir()
            or directory.name not in {f"pr-{n}" for n in tracked}):
            raise ValueError("Untracked preview sockets")
    ids = command("docker", "ps", "-aq", "--filter", f"label={OWNER}").decode().split()
    containers = json.loads(command("docker", "inspect", *ids)) if ids else []
    owners = [row["Config"]["Labels"].get(OWNER) for row in containers]
    if any(owner not in {f"pr-{n}" for n in tracked} or owners.count(owner) > 3 for owner in owners):
        raise ValueError("Untracked preview containers")
    selected = set()
    if config["mode"] != "disabled":
        rows = git_request("/pulls?state=open&sort=created&direction=asc&per_page=100", token)
        if not isinstance(rows, list) or len(rows) >= 100:
            raise ValueError("PR inventory bound exceeded")
        seen = set()
        for row in rows:
            number = row.get("number") if isinstance(row, dict) else None
            if type(number) is not int or not 0 < number < 1_000_000 or number in seen:
                raise ValueError("Ambiguous PR inventory")
            seen.add(number)
            if eligible_pr(row, number, automatic=config["mode"] == "automatic"):
                selected.add(number)
    prune_retry_cache({row["number"]: row["head"]["sha"] for row in rows
                       if row["number"] in selected} if config["mode"] != "disabled" else {})
    cursor_path = STATE / "last-attempt.json"
    cursor = read_json(cursor_path)
    if cursor is not None and (not isinstance(cursor, dict) or cursor.keys() != {"pr"}
        or type(cursor["pr"]) is not int or not 0 < cursor["pr"] < 1_000_000):
        raise ValueError("Malformed preview scheduling cursor")
    results = {}
    failed = []
    pending = {}
    # Refresh all routes before admitting an image load, which can take minutes.
    for number in sorted(tracked | selected):
        try:
            pilot = Pilot(dict(config, pr=number, expires_at=int(time.time()) + LEASE), token)
            row = None if config["mode"] == "disabled" else git_request(f"/pulls/{number}", token)
            eligible = row is not None and eligible_pr(row, number, automatic=config["mode"] == "automatic")
            if not eligible:
                if number not in tracked:
                    continue
                pilot.withdraw()
                if pilot.children() or list(STATE.glob(f"pr-{number}-*.image.json")):
                    raise ValueError("Preview withdrawal incomplete")
                if pilot.directory.exists():
                    pilot.directory.rmdir()
                active["prs"].remove(number)
                atomic_json(path, active)
                results[number] = "withdrawn"
                continue
            if number not in active["prs"]:
                active["prs"].append(number)
                active["prs"].sort()
                atomic_json(path, active)
            pilot.directory.mkdir(exist_ok=True, mode=0o750)
            os.chown(pilot.directory, 0, config["proxy_gid"])
            pilot.directory.chmod(0o750)
            live = read_json(pilot.manifest)
            if live and pilot.healthy(live["head"]):
                pilot.children()
                pilot.serve(live["head"])
                if live["head"] == row["head"]["sha"]:
                    results[number] = "current"
                    continue
            pending[number] = pilot
        except Exception as error:
            log_failure(error, number, "refresh")
            failed.append(number)
    # Scan each waiting PR at most once. Only a successful admission can
    # request another pass, and only for a verified remaining candidate.
    ordered = sorted(pending)
    if cursor is not None:
        ordered.sort(key=lambda n: n <= cursor["pr"])
    # Keep a busy queue from evicting the verified archive on every rotation.
    retained = retry_cache_metadata()
    if retained:
        owner = retained["identity"]["pr"]
        if owner in pending:
            ordered.remove(owner)
            ordered.insert(0, owner)
        elif owner in results and results[owner] == "current":
            clear_retry_cache()
    # An unstable preview may become unhealthy immediately after startup.
    # Allow each PR only once in a chain of expedited runs.
    burst_path = STATE / "queue-burst.json"
    burst = read_json(burst_path)
    if burst is None:
        burst = []
    if (not isinstance(burst, list) or len(burst) > 100
        or any(type(n) is not int or not 0 < n < 1_000_000 for n in burst)):
        raise ValueError("Malformed preview queue burst")
    admitted = False
    for number in ordered:
        if number in burst:
            continue
        pilot = pending[number]
        try:
            if admitted:
                if len(burst) >= 100:
                    break
                candidate = pilot.resolve()
                if candidate["state"] == "ready":
                    results[number] = "queued"
                    break
                continue
            atomic_json(cursor_path, {"pr": number})
            results[number] = pilot.reconcile()
            if results[number] == "waiting for trusted artifact":
                continue
            admitted = results[number] == "ready"
            if not admitted or config["mode"] != "automatic":
                break
            burst.append(number)
        except Exception as error:
            log_failure(error, number, "admission")
            failed.append(number)
            break
    if not failed and "queued" in results.values():
        atomic_json(burst_path, burst)
    else:
        burst_path.unlink(missing_ok=True)
    if failed:
        raise ValueError(f"Preview reconciliation failed for PRs {failed}; completed {results}")
    return results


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
        prune_retry_cache({} if cfg.get("mode") == "disabled" else None)
        socket_root = STATE / "sockets"
        socket_root.mkdir(exist_ok=True, mode=0o750)
        os.chown(socket_root, 0, cfg["proxy_gid"])
        socket_root.chmod(0o750)
        if cfg.get("mode") in {"opt-in", "automatic", "disabled"}:
            results = persistent_reconcile(cfg, token)
            print(f"Private previews: {results}")
            if cfg["mode"] == "automatic" and "queued" in results.values():
                return CONTINUE_QUEUE
            return
        pilot = Pilot(cfg, token)
        for path in (STATE / "sockets", pilot.directory):
            path.mkdir(exist_ok=True, mode=0o750)
            os.chown(path, 0, cfg["proxy_gid"])
            path.chmod(0o750)
        print(f"Private preview {pilot.key}: {pilot.reconcile()}")


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        # Provider bodies, command arguments and signed download URLs stay out of logs.
        log_failure(error)
        raise SystemExit(1)
