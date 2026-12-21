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


REPO = "Itakello/mstefan-dev"
INSTALL = Path(__file__).resolve().parent
STATE = Path("/var/lib/mstefan_private_previews")
CONFIG = Path("/etc/mstefan-private-previews/activation.json")
HEAD = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}\Z")
OWNER = "dev.mstefan.private-preview"
LEASE = 600
MAX_IMAGE_BYTES = 3 * 1024**3
MAX_IMAGE_ALLOCATION = 4 * 1024**3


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
            or (config.keys() == {"mode", "tool_image", "proxy_gid"} and config["mode"] in {"opt-in", "disabled"})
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
def image_load_lease():
    # The installed controller is the authority for the host queue and its lock.
    sys.dont_write_bytecode = True
    loader = importlib.machinery.SourceFileLoader("preview_ghcr_cache", "/usr/local/sbin/mstefan-ghcr-cache-retention")
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    sys.modules[loader.name] = module
    loader.exec_module(module)
    with Path(module.CONTROLLER_LOCK).open("r") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        with module.idle_lease() as endpoint:
            if not endpoint:
                raise ValueError("Host build queue busy")
            yield endpoint


def archive_bytes(exported, name, limit=1024**2):
    matches = [member for member in exported.getmembers() if member.name == name]
    if len(matches) != 1 or not matches[0].isfile() or not 0 < matches[0].size <= limit:
        raise ValueError("Missing or ambiguous OCI archive member")
    return exported.extractfile(matches[0]).read()


def descriptor_bytes(exported, descriptor):
    digest = descriptor.get("digest")
    size = descriptor.get("size")
    if (not isinstance(digest, str) or not DIGEST.fullmatch(digest)
        or type(size) is not int or not 0 < size <= 1024**2):
        raise ValueError("Invalid OCI descriptor")
    raw = archive_bytes(exported, "blobs/sha256/" + digest.removeprefix("sha256:"))
    if len(raw) != size or "sha256:" + hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError("OCI descriptor integrity mismatch")
    return raw


class LayerReader:
    def __init__(self, source, limit):
        self.source = source
        self.limit = limit
        self.length = 0

    def read(self, size=-1):
        size = min(size if size >= 0 else 1024**2, self.limit - self.length + 1)
        data = self.source.read(size)
        self.length += len(data)
        if self.length > self.limit:
            raise ValueError("Expanded preview layers exceed image budget")
        return data


