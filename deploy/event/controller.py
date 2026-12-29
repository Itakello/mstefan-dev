#!/usr/bin/env python3
"""Fail-closed, one-project release controller; installation is explicitly gated."""
import argparse
import base64
import fcntl
import json
import math
import os
import re
import socket
import stat
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import release_observations

REPO = 'mstefan-dev/mstefan-dev'
REPOSITORY_ID = 1036248352
PROJECT = 'proj_w1kqcgR7eY2EZhht'
VOLUME = 'openship-mstefan-payload-data'
CONTAINER_PREFIX = 'openship-mstefan-payload-'
DECLARED_MOUNTS = ['data:/data']
ACTIVATION = Path('/etc/mstefan-event-deploy/activation.json')
PROBE_SOCKET = '/run/mstefan-event-deploy-probe.sock'
SAFEGUARD_SOCKET = '/run/mstefan-event-deploy-safeguard.sock'
SAFEGUARD_TIMEOUT = 5 * 60
PROBE_LIMIT = 32 * 1024
MIN_CONTAINERD_FREE = 15 * 1024**3
SHA = re.compile(r'^[0-9a-f]{40}$')
IMAGE_ID = re.compile(r'sha256:[0-9a-f]{64}')
LIMIT = 40 * 60
PUBLIC = tuple('/' + locale + suffix for locale in ('en', 'it') for suffix in ('', '/projects', '/about'))
PRIVATE = ('/admin', '/admin/login', '/api/users', '/api/users/first-register', '/api/globals/about?draft=true',
           '/api/globals/career?draft=true', '/api/globals/about/versions', '/api/graphql',
           '/en?preview=1', '/it?preview=1', '/en/about?preview=1', '/it/about?preview=1',
           '/en/about?preview=1&previewSource=career')
FAILURES = {'failed', 'failure', 'cancelled', 'canceled', 'partial_failure', 'action_required', 'rejected'}
IMAGE_EXCLUSIONS = ('docs', 'README.md', 'AGENTS.md', 'DESIGN.md',
                    'scripts/visual-review/ai-review.mjs', 'tests/ai-visual-review.test.mjs',
                    'scripts/pr-preview/publish-private-image.py',
                    'scripts/pr-preview/test_publish_private_image.py')

PENDING = {'pending', 'queued', 'building', 'deploying', 'in_progress', 'running', 'reconciling'}


class Blocked(Exception):
    pass


class VerifiedApplicationFailure(Blocked):
    pass


class Refused(Blocked):
    pass


class ProtectedChange(Blocked):
    pass


