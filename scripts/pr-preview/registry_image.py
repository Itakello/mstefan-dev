"""Bounded private registry transfer. Credentials stay in the root host process."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile

from preview_image import DIGEST, MAX_IMAGE_BYTES

PACKAGE = 'ghcr.io/mstefan-dev/mstefan-dev-preview'
INDEXES = {'application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json'}
MANIFESTS = {'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


def read_receipt(desired, token):
    metadata = desired['receipt']
    request = urllib.request.Request(f"https://api.github.com/repos/mstefan-dev/mstefan-dev/actions/artifacts/{metadata['id']}/zip",
        headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json'})
    opener = urllib.request.build_opener(NoRedirect())
    try:
        opener.open(request, timeout=30)
        raise ValueError('Missing receipt redirect')
    except urllib.error.HTTPError as error:
        if error.code != 302:
            raise ValueError('Registry receipt unavailable') from None
        url = error.headers['Location']
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != 'https' or not (parsed.hostname or '').endswith('.blob.core.windows.net') or parsed.username or parsed.port:
        raise ValueError('Unexpected receipt store')
    with opener.open(url, timeout=30) as response:
        raw = response.read(65537)
    if len(raw) != metadata['size'] or len(raw) > 65536 or 'sha256:' + hashlib.sha256(raw).hexdigest() != metadata['digest']:
        raise ValueError('Receipt integrity mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        if archive.namelist() != ['receipt.json'] or archive.getinfo('receipt.json').file_size > 16384:
            raise ValueError('Unexpected receipt content')
        receipt = json.loads(archive.read('receipt.json'))
    validate_receipt(receipt, desired)
    return {**receipt, 'source': 'registry'}


def validate_receipt(receipt, desired):
    keys = {'repository', 'state', 'id', 'digest', 'head', 'size', 'runId', 'pr', 'imageDigest', 'image'}
    if not isinstance(receipt, dict) or set(receipt) != keys:
        raise ValueError('Invalid registry receipt')
    if any(receipt.get(key) != desired.get(key) for key in ('head', 'runId', 'pr')):
        raise ValueError('Receipt source changed')
    if (receipt['repository'] != 'mstefan-dev/mstefan-dev' or receipt['state'] != 'ready'
        or type(receipt['id']) is not int or receipt['id'] < 1
        or type(receipt['size']) is not int or not 0 < receipt['size'] <= 750 * 1024**2
        or not isinstance(receipt['digest'], str) or not DIGEST.fullmatch(receipt['digest'])
        or not isinstance(receipt['imageDigest'], str) or not DIGEST.fullmatch(receipt['imageDigest'])
        or receipt['image'] != f"{PACKAGE}:pr-{desired['pr']}-{desired['head']}-{desired['runId']}"):
        raise ValueError('Invalid registry receipt identity')


class Registry:
    def __init__(self):
        if os.geteuid() != 0:
            raise ValueError('Registry reader requires root service identity')
        username = os.environ.get('MSTEFAN_GHCR_USERNAME', '')
        credential = Path(os.environ['CREDENTIALS_DIRECTORY']) / 'ghcr-reader'
        if credential.stat().st_mode & 0o077 or not username or ':' in username:
            raise ValueError('Unsafe registry credential input')
        secret = credential.read_text().strip()
        if not secret or '\n' in secret:
            raise ValueError('Invalid registry credential input')
        basic = base64.b64encode((username + ':' + secret).encode()).decode()
        self.opener = urllib.request.build_opener(NoRedirect())
        request = urllib.request.Request('https://ghcr.io/token?service=ghcr.io&scope=repository%3Amstefan-dev%2Fmstefan-dev-preview%3Apull', headers={'Authorization': 'Basic ' + basic})
        with self.opener.open(request, timeout=30) as response:
            raw = response.read(65537)
        if len(raw) > 65536:
            raise ValueError('Registry authentication response too large')
        self.token = json.loads(raw)['token']
        if not isinstance(self.token, str) or not 0 < len(self.token) <= 16384:
            raise ValueError('Invalid registry authentication response')

    def open(self, kind, digest):
        if kind not in {'manifests', 'blobs'} or not DIGEST.fullmatch(digest):
            raise ValueError('Invalid registry reference')
        request = urllib.request.Request(f'https://ghcr.io/v2/mstefan-dev/mstefan-dev-preview/{kind}/{digest}',
            headers={'Authorization': 'Bearer ' + self.token, 'Accept': ', '.join(sorted(INDEXES | MANIFESTS))})
        try:
            return self.opener.open(request, timeout=60)
        except urllib.error.HTTPError as error:
            if kind != 'blobs' or error.code not in {302, 307}:
                raise ValueError('Registry transfer refused') from None
            url = error.headers['Location']
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != 'https' or parsed.hostname != 'pkg-containers.githubusercontent.com' or parsed.username or parsed.port or parsed.fragment:
            raise ValueError('Registry blob redirect refused')
        # Signed blob storage gets no registry Authorization header.
        return self.opener.open(url, timeout=60)


def _tar_bytes(archive, name, raw):
    entry = tarfile.TarInfo(name)
    entry.size = len(raw)
    archive.addfile(entry, io.BytesIO(raw))


def download_registry_image(receipt, destination, registry=None, *, local_tag=None):
    registry = registry or Registry()
    metadata, blobs = {}, {}
    def document(digest, kind='manifests', size=None):
        if digest in metadata:
            return json.loads(metadata[digest])
        with registry.open(kind, digest) as response:
            raw = response.read(1024**2 + 1)
        if len(raw) > 1024**2 or (size is not None and len(raw) != size) or 'sha256:' + hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError('Registry descriptor integrity mismatch')
        metadata[digest] = raw
        return json.loads(raw)
    root = document(receipt['imageDigest'])
    media = root.get('mediaType')
    manifests = root.get('manifests') if media in INDEXES else [{'digest': receipt['imageDigest'], 'mediaType': media, 'size': len(metadata[receipt['imageDigest']])}]
    if not isinstance(manifests, list) or not 1 <= len(manifests) <= 5:
        raise ValueError('Unbounded registry index')
    runtime = None
    for descriptor in manifests:
        if descriptor.get('mediaType') not in MANIFESTS:
            raise ValueError('Unsupported registry manifest')
        manifest = document(descriptor['digest'], size=descriptor['size'])
        config = manifest['config']
        document(config['digest'], 'blobs', config['size'])
        layers = manifest.get('layers')
        if not isinstance(layers, list) or len(layers) > 128:
            raise ValueError('Unbounded registry layers')
        for layer in layers:
            if (not isinstance(layer.get('digest'), str) or not DIGEST.fullmatch(layer['digest'])
                or type(layer.get('size')) is not int or not 0 < layer['size'] <= MAX_IMAGE_BYTES):
                raise ValueError('Invalid registry layer')
            previous = blobs.setdefault(layer['digest'], layer['size'])
            if previous != layer['size']:
                raise ValueError('Inconsistent registry layer')
        platform = descriptor.get('platform')
        if descriptor.get('annotations', {}).get('vnd.docker.reference.type') != 'attestation-manifest':
            if runtime is not None or platform not in (None, {'architecture': 'amd64', 'os': 'linux'}):
                raise ValueError('Ambiguous registry runtime')
            runtime = manifest
    # Include generated Docker metadata and tar padding before transferring layers.
    archive_budget = sum(blobs.values()) + sum(map(len, metadata.values())) + (len(blobs) + len(metadata)) * 1024 + 65536
    if runtime is None or archive_budget > MAX_IMAGE_BYTES:
        raise ValueError('Registry image exceeds total byte budget')
    tag = local_tag or 'mstefan-dev-preview:' + receipt['head']
    descriptor = {'digest': receipt['imageDigest'], 'size': len(metadata[receipt['imageDigest']]), 'mediaType': media,
                  'annotations': {'io.containerd.image.name': 'docker.io/library/' + tag,
                                  'org.opencontainers.image.ref.name': tag.split(':', 1)[1]}}
    with tarfile.open(destination, 'w') as archive:
        _tar_bytes(archive, 'oci-layout', b'{"imageLayoutVersion":"1.0.0"}')
        _tar_bytes(archive, 'index.json', json.dumps({'schemaVersion': 2, 'manifests': [descriptor]}).encode())
        _tar_bytes(archive, 'manifest.json', json.dumps([{'Config': 'blobs/sha256/' + runtime['config']['digest'][7:], 'RepoTags': [tag],
            'Layers': ['blobs/sha256/' + layer['digest'][7:] for layer in runtime['layers']]}]).encode())
        for digest, raw in metadata.items():
            _tar_bytes(archive, 'blobs/sha256/' + digest[7:], raw)
        for digest, size in blobs.items():
            if digest in metadata:
                continue
            with registry.open('blobs', digest) as response:
                content_length = response.headers.get('Content-Length')
                if content_length is not None and int(content_length) != size:
                    raise ValueError('Registry blob size mismatch')
                checksum = hashlib.sha256()
                class Reader:
                    def read(self, count):
                        raw = response.read(count)
                        checksum.update(raw)
                        return raw
                entry = tarfile.TarInfo('blobs/sha256/' + digest[7:])
                entry.size = size
                archive.addfile(entry, Reader())
                if response.read(1) or 'sha256:' + checksum.hexdigest() != digest:
                    raise ValueError('Registry blob integrity mismatch')
    if destination.stat().st_size > MAX_IMAGE_BYTES:
        raise ValueError('Registry archive exceeds byte budget')
