"""Publish verified PR artifacts without loading or running their image contents."""
import argparse
import gzip
import hashlib
import io
import json
import os
import re
from pathlib import Path
import subprocess
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

from preview_image import archive_bytes, archive_image_id, MAX_IMAGE_BYTES

REPO = 'mstefan-dev/mstefan-dev'
PACKAGE = 'ghcr.io/mstefan-dev/mstefan-dev-preview'
SCRIPT = Path(__file__).with_name('private-artifact.mjs')


class RegistryFailure(ValueError):
    """Only fixed categories may reach Actions logs, never registry output."""


def registry_failure(stage, stderr):
    message = stderr.lower()
    if b'name unknown' in message:
        category = 'unknown repository'
    elif any(term in message for term in (b'unauthorized', b'denied', b'forbidden')):
        category = 'authorization refused'
    elif b'preserve' in message or b'digest' in message:
        category = 'digest preservation failed'
    elif b'oci-archive' in message or b'index.json' in message:
        category = 'OCI archive rejected'
    else:
        category = 'unclassified registry error'
    return RegistryFailure(f'{stage}: {category}')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


def github(path):
    request = urllib.request.Request('https://api.github.com/repos/' + REPO + path,
        headers={'Authorization': 'Bearer ' + os.environ['GITHUB_TOKEN'], 'Accept': 'application/vnd.github+json'})
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as response:
        return json.load(response)


def resolve(event):
    source_id = event.get('inputs', {}).get('source_run_id')
    if (not isinstance(source_id, str) or not re.fullmatch(r'[1-9][0-9]*', source_id)
        or int(source_id) > 2**53 - 1):
        raise ValueError('Invalid preview build run ID')
    for attempt in range(12):
        run = github('/actions/runs/' + source_id)
        if run.get('id') != int(source_id):
            raise ValueError('Preview build run identity changed')
        if run.get('status') == 'completed':
            break
        if attempt == 11:
            raise ValueError('Preview build run did not complete')
        time.sleep(5)
    if (not re.fullmatch(r'[0-9a-f]{40}', run.get('head_sha', ''))
        or run['event'] not in {'pull_request', 'workflow_dispatch'} or run['conclusion'] != 'success'
        or run['status'] != 'completed' or run['repository']['full_name'] != REPO
        or run['head_repository']['full_name'] != REPO
        or any(run[key].get('id') != 1036248352 for key in ('repository', 'head_repository'))
        or run['path'] != '.github/workflows/private-preview-image.yml'
        or (run['event'] == 'pull_request' and len(run['pull_requests']) != 1)):
        raise ValueError('Untrusted preview build run')
    match = re.fullmatch(r'private-preview-pr-([1-9][0-9]*)-([0-9a-f]{40})', run.get('display_title', ''))
    if run['event'] == 'workflow_dispatch' and (not match or run['head_branch'] != 'master'):
        raise ValueError('Untrusted dispatch identity')
    number = int(match[1]) if run['event'] == 'workflow_dispatch' else run['pull_requests'][0]['number']
    head = match[2] if run['event'] == 'workflow_dispatch' else run['head_sha']
    if type(number) is not int or number < 1:
        raise ValueError('Invalid associated PR')
    result = subprocess.run(['node', str(SCRIPT), str(number), str(run['id'])],
        check=True, capture_output=True, text=True, timeout=120)
    artifact = json.loads(result.stdout)
    if artifact.get('state') != 'ready' or artifact.get('head') != head:
        raise ValueError('Preview artifact is no longer eligible')
    return artifact


def download(artifact, destination):
    try:
        github('/actions/artifacts/' + str(artifact['id']) + '/zip')
        raise ValueError('Missing artifact redirect')
    except urllib.error.HTTPError as error:
        if error.code != 302:
            raise
        url = error.headers['Location']
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != 'https' or not (parsed.hostname or '').endswith('.blob.core.windows.net'):
        raise ValueError('Unexpected artifact storage')
    checksum = hashlib.sha256()
    count = 0
    with urllib.request.build_opener(NoRedirect()).open(url, timeout=60) as source, destination.open('wb') as output:
        while chunk := source.read(1024**2):
            count += len(chunk)
            if count > artifact['size']:
                raise ValueError('Artifact too large')
            checksum.update(chunk)
            output.write(chunk)
    if count != artifact['size'] or 'sha256:' + checksum.hexdigest() != artifact['digest']:
        raise ValueError('Artifact checksum mismatch')