def layer_allocation(exported, descriptor, allowance):
    media = descriptor.get("mediaType")
    plain = {"application/vnd.oci.image.layer.v1.tar", "application/vnd.docker.image.rootfs.diff.tar"}
    zipped = {"application/vnd.oci.image.layer.v1.tar+gzip", "application/vnd.docker.image.rootfs.diff.tar.gzip"}
    if media not in plain | zipped:
        raise ValueError("Unsupported preview layer compression")
    digest, size = descriptor.get("digest"), descriptor.get("size")
    if (not isinstance(digest, str) or not DIGEST.fullmatch(digest)
        or type(size) is not int or not 0 < size <= MAX_IMAGE_BYTES):
        raise ValueError("Invalid preview layer descriptor")
    name = "blobs/sha256/" + digest.removeprefix("sha256:")
    members = [member for member in exported.getmembers() if member.name == name]
    if len(members) != 1 or not members[0].isfile() or members[0].size != size:
        raise ValueError("Missing or ambiguous preview layer")
    checksum = hashlib.sha256()
    with exported.extractfile(members[0]) as source:
        while chunk := source.read(1024**2):
            checksum.update(chunk)
    if "sha256:" + checksum.hexdigest() != digest:
        raise ValueError("Preview layer integrity mismatch")
    with exported.extractfile(members[0]) as source:
        stream = gzip.GzipFile(fileobj=source) if media in zipped else source
        reader = LayerReader(stream, allowance)
        allocation = 0
        with tarfile.open(fileobj=reader, mode="r|") as layer:
            for entry in layer:
                if (entry.issparse() or not (entry.isfile() or entry.isdir() or entry.issym() or entry.islnk())
                    or entry.size < 0):
                    raise ValueError("Unsupported preview layer entry")
                # Account for an inode and block-rounded file data, including tiny-file floods.
                allocation += 4096 + ((entry.size + 4095) // 4096) * 4096
                if allocation > allowance:
                    raise ValueError("Preview layer allocation exceeds image budget")
        while reader.read(1024**2):
            pass
        return max(allocation, reader.length)


def image_allocation(exported, manifest):
    members = exported.getmembers()
    blobs = []
    if len(members) > 8192:
        raise ValueError("Unbounded preview OCI archive")
    for member in members:
        if member.name in {"blobs", "blobs/sha256"}:
            if not member.isdir():
                raise ValueError("Invalid OCI blob directory")
        elif member.name.startswith("blobs/"):
            if not re.fullmatch(r"blobs/sha256/[0-9a-f]{64}", member.name) or not member.isfile():
                raise ValueError("Unexpected OCI blob path")
            blobs.append(member)
    used = sum(((member.size + 4095) // 4096) * 4096 + 4096 for member in blobs)
    layers = manifest.get("layers")
    if not isinstance(layers, list) or len(layers) > 128 or used > MAX_IMAGE_ALLOCATION:
        raise ValueError("Preview content exceeds image budget")
    for layer in layers:
        used += layer_allocation(exported, layer, MAX_IMAGE_ALLOCATION - used)
        if used > MAX_IMAGE_ALLOCATION:
            raise ValueError("Preview content and snapshots exceed image budget")
    return used


def runtime_child(exported, children):
    if not isinstance(children, list) or not 1 <= len(children) <= 5:
        raise ValueError("Ambiguous OCI runtime manifests")
    runtime = []
    attestations = []
    for child in children:
        platform = child.get("platform")
        annotations = child.get("annotations", {})
        if annotations.get("vnd.docker.reference.type") == "attestation-manifest":
            attestations.append(child)
        elif platform == {"architecture": "amd64", "os": "linux"} or (len(children) == 1 and platform is None):
            runtime.append(child)
        else:
            raise ValueError("Unsupported OCI index child")
    if len(runtime) != 1:
        raise ValueError("Ambiguous OCI runtime manifests")
    selected = runtime[0]
    for child in attestations:
        if (child.get("mediaType") != "application/vnd.oci.image.manifest.v1+json"
            or child.get("platform") != {"architecture": "unknown", "os": "unknown"}
            or child["annotations"].get("vnd.docker.reference.digest") != selected["digest"]):
            raise ValueError("Invalid OCI attestation identity")
        manifest = json.loads(descriptor_bytes(exported, child))
        if manifest.get("schemaVersion") != 2 or manifest.get("config", {}).get("mediaType") != "application/vnd.oci.image.config.v1+json":
            raise ValueError("Unsupported OCI attestation manifest")
        config = json.loads(descriptor_bytes(exported, manifest["config"]))
        if (config.get("architecture") != "unknown" or config.get("os") != "unknown"
            or config.get("config") not in (None, {})):
            raise ValueError("Runnable OCI attestation config")
        layers = manifest.get("layers")
        if not isinstance(layers, list) or not 1 <= len(layers) <= 4:
            raise ValueError("Unbounded OCI attestation layers")
        if config.get("rootfs") != {"type": "layers", "diff_ids": [layer.get("digest") for layer in layers]}:
            raise ValueError("OCI attestation diff IDs mismatch")
        for layer in layers:
            if layer.get("mediaType") != "application/vnd.in-toto+json":
                raise ValueError("Unsupported OCI attestation payload")
            json.loads(descriptor_bytes(exported, layer))
    return selected


def archive_image_id(exported, entry, head):
    # Docker 29's containerd store identifies images by their tagged OCI root.
    index = json.loads(archive_bytes(exported, "index.json"))
    roots = index.get("manifests")
    if index.get("schemaVersion") != 2 or not isinstance(roots, list) or len(roots) != 1:
        raise ValueError("Ambiguous OCI image roots")
    root = roots[0]
    tag = "mstefan-dev-preview:" + head
    annotations = root.get("annotations", {})
    if not any(annotations.get(key) in {tag, "docker.io/library/" + tag} for key in (
        "org.opencontainers.image.ref.name", "io.containerd.image.name")):
        raise ValueError("OCI root tag mismatch")
    descriptor = root
    indexes = {"application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json"}
    manifests = {"application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json"}
    document = json.loads(descriptor_bytes(exported, descriptor))
    if descriptor.get("mediaType") in indexes:
        children = document.get("manifests")
        if document.get("schemaVersion") != 2:
            raise ValueError("Invalid OCI index version")
        descriptor = runtime_child(exported, children)
        document = json.loads(descriptor_bytes(exported, descriptor))
    if descriptor.get("mediaType") not in manifests or document.get("schemaVersion") != 2:
        raise ValueError("Unsupported OCI runtime manifest")
    allocation = image_allocation(exported, document)
    runtime_config = descriptor_bytes(exported, document["config"])
    if runtime_config != archive_bytes(exported, entry["Config"]):
        raise ValueError("Docker and OCI image configurations differ")
    return root["digest"], json.loads(runtime_config).get("config", {}), allocation


def prepare_load_proof(exported, entry, head, artifact_digest, proof_path):
    image, config, allocation = archive_image_id(exported, entry, head)
    if (config.get("Labels", {}).get("org.opencontainers.image.revision") != head
        or config.get("User") not in {"node", "1000"} or config.get("Volumes")):
        raise ValueError("Unsafe preview image configuration")
    # Refuse to replace a tag whose identity was not established by this artifact.
    tag = "mstefan-dev-preview:" + head
    rows = command("docker", "image", "ls", "--no-trunc", "--format", "{{.ID}}", tag).decode().split()
    if rows and rows != [image]:
        raise ValueError("Preview image tag already owned")
    previous = read_json(proof_path)
    proof = {"image": image, "digest": artifact_digest}
    if previous is not None and previous != proof:
        raise ValueError("Preview load proof changed")
    atomic_json(proof_path, proof)
    return allocation


def download_image(artifact, token, *, persistent=False, proof_path=None):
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

    if persistent:
        image_headroom(0)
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
            if persistent:
                if proof_path is None:
                    raise ValueError("Missing durable image proof")
                # Persist the exact verified config ID before Docker can create the tag.
                allocation = prepare_load_proof(exported, entries[0], artifact["head"], artifact["digest"], proof_path)
        with image_load_lease() if persistent else contextlib.nullcontext() as endpoint:
            if persistent:
                image_headroom(allocation)
            args = ("--host", "unix://" + str(endpoint)) if persistent else ()
            command("docker", *args, "load", "--input", str(image), timeout=120)
    raw = command("docker", "image", "inspect", "--format", "{{json .}}", tag)
    loaded = json.loads(raw)
    if loaded["Config"]["Labels"].get("org.opencontainers.image.revision") != artifact["head"]:
        raise ValueError("Loaded image revision mismatch")
    if (loaded["Config"]["User"] not in {"node", "1000"}
        or loaded["Config"].get("Volumes") or not DIGEST.fullmatch(loaded["Id"])):
        raise ValueError("Unsafe preview image")
    if persistent and loaded["Id"] != read_json(proof_path)["image"]:
        raise ValueError("Loaded image differs from durable proof")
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
                # Docker may return from stop before an auto-remove container is gone.
                deadline = time.monotonic() + 15
                while command("docker", "ps", "-aq", "--no-trunc", "--filter",
                              f"id={child['Id']}", timeout=5).strip():
                    if time.monotonic() >= deadline:
                        raise ValueError("Preview container removal timed out")
                    time.sleep(0.25)
                shutil.rmtree(self.directory / head, ignore_errors=True)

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
            image = (download_image(desired, self.token, persistent=True, proof_path=self.image_proof(head))
                     if self.config.get("mode") == "opt-in" else download_image(desired, self.token))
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


def eligible_pr(row, number):
    if (not isinstance(row, dict) or row.get("number") != number
        or row.get("state") not in {"open", "closed"}
        or row.get("base", {}).get("repo", {}).get("full_name") != REPO):
        raise ValueError("Invalid PR inventory identity")
    if row.get("head", {}).get("repo", {}).get("full_name") != REPO:
        return False
    if (not isinstance(row["base"].get("ref"), str) or not row["base"]["ref"]
        or not isinstance(row["head"].get("sha"), str) or not HEAD.fullmatch(row["head"]["sha"])
        or not isinstance(row["head"].get("ref"), str) or not row["head"]["ref"]
        or not isinstance(row.get("labels"), list)
        or any(not isinstance(label, dict) or not isinstance(label.get("name"), str) for label in row["labels"])):
        raise ValueError("Malformed PR inventory")
    return row["state"] == "open" and row["base"]["ref"] == "master" and any(
        label["name"] == "preview" for label in row["labels"])


def persistent_reconcile(config, token):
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
        socket_root = STATE / "sockets"
        socket_root.mkdir(exist_ok=True, mode=0o750)
        os.chown(socket_root, 0, cfg["proxy_gid"])
        socket_root.chmod(0o750)
        if cfg.get("mode") in {"opt-in", "disabled"}:
            print(f"Private previews: {persistent_reconcile(cfg, token)}")
            return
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