class Superseded(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise Blocked('HTTP redirect refused')


def field(value, *names):
    if isinstance(value, dict):
        for source in (value, value.get('data', {})):
            if isinstance(source, dict):
                for name in names:
                    if name in source:
                        return source[name]
    raise Blocked('API field missing: ' + names[0])


def protected(path):
    parts = path.lower().split('/')
    return (path in {'package.json', 'pnpm-lock.yaml', 'payload.config.ts', 'Dockerfile',
                     '.dockerignore', 'tsconfig.json', 'next.config.mjs',
                     'lib/i18n/copy.ts', 'lib/i18n/config.ts', 'scripts/baseline-payload-preview.mjs'}
            or path.startswith(('payload/', 'app/(payload)/'))
            or (path.startswith('deploy/payload-') and parts[-1] in {'dockerfile', 'compose.yaml', 'compose.yml', 'entrypoint.sh', 'startup.sh'})
            or any(part in {'migrations', 'collections', 'globals', 'schema', 'schemas'} for part in parts)
            or any(word in parts[-1] for word in ('dockerfile', 'startup', 'entrypoint', 'payload.config')))


def tree_identity(response):
    if response.get('truncated') is not False or not isinstance(response.get('tree'), list):
        raise Blocked('Git tree incomplete')
    entries = {}
    for item in response['tree']:
        if not isinstance(item, dict) or not isinstance(item.get('path'), str):
            raise Blocked('Git tree invalid')
        if protected(item['path']):
            if item['path'] in entries or item.get('type') not in {'tree', 'blob'} or not SHA.fullmatch(str(item.get('sha', ''))):
                raise Blocked('Git tree identity invalid')
            entries[item['path']] = (item['type'], item.get('mode'), item['sha'])
    return entries


def image_inputs(response, dockerignore):
    if response.get('truncated') is not False or not isinstance(response.get('tree'), list):
        raise Blocked('Product Git tree incomplete')
    rules = {line.strip() for line in dockerignore.splitlines() if line.strip() and not line.lstrip().startswith('#')}
    if any(rule.startswith('!') for rule in rules) or not {'.github', '.codex', '.agents', *('/' + path for path in IMAGE_EXCLUSIONS)} <= rules:
        return None
    excluded = ('.github', '.codex', '.agents', *IMAGE_EXCLUSIONS)
    entries, seen = {}, set()
    for item in response['tree']:
        if (not isinstance(item, dict) or not isinstance(item.get('path'), str) or item['path'] in seen
            or item.get('type') not in {'tree', 'blob', 'commit'} or not SHA.fullmatch(str(item.get('sha', '')))):
            raise Blocked('Product Git tree invalid')
        path = item['path']
        seen.add(path)
        build_workflow = path == '.github/workflows/ci.yml' or path.startswith('.github/actions/')
        if item['type'] == 'tree' or (not build_workflow and any(path == root or path.startswith(root + '/') for root in excluded)):
            continue
        entries[path] = (item['type'], item.get('mode'), item['sha'])
    if any(path not in entries or entries[path][0:2] != ('blob', '100644') for path in ('.dockerignore', 'Dockerfile.build', 'package.json', 'pnpm-lock.yaml')):
        raise Blocked('Product build identity missing or not regular')
    return entries


class Client:
    def __init__(self, env):
        self.github = env.get('GITHUB_TOKEN', '')
        self.openship = env['OPENSHIP_TOKEN']

    def request(self, method, url, token=None, body=None, status_only=False):
        headers = {'Accept': 'application/json', 'User-Agent': 'mstefan-event-deploy/1'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        data = None if body is None else json.dumps(body).encode()
        if data is not None:
            headers['Content-Type'] = 'application/json'
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect).open(request, timeout=12) as response:
                if status_only:
                    return response.status
                raw = response.read(1024 * 1024 + 1)
                if len(raw) > 1024 * 1024:
                    raise Blocked('API response too large')
                return json.loads(raw)
        except urllib.error.HTTPError as error:
            if status_only:
                return error.code
            raise Blocked('HTTP request failed: ' + method + ' status ' + str(error.code)) from None
        except (urllib.error.URLError, ValueError, TimeoutError):
            raise Blocked('HTTP request failed: ' + method) from None

    def gh(self, path):
        return self.request('GET', 'https://api.github.com/repos/' + REPO + path, self.github)

    def ship(self, method, path, body=None):
        return self.request(method, 'http://127.0.0.1:4000' + path, self.openship, body)

    def current_master(self, sha):
        if field(field(self.gh('/git/ref/heads/master'), 'object'), 'sha') != sha:
            raise Superseded('event SHA is no longer current master')

    def gate(self, sha, run_id):
        self.current_master(sha)
        run = self.gh('/actions/runs/' + str(run_id))
        expected = {'id': run_id, 'head_sha': sha, 'head_branch': 'master', 'event': 'push', 'status': 'completed', 'conclusion': 'success', 'path': '.github/workflows/ci.yml'}
        if any(run.get(key) != value for key, value in expected.items()) or any(run.get(key, {}).get('full_name') != REPO or run.get(key, {}).get('id') != REPOSITORY_ID for key in ('repository', 'head_repository')):
            raise Blocked('CI run identity or result mismatch')
        response = self.gh('/actions/runs/' + str(run_id) + '/jobs?filter=latest&per_page=100')
        jobs = field(response, 'jobs')
        if not isinstance(jobs, list) or field(response, 'total_count') != len(jobs) or len(jobs) > 100:
            raise Blocked('CI jobs incomplete')
        skipped_docs_name = "github.event.action == 'edited' && !github.event.changes.base && 'docs-workflow-integrity (text edit)' || 'docs-workflow-integrity'"
        jobs = [
            {**job, 'name': 'docs-workflow-integrity'}
            if isinstance(job, dict) and job.get('name') == skipped_docs_name and job.get('conclusion') == 'skipped'
            else job for job in jobs
        ]
        names = [job.get('name') for job in jobs if isinstance(job, dict)]
        base = {'project-technologies', 'verify', 'policy-gate', 'docs-workflow-integrity'}
        # publish-image exists from the commit that moved image builds to CI onward.
        if len(names) != len(jobs) or set(names) not in (base, base | {'publish-image'}) or len(names) != len(set(names)):
            raise Blocked('unexpected CI job set')
        for job in jobs:
            if job['name'] in {'policy-gate', 'docs-workflow-integrity'} and any(job.get(key) != value for key, value in {'run_id': run_id, 'head_sha': sha, 'status': 'completed', 'conclusion': 'skipped'}.items()):
                raise Blocked('PR-only CI job identity or skip mismatch')
        for name in ('project-technologies', 'verify') + (('publish-image',) if 'publish-image' in names else ()):
            matches = [job for job in jobs if isinstance(job, dict) and job.get('name') == name]
            if len(matches) != 1 or any(matches[0].get(key) != value for key, value in {'run_id': run_id, 'head_sha': sha, 'status': 'completed', 'conclusion': 'success'}.items()):
                raise Blocked('required CI job missing, failed or mismatched')

    def baseline(self):
        project = self.ship('GET', '/api/projects/' + PROJECT)
        deployment_id = field(project, 'activeDeploymentId', 'active_deployment_id')
        if not release_observations.valid_id(deployment_id):
            raise Blocked('active deployment invalid')
        record = self.record(deployment_id)
        sha = field(record, 'commitSha', 'commit_sha')
        if not SHA.fullmatch(str(sha)):
            raise Blocked('active commit invalid')
        return {'id': deployment_id, 'sha': sha}

    def record(self, deployment_id, sha=None):
        record = self.ship('GET', '/api/deployments/' + deployment_id)
        if field(record, 'projectId', 'project_id') != PROJECT or (sha and field(record, 'commitSha', 'commit_sha') != sha):
            raise Blocked('deployment identity mismatch')
        return record

    def same_product(self, baseline, sha):
        identities = []
        for revision in (baseline['sha'], sha):
            tree = self.gh('/git/trees/' + revision + '?recursive=1')
            if any(item.get('path') == 'Dockerfile.build.dockerignore' for item in tree.get('tree', [])):
                return False
            ignore = [item for item in tree.get('tree', []) if item.get('path') == '.dockerignore']
            if len(ignore) != 1 or ignore[0].get('type') != 'blob' or ignore[0].get('mode') != '100644' or not SHA.fullmatch(str(ignore[0].get('sha', ''))):
                return False
            blob = self.gh('/git/blobs/' + ignore[0]['sha'])
            if blob.get('encoding') != 'base64' or blob.get('sha') != ignore[0]['sha'] or not isinstance(blob.get('content'), str) or len(blob['content']) > 32768:
                raise Blocked('Product Docker ignore blob invalid')
            try:
                policy = base64.b64decode(''.join(blob['content'].splitlines()), validate=True).decode('utf-8')
            except (ValueError, UnicodeError):
                raise Blocked('Product Docker ignore contents invalid') from None
            identity = image_inputs(tree, policy)
            if identity is None:
                return False
            identities.append(identity)
        return identities[0] == identities[1]

    def compatible(self, baseline, sha):
        old = tree_identity(self.gh('/git/trees/' + baseline['sha'] + '?recursive=1'))
        new = tree_identity(self.gh('/git/trees/' + sha + '?recursive=1'))
        if old != new:
            raise ProtectedChange('schema, dependency or startup change')

    def project_config(self):
        response = self.ship('GET', '/api/projects/' + PROJECT)
        project = response.get('data') if isinstance(response, dict) else None
        expected = {'id': PROJECT, 'gitOwner': 'mstefan-dev', 'gitRepo': 'mstefan-dev', 'gitProvider': 'github',
                    'gitBranch': 'master', 'autoDeploy': False, 'slug': 'mstefan-payload',
                    'routeStrategy': 'loopback-port', 'volumes': DECLARED_MOUNTS}
        if not isinstance(project, dict) or any(type(project.get(key)) is not type(value) or project[key] != value for key, value in expected.items()):
            raise Blocked('live project identity, routing or declared mounts changed')

    def activation(self, attestation, now):
        activation_config(attestation, now)
        self.project_config()

    def probe(self, path=PROBE_SOCKET, timeout=12):
        try:
            metadata = os.lstat(path)
            if not stat.S_ISSOCK(metadata.st_mode) or metadata.st_uid != 0 or metadata.st_mode & 0o007:
                raise Blocked('unsafe root helper socket')
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as stream:
                stream.settimeout(timeout)
                stream.connect(path)
                stream.shutdown(socket.SHUT_WR)
                raw = bytearray()
                while True:
                    chunk = stream.recv(min(4096, PROBE_LIMIT + 1 - len(raw)))
                    if not chunk:
                        break
                    raw.extend(chunk)
                    if len(raw) > PROBE_LIMIT:
                        raise Blocked('root helper response too large')
                return json.loads(raw)
        except (OSError, ValueError):
            raise Blocked('root helper unavailable or invalid') from None

    def safeguard(self, deployment_id):
        """Back up the live volume, prove an isolated restore and retain the running image."""
        result = self.probe(SAFEGUARD_SOCKET, SAFEGUARD_TIMEOUT)
        if (not isinstance(result, dict) or result.get('ok') is not True or result.get('deployment') != deployment_id
                or not isinstance(result.get('archive'), str) or not re.fullmatch('[0-9a-f]{64}', str(result.get('archiveSha256')))
                or not isinstance(result.get('image'), str) or not isinstance(result.get('migrations'), list)):
            raise Blocked('pre-deploy backup, restore proof or retained image failed')
        return {key: result[key] for key in ('archive', 'archiveSha256', 'image', 'migrations')}

    def volume_writer(self, deployment_id, attestation, expected_container=None):
        storage_config(attestation)
        response = self.probe()
        if not isinstance(response, dict) or set(response) != {'ok', 'volume', 'count', 'users', 'containerd_free_bytes', 'openship_api_image'} or response['ok'] is not True or response['volume'] != VOLUME or type(response['count']) is not int or response['count'] != 1 or not isinstance(response['users'], list) or len(response['users']) != 1:
            raise Blocked('volume probe did not establish one writer')
        image = response['openship_api_image']
        if not isinstance(image, str) or not IMAGE_ID.fullmatch(image):
            raise Blocked('OpenShip API image observation invalid')
        if image != attestation['installed_api_revision']:
            raise Blocked('OpenShip API image changed; repeat installed verification and renew the attestation')
        user = response['users'][0]
        if not isinstance(user, dict) or set(user) != {'id', 'name', 'status', 'destination', 'rw', 'mount_type'} or not re.fullmatch('[0-9a-f]{64}', str(user['id'])) or user['name'] != CONTAINER_PREFIX + deployment_id or user['status'] != 'running' or user['destination'] != '/data' or user['rw'] is not True or user['mount_type'] != 'volume':
            raise Blocked('volume writer identity or mount mismatch')
        if expected_container is not None and user['id'] != expected_container:
            raise Blocked('runtime container and volume writer differ')
        available = response['containerd_free_bytes']
        if type(available) is not int or available < 0:
            raise Blocked('Docker free-space observation invalid')
        return available

    def submit(self, sha):
        result = self.ship('POST', '/api/deployments', {'projectId': PROJECT, 'branch': 'master', 'commitSha': sha, 'environment': 'production'})
        deployment_id = field(result, 'deployment_id')
        if not release_observations.valid_id(deployment_id):
            raise Blocked('submitted deployment ID invalid')
        return deployment_id

    def observe(self, deployment_id, sha):
        record = self.record(deployment_id, sha)
        build = self.ship('GET', '/api/deployments/' + deployment_id + '/build')
        durable, runtime, status = field(record, 'status'), field(build, 'deploymentStatus'), field(build, 'status')
        if any(value in FAILURES for value in (durable, runtime, status)):
            raise Blocked('deployment failed')
        if any(value not in PENDING | {'ready', 'no_changes'} for value in (durable, runtime, status)):
            raise Blocked('unknown deployment status')
        return durable == runtime and durable in {'ready', 'no_changes'} and status == 'ready'

    def smoke(self, deployment_id, sha, attestation):
        self.project_config()
        if self.baseline() != {'id': deployment_id, 'sha': sha}:
            raise Blocked('active deployment or commit mismatch')
        self.volume_writer(deployment_id, attestation)
        for path, expected in [(path, 200) for path in PUBLIC] + [(path, 404) for path in PRIVATE]:
            if self.request('GET', 'https://www.mstefan.dev' + path, status_only=True) != expected:
                raise Blocked('public health or privacy check failed')
        if self.baseline() != {'id': deployment_id, 'sha': sha}:
            raise Blocked('active deployment changed during health checks')
        self.volume_writer(deployment_id, attestation)

    def runtime_identity(self, deployment_id, sha, attestation):
        self.project_config()
        project = field(self.ship('GET', '/api/projects/' + PROJECT), 'data')
        if (project.get('serverId') is not None or project.get('port') != 3000
                or project.get('runtimeMode') not in {None, 'docker'}
                or project.get('activeDeploymentId') != deployment_id):
            raise Blocked('local production runtime unavailable')
        record = self.record(deployment_id, sha)
        if (field(record, 'id') != deployment_id or field(record, 'environment') != 'production'
                or field(record, 'status') != 'ready'):
            raise Blocked('active deployment not ready')
        raw = self.ship('GET', '/api/deployments/' + deployment_id + '/info')
        info = raw.get('data', raw) if isinstance(raw, dict) else None
        if not isinstance(info, dict):
            raise Blocked('runtime info unavailable')
        container = info.get('containerId')
        bindings = info.get('hostPortByContainerPort')
        port = bindings.get('3000') if isinstance(bindings, dict) else None
        if (not isinstance(container, str) or not re.fullmatch('[0-9a-f]{64}', container)
                or field(record, 'containerId') != container
                or info.get('status') != 'running' or type(port) is not int or not 1 <= port <= 65535):
            raise Blocked('runtime binding unavailable')
        self.volume_writer(deployment_id, attestation, expected_container=container)
        updated = field(record, 'updatedAt')
        try:
            release_observations.timestamp(updated)
        except release_observations.ObservationError:
            raise Blocked('active deployment timestamp invalid') from None
        return container, port, updated

    def verification(self, deployment_id, sha, attestation):
        identity = self.runtime_identity(deployment_id, sha, attestation)
        public = [self.request('GET', 'https://www.mstefan.dev' + path, status_only=True) for path in PUBLIC]
        # A privacy/configuration mismatch needs attended diagnosis.
        if any(self.request('GET', 'https://www.mstefan.dev' + path, status_only=True) != 404 for path in PRIVATE):
            raise Blocked('privacy verification uncertain')
        local = self.request('GET', f'http://127.0.0.1:{identity[1]}/en/about', status_only=True)
        if self.runtime_identity(deployment_id, sha, attestation) != identity:
            raise Blocked('runtime changed during verification')
        if all(status == 200 for status in public) and local == 200:
            return True
        if public[PUBLIC.index('/en/about')] != 200 and local != 200:
            raise VerifiedApplicationFailure('active release failed public and local application verification')
        raise Blocked('public and local application health disagree')


def storage_config(attestation):
    expected = {'project_id': PROJECT, 'repository': REPO, 'declared_mounts': DECLARED_MOUNTS,
                'docker_volume': VOLUME, 'container_prefix': CONTAINER_PREFIX}
    if not isinstance(attestation, dict) or any(type(attestation.get(key)) is not type(value) or attestation[key] != value for key, value in expected.items()):
        raise Blocked('activation project or storage identity invalid')


def activation_config(attestation, now):
    storage_config(attestation)
    expiry = attestation.get('expires_at')
    if type(expiry) not in {int, float} or not math.isfinite(expiry) or not now < expiry:
        raise Blocked('activation expiry invalid')
    for proof in ('native_stop_first_verified', 'retained_image_verified', 'isolated_restore_verified', 'installed_api_verified'):
        if attestation.get(proof) is not True:
            raise Blocked('activation proof missing: ' + proof)
    if not isinstance(attestation.get('installed_api_revision'), str) or not IMAGE_ID.fullmatch(attestation['installed_api_revision']):
        raise Blocked('installed API revision missing')
    if not isinstance(attestation.get('host_mount_namespace'), str) or not re.fullmatch(r'mnt:\[[1-9][0-9]*\]', attestation['host_mount_namespace']):
        raise Blocked('attested host mount namespace missing or invalid')


def read_activation(path=ACTIVATION):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(descriptor) as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != 0 or metadata.st_mode & 0o022 or metadata.st_size > PROBE_LIMIT:
            raise Blocked('activation must be a bounded root-owned non-writable regular file')
        return json.load(stream)


def save(path, state):
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix='.state-')
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump(state, stream, sort_keys=True)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def load(path):
    if not path.exists():
        return {'phase': 'idle', 'failed_shas': []}
    if path.is_symlink() or path.stat().st_mode & 0o077:
        raise Blocked('unsafe state file')
    state = json.loads(path.read_text())
    if not isinstance(state, dict) or state.get('phase') not in {'idle', 'prepared', 'submit_unknown', 'observing', 'smoke', 'paused'} or not isinstance(state.get('failed_shas'), list):
        raise Blocked('invalid durable state')
    return state