def unpack(archive, destination):
    with zipfile.ZipFile(archive) as zipped:
        if zipped.namelist() != ['preview-image.tar.gz']:
            raise ValueError('Unexpected artifact entries')
        with zipped.open('preview-image.tar.gz') as stream, gzip.GzipFile(fileobj=stream) as source, destination.open('wb') as output:
            count = 0
            while chunk := source.read(1024**2):
                count += len(chunk)
                if count > MAX_IMAGE_BYTES:
                    raise ValueError('Image archive too large')
                output.write(chunk)


def prepare_oci(source, destination, head):
    with tarfile.open(source) as archive:
        entries = json.loads(archive_bytes(archive, 'manifest.json'))
        if (len(entries) != 1 or entries[0].get('RepoTags') != ['mstefan-dev-preview:' + head]):
            raise ValueError('Unexpected Docker image tag')
        digest, config, _allocation = archive_image_id(archive, entries[0], head)
        if (config.get('Labels', {}).get('org.opencontainers.image.revision') != head
            or config.get('User') not in {'node', '1000'} or config.get('Volumes')):
            raise ValueError('Unsafe preview image configuration')
        with tarfile.open(destination, 'w') as output:
            layout = b'{"imageLayoutVersion":"1.0.0"}'
            member = tarfile.TarInfo('oci-layout')
            member.size = len(layout)
            output.addfile(member, io.BytesIO(layout))
            # Skopeo's Linux extractor tries to chown implicit parents to root.
            for name in ('blobs', 'blobs/sha256'):
                directory = tarfile.TarInfo(name)
                directory.type = tarfile.DIRTYPE
                directory.mode = 0o755
                output.addfile(directory)
            for member in archive.getmembers():
                if member.name == 'index.json' or member.name.startswith('blobs/sha256/'):
                    if not member.isfile():
                        raise ValueError('Unexpected OCI member')
                    output.addfile(member, archive.extractfile(member))
    return digest


def registry_command(stage, args, timeout, *, stdout=subprocess.PIPE):
    try:
        return subprocess.run(['skopeo', *args], stdout=stdout, stderr=subprocess.PIPE, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RegistryFailure(f'{stage}: timed out') from None
    except OSError:
        raise RegistryFailure(f'{stage}: could not start skopeo') from None


def publish(receipt, directory):
    # Serialized by the workflow. A known tag is never overwritten with other contents.
    ref = receipt['image']
    probe = registry_command('Tag lookup', ['inspect', '--raw', 'docker://' + ref], 60)
    if probe.returncode:
        # Authentication and transient errors must never be treated as an absent tag.
        if b'manifest unknown' not in probe.stderr.lower():
            raise registry_failure('Tag lookup', probe.stderr)
        copy = registry_command('OCI copy', ['copy', '--all', '--preserve-digests',
            'oci-archive:' + str(directory / 'preview.oci.tar'), 'docker://' + ref], 900, stdout=subprocess.DEVNULL)
        if copy.returncode:
            raise registry_failure('OCI copy', copy.stderr)
    actual = registry_command('Final digest lookup', ['inspect', '--raw', 'docker://' + ref], 60)
    if actual.returncode:
        raise registry_failure('Final digest lookup', actual.stderr)
    if 'sha256:' + hashlib.sha256(actual.stdout).hexdigest() != receipt['imageDigest']:
        raise RegistryFailure('Registry image identity mismatch')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['prepare', 'publish'])
    args = parser.parse_args()
    directory = Path(os.environ['RUNNER_TEMP']) / 'private-preview-publish'
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    artifact = resolve(event)
    if args.mode == 'prepare':
        directory.mkdir(mode=0o700)
        download(artifact, directory / 'image.zip')
        unpack(directory / 'image.zip', directory / 'preview.tar')
        image_digest = prepare_oci(directory / 'preview.tar', directory / 'preview.oci.tar', artifact['head'])
        receipt = {'repository': REPO, **artifact, 'imageDigest': image_digest,
            'image': PACKAGE + ':pr-' + str(artifact['pr']) + '-' + artifact['head'] + '-' + str(artifact['runId'])}
        (directory / 'receipt.json').write_text(json.dumps(receipt))
    else:
        receipt = json.loads((directory / 'receipt.json').read_text())
        if any(receipt.get(key) != value for key, value in artifact.items()):
            raise ValueError('Preview provenance changed before publication')
        publish(receipt, directory)


if __name__ == '__main__':
    try:
        main()
    except RegistryFailure as error:
        raise SystemExit(f'Private preview publication refused: {error}') from None
    except Exception:
        raise SystemExit('Private preview publication refused; verify build provenance and registry state') from None
