"""Pure bounded OCI validation shared by the preview host and trusted publisher."""
import gzip
import hashlib
import json
import re
import tarfile

DIGEST = re.compile(r"sha256:[0-9a-f]{64}\Z")
MAX_IMAGE_BYTES = 3 * 1024**3
MAX_IMAGE_ALLOCATION = 4 * 1024**3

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


def archive_image_id(exported, entry, head, local_tag=None):
    # Docker 29's containerd store identifies images by their tagged OCI root.
    index = json.loads(archive_bytes(exported, "index.json"))
    roots = index.get("manifests")
    if index.get("schemaVersion") != 2 or not isinstance(roots, list) or len(roots) != 1:
        raise ValueError("Ambiguous OCI image roots")
    root = roots[0]
    tag = local_tag or "mstefan-dev-preview:" + head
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