def release_ledger():
    return os.environ.get('MSTEFAN_RELEASE_OBSERVATIONS')


def register_release_ledger(state, path):
    configured = release_ledger()
    bound = state.get('release_observation_ledger')
    if bound is not None:
        if not isinstance(bound, str) or not Path(bound).is_absolute():
            raise Blocked('invalid release observation binding')
        try:
            status = release_observations.capture_state(bound)
            if configured != bound:
                if status == 'ready':
                    release_observations.pause(bound)
                raise Blocked('release observation path changed or disabled')
            if status == 'inactive':
                if state['phase'] != 'idle':
                    raise Blocked('inactive release observation binding requires idle controller')
                release_observations.activate(bound)
                status = 'ready'
            if status == 'paused' or (status == 'pending' and state['phase'] in {'idle', 'prepared'}):
                raise Blocked('release observation state requires reconciliation')
        except (OSError, release_observations.ObservationError):
            raise Blocked('release observation binding unavailable') from None
        return
    if not configured:
        return
    if state['phase'] != 'idle' or not Path(configured).is_absolute():
        raise Blocked('release observation binding requires idle controller and absolute path')
    try:
        status = release_observations.capture_state(configured)
        if status not in {'inactive', 'ready'}:
            raise Blocked('release observation ledger not ready')
    except (OSError, release_observations.ObservationError):
        raise Blocked('release observation binding unavailable') from None
    state['release_observation_ledger'] = configured
    save(path, state)
    if status == 'inactive':
        try:
            release_observations.activate(configured)
        except (OSError, release_observations.ObservationError):
            raise Blocked('release observation activation failed') from None


def mark_release_pending():
    ledger = release_ledger()
    if ledger:
        try:
            release_observations.mark_pending(ledger)
        except (OSError, release_observations.ObservationError):
            raise Blocked('release observation admission failed') from None


def capture_release(client, state, path):
    pending = state.get('release_observation_pending')
    if not pending:
        return
    ledger = release_ledger()
    if not ledger or pending.get('id') != state.get('deployment_id') or pending.get('sha') != state.get('sha'):
        raise Blocked('release observation marker mismatch')
    try:
        release_observations.record(ledger, client, pending['id'], pending['sha'],
                                    pending['baselineSha'], pending['deployedAt'])
    except (OSError, release_observations.ObservationError):
        raise Blocked('release observation capture failed') from None
    state.pop('release_observation_pending')
    save(path, state)


def require_containerd_space(available):
    if type(available) is not int or available < 0:
        raise Blocked('Docker free-space observation invalid')
    if available < MIN_CONTAINERD_FREE:
        raise Blocked(f'Docker volume has {available} bytes available; at least {MIN_CONTAINERD_FREE} bytes (15 GiB) required before image pull')


def verify_release(client, deployment_id, sha, attestation, classify_release):
    if os.environ.get('MSTEFAN_AUTO_RELEASE_CLASSIFICATION') != '1':
        client.smoke(deployment_id, sha, attestation)
        return
    ledger = release_ledger()
    if not ledger:
        raise Blocked('automatic verification requires release capture')
    try:
        client.verification(deployment_id, sha, attestation)
    except VerifiedApplicationFailure:
        if classify_release:
            release_observations.record_verification(ledger, deployment_id, sha, False,
                                                    release_observations.now_utc())
        raise
    release_observations.record_verification(ledger, deployment_id, sha, True,
                                            release_observations.now_utc(), classify_release)


def observe_recovery(client, attestation):
    if os.environ.get('MSTEFAN_AUTO_RELEASE_CLASSIFICATION') != '1':
        return
    ledger = release_ledger()
    if not ledger or not release_observations.has_open_verified_incident(ledger):
        return
    storage_config(attestation)
    baseline = client.baseline()
    verify_release(client, baseline['id'], baseline['sha'], attestation, False)


def tick(client, state, path, sha, run_id, attestation, now):
    register_release_ledger(state, path)
    if state['phase'] == 'paused':
        raise Refused('controller paused; attended reconciliation required')
    if state['phase'] == 'submit_unknown':
        raise Refused('submission unknown; replay refused')
    if state['phase'] != 'idle' and (state.get('sha') != sha or state.get('run_id') != run_id):
        raise Refused('unfinished release requires original event reconciliation')
    if state['phase'] != 'idle' and now >= state['deadline']:
        raise Blocked('deployment deadline exceeded')
    if state['phase'] == 'idle':
        client.gate(sha, run_id)
        client.activation(attestation, now)
        baseline = client.baseline()
        available = client.volume_writer(baseline['id'], attestation)
        if baseline['sha'] == sha:
            verify_release(client, baseline['id'], sha, attestation, False)
            state.update(last_success=sha, last_deployment=baseline['id'])
            save(path, state)
            return
        if sha not in state['failed_shas'] and client.same_product(baseline, sha):
            if not client.observe(baseline['id'], baseline['sha']):
                raise Blocked('unchanged active deployment is not ready')
            verify_release(client, baseline['id'], baseline['sha'], attestation, False)
            client.current_master(sha)
            if client.baseline() != baseline:
                raise Blocked('active baseline changed during product verification')
            state.update(last_success=baseline['sha'], last_deployment=baseline['id'])
            save(path, state)
            return 'unchanged'
        require_containerd_space(available)
        if sha in state['failed_shas']:
            raise Blocked('failed SHA cannot retry unattended')
        try:
            client.compatible(baseline, sha)
            safeguard = None
        except ProtectedChange:
            safeguard = client.safeguard(baseline['id'])
        state.update(phase='prepared', sha=sha, run_id=run_id, baseline=baseline, deadline=now + LIMIT, safeguard=safeguard)
        save(path, state)
    elif state['phase'] == 'prepared':
        client.gate(sha, run_id)
        client.activation(attestation, now)
        if client.baseline() != state['baseline']:
            raise Blocked('active baseline changed before submission')
        require_containerd_space(client.volume_writer(state['baseline']['id'], attestation))
        if client.baseline() != state['baseline']:
            raise Blocked('active baseline changed during writer verification')
        client.current_master(sha)
        mark_release_pending()
        state['phase'] = 'submit_unknown'
        save(path, state)
        deployment_id = client.submit(sha)
        state.update(phase='observing', deployment_id=deployment_id)
        save(path, state)
    elif state['phase'] == 'observing':
        if client.observe(state['deployment_id'], sha):
            if release_ledger():
                if client.baseline() != {'id': state['deployment_id'], 'sha': sha}:
                    raise Blocked('active release identity mismatch before capture')
                state['release_observation_pending'] = {
                    'id': state['deployment_id'], 'sha': sha,
                    'baselineSha': state['baseline']['sha'],
                    'deployedAt': release_observations.now_utc(),
                }
            state['phase'] = 'smoke'
            save(path, state)
    elif state['phase'] == 'smoke':
        capture_release(client, state, path)
        verify_release(client, state['deployment_id'], sha, attestation, True)
        state.update(phase='idle', last_success=sha, last_deployment=state['deployment_id'])
        save(path, state)


def reset(state, path):
    state.update(phase='idle')
    for key in ('sha', 'run_id', 'baseline', 'deadline', 'deployment_id', 'safeguard'):
        state.pop(key, None)
    save(path, state)


def run(client, state, path, sha, run_id, attestation, clock=time.time, sleep=time.sleep):
    try:
        while True:
            previous = state['phase']
            result = tick(client, state, path, sha, run_id, attestation, clock())
            if result == 'unchanged':
                return result
            if state['phase'] == 'idle':
                return 'verified'
            if previous == state['phase']:
                sleep(10)
    except Superseded:
        reset(state, path)
        return 'superseded'
    except Refused:
        raise
    except (Blocked, release_observations.ObservationError, KeyError, TypeError, ValueError, OSError) as error:
        reason = str(error) if isinstance(error, Blocked) else 'invalid configuration, state or local persistence'
        if state['phase'] in {'idle', 'prepared'}:
            # Nothing was submitted, so the live release is untouched and the next event may retry.
            reset(state, path)
            print('mstefan deployment blocked before submission: ' + reason, file=sys.stderr)
            raise
        if sha not in state['failed_shas']:
            state['failed_shas'].append(sha)
        state.update(failure_phase=state['phase'], phase='paused', reason=reason)
        save(path, state)
        raise


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('sha', nargs='?')
    parser.add_argument('run_id', type=int, nargs='?')
    parser.add_argument('--observe-recovery', action='store_true')
    args = parser.parse_args()
    if (args.observe_recovery and (args.sha is not None or args.run_id is not None)) or (not args.observe_recovery and (not args.sha or not SHA.fullmatch(args.sha) or args.run_id is None or args.run_id <= 0)):
        parser.error('invalid event identity')
    path = Path('/var/lib/mstefan-event-deploy/state.json')
    try:
        with open(path.parent / 'controller.lock', 'a+') as lock:
            deadline = time.monotonic() + 30
            while True:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if args.observe_recovery:
                        print('mstefan recovery observation deferred: deployment already running')
                        return 0
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        print('mstefan deployment lock timed out', file=sys.stderr)
                        return 1
                    time.sleep(min(1, remaining))
            attestation = read_activation()
            if args.observe_recovery:
                observe_recovery(Client(os.environ), attestation)
                return 0
            state = load(path)
            result = run(Client(os.environ), state, path, args.sha, args.run_id, attestation)
    except (Blocked, release_observations.ObservationError, KeyError, TypeError, ValueError, OSError):
        print('mstefan deployment blocked; inspect protected state and provider evidence', file=sys.stderr)
        return 1
    if result == 'unchanged':
        print('mstefan production unchanged: candidate ' + args.sha + '; healthy active ' + state['last_success'] + ' (' + state['last_deployment'] + ')')
        return 0
    print(('mstefan event skipped: superseded ' if result == 'superseded' else 'mstefan deployment verified: ') + args.sha)
    return 0


if __name__ == '__main__':
    sys.exit(main())
