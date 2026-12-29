import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runPreview, validatePR, validateProject, payloadSecret, originAuthKey, originToken, clients } from './controller.mjs';
import { GATEWAY_IMAGE, gatewayService } from './gateway.mjs';

const deletedGatewayReport = {
  ok: true, message: 'deleted', orphaned: [], unlinked: [],
  steps: [
    { step: 'cancel_in_flight', status: 'skipped' },
    { step: 'github_webhook', status: 'skipped' },
    { step: 'runtime_cleanup', status: 'ok' },
    { step: 'webmail', status: 'skipped' },
    { step: 'delete_db_row', status: 'ok' },
  ],
};
const sha = 'a'.repeat(40);
const org = 'org_bf9659df-3efc-4659-8893-13baf6533b28';
const production = 'proj_w1kqcgR7eY2EZhht';
const template = {
  id: 'proj_template', organizationId: org, groupId: 'group_preview', serverId: null, deployTarget: 'local', slug: 'mstefan-pr-previews',
  gitProvider: 'github', gitOwner: 'mstefan-dev', gitRepo: 'mstefan-dev', gitBranch: 'master',
  framework: 'docker', packageManager: 'pnpm', hasBuild: true, hasServer: true, rootDirectory: '.', port: 3000, routeStrategy: 'loopback-port', runtimeMode: 'docker',
  sourceKind: 'git', buildKind: 'dockerfile', workloadType: 'web', autoDeploy: false, volumes: ['data:/data'],
  startCommand: null, releaseCommands: null, activeDeploymentId: null, environmentType: 'production', environmentSlug: 'production',
  readiness: { path: '/en/about', port: 3000, timeoutSeconds: 120, stabilizationSeconds: 30 },
};
const child = { ...template, id: 'proj_preview', slug: 'mstefan-pr-previews-pr-42', environmentSlug: 'pr-42',
  environmentType: 'preview', gitBranch: 'feature/example', enabled: true, disabledAt: null };
const gatewayProject = { id: 'proj_gateway', organizationId: org, slug: 'mstefan-pr-preview-gateway-42', serverId: null,
  gitProvider: 'none', framework: 'docker-compose', sourceKind: 'image', buildKind: 'prebuilt', hasBuild: false, port: 8080,
  runtimeMode: 'docker', autoDeploy: false, routeStrategy: 'loopback-port', volumes: [], enabled: true };
const pull = { number: 42, state: 'open', base: { ref: 'master', repo: { full_name: 'mstefan-dev/mstefan-dev', id: 1036248352 } },
  head: { sha, ref: child.gitBranch, repo: { full_name: 'mstefan-dev/mstefan-dev', id: 1036248352 } } };

function fixture(options = {}) {
  const presentService = service => service && { ...structuredClone(service), environment: Object.fromEntries(
    Object.entries(service.environment ?? {}).map(([key, value]) => [key, value === '' ? '' : '••••••••'])) };
  const calls = [];
  const pr = structuredClone(pull);
  let project = options.existing ? structuredClone(child) : null;
  let domain = null;
  let custom = options.custom ?? null;
  let active = options.initialActive ?? '7';
  let bindings = [{ name: 'ACTIVE_PRS', type: 'plain_text', text: active }];
  let gateway = options.gateway ? structuredClone(options.gateway) : null;
  let gatewaySvc = options.gatewayService ? structuredClone(options.gatewayService) : null;
  let gatewayVars = options.gatewayVars ?? [];
  let connections = options.connections ?? [];
  let gatewayRecord;
  const appDomains = options.appDomains ?? [];
  let vars = options.vars ?? [];
  let clock = 0;
  let cancels = 0;
  let routingReady = false;
  let submitted = Boolean(options.existing);
  let priorRecord;
  let recoveryReads = 0;
  const statuses = new Map();
  const record = { id: 'dep_preview', organizationId: org, projectId: child.id, commitSha: sha, environment: 'preview', status: 'ready',
    meta: { organizationId: org, runtimeMode: 'docker', build: 'dockerfile', source: 'git', workload: 'web', port: 3000, volumes: ['data:/data'] } };
  if (options.existing) project.activeDeploymentId = record.id;
  return {
    calls, pr, record, get project() { return project; }, get active() { return active; }, get gateway() { return gateway; }, get gatewaySvc() { return gatewaySvc; },
    args: {
      number: 42, templateId: template.id, seed: 'test-seed-for-previews-'.repeat(3),
      now: () => clock, sleep: async ms => { clock += ms; },
      dnsReady: async () => true,
      async gh(method, path, body) {
        calls.push({ provider: 'gh', method, path, body });
        if (path.includes('/pulls/')) return structuredClone(pr);
        if (method === 'POST' && path.endsWith('/deployments')) return { id: 123 };
        if (method === 'GET' && path.includes('/deployments?')) return [
          { id: 123, environment: 'pr-42', payload: { owner: 'mstefan-pr-previews', pr: 42 } },
          { id: 999, environment: 'production', payload: { owner: 'someone-else' } },
        ];
        if (path.includes('/statuses')) {
          const deploymentId = Number(path.split('/').at(-2));
          if (method === 'GET') return statuses.has(deploymentId) ? [structuredClone(statuses.get(deploymentId))] : [];
          statuses.set(deploymentId, { state: body.state, description: body.description });
          return { state: body.state };
        }
        throw new Error('Unexpected mock GitHub call');
      },
      async ship(name, args) {
        calls.push({ provider: 'ship', name, args });
        assert.notEqual(args.id, production);
        assert.notEqual(args.body?.projectId, production);
        if (name === 'get_projects') return { data: gateway ? [structuredClone(gateway)] : [], total: gateway ? 1 : 0, page: args.query.page, perPage: 100 };
        if (name === 'get_projects_by_id') return { data: structuredClone(args.id === template.id ? template : args.id === gateway?.id ? gateway : project) };
        if (name === 'post_projects') {
          gateway = { ...args.body, slug: args.body.name.toLowerCase().replaceAll(' ', '-'), id: 'proj_gateway', organizationId: org, runtimeMode: 'docker', autoDeploy: false, enabled: true };
          return { data: structuredClone(gateway) };
        }
        if (name === 'get_projects_by_projectId_backup_policies') return { data: [] };
        if (name === 'get_projects_by_id_services') return { services: args.id === project?.id ? options.appServices ?? [] : gatewaySvc ? [presentService(gatewaySvc)] : [] };
        if (name === 'post_projects_by_id_services') {
          gatewaySvc = { ...structuredClone(args.body), id: 'svc_gateway', projectId: gateway.id };
          if (!options.missingServiceDomain) domain = { id: 'dom_origin', projectId: gateway.id, hostname: gatewaySvc.customDomain,
            serviceId: options.wrongServiceDomain ? 'svc_foreign' : gatewaySvc.id, targetPort: 8080, externalIngress: false, sslChallenge: 'http-01' };
          return { service: gatewaySvc };
        }
        if (name === 'get_projects_by_id_services_by_serviceId') return { service: presentService(gatewaySvc) };
        if (name === 'get_projects_by_id_services_containers') return { containers: gatewaySvc ? [{ serviceId: gatewaySvc.id,
          status: gateway.enabled ? 'running' : 'stopped', duplicates: [], imageRef: options.gatewayImage ?? GATEWAY_IMAGE }] : [] };
        if (name === 'get_projects_by_id_services_by_serviceId_env') return { vars: structuredClone(gatewayVars) };
        if (name === 'put_projects_by_id_services_by_serviceId_env') {
          gatewayVars = options.gatewaySavedVars ?? args.body.vars.map(v => ({ ...v, value: v.isSecret ? '********' : v.value }));
          return { success: true };
        }
        if (name === 'get_projects_by_id_app_connection') return { data: { outputs: [{ id: project.slug, internal: true, value: `http://${project.slug}:3000` }] } };
        if (name === 'get_projects_by_id_connections') return { data: structuredClone(connections) };
        if (name === 'post_projects_by_id_connections') { connections = [{ ...args.body, id: 'link_gateway', targetProjectId: gateway.id }]; return { data: { connection: connections[0] } }; }
        if (name === 'post_deployments_build_access') {
          gatewayRecord = { id: 'dep_gateway', projectId: gateway.id, environment: 'production', status: options.gatewayStatus ?? 'ready',
            meta: { serverId: project.serverId, runtimeMode: 'docker', composeServices: options.missingGatewaySnapshot ? undefined
              : (options.gatewaySnapshot ?? [{ ...gatewayService(42), commandArgv: null, everDeployed: false }]).map(presentService) } };
          gateway.activeDeploymentId = gatewayRecord.id;
          if (gatewayRecord.status === 'ready') { gateway.enabled = true; gateway.disabledAt = null; }
          if (options.gatewaySubmissionError) throw new Error('Lost gateway response');
          return { success: true, project_id: gateway.id, deployment_id: gatewayRecord.id };
        }
        if (name === 'get_projects_by_id_environments') return { data: project ? [{ id: project.id, slug: 'pr-42' }] : [] };
        if (name === 'post_projects_by_id_environments') {
          project = structuredClone(child);
          project.routeStrategy = 'auto';
          project.readiness = null;
          return { success: true, data: { id: project.id, slug: project.environmentSlug } };
        }
        if (name === 'get_projects_by_id_env') return { data: args.query.environment === 'production' ? [] : structuredClone(vars) };
        if (name === 'patch_projects_by_id_env') { vars = args.body.upserts.map(v => ({ ...v, value: v.isSecret ? '********' : v.value })); return { data: vars }; }
        if (name === 'get_deployments_by_id') return { data: structuredClone(args.id === gatewayRecord?.id ? gatewayRecord : record) };
        if (name === 'get_deployments_by_id_build') {
          if (args.id === priorRecord?.id) return { deployment_id: priorRecord.id, project_id: priorRecord.projectId, deploymentStatus: priorRecord.status, completionPending: false, cancellationPending: false };
          if (args.id === gatewayRecord?.id) return { deployment_id: gatewayRecord.id, project_id: gateway.id, deploymentStatus: gatewayRecord.status, completionPending: false, cancellationPending: false };
          const pending = (options.cancelTransportError && !options.cancelCompleted) || cancels < (options.pendingCancels ?? 0);
          return { deployment_id: record.id, project_id: child.id, deploymentStatus: record.status,
            completionPending: pending, cancellationPending: record.status === 'cancelled' && pending };
        }
        if (name === 'get_projects_by_id_deployments') {
          if (args.id === gateway?.id) return { data: gatewayRecord ? [structuredClone(gatewayRecord)] : [], total: gatewayRecord ? 1 : 0 };
          let rows = submitted ? [structuredClone(record)] : [];
          if (priorRecord) {
            recoveryReads++;
            rows = recoveryReads <= (options.recoveryDelayReads ?? 0) ? [structuredClone(priorRecord)] : [...rows, structuredClone(priorRecord)];
          }
          if (options.historyOverride && recoveryReads) rows = options.historyOverride;
          return { data: rows, total: rows.length, page: args.query.page, perPage: args.query.perPage };
        }
        if (name === 'post_deployments_by_id_cancel') {
          if (args.id === gatewayRecord?.id) { gatewayRecord.status = 'cancelled'; return { success: true, pending: false, status: 'cancelled' }; }
          if (options.cancelReconcilingRejected && record.status === 'reconciling') throw new Error('Cannot cancel a deployment that is not in progress');
          record.status = 'cancelled';
          cancels++;
          if (options.cancelTransportError) throw new Error('Simulated transport error');
          return cancels <= (options.pendingCancels ?? 0)
            ? { success: false, pending: true, status: 'cancelling' }
            : { success: true, pending: false, status: 'cancelled' };
        }
        if (name === 'get_deployments_by_id_info') return { data: { status: (args.id === gatewayRecord?.id ? gateway : project).enabled ? 'running' : 'exited' } };
        if (name === 'post_deployments') {
          if (!options.noAcceptance) {
            if (submitted) { priorRecord = structuredClone(record); record.id = 'dep_recovered'; }
            submitted = true;
            record.commitSha = sha;
            if (options.submittedStatus) record.status = options.submittedStatus;
            if (record.status === 'ready') project.activeDeploymentId = record.id;
          }
          if (options.submissionError) throw new Error('Simulated lost submission response');
          return options.submissionResponse ?? { data: { project_id: project.id, deployment_id: record.id } };
        }
        if (name === 'patch_projects_by_id') { Object.assign(project, args.body); return { data: project }; }
        if (name === 'post_projects_by_id_enable') { const target = args.id === gateway?.id ? gateway : project; target.enabled = true; target.disabledAt = null; return { data: target }; }
        if (name === 'post_projects_by_id_disable') { const target = args.id === gateway?.id ? gateway : project; target.enabled = false; target.disabledAt = '2026-10-09T00:00:00Z'; return { data: target }; }
        if (name === 'get_domains') return { data: args.query.projectId === project.id ? structuredClone(appDomains) : domain ? [domain] : [] };
        if (name === 'delete_domains_by_id') { const index = appDomains.findIndex(d => d.id === args.id); assert.ok(index >= 0); appDomains.splice(index, 1); return { success: true }; }
        if (name === 'post_domains') { domain = { ...args.body, id: 'dom_origin' }; return { data: domain }; }
        if (name === 'post_domains_by_id_verify') {
          Object.assign(domain, { verified: true, sslStatus: options.tls === false ? 'external' : 'active', sslExpiresAt: '2099-01-01T00:00:00Z' });
          return { verified: true };
        }
        if (name === 'post_projects_by_id_routing_retry') {
          const result = options.routingResult ?? { ok: true };
          routingReady = result.ok === true;
          return result;
        }
        if (name === 'get_domains_by_id') return { data: structuredClone(domain) };
        if (name === 'post_domains_by_id_verify_ssl') return { data: { domain: domain.hostname, sslStatus: domain.sslStatus,
          expiresAt: domain.sslExpiresAt, verified: options.sslVerified !== false } };
        throw new Error('Unexpected mock OpenShip call');
      },
      async cf(method, path, body) {
        calls.push({ provider: 'cf', method, path, body });
        if (path.includes('/settings')) {
          if (method === 'PATCH') { active = body.bindings.find(b => b.name === 'ACTIVE_PRS').text; bindings = body.bindings.map(b => b.type === 'secret_text' ? { name: b.name, type: b.type } : { ...b }); }
          return { bindings: structuredClone(bindings) };
        }
        if (path.includes('/dns_records')) return [];
        if (method === 'GET') return custom ? [custom] : [];
        if (method === 'PUT') { custom = { ...body, id: 'custom_preview' }; return custom; }
        if (method === 'DELETE') { custom = null; return null; }
        throw new Error('Unexpected mock Cloudflare call');
      },
      async probe(url, publicPreview, optionsArg) {
        calls.push({ provider: 'probe', url, publicPreview, options: optionsArg });
        if (optionsArg?.expectedStatus === 404) return options.unauthorizedRejected !== false;
        return options.probe !== false && (!options.requireRouting || routingReady);
      },
    },
  };
}

const mutations = f => f.calls.filter(c => c.provider === 'cf' ? c.method !== 'GET' : c.provider === 'ship' ? !c.name.startsWith('get_') : c.method === 'POST');

test('trusted source-free gateway receives only a per-PR token and uses the validated internal app connection', async () => {
  const f = fixture({ initialActive: '7,42', appDomains: [{ id: 'dom_old', projectId: child.id, hostname: 'preview-origin-pr-42.mstefan.dev' }] });
  await runPreview(f.args);
  assert.equal(f.gateway.gitProvider, 'none');
  assert.equal(f.gateway.gitRepo, undefined);
  assert.deepEqual(f.gateway.volumes, []);
  assert.equal(f.gateway.routeStrategy, 'loopback-port');
  assert.deepEqual(f.gatewaySvc.advanced, gatewayService(42).advanced);
  const token = f.calls.find(c => c.name === 'put_projects_by_id_services_by_serviceId_env');
  assert.deepEqual(token.args.body, { environment: 'production', vars: [{ key: 'PREVIEW_ORIGIN_TOKEN', value: originToken(f.args.seed, 42), isSecret: true },
    { key: 'NGINX_ENVSUBST_FILTER', value: '^PREVIEW_ORIGIN_TOKEN$', isSecret: false }] });
  const appVars = f.calls.find(c => c.name === 'patch_projects_by_id_env').args.body.upserts;
  assert.ok(!appVars.some(v => v.key === 'PREVIEW_ORIGIN_TOKEN' || v.value === originAuthKey(f.args.seed)));
  const key = f.calls.find(c => c.provider === 'cf' && c.method === 'PATCH').body.bindings.find(b => b.name === 'ORIGIN_AUTH_KEY');
  assert.deepEqual(key, { name: 'ORIGIN_AUTH_KEY', type: 'secret_text', text: originAuthKey(f.args.seed) });
  const deploy = f.calls.find(c => c.name === 'post_deployments_build_access');
  assert.deepEqual(deploy.args.body, { projectId: f.gateway.id, environment: 'production', deployTarget: 'local', runtimeMode: 'docker',
    serviceDeploymentMode: 'services', serviceIds: ['svc_gateway'], publicEndpoints: [] });
  const removed = f.calls.findIndex(c => c.name === 'delete_domains_by_id');
  const appDeploy = f.calls.findIndex(c => c.name === 'post_deployments');
  const firstWithdraw = f.calls.findIndex(c => c.provider === 'cf' && c.method === 'PATCH' && c.body.bindings[0].text === '7');
  assert.ok(firstWithdraw < removed && removed < appDeploy);
  assert.ok(!f.calls.some(c => c.name === 'post_domains'));
  const originProbes = f.calls.filter(c => c.provider === 'probe' && c.url.includes('preview-origin'));
  assert.deepEqual(originProbes.map(c => c.options), [{ token: originToken(f.args.seed, 42), expectedStatus: 200 }, { expectedStatus: 404 }]);
});

test('origin signing keys are separated from Payload and each PR gateway token', () => {
  const seed = 's'.repeat(32);
  assert.notEqual(originAuthKey(seed), payloadSecret(seed, 42));
  assert.notEqual(originAuthKey(seed), originToken(seed, 42));
  assert.notEqual(originToken(seed, 42), originToken(seed, 95));
});

test('an origin that accepts unauthenticated requests cannot be published', async () => {
  const f = fixture({ unauthorizedRejected: false });
  await assert.rejects(runPreview(f.args), /origin authentication boundary unverified/);
  assert.equal(f.active, '7');
  assert.equal(f.gateway.enabled, false);
  const disable = f.calls.findIndex(c => c.name === 'post_projects_by_id_disable' && c.args.id === f.gateway.id);
  assert.ok(f.calls.slice(disable + 1).some(c => c.name === 'get_projects_by_id_services_containers'));
  assert.equal(f.calls.filter(c => c.provider === 'probe').length, 2);
  assert.ok(!f.calls.some(c => c.body?.state === 'success' || c.provider === 'cf' && c.method === 'PUT'));
});

test('trusted PR events revoke public access before any failing native template read', async () => {
  for (const state of ['open', 'closed']) {
  const f = fixture({ initialActive: '7,42', custom: { id: 'custom_preview', hostname: 'pr-42.preview.mstefan.dev',
    service: 'mstefan-pr-previews', environment: 'production', zone_id: '3352ae407d84634ce4524a7a7629383f' } });
  f.pr.state = state;
  const native = f.args.ship;
  f.args.ship = async (name, args) => {
    if (name === 'get_projects_by_id' && args.id === template.id) { f.calls.push({ provider: 'ship', name, args }); throw new Error('Native unavailable'); }
    return native(name, args);
  };
  await assert.rejects(runPreview(f.args), /Native unavailable/);
  assert.equal(f.active, '7');
  const removal = f.calls.findIndex(c => c.provider === 'cf' && c.method === 'DELETE');
  const firstNative = f.calls.findIndex(c => c.provider === 'ship');
  assert.ok(removal >= 0 && removal < firstNative);
  assert.ok(!f.calls.some(c => c.body?.state === 'inactive'));
  }
});

test('closed PR revokes public access even when configured template identity is invalid', async () => {
  const f = fixture({ initialActive: '7,42' });
  f.pr.state = 'closed';
  f.args.templateId = production;
  await assert.rejects(runPreview(f.args), /TEMPLATE_ID invalid/);
  assert.equal(f.active, '7');
  assert.ok(!f.calls.some(c => c.provider === 'ship'));
});

test('closed PR deletes its public hostname before fallible Worker settings or signing validation', async () => {
  for (const invalidSeed of [false, true]) {
    const f = fixture({ initialActive: '7,42', custom: { id: 'custom_preview', hostname: 'pr-42.preview.mstefan.dev',
      service: 'mstefan-pr-previews', environment: 'production', zone_id: '3352ae407d84634ce4524a7a7629383f' } });
    f.pr.state = 'closed';
    if (invalidSeed) f.args.seed = '';
    else {
      const cf = f.args.cf;
      f.args.cf = async (method, path, body) => path.includes('/settings')
        ? { bindings: [{ name: 'UNEXPECTED', type: 'plain_text', text: '' }] } : cf(method, path, body);
    }
    await assert.rejects(runPreview(f.args), invalidSeed ? /at least 32 characters/ : /Worker bindings changed/);
    assert.ok(f.calls.some(c => c.provider === 'cf' && c.method === 'DELETE'));
    assert.ok(!f.calls.some(c => c.provider === 'ship' || c.body?.state === 'inactive'));
  }
});

test('gateway requires its native service-owned origin and never creates a project route fallback', async () => {
  for (const options of [{ missingServiceDomain: true }, { wrongServiceDomain: true }]) {
    const f = fixture(options);
    await assert.rejects(runPreview(f.args), /Origin domain identity mismatch/);
    assert.equal(f.active, '7');
    assert.ok(!f.calls.some(c => c.name === 'post_domains' || c.name === 'post_domains_by_id_verify' || c.body?.state === 'success'));
  }
});

test('gateway isolation rejects Git source, persistent volumes and shared-network route selection', async () => {
  for (const change of [{ gitRepo: 'mstefan-dev' }, { volumes: ['data:/data'] }, { routeStrategy: 'container-ip' }]) {
    const f = fixture({ gateway: { ...gatewayProject, ...change } });
    await assert.rejects(runPreview(f.args), /Gateway project isolation mismatch/);
    assert.ok(!f.calls.some(c => c.name === 'post_deployments_build_access' || c.body?.state === 'success'));
  }
});

test('gateway discovery rejects production identity before any resource read', async () => {
  const f = fixture({ gateway: { ...gatewayProject, id: production } });
  await assert.rejects(runPreview(f.args), /Gateway project identity invalid/);
  assert.ok(!f.calls.some(c => c.args?.id === production));
});

test('gateway rejects unpinned service source and extra service environment keys', async () => {
  for (const options of [
    { gatewayService: { ...gatewayService(42), id: 'svc_gateway', projectId: gatewayProject.id, image: 'nginx:latest' } },
    { gatewayVars: [{ key: 'UNRELATED_TOKEN', isSecret: true }] },
  ]) {
    const f = fixture({ gateway: gatewayProject, ...options });
    await assert.rejects(runPreview(f.args), /Gateway service recipe changed|Unexpected gateway service variables/);
    assert.ok(!f.calls.some(c => c.name === 'post_deployments_build_access' || c.body?.state === 'success'));
  }
});

test('gateway publication requires the actual pinned runtime image', async () => {
  const f = fixture({ gatewayImage: 'nginx:latest' });
  await assert.rejects(runPreview(f.args), /Gateway runtime image mismatch/);
  assert.equal(f.active, '7');
  assert.ok(!f.calls.some(c => c.body?.state === 'success' || c.provider === 'probe'));
});

test('gateway publication requires the exact frozen service configuration', async () => {
  for (const options of [
    { missingGatewaySnapshot: true },
    { gatewaySnapshot: [{ ...gatewayService(42), image: 'nginx:latest' }] },
    { gatewaySnapshot: [{ ...gatewayService(42), advanced: { files: [{ path: '/etc/nginx/templates/default.conf.template', content: 'unguarded proxy' }] } }] },
    { gatewaySnapshot: [{ ...gatewayService(42), environment: { EXTRA_FILTER: '.*' } }] },
  ]) {
    const f = fixture(options);
    await assert.rejects(runPreview(f.args), /Gateway frozen service configuration missing|Gateway service recipe changed|Gateway service environment changed/);
    assert.equal(f.active, '7');
    assert.ok(!f.calls.some(c => c.body?.state === 'success' || c.provider === 'probe'));
  }
});

test('gateway scoped environment verifies the literal nonsecret filter and secret token classifications', async () => {
  for (const filter of [
    { key: 'NGINX_ENVSUBST_FILTER', value: '.*', isSecret: false },
    { key: 'NGINX_ENVSUBST_FILTER', value: '••••••••', isSecret: true },
  ]) {
    const f = fixture({ gatewaySavedVars: [{ key: 'PREVIEW_ORIGIN_TOKEN', value: '********', isSecret: true }, filter] });
    await assert.rejects(runPreview(f.args), /Gateway environment storage unverified/);
    assert.ok(!f.calls.some(c => c.name === 'post_deployments_build_access' || c.body?.state === 'success'));
  }
  const f = fixture();
  await runPreview(f.args);
  assert.deepEqual(f.gatewaySvc.environment, {});
});

test('native frozen configuration normalization preserves property-order independence and null argv', async () => {
  const recipe = gatewayService(42);
  const gatewaySnapshot = [{ ...recipe, commandArgv: null, everDeployed: false,
    advanced: { files: recipe.advanced.files.map(file => ({ content: file.content, path: file.path })) } }];
  const f = fixture({ gatewaySnapshot });
  assert.equal((await runPreview(f.args)).state, 'ready');
});

test('app compose sources and persisted services are rejected before any deployment', async () => {
  const f = fixture({ existing: true, appServices: [{ id: 'svc_untrusted', projectId: child.id }] });
  await assert.rejects(runPreview(f.args), /Unexpected preview app services/);
  assert.ok(!f.calls.some(c => c.name === 'post_deployments' || c.name === 'post_deployments_build_access'));
  assert.throws(() => validateProject({ ...child, composePath: 'docker-compose.yml' }, template, 42), /compose source changed/);
});

test('lost gateway submission is recovered without resubmission', async () => {
  const f = fixture({ gatewaySubmissionError: true });
  assert.equal((await runPreview(f.args)).state, 'ready');
  assert.equal(f.calls.filter(c => c.name === 'post_deployments_build_access').length, 1);
});

test('close stops the gateway and app while retaining the app volume', async () => {
  const f = fixture();
  await runPreview(f.args);
  f.pr.state = 'closed';
  assert.equal((await runPreview(f.args)).state, 'closed');
  assert.equal(f.gateway.enabled, false);
  assert.equal(f.project.enabled, false);
  assert.deepEqual(f.project.volumes, ['data:/data']);
  assert.ok(f.calls.some(c => c.name === 'get_projects_by_id_services_containers' && c.args.id === f.gateway.id));
  assert.ok(!f.calls.some(c => c.name?.startsWith('delete_projects')));
});

test('lost accepted submission is recovered once from fresh exact history and verified before publication', async () => {
  const f = fixture({ existing: true, initialActive: '7,42', submissionError: true, recoveryDelayReads: 2 });
  f.record.commitSha = 'b'.repeat(40);
  assert.equal((await runPreview(f.args)).state, 'ready');
  assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, 1);
  const withdraw = f.calls.findIndex(c => c.provider === 'cf' && c.method === 'PATCH' && c.body.bindings[0].text === '7');
  const submit = f.calls.findIndex(c => c.name === 'post_deployments');
  const verified = f.calls.findIndex(c => c.name === 'get_deployments_by_id_info' && c.args.id === 'dep_recovered');
  const publish = f.calls.findIndex(c => c.body?.state === 'success');
  assert.ok(withdraw < submit && submit < verified && verified < publish);
});

test('uncertain submission cannot reuse old history or leave an unverified preview public', async () => {
  const f = fixture({ existing: true, initialActive: '7,42', submissionError: true, noAcceptance: true });
  f.record.status = 'building';
  await assert.rejects(runPreview(f.args), /submission could not be reconciled within one minute/);
  assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, 1);
  const submit = f.calls.findIndex(c => c.name === 'post_deployments');
  assert.ok(f.calls.slice(submit + 1).filter(c => c.name === 'get_projects_by_id_deployments').length <= 4);
  assert.equal(f.active, '7');
  assert.ok(!f.calls.some(c => c.body?.state === 'success' || c.provider === 'probe'));
});

test('malformed accepted response recovers through history and still rejects unsafe runtime recipe', async () => {
  const f = fixture({ submissionResponse: { data: { project_id: child.id } }, initialActive: '7,42' });
  f.record.meta.volumes = ['production:/data'];
  await assert.rejects(runPreview(f.args), /release recipe changed/);
  assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, 1);
  assert.equal(f.active, '7');
  assert.ok(!f.calls.some(c => c.body?.state === 'success'));
});

test('lost submission recovered in reconciling is cancelled after failed verification', async () => {
  const f = fixture({ submissionError: true, submittedStatus: 'reconciling', initialActive: '7,42' });
  await assert.rejects(runPreview(f.args), /readiness timed out/);
  assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, 1);
  assert.ok(f.calls.some(c => c.name === 'post_deployments_by_id_cancel' && c.args.id === f.record.id));
  assert.equal(f.record.status, 'cancelled');
  assert.equal(f.active, '7');
  assert.ok(!f.calls.some(c => c.body?.state === 'success'));
});

test('recovered cancelled submission waits for its durable worker lease before reporting error', async () => {
  const f = fixture({ submissionError: true, submittedStatus: 'cancelled', pendingCancels: 2, initialActive: '7,42' });
  await assert.rejects(runPreview(f.args), /deployment failed or requires action/);
  assert.equal(f.calls.filter(c => c.name === 'post_deployments_by_id_cancel').length, 3);
  assert.equal(f.active, '7');
  assert.ok(!f.calls.some(c => c.body?.state === 'success'));
});

test('close cancels reconciling releases before disabling retained runtime', async () => {
  const f = fixture({ existing: true });
  f.record.status = 'reconciling';
  f.pr.state = 'closed';
  assert.equal((await runPreview(f.args)).state, 'closed');
  const cancel = f.calls.findIndex(c => c.name === 'post_deployments_by_id_cancel');
  const disable = f.calls.findIndex(c => c.name === 'post_projects_by_id_disable');
  assert.ok(cancel >= 0 && cancel < disable);
});

test('retargeted PRs withdraw and stop existing previews without deploying the new base', async () => {
  for (const existing of [false, true]) {
    const f = fixture({ existing, initialActive: '7,42' });
    f.pr.base.ref = 'feature/other';
    assert.equal((await runPreview(f.args)).state, 'closed');
    assert.equal(f.active, '7');
    assert.ok(!f.calls.some(c => c.name === 'post_deployments' || c.name === 'post_projects_by_id_environments'));
    if (existing) assert.equal(f.project.enabled, false);
  }
});

test('native rejection of a persistent reconciling release fails closed within the cancellation bound', async () => {
  const f = fixture({ existing: true, initialActive: '7,42', cancelReconcilingRejected: true });
  f.record.status = 'reconciling';
  f.pr.state = 'closed';
  await assert.rejects(runPreview(f.args), /cancellation did not finish within five minutes/);
  assert.equal(f.active, '7');
  assert.equal(f.calls.filter(c => c.name === 'post_deployments_by_id_cancel').length, 20);
  assert.ok(!f.calls.some(c => c.name === 'post_projects_by_id_disable' || c.body?.state === 'inactive'));
});

test('older native cancellation lease proof works without completionPending and still blocks a live worker', async () => {
  for (const cancellationPending of [false, true]) {
    const f = fixture({ existing: true });
    f.record.status = 'building';
    f.pr.state = 'closed';
    const ship = f.args.ship;
    f.args.ship = async (name, args) => {
      const result = await ship(name, args);
      if (name === 'get_deployments_by_id_build') {
        delete result.completionPending;
        result.cancellationPending = cancellationPending;
      }
      return result;
    };
    if (cancellationPending) {
      await assert.rejects(runPreview(f.args), /cancellation did not finish within five minutes/);
      assert.ok(!f.calls.some(c => c.name === 'post_projects_by_id_disable' || c.body?.state === 'inactive'));
    } else assert.equal((await runPreview(f.args)).state, 'closed');
  }
});

test('uncertain submission rejects history belonging to another project', async () => {
  const f = fixture({ existing: true, initialActive: '7,42', submissionError: true,
    historyOverride: [{ id: 'dep_foreign', projectId: production, environment: 'preview', commitSha: sha }] });
  f.record.commitSha = 'b'.repeat(40);
  await assert.rejects(runPreview(f.args), /history release mismatch/);
  assert.equal(f.active, '7');
  assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, 1);
  assert.ok(!f.calls.some(c => c.body?.state === 'success' || c.name === 'post_deployments_by_id_cancel'));
});

test('new preview isolates source, database namespace, signing key and publishes only after HTTPS', async () => {
  const f = fixture();
  assert.equal((await runPreview(f.args)).state, 'ready');
  const created = f.calls.find(c => c.name === 'post_projects_by_id_environments');
  assert.deepEqual(created.args.body, { environmentName: 'PR 42', environmentSlug: 'pr-42', environmentType: 'preview', sourceMode: 'branch', gitBranch: pull.head.ref });
  const deploy = f.calls.find(c => c.name === 'post_deployments');
  assert.deepEqual(deploy.args.body, { projectId: child.id, environment: 'preview', branch: pull.head.ref, commitSha: sha });
  const upserts = f.calls.find(c => c.name === 'patch_projects_by_id_env').args.body.upserts;
  assert.equal(upserts.find(v => v.key === 'PAYLOAD_SECRET').value, payloadSecret(f.args.seed, 42));
  assert.equal(upserts.length, 4);
  assert.equal(upserts.find(v => v.key === 'SITE_DEPLOYMENT').value, 'private');
  assert.equal(f.active, '7,42');
  const success = f.calls.findIndex(c => c.body?.state === 'success');
  const originProbe = f.calls.findIndex(c => c.url === 'https://preview-origin-pr-42.mstefan.dev/en/about');
  const publicProbe = f.calls.findIndex(c => c.url === 'https://pr-42.preview.mstefan.dev/en/about');
  const custom = f.calls.findIndex(c => c.provider === 'cf' && c.method === 'PUT');
  assert.ok(originProbe < custom && custom < publicProbe && publicProbe < success);
  assert.equal(f.calls[success].body.environment_url, 'https://pr-42.preview.mstefan.dev');
});

test('first native release supplies its resolved target before gateway creation', async () => {
  const f = fixture();
  const ship = f.args.ship;
  let submitted = false;
  f.args.ship = async (name, args) => {
    const result = await ship(name, args);
    if (name === 'post_deployments') submitted = true;
    if (name === 'get_projects_by_id' && args.id === child.id && !submitted) result.data.deployTarget = null;
    return result;
  };
  assert.equal((await runPreview(f.args)).state, 'ready');
  assert.equal(f.gateway.serverId, undefined);
});

test('signing keys differ between PRs and the seed is never the runtime value', () => {
  const seed = 's'.repeat(32);
  assert.notEqual(payloadSecret(seed, 1), payloadSecret(seed, 2));
  assert.notEqual(payloadSecret(seed, 1), seed);
  assert.equal(payloadSecret(seed, 1).length, 64);
  assert.throws(() => payloadSecret('short', 1), /at least 32/);
});

test('newly verified origin is routed before readiness and publication', async () => {
  const f = fixture({ requireRouting: true });
  assert.equal((await runPreview(f.args)).state, 'ready');
  const verify = f.calls.findIndex(c => c.name === 'post_domains_by_id_verify');
  const repair = f.calls.findIndex(c => c.name === 'post_projects_by_id_routing_retry');
  const probe = f.calls.findIndex(c => c.provider === 'probe');
  assert.ok(verify < repair && repair < probe);
  assert.deepEqual(f.calls[repair].args, { id: 'proj_gateway' });
});

test('rejected or malformed routing repair prevents preview publication', async () => {
  for (const routingResult of [{ ok: false }, { ok: 'true' }]) {
    const f = fixture({ requireRouting: true, routingResult });
    await assert.rejects(runPreview(f.args), /origin routing refresh failed/);
    assert.ok(!f.calls.some(c => c.provider === 'probe' || c.method === 'PUT' || c.body?.state === 'success'));
    assert.ok(f.calls.some(c => c.body?.state === 'error'));
  }
});

test('native child routing and readiness defaults are configured only after isolation validation', async () => {
  const f = fixture();
  await runPreview(f.args);
  const route = f.calls.findIndex(c => c.name === 'patch_projects_by_id' && c.args.body.routeStrategy);
  const created = f.calls.findIndex(c => c.name === 'post_projects_by_id_environments');
  const before = f.calls.slice(created + 1, route);
  assert.ok(before.some(c => c.name === 'get_projects_by_id' && c.args.id === child.id));
  assert.deepEqual(f.calls[route].args.body, { routeStrategy: 'loopback-port', readiness: template.readiness });
  assert.equal(f.project.routeStrategy, 'loopback-port');
  assert.deepEqual(f.project.readiness, template.readiness);
});

test('a created child outside the expected namespace receives no recipe patch', async () => {
  const f = fixture();
  const original = f.args.ship;
  f.args.ship = async (name, args) => {
    const response = await original(name, args);
    if (name === 'post_projects_by_id_environments') f.project.slug = 'mstefan-payload';
    return response;
  };
  await assert.rejects(runPreview(f.args), /Preview recipe or namespace changed/);
  assert.ok(!f.calls.some(c => c.name === 'patch_projects_by_id' || c.name === 'patch_projects_by_id_env'));
});

test('forks skip every provider mutation', async () => {
  const f = fixture();
  f.pr.head.repo.full_name = 'someone/mstefan-dev';
  assert.deepEqual(await runPreview(f.args), { state: 'skipped', reason: 'fork' });
  assert.deepEqual(mutations(f), []);
});

test('invalid PR identity and injection-like source SHA fail closed', async () => {
  const f = fixture();
  await assert.rejects(runPreview({ ...f.args, number: '42/../../production' }), /PR number invalid/);
  assert.equal(f.calls.length, 0);
  f.pr.head.sha = '$(cat .env)';
  await assert.rejects(runPreview(f.args), /PR source invalid/);
  assert.deepEqual(mutations(f), []);
  assert.throws(() => validatePR({ ...pull, number: 1 }, 42), /identity/);
});

test('production, shared volume slug, altered mounts and runtime recipes are rejected', () => {
  for (const change of [{ id: production }, { id: template.id }, { slug: 'mstefan-payload' }, { groupId: 'prod' },
    { volumes: ['/host:/data'] }, { volumes: ['data:/data', 'production:/other'] }, { runtimeMode: 'bare' },
    { environmentType: 'production' }, { autoDeploy: true }, { startCommand: 'curl secret' }]) {
    assert.throws(() => validateProject({ ...child, ...change }, template, 42));
  }
});

test('production template ID blocks native operations after preview withdrawal', async () => {
  const f = fixture();
  await assert.rejects(runPreview({ ...f.args, templateId: production }), /TEMPLATE_ID invalid/);
  assert.ok(!f.calls.some(c => c.provider === 'ship'));
  assert.deepEqual(mutations(f).filter(c => c.provider !== 'cf'), []);
});

test('replay uses the exact existing successful release without rebuilding', async () => {
  const f = fixture({ existing: true });
  await runPreview(f.args);
  assert.ok(!f.calls.some(c => ['post_deployments', 'post_projects_by_id_environments'].includes(c.name)));
});

test('unexpected integration variables block deployment and remain untouched', async () => {
  const f = fixture({ vars: [{ key: 'NOTION_TOKEN', isSecret: true, value: '********' }] });
  await assert.rejects(runPreview(f.args), /Unexpected preview environment/);
  assert.ok(!f.calls.some(c => ['post_deployments', 'patch_projects_by_id_env'].includes(c.name)));
  assert.ok(f.calls.some(c => c.body?.state === 'error'));
});

test('retained preview reopens using its existing database namespace and release', async () => {
  const f = fixture({ existing: true });
  f.project.enabled = false;
  f.project.disabledAt = '2026-10-09T00:00:00Z';
  assert.equal((await runPreview(f.args)).state, 'ready');
  assert.ok(f.calls.some(c => c.name === 'post_projects_by_id_enable'));
  assert.ok(!f.calls.some(c => ['post_deployments', 'post_projects_by_id_environments'].includes(c.name)));
});

test('successful provider record with altered release mounts cannot publish', async () => {
  const f = fixture();
  f.record.meta.volumes = ['production:/data'];
  await assert.rejects(runPreview(f.args), /release recipe changed/);
  assert.ok(!f.calls.some(c => c.body?.state === 'success' || c.method === 'PUT'));
});

test('close removes only owned public hostname and disables runtime without deleting data', async () => {
  const f = fixture({ existing: true, custom: { id: 'custom_preview', hostname: 'pr-42.preview.mstefan.dev',
    service: 'mstefan-pr-previews', environment: 'production', zone_id: '3352ae407d84634ce4524a7a7629383f' } });
  f.pr.state = 'closed';
  assert.equal((await runPreview(f.args)).state, 'closed');
  assert.equal(f.project.enabled, false);
  assert.equal(f.active, '7');
  assert.ok(f.calls.some(c => c.method === 'DELETE' && c.path.endsWith('/custom_preview')));
  assert.ok(!f.calls.some(c => c.name?.startsWith('delete_') || c.path?.includes('/deployments/999/statuses')));
  assert.ok(!f.calls.some(c => c.path?.includes('dns_records')));
});

test('foreign hostname ownership prevents removal', async () => {
  const f = fixture({ existing: true, custom: { id: 'foreign', hostname: 'pr-42.preview.mstefan.dev', service: 'other', environment: 'production', zone_id: '3352ae407d84634ce4524a7a7629383f' } });
  f.pr.state = 'closed';
  await assert.rejects(runPreview(f.args), /belongs to another resource/);
  assert.ok(!f.calls.some(c => c.method === 'DELETE'));
});

test('native TLS must be active: external TLS state times out and cannot publish a URL', async () => {
  const f = fixture({ tls: false });
  await assert.rejects(runPreview(f.args), /timed out/);
  assert.ok(!f.calls.some(c => c.method === 'PUT' || c.body?.state === 'success'));
  assert.ok(f.calls.some(c => c.body?.state === 'error'));
  assert.ok(f.calls.filter(c => c.name === 'get_domains_by_id').length <= 120);
});

test('certificate issuance waits for DNS propagation and never retries issuance while DNS is pending', async () => {
  for (const ready of [true, false]) {
    const f = fixture();
    let reads = 0;
    f.args.dnsReady = async hostname => {
      assert.equal(hostname, 'preview-origin-pr-42.mstefan.dev');
      reads++;
      assert.ok(!f.calls.some(c => c.name === 'post_domains_by_id_verify'));
      return ready && reads > 2;
    };
    if (ready) {
      assert.equal((await runPreview(f.args)).state, 'ready');
      assert.equal(reads, 3);
      assert.equal(f.calls.filter(c => c.name === 'post_domains_by_id_verify').length, 1);
    } else {
      await assert.rejects(runPreview(f.args), /timed out/);
      assert.equal(f.gateway.enabled, false);
      assert.ok(!f.calls.some(c => c.name === 'post_domains_by_id_verify' || c.body?.state === 'success'));
    }
  }
});

test('public DNS gate requires both resolver views and accepts AAAA NODATA without credentials', async () => {
  const hostname = 'preview-origin-pr-42.mstefan.dev';
  for (const failure of [null, 'NXDOMAIN', 'malformed']) {
    const api = clients({ GITHUB_TOKEN: 'fake-gh', OPENSHIP_TOKEN: 'fake-ship', CLOUDFLARE_API_TOKEN: 'fake-cf' }, async (url, options) => {
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(options.headers.Accept, 'application/dns-json');
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('name'), hostname);
      const type = Number(parsed.searchParams.get('type'));
      if (parsed.hostname === 'dns.google' && failure === 'NXDOMAIN') return Response.json({ Status: 3 });
      if (parsed.hostname === 'dns.google' && failure === 'malformed') return Response.json({ Status: 0 });
      return Response.json({ Status: 0, Question: [{ name: `${hostname}.`, type }],
        ...(type === 1 ? { Answer: [{ name: hostname, type: 1, data: '188.114.97.3' }] } : {}) });
    });
    assert.equal(await api.dnsReady(hostname), failure === null);
  }
});

test('Cloudflare hostname removal accepts its empty success response without accepting empty reads or failed deletes', async () => {
  const path = '/accounts/17adf7cbee8c9709bd3ffb656890f985/workers/domains/owned-domain';
  const env = { GITHUB_TOKEN: 'fake-gh', OPENSHIP_TOKEN: 'fake-ship', CLOUDFLARE_API_TOKEN: 'fake-cf' };
  const api = clients(env, async () => new Response(null, { status: 200 }));
  assert.equal(await api.cf('DELETE', path), undefined);
  await assert.rejects(api.cf('GET', path), /Provider response invalid/);
  await assert.rejects(api.cf('DELETE', '/zones/owned-zone/dns_records/owned-record'), /Provider response invalid/);
  const denied = clients(env, async () => new Response(null, { status: 403 }));
  await assert.rejects(denied.cf('DELETE', path), /Provider request failed \(403\)/);
});

test('saved active TLS state does not override a failed native certificate observation', async () => {
  const f = fixture({ sslVerified: false });
  await assert.rejects(runPreview(f.args), /timed out/);
  assert.ok(!f.calls.some(c => c.method === 'PUT' || c.body?.state === 'success'));
});

test('new SHA arriving during polling prevents stale URL publication', async () => {
  const f = fixture();
  const original = f.args.ship;
  f.args.ship = async (name, args) => {
    const result = await original(name, args);
    if (name === 'post_deployments') f.pr.head.sha = 'b'.repeat(40);
    return result;
  };
  await assert.rejects(runPreview(f.args), /PR changed/);
  assert.ok(!f.calls.some(c => c.body?.state === 'success' || c.method === 'PUT'));
});

test('closed PR arriving during polling completes cleanup', async () => {
  const f = fixture();
  const original = f.args.ship;
  f.args.ship = async (name, args) => {
    const result = await original(name, args);
    if (name === 'post_deployments') f.pr.state = 'closed';
    return result;
  };
  await assert.rejects(runPreview(f.args), /PR changed/);
  assert.equal(f.project.enabled, false);
  assert.ok(!f.calls.some(c => c.body?.state === 'success'));
});

test('close or retarget after gateway submission stops the app even when gateway disable fails', async () => {
  for (const retarget of [false, true]) {
    const f = fixture();
    const ship = f.args.ship;
    let submitted = false;
    f.args.ship = async (name, args) => {
      if (submitted && name === 'post_projects_by_id_disable' && args.id === gatewayProject.id) throw new Error('Gateway disable unavailable');
      const result = await ship(name, args);
      if (name === 'post_deployments_build_access') {
        submitted = true;
        if (retarget) f.pr.base.ref = 'feature/other'; else f.pr.state = 'closed';
      }
      return result;
    };
    await assert.rejects(runPreview(f.args), /Gateway disable unavailable/);
    assert.equal(f.project.enabled, false);
    assert.deepEqual(f.project.volumes, ['data:/data']);
    assert.ok(!f.active.split(',').includes('42'));
    assert.ok(!f.calls.some(c => ['success', 'inactive'].includes(c.body?.state)));
  }
});

test('replay recovers native defaults after an accepted child creation response is lost', async () => {
  for (const failure of ['post_projects_by_id_environments', 'get_projects_by_id', 'patch_projects_by_id']) for (const closed of [false, true]) {
    const f = fixture();
    const ship = f.args.ship;
    let failed = false;
    f.args.ship = async (name, args) => {
      const result = await ship(name, args);
      if (!failed && name === failure && (name !== 'get_projects_by_id' || args.id === child.id)) {
        failed = true;
        throw new Error('Lost child preparation response');
      }
      return result;
    };
    await assert.rejects(runPreview(f.args), /Lost child preparation response/);
    if (closed) f.pr.state = 'closed';
    assert.equal((await runPreview(f.args)).state, closed ? 'closed' : 'ready');
    assert.equal(f.calls.filter(c => c.name === 'post_projects_by_id_environments').length, 1);
    assert.deepEqual(f.project.volumes, ['data:/data']);
    if (closed) assert.equal(f.project.enabled, false);
  }
});

test('partial child recovery rejects changed ownership, storage or deployed state before patching', async () => {
  for (const change of [{ groupId: 'foreign' }, { volumes: ['foreign:/data'] }, { activeDeploymentId: 'dep_foreign' }, { routeStrategy: 'public' }]) {
    const f = fixture();
    const ship = f.args.ship;
    f.args.ship = async (name, args) => {
      const result = await ship(name, args);
      if (name === 'post_projects_by_id_environments') {
        Object.assign(f.project, change);
        throw new Error('Lost child creation response');
      }
      return result;
    };
    await assert.rejects(runPreview(f.args), /Lost child creation response/);
    await assert.rejects(runPreview(f.args));
    assert.ok(!f.calls.some(c => c.name === 'patch_projects_by_id' || c.name === 'post_deployments'));
  }
});

test('close during an unfinished build cancels it before disabling and preserves volumes', async () => {
  const f = fixture();
  f.record.status = 'building';
  const original = f.args.ship;
  f.args.ship = async (name, args) => {
    const result = await original(name, args);
    if (name === 'post_deployments') f.pr.state = 'closed';
    return result;
  };
  await assert.rejects(runPreview(f.args), /PR changed/);
  assert.equal(f.record.status, 'cancelled');
  const cancel = f.calls.findIndex(c => c.name === 'post_deployments_by_id_cancel');
  const disable = f.calls.findIndex(c => c.name === 'post_projects_by_id_disable');
  assert.ok(cancel >= 0 && cancel < disable);
  assert.deepEqual(f.project.volumes, ['data:/data']);
});

test('pending cancellation waits for durable completion before close disables the project', async () => {
  const f = fixture({ existing: true, pendingCancels: 2 });
  f.record.status = 'building';
  f.pr.state = 'closed';
  assert.equal((await runPreview(f.args)).state, 'closed');
  const cancellations = f.calls.filter(c => c.name === 'post_deployments_by_id_cancel');
  assert.equal(cancellations.length, 3);
  assert.ok(f.calls.lastIndexOf(cancellations[2]) < f.calls.findIndex(c => c.name === 'post_projects_by_id_disable'));
});

test('a lost cancellation response with raw cancelled state does not prove quiescence', async () => {
  const f = fixture({ existing: true, cancelTransportError: true });
  f.record.status = 'building';
  f.pr.state = 'closed';
  await assert.rejects(runPreview(f.args), /cancellation did not finish/);
  assert.ok(!f.calls.some(c => c.name === 'post_projects_by_id_disable' || c.body?.state === 'inactive'));
});

test('close replay resumes a previously cancelled worker until durable lease completion', async () => {
  const f = fixture({ existing: true, pendingCancels: 2 });
  f.record.status = 'cancelled';
  f.pr.state = 'closed';
  assert.equal((await runPreview(f.args)).state, 'closed');
  assert.equal(f.calls.filter(c => c.name === 'post_deployments_by_id_cancel').length, 3);
});

test('completed historical cancellation is verified without attempting cancellation again', async () => {
  const f = fixture({ existing: true });
  f.record.status = 'cancelled';
  f.pr.state = 'closed';
  assert.equal((await runPreview(f.args)).state, 'closed');
  assert.ok(f.calls.some(c => c.name === 'get_deployments_by_id_build'));
  assert.ok(!f.calls.some(c => c.name === 'post_deployments_by_id_cancel'));
});

test('lost completed cancellation response recovers from the native worker lease observation', async () => {
  const f = fixture({ existing: true, cancelTransportError: true, cancelCompleted: true });
  f.record.status = 'building';
  f.pr.state = 'closed';
  assert.equal((await runPreview(f.args)).state, 'closed');
  assert.equal(f.calls.filter(c => c.name === 'post_deployments_by_id_cancel').length, 1);
});

test('a build exceeding the readiness budget is cancelled and reports failure', async () => {
  const f = fixture();
  f.record.status = 'building';
  await assert.rejects(runPreview(f.args), /readiness timed out/);
  assert.equal(f.record.status, 'cancelled');
  assert.ok(f.calls.some(c => c.body?.state === 'error'));
  assert.ok(!f.calls.some(c => c.body?.state === 'success'));
});

test('MCP transport fixes workspace scope and refuses provider error payloads', async () => {
  let captured;
  const api = clients({ GITHUB_TOKEN: 'fake-gh', OPENSHIP_TOKEN: 'fake-ship', CLOUDFLARE_API_TOKEN: 'fake-cf' }, async (url, options) => {
    captured = { url, options };
    return Response.json({ jsonrpc: '2.0', result: { content: [{ type: 'text', text: '{"data":[]}' }] } });
  });
  assert.deepEqual(await api.ship('get_projects', { organizationId: 'other', query: {} }), { data: [] });
  assert.equal(captured.url, 'https://openship.mstefan.dev/api/mcp');
  assert.equal(JSON.parse(captured.options.body).params.arguments.organizationId, org);
  assert.equal(captured.options.redirect, 'error');
  const failed = clients({ GITHUB_TOKEN: 'fake-gh', OPENSHIP_TOKEN: 'fake-ship', CLOUDFLARE_API_TOKEN: 'fake-cf' }, async () => Response.json({ result: { isError: true, content: [{ text: 'secret-value' }] } }));
  await assert.rejects(failed.ship('get_projects', {}), /^Error: OpenShip MCP call failed$/);
});

test('OpenShip retries only read-only GET tools after bounded HTTP 429 delays', async () => {
  const env = { GITHUB_TOKEN: 'fake-gh', OPENSHIP_TOKEN: 'fake-ship', CLOUDFLARE_API_TOKEN: 'fake-cf' };
  const delays = [];
  const requests = [];
  const api = clients(env, async (url, options) => {
    requests.push({ url, options });
    return requests.length === 1
      ? new Response(null, { status: 429, headers: { 'Retry-After': '2' } })
      : Response.json({ jsonrpc: '2.0', result: { content: [{ type: 'text', text: '{"data":[]}' }] } });
  }, async ms => delays.push(ms));
  assert.deepEqual(await api.ship('get_projects_by_id', { id: 'project-a' }), { data: [] });
  assert.equal(requests.length, 2);
  assert.ok(requests.every(({ options }) => options.method === 'POST'));
  assert.equal(JSON.parse(requests[0].options.body).params.name, 'get_projects_by_id');
  assert.deepEqual(delays, [2000]);

  const defaults = [];
  let defaultRequests = 0;
  const defaultDelay = clients(env, async () => {
    defaultRequests++;
    return defaultRequests === 1
      ? new Response(null, { status: 429 })
      : Response.json({ result: { content: [{ type: 'text', text: '{"ok":true}' }] } });
  }, async ms => defaults.push(ms));
  assert.deepEqual(await defaultDelay.ship('get_projects', {}), { ok: true });
  assert.deepEqual(defaults, [60_000]);

  const dateDelays = [];
  let dateRequests = 0;
  const dated = clients(env, async () => ++dateRequests === 1
    ? new Response(null, { status: 429, headers: { 'Retry-After': 'Sun, 06 Nov 1994 08:49:37 GMT' } })
    : Response.json({ result: { content: [{ type: 'text', text: '{"ok":true}' }] } }),
  async ms => dateDelays.push(ms));
  assert.deepEqual(await dated.ship('get_projects', {}), { ok: true });
  assert.deepEqual(dateDelays, [0]);

  let exhaustedRequests = 0;
  const exhaustedDelays = [];
  const exhausted = clients(env, async () => {
    exhaustedRequests++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '0' } });
  }, async ms => exhaustedDelays.push(ms));
  await assert.rejects(exhausted.ship('get_projects', {}), /Provider request failed \(429\)/);
  assert.equal(exhaustedRequests, 3);
  assert.deepEqual(exhaustedDelays, [0, 0]);

  let mutationRequests = 0;
  const mutation = clients(env, async () => {
    mutationRequests++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '0' } });
  }, async () => assert.fail('mutation must not be retried'));
  await assert.rejects(mutation.ship('post_projects', {}), /Provider request failed \(429\)/);
  assert.equal(mutationRequests, 1);

  for (const [header, message] of [['later', /invalid Retry-After/], ['Sun, 99 Nov 1994 08:49:37 GMT', /invalid Retry-After/], ['61', /exceeds retry bound/]]) {
    let attempts = 0;
    const invalid = clients(env, async () => {
      attempts++;
      return new Response(null, { status: 429, headers: { 'Retry-After': header } });
    }, async () => assert.fail('invalid retry delay must not sleep'));
    await assert.rejects(invalid.ship('get_projects', {}), message);
    assert.equal(attempts, 1);
  }
});

test('trusted workflow never checks out PR code; shared allowlist writes serialize with queued events', async () => {
  const workflow = await readFile(new URL('../../.github/workflows/pr-previews.yml', import.meta.url), 'utf8');
  assert.match(workflow, /pull_request_target:/);
  assert.match(workflow, /types: \[opened, reopened, synchronize, closed, ready_for_review, edited\]/);
  assert.doesNotMatch(workflow, /branches:/);
  assert.match(workflow, /ref: master/);
  assert.doesNotMatch(workflow, /github.sha|github.event.pull_request.base.sha/);
  assert.doesNotMatch(workflow, /head.sha|head.ref|npm install|pnpm install|pull_request:\n/);
  assert.match(workflow, /cancel-in-progress: false\n  queue: max/);
  assert.match(workflow, /deployments: write/);
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /ping: 100\.111\.250\.54/);
  assert.match(workflow, /audience: \$\{\{ vars.MSTEFAN_PREVIEW_TS_AUDIENCE \}\}/);
  assert.doesNotMatch(workflow, /oauth-secret:/);
});


test('retained invalid gateway stays stopped before validation and never enables its old release', async () => {
  for (const enabled of [false, true]) {
    const f = fixture({ existing: true, gateway: { ...gatewayProject, enabled, activeDeploymentId: 'dep_old_gateway', disabledAt: enabled ? null : '2026-10-09' },
      gatewayService: { ...gatewayService(42), id: 'svc_gateway', projectId: gatewayProject.id, image: 'nginx:latest' } });
    await assert.rejects(runPreview(f.args), /Gateway service recipe changed/);
    assert.equal(f.gateway.enabled, false);
    assert.ok(!f.calls.some(c => c.name === 'post_projects_by_id_enable' && c.args.id === gatewayProject.id));
    assert.ok(!f.calls.some(c => c.name === 'post_deployments_build_access' || c.body?.state === 'success'));
    assert.deepEqual(f.project.volumes, ['data:/data']);
  }
});

test('gateway promotion enables only the newly verified release after the old runtime is stopped', async () => {
  const f = fixture({ gateway: { ...gatewayProject, enabled: false, activeDeploymentId: 'dep_old_gateway', disabledAt: '2026-10-09' } });
  assert.equal((await runPreview(f.args)).state, 'ready');
  const stop = f.calls.findIndex(c => c.name === 'post_projects_by_id_disable' && c.args.id === gatewayProject.id);
  const submit = f.calls.findIndex(c => c.name === 'post_deployments_build_access');
  assert.ok(stop >= 0 && stop < submit);
  assert.ok(!f.calls.some(c => c.name === 'post_projects_by_id_enable' && c.args.id === gatewayProject.id));
  assert.equal(f.gateway.activeDeploymentId, 'dep_gateway');
  assert.equal(f.gateway.enabled, true);
});

test('gateway submission with no recoverable ID still stops the owned retained gateway', async () => {
  const f = fixture({ gateway: { ...gatewayProject, activeDeploymentId: 'dep_old_gateway' } });
  const ship = f.args.ship;
  f.args.ship = async (name, args) => {
    if (name === 'post_deployments_build_access') throw new Error('Unknown acceptance');
    return ship(name, args);
  };
  await assert.rejects(runPreview(f.args), /Gateway submission outcome unknown/);
  assert.equal(f.gateway.enabled, false);
  assert.equal(f.active, '7');
});

test('unexpected public app domains stop the retained app without deleting its database or expanding domain permissions', async () => {
  const f = fixture({ existing: true, appDomains: [{ id: 'dom_unexpected', projectId: child.id, hostname: 'unexpected.mstefan.dev' }] });
  await assert.rejects(runPreview(f.args), /Unexpected preview origin domain/);
  assert.equal(f.project.enabled, false);
  assert.equal(f.active, '7');
  assert.deepEqual(f.project.volumes, ['data:/data']);
  assert.ok(!f.calls.some(c => c.name === 'delete_domains_by_id' || c.name === 'post_projects_by_id_enable' || c.body?.state === 'success'));
});

function withOlderWorker(f, target, status = 'building', activationWins = false) {
  const old = { id: `dep_older_${target}`, projectId: target === 'app' ? child.id : gatewayProject.id,
    environment: target === 'app' ? 'preview' : 'production', commitSha: 'b'.repeat(40), status };
  const ship = f.args.ship;
  f.args.ship = async (name, args) => {
    if (name === 'get_projects_by_id_deployments' && args.id === old.projectId) {
      const result = await ship(name, args);
      return { ...result, data: [...result.data, { ...old }], total: result.total + 1 };
    }
    if (args.id === old.id) {
      f.calls.push({ provider: 'ship', name, args });
      if (name === 'post_deployments_by_id_cancel') {
        old.status = activationWins ? 'ready' : 'cancelled';
        if (activationWins) { (target === 'app' ? f.project : f.gateway).activeDeploymentId = old.id; throw new Error('Activation won'); }
        return { success: true, pending: false, status: 'cancelled' };
      }
      if (name === 'get_deployments_by_id_build') return { deployment_id: old.id, project_id: old.projectId,
        deploymentStatus: old.status, completionPending: false, cancellationPending: false };
      if (name === 'get_deployments_by_id') return { data: { ...f.record, ...old } };
    }
    return ship(name, args);
  };
  return old;
}

test('older app and gateway workers settle before reuse or replacement submission', async () => {
  for (const existing of [false, true]) {
    const f = fixture({ existing, gateway: gatewayProject });
    const app = withOlderWorker(f, 'app');
    const gateway = withOlderWorker(f, 'gateway');
    assert.equal((await runPreview(f.args)).state, 'ready');
    assert.equal(app.status, 'cancelled');
    assert.equal(gateway.status, 'cancelled');
    const appCancel = f.calls.findIndex(c => c.name === 'post_deployments_by_id_cancel' && c.args.id === app.id);
    const appWrite = f.calls.findIndex(c => c.name === 'patch_projects_by_id_env');
    const gatewayCancel = f.calls.findIndex(c => c.name === 'post_deployments_by_id_cancel' && c.args.id === gateway.id);
    const gatewaySubmit = f.calls.findIndex(c => c.name === 'post_deployments_build_access');
    assert.ok(appCancel >= 0 && appCancel < appWrite && gatewayCancel >= 0 && gatewayCancel < gatewaySubmit);
    assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, existing ? 0 : 1);
  }
});

test('an older worker winning activation invalidates same-SHA reuse and requires a fresh selected release', async () => {
  const f = fixture({ existing: true });
  withOlderWorker(f, 'app', 'building', true);
  assert.equal((await runPreview(f.args)).state, 'ready');
  assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, 1);
  assert.equal(f.project.activeDeploymentId, f.record.id);
});

test('active release drift after public probing withdraws publication and stops the gateway', async () => {
  const f = fixture({ existing: true });
  const probe = f.args.probe;
  f.args.probe = async (...args) => {
    const result = await probe(...args);
    if (args[1]) f.project.activeDeploymentId = 'dep_unselected';
    return result;
  };
  await assert.rejects(runPreview(f.args), /Selected preview releases changed/);
  assert.equal(f.active, '7');
  assert.equal(f.gateway.enabled, false);
  assert.ok(!f.calls.some(c => c.body?.state === 'success'));
});


test('close and retarget stop owned runtimes even when the retained gateway recipe is invalid', async () => {
  for (const retarget of [false, true]) {
    const f = fixture({ existing: true, gateway: { ...gatewayProject, activeDeploymentId: 'dep_old_gateway' },
      gatewayService: { ...gatewayService(42), id: 'svc_gateway', projectId: gatewayProject.id, image: 'nginx:latest' } });
    if (retarget) f.pr.base.ref = 'feature/other'; else f.pr.state = 'closed';
    assert.equal((await runPreview(f.args)).state, 'closed');
    assert.equal(f.gateway.enabled, false);
    assert.equal(f.project.enabled, false);
    assert.deepEqual(f.project.volumes, ['data:/data']);
  }
});

test('gateway cleanup failure still stops the independent owned app and never claims inactive completion', async () => {
  const f = fixture({ existing: true, gateway: gatewayProject });
  f.pr.state = 'closed';
  const ship = f.args.ship;
  f.args.ship = async (name, args) => {
    if (name === 'get_projects_by_id_deployments' && args.id === gatewayProject.id) throw new Error('Gateway history unavailable');
    return ship(name, args);
  };
  await assert.rejects(runPreview(f.args), /Gateway history unavailable/);
  assert.equal(f.gateway.enabled, false);
  assert.equal(f.project.enabled, false);
  assert.ok(!f.calls.some(c => c.body?.state === 'inactive'));
});


test('historical ready workers require durable completion before app reuse or submission', async () => {
  const f = fixture({ existing: true });
  const old = withOlderWorker(f, 'app', 'ready');
  const ship = f.args.ship;
  let checks = 0;
  f.args.ship = async (name, args) => {
    const result = await ship(name, args);
    if (name === 'get_deployments_by_id_build' && args.id === old.id) {
      checks++;
      result.completionPending = checks < 3;
      if (checks === 2) f.project.activeDeploymentId = old.id;
    }
    return result;
  };
  assert.equal((await runPreview(f.args)).state, 'ready');
  assert.ok(checks >= 3);
  assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, 1);
  assert.ok(!f.calls.some(c => c.name === 'post_deployments_by_id_cancel' && c.args.id === old.id));
});

test('older native ready responses without a completion lease fail closed rather than guessing from inactive status', async () => {
  for (const target of ['app', 'gateway']) {
    const f = fixture({ existing: true, gateway: gatewayProject });
    const old = withOlderWorker(f, target, 'ready');
    const ship = f.args.ship;
    f.args.ship = async (name, args) => {
      const result = await ship(name, args);
      if (name === 'get_deployments_by_id_build' && args.id === old.id) { delete result.completionPending; result.is_active = false; }
      return result;
    };
    await assert.rejects(runPreview(f.args), /does not expose ready-worker completion proof/);
    assert.equal(f.active, '7');
    if (target === 'gateway') assert.equal(f.gateway.enabled, false);
    assert.ok(!f.calls.some(c => c.name === 'post_deployments_build_access' || c.body?.state === 'success'));
  }
});

test('ready-worker lease that never completes blocks all new submissions within a shared bound', async () => {
  const f = fixture({ existing: true });
  const old = withOlderWorker(f, 'app', 'ready');
  const ship = f.args.ship;
  f.args.ship = async (name, args) => {
    const result = await ship(name, args);
    if (name === 'get_deployments_by_id_build' && args.id === old.id) result.completionPending = true;
    return result;
  };
  await assert.rejects(runPreview(f.args), /ready worker did not finish within five minutes/);
  assert.equal(f.active, '7');
  assert.ok(!f.calls.some(c => ['post_deployments', 'post_deployments_build_access'].includes(c.name) || c.body?.state === 'success'));
});

test('cleanup-only skips an open master PR before any provider mutation', async () => {
  const f = fixture({ existing: true });
  assert.deepEqual(await runPreview({ ...f.args, closeOnly: true }), { state: 'skipped', reason: 'open-master' });
  assert.equal(f.calls.length, 1);
});

test('cleanup-only replay and retarget never submit or create and retain app data', async () => {
  for (const retarget of [false, true]) {
    const f = fixture({ existing: true, gateway: gatewayProject });
    if (retarget) f.pr.base.ref = 'other'; else f.pr.state = 'closed';
    for (let replay = 0; replay < 2; replay++) {
      const result = await runPreview({ ...f.args, closeOnly: true });
      assert.equal(result.dataPurge, 'pending-backup-recovery');
    }
    assert.ok(!f.calls.some(c => ['post_deployments', 'post_projects', 'post_projects_by_id_environments', 'post_deployments_build_access'].includes(c.name)));
    assert.deepEqual(f.project.volumes, ['data:/data']);
  }
});

test('cleanup aborts when a closed PR reopens before the first mutation', async () => {
  const f = fixture({ existing: true });
  f.pr.state = 'closed';
  const cf = f.args.cf;
  f.args.cf = async (...args) => { const result = await cf(...args); f.pr.state = 'open'; return result; };
  await assert.rejects(runPreview({ ...f.args, closeOnly: true }), /reopened/);
  assert.ok(!f.calls.some(c => c.method === 'PATCH' || c.name?.startsWith('post_')));
});

test('seven closed days permit only a proven volume-free gateway deletion', async () => {
  const week = 7 * 24 * 60 * 60 * 1000;
  for (const age of [week - 1, week]) {
    const f = fixture({ existing: true, gateway: gatewayProject });
    f.pr.state = 'closed';
    f.pr.closed_at = new Date(0).toISOString();
    let deleted = false;
    const ship = f.args.ship;
    f.args.ship = async (name, args) => {
      if (name === 'get_projects_by_id_deletion_preview') return { success: true, preview: { projectId: gatewayProject.id, totalVolumes: 0, services: [], deploymentVolumes: [] } };
      if (name === 'delete_projects_by_id') { assert.equal(f.gateway.enabled, false); assert.deepEqual(args.query, { wipeVolumes: false }); deleted = true; return structuredClone(deletedGatewayReport); }
      if (name === 'get_projects' && deleted) return { data: [], total: 0 };
      return ship(name, args);
    };
    assert.equal((await runPreview({ ...f.args, now: () => age, closeOnly: true, purgeGateway: true })).state, 'closed');
    assert.equal(deleted, age === week);
    assert.deepEqual(f.project.volumes, ['data:/data']);
  }
});

test('gateway deletion refuses wrong preview identity or any volume', async () => {
  for (const preview of [{ projectId: 'foreign', totalVolumes: 0 }, { projectId: gatewayProject.id, totalVolumes: 1 }]) {
    const f = fixture({ existing: true, gateway: gatewayProject });
    Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
    const ship = f.args.ship;
    f.args.ship = async (name, args) => name === 'get_projects_by_id_deletion_preview'
      ? { success: true, preview: { services: [], deploymentVolumes: [], ...preview } } : ship(name, args);
    await assert.rejects(runPreview({ ...f.args, now: () => 8 * 86400000, closeOnly: true, purgeGateway: true }), /deletion preview/);
    assert.ok(!f.calls.some(c => c.name === 'delete_projects_by_id'));
  }
});

test('sweep skips open PRs, discovers orphan gateways, and continues after a failed target', async () => {
  const { sweepPreviews } = await import('./sweep.mjs');
  const f = fixture();
  const seen = [];
  const ship = f.args.ship;
  f.args.ship = async (name, args) => name === 'get_projects'
    ? { data: [1, 2, 3].map(number => ({ id: `gateway_${number}`, slug: `mstefan-pr-preview-gateway-${number}` })), total: 3 }
    : ship(name, args);
  f.args.gh = async (method, path) => {
    const number = Number(path.split('/').at(-1));
    seen.push(number);
    if (number === 2) throw new Error('Unavailable PR');
    return { ...structuredClone(pull), number };
  };
  await assert.rejects(sweepPreviews(f.args), error => {
    assert.deepEqual(error.results.map(r => r.state), ['skipped', 'failed', 'skipped']);
    return true;
  });
  assert.deepEqual(seen, [1, 2, 3]);
  assert.ok(!f.calls.some(c => c.name?.startsWith('post_')));
});


test('sweep accepts only the exact production template alongside preview children', async () => {
  const { sweepPreviews } = await import('./sweep.mjs');
  for (const row of [{ id: template.id, slug: 'production', type: 'production' }, { id: 'foreign', slug: 'production', type: 'production' }]) {
    const f = fixture();
    const ship = f.args.ship;
    f.args.ship = async (name, args) => name === 'get_projects_by_id_environments' ? { data: [row] } : ship(name, args);
    if (row.id === template.id) assert.deepEqual(await sweepPreviews(f.args), []);
    else await assert.rejects(sweepPreviews(f.args), /namespace invalid/);
    assert.ok(!f.calls.some(c => c.name?.startsWith('post_')));
  }
});

test('expired missing-gateway replay removes only the exact owned origin DNS and verifies absence', async () => {
  for (const wrong of [false, true]) {
    const f = fixture({ existing: true });
    Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
    let rows = [{ id: 'dns_origin', name: 'preview-origin-pr-42.mstefan.dev', type: 'A', content: wrong ? '192.0.2.1' : '65.21.149.236', proxied: true }];
    const cf = f.args.cf;
    const deletes = [];
    f.args.cf = async (method, path, body) => {
      if (path.includes('/dns_records')) {
        if (method === 'DELETE') { deletes.push(path); rows = []; }
        return structuredClone(rows);
      }
      return cf(method, path, body);
    };
    const result = runPreview({ ...f.args, now: () => 8 * 86400000, closeOnly: true, purgeGateway: true });
    if (wrong) { await assert.rejects(result, /DNS cleanup identity/); assert.equal(deletes.length, 0); }
    else { assert.equal((await result).state, 'closed'); assert.equal(deletes.length, 1); assert.ok(deletes[0].endsWith('/dns_records/dns_origin')); }
    assert.deepEqual(f.project.volumes, ['data:/data']);
  }
});

test('sweep fails closed on incomplete pagination and elapsed time without mutations', async () => {
  const { sweepPreviews } = await import('./sweep.mjs');
  for (const timedOut of [false, true]) {
    const f = fixture();
    let clock = 0;
    const ship = f.args.ship;
    f.args.ship = async (name, args) => {
      if (timedOut) clock = 21 * 60 * 1000;
      if (!timedOut && name === 'get_projects') return { data: [], total: 1 };
      return ship(name, args);
    };
    await assert.rejects(sweepPreviews({ ...f.args, now: () => clock }), timedOut ? /time bound/ : /incomplete/);
    assert.ok(!f.calls.some(c => c.name?.startsWith('post_')));
  }
});

test('two sweeps leave no orphan DNS or active owned GitHub deployment after the gateway deletion response is lost', async () => {
  const { sweepPreviews } = await import('./sweep.mjs');
  const f = fixture({ gateway: gatewayProject });
  Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
  let gatewayPresent = true;
  let dns = [{ id: 'dns_origin', name: 'preview-origin-pr-42.mstefan.dev', type: 'A', content: '65.21.149.236', proxied: true }];
  const order = [];
  const states = new Map([[123, 'active'], [999, 'active']]);
  const gh = f.args.gh;
  f.args.gh = async (method, path, body) => {
    if (method === 'POST' && path.endsWith('/statuses')) {
      assert.equal(f.gateway.enabled, false);
      states.set(Number(path.split('/').at(-2)), body.state);
      order.push('inactive');
    }
    return gh(method, path, body);
  };
  const ship = f.args.ship;
  f.args.ship = async (name, args) => {
    if (name === 'get_projects') return { data: gatewayPresent ? [structuredClone(f.gateway)] : [], total: gatewayPresent ? 1 : 0 };
    if (name === 'get_projects_by_id_deletion_preview') return { success: true, preview: { projectId: gatewayProject.id, totalVolumes: 0, services: [], deploymentVolumes: [] } };
    if (name === 'delete_projects_by_id') {
      assert.equal(f.gateway.enabled, false);
      assert.deepEqual(dns, []);
      assert.equal(states.get(123), 'inactive');
      assert.equal(states.get(999), 'active');
      assert.deepEqual(args.query, { wipeVolumes: false });
      order.push('gateway');
      gatewayPresent = false;
      throw new Error('Accepted deletion response lost');
    }
    return ship(name, args);
  };
  const cf = f.args.cf;
  f.args.cf = async (method, path, body) => {
    if (path.includes('/dns_records')) {
      if (method === 'DELETE') {
        assert.equal(f.gateway.enabled, false);
        assert.ok(path.endsWith('/dns_records/dns_origin'));
        order.push('dns');
        dns = [];
      }
      return structuredClone(dns);
    }
    return cf(method, path, body);
  };
  const args = { ...f.args, now: () => 8 * 86400000 };
  await assert.rejects(sweepPreviews(args), error => {
    assert.deepEqual(error.results.map(row => ({ number: row.number, state: row.state })), [{ number: 42, state: 'failed' }]);
    return true;
  });
  assert.deepEqual(order, ['inactive', 'dns', 'gateway']);
  assert.deepEqual(await sweepPreviews(args), []);
  assert.deepEqual(dns, []);
  assert.equal(f.project, null);
  assert.equal(states.get(123), 'inactive');
  assert.equal(states.get(999), 'active');
});

test('gateway deletion requires the installed API acknowledgement and complete runtime and row cleanup', async () => {
  const complete = deletedGatewayReport;
  for (const report of [
    { ...complete, ok: false },
    { ...complete, message: 'partial' },
    { ...complete, steps: [] },
    { ...complete, steps: undefined },
    { ...complete, steps: [null] },
    { ...complete, steps: [{ step: '', status: 'ok' }] },
    { ...complete, steps: complete.steps.map(step => step.step === 'runtime_cleanup' ? { ...step, status: 'failed' } : step) },
    { ...complete, steps: complete.steps.map(step => step.step === 'runtime_cleanup' ? { ...step, status: 'skipped' } : step) },
    { ...complete, steps: complete.steps.map(step => step.step === 'runtime_cleanup' ? { ...step, status: 'skipped', details: 'record-only: kept on server' } : step) },
    { ...complete, steps: complete.steps.filter(step => step.step !== 'runtime_cleanup') },
    { ...complete, steps: complete.steps.filter(step => step.step !== 'delete_db_row') },
    { ...complete, steps: complete.steps.map(step => step.step === 'delete_db_row' ? { ...step, status: 'skipped' } : step) },
    { ...complete, steps: [...complete.steps, complete.steps[0]] },
    { ...complete, orphaned: [{ type: 'container' }] },
    { ...complete, unlinked: [{ projectId: 'foreign' }] },
    { ...complete, orphaned: undefined },
    { ...complete, unlinked: undefined },
    { ok: true, rowDeleted: true, unrecoverable: [], orphaned: [] },
    { success: true },
  ]) {
    const f = fixture({ existing: true, gateway: gatewayProject });
    Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
    const ship = f.args.ship;
    let attempted = false;
    f.args.ship = async (name, args) => {
      if (name === 'get_projects_by_id_deletion_preview') return { success: true, preview: { projectId: gatewayProject.id, totalVolumes: 0, services: [], deploymentVolumes: [] } };
      if (name === 'delete_projects_by_id') { attempted = true; return report; }
      return ship(name, args);
    };
    await assert.rejects(runPreview({ ...f.args, now: () => 8 * 86400000, closeOnly: true, purgeGateway: true }), /Gateway deletion failed/);
    assert.equal(attempted, true);
    assert.ok(f.calls.some(c => c.body?.state === 'inactive'));
    assert.ok(f.calls.filter(c => c.body?.state === 'inactive').every(c => c.body.description === 'Preview runtime disabled; application data retained'));
    assert.equal(f.project.enabled, false);
    assert.equal(f.gateway.enabled, false);
    assert.deepEqual(f.project.volumes, ['data:/data']);
  }
});

test('sweep chooses separate event-specific OIDC variables while PR identity remains unchanged', async () => {
  const workflow = await readFile(new URL('../../.github/workflows/pr-previews.yml', import.meta.url), 'utf8');
  const [prJob, sweepJob] = workflow.split('\n  sweep:\n');
  assert.match(prJob, /oauth-client-id: \$\{\{ vars\.MSTEFAN_PREVIEW_TS_CLIENT_ID \}\}/);
  assert.match(prJob, /audience: \$\{\{ vars\.MSTEFAN_PREVIEW_TS_AUDIENCE \}\}/);
  for (const [field, suffix] of [['oauth-client-id', 'CLIENT_ID'], ['audience', 'AUDIENCE']]) {
    assert.ok(sweepJob.includes(`${field}: \${{ github.event_name == 'schedule' && vars.MSTEFAN_PREVIEW_SWEEP_TS_${suffix} || vars.MSTEFAN_PREVIEW_MANUAL_TS_${suffix} }}`));
  }
  assert.match(sweepJob, /run: node scripts\/pr-preview\/sweep.mjs/);
  assert.doesNotMatch(sweepJob, /run: node scripts\/pr-preview\/controller.mjs/);
});

test('sweep entrypoint admits only schedule or manual events on the exact default branch and repository', async () => {
  const { spawnSync } = await import('node:child_process');
  for (const [event, repo, ref, trusted] of [
    ['schedule', 'mstefan-dev/mstefan-dev', 'refs/heads/master', true],
    ['workflow_dispatch', 'mstefan-dev/mstefan-dev', 'refs/heads/master', true],
    ['pull_request_target', 'mstefan-dev/mstefan-dev', 'refs/heads/master', false],
    ['push', 'mstefan-dev/mstefan-dev', 'refs/heads/master', false],
    ['schedule', 'Itakello/other', 'refs/heads/master', false],
    ['workflow_dispatch', 'mstefan-dev/mstefan-dev', 'refs/heads/feature', false],
  ]) {
    const result = spawnSync(process.execPath, [new URL('./sweep.mjs', import.meta.url).pathname], {
      encoding: 'utf8', env: { GITHUB_EVENT_NAME: event, GITHUB_REPOSITORY: repo, GITHUB_REF: ref },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, trusted ? /GITHUB_TOKEN missing/ : /Trusted default-branch sweep required/);
  }
});

test('failed GitHub inactivation preserves the orphan gateway for sweep retry', async () => {
  const f = fixture({ gateway: gatewayProject });
  Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
  const gh = f.args.gh;
  f.args.gh = async (method, path, body) => {
    if (body?.state === 'inactive') throw new Error('GitHub status write unavailable');
    return gh(method, path, body);
  };
  await assert.rejects(runPreview({ ...f.args, now: () => 8 * 86400000, closeOnly: true, purgeGateway: true }), /status write unavailable/);
  assert.equal(f.gateway.enabled, false);
  assert.ok(!f.calls.some(c => c.name === 'delete_projects_by_id' || c.name === 'get_projects_by_id_deletion_preview'));
});

test('cleanup replay posts no duplicate inactive deployment status', async () => {
  const f = fixture({ existing: true });
  f.pr.state = 'closed';
  for (let run = 0; run < 2; run++) assert.equal((await runPreview({ ...f.args, closeOnly: true })).state, 'closed');
  assert.equal(f.calls.filter(c => c.method === 'POST' && c.body?.state === 'inactive').length, 1);
  assert.equal(f.calls.filter(c => c.method === 'GET' && c.path.endsWith('/123/statuses?per_page=1')).length, 2);
});

test('cleanup replay trusts a persisted inactive status after its write response is lost', async () => {
  const f = fixture({ existing: true });
  f.pr.state = 'closed';
  const gh = f.args.gh;
  f.args.gh = async (method, path, body) => {
    const result = await gh(method, path, body);
    if (body?.state === 'inactive') throw new Error('Status accepted but response lost');
    return result;
  };
  await assert.rejects(runPreview({ ...f.args, closeOnly: true }), /response lost/);
  assert.equal((await runPreview({ ...f.args, closeOnly: true })).state, 'closed');
  assert.equal(f.calls.filter(c => c.method === 'POST' && c.body?.state === 'inactive').length, 1);
});

test('malformed latest deployment status prevents destructive gateway cleanup', async () => {
  for (const latest of [null, {}, [{ state: 'unknown' }], [null], [{ state: 'inactive' }, { state: 'success' }]]) {
    const f = fixture({ gateway: gatewayProject });
    Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
    const gh = f.args.gh;
    f.args.gh = async (method, path, body) => method === 'GET' && path.includes('/statuses?') ? latest : gh(method, path, body);
    await assert.rejects(runPreview({ ...f.args, now: () => 8 * 86400000, closeOnly: true, purgeGateway: true }), /deployment status invalid/);
    assert.equal(f.gateway.enabled, false);
    assert.ok(!f.calls.some(c => c.name === 'delete_projects_by_id' || c.name === 'get_projects_by_id_deletion_preview' || c.body?.state === 'inactive'));
  }
});

test('owned deployment identity must be a positive safe integer before status requests', async () => {
  for (const id of ['123', 0, Number.MAX_SAFE_INTEGER + 1]) {
    const f = fixture({ gateway: gatewayProject });
    Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
    const gh = f.args.gh;
    f.args.gh = async (method, path, body) => method === 'GET' && path.includes('/deployments?')
      ? [{ id, environment: 'pr-42', payload: { owner: 'mstefan-pr-previews', pr: 42 } }] : gh(method, path, body);
    await assert.rejects(runPreview({ ...f.args, now: () => 8 * 86400000, closeOnly: true, purgeGateway: true }), /deployment identity invalid/);
    assert.ok(!f.calls.some(c => c.path?.includes('/statuses') || c.name === 'delete_projects_by_id'));
  }
});


test('never-deployed empty gateway accepts the installed no-resources runtime acknowledgement', async () => {
  const f = fixture({ gateway: gatewayProject });
  Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
  const ship = f.args.ship;
  let deleted = false;
  let absenceReads = 0;
  f.args.ship = async (name, args) => {
    if (name === 'get_projects_by_id_deletion_preview') return { success: true, preview: {
      projectId: gatewayProject.id, totalVolumes: 0, services: [], deploymentVolumes: [],
    } };
    if (name === 'delete_projects_by_id') {
      assert.equal(f.gateway.enabled, false);
      assert.equal(f.gateway.activeDeploymentId, undefined);
      deleted = true;
      return { ...structuredClone(deletedGatewayReport), steps: deletedGatewayReport.steps.map(step =>
        step.step === 'runtime_cleanup' ? { ...step, status: 'skipped', details: 'no resources' } : step) };
    }
    if (name === 'get_projects' && deleted) { absenceReads++; return { data: [], total: 0 }; }
    return ship(name, args);
  };
  assert.deepEqual(await runPreview({ ...f.args, now: () => 8 * 86400000, closeOnly: true, purgeGateway: true }), {
    state: 'closed', dataPurge: 'no-app',
  });
  assert.equal(deleted, true);
  assert.ok(absenceReads > 0);
});

function dataFixture(options = {}) {
  const f = fixture({ existing: true });
  Object.assign(f.pr, { state: 'closed', closed_at: new Date(0).toISOString() });
  let clock = 8 * 86400000;
  let exists = options.exists ?? true;
  let identity = { name: `openship-${child.slug}-data`, createdAt: new Date(0).toISOString(), driver: 'local', labels: {}, options: {} };
  let restoration = null;
  let prepares = 0;
  f.project.disabledAt = new Date(clock).toISOString();
  const target = { projectId: child.id, deploymentId: f.record.id, serverId: null,
    volumes: [{ name: `openship-${child.slug}-data`, target: '/data' }] };
  let policy;
  let run;
  const ship = f.args.ship;
  f.args = { ...f.args, closeOnly: true, dataExpiry: true, backupDestinationId: 'dst_preview', now: () => clock,
    sleep: async ms => { clock += ms; },
    async ship(name, args) {
      if (!/backup|named_volumes/.test(name)) {
        const result = await ship(name, args);
        if (name === 'post_projects_by_id_disable') f.project.disabledAt = new Date(clock).toISOString();
        return result;
      }
      f.calls.push({ provider: 'ship', name, args });
      options.onCall?.(name, f);
      if (options.replaceIncarnation && name === 'get_projects_by_id_named_volumes') identity.createdAt = new Date(clock + 1).toISOString();
      if (options.pruned && run) run.deletedAt = new Date(clock).toISOString();
      if (options.slowAfterProtect && run?.retentionLockedUntil && name === 'get_projects_by_id_named_volumes') clock += 10 * 60000;
      if (name === 'get_projects_by_id_named_volumes') return { data: { ...target, stoppedAt: f.project.disabledAt, version: sha + 'a'.repeat(24),
        volumes: target.volumes.map(v => ({ ...v, exists, identity: exists ? structuredClone(identity) : null, restore: structuredClone(restoration), containers: exists ? ['container_preview'] : [] })) } };
      if (name === 'get_projects_by_projectId_backup_policies') return { data: policy ? [structuredClone(policy)] : [] };
      if (name === 'post_projects_by_projectId_backup_policies') {
        policy = { ...args.body, id: 'policy_preview', projectId: child.id, payloadConfig: { projectVolumeTarget: target },
          serviceId: null, mailServerId: null, webhookToken: null, preHook: null, postHook: null };
        if (options.lostPolicy) throw new Error('Lost policy response');
        return { data: structuredClone(policy) };
      }
      if (name === 'get_projects_by_projectId_backup_runs') return { data: args.query.active ? [] : run && (!run.deletedAt || args.query.includeDeleted) ? [structuredClone(run)] : [] };
      if (name === 'post_backup_policies_by_policyId_run') {
        run = { id: 'run_preview', policyId: policy.id, projectId: child.id, organizationId: org, destinationId: 'dst_preview',
          sourceKind: 'project_volume', status: options.failed ? 'failed' : options.pending ? 'uploading' : 'succeeded', startedAt: new Date(clock).toISOString(),
          finishedAt: new Date(clock).toISOString(), executionFinishedAt: new Date(clock).toISOString(), manifestKey: 'preview/manifest.json',
          artifacts: [{ payloadKind: 'volume', key: 'preview/data.tar.zst', sizeBytes: 100, sha256: 'b'.repeat(64), metadata: {
            volumeSource: target.volumes[0].name, volumeTarget: '/data', projectVolumeTarget: target, projectVolumeStoppedAt: f.project.disabledAt,
            projectVolumeIdentity: structuredClone(identity) } }] };
        if (options.badArtifact) run.artifacts[0].sha256 = 'invalid';
        if (options.lostSubmission) throw new Error('Lost run response');
        return { data: { runId: run.id } };
      }
      if (name === 'get_backup_runs_by_runId') return { data: structuredClone(run) };
      if (name === 'post_backup_runs_by_runId_protect') {
        if (!options.noProtection) run.retentionLockedUntil = args.body.until;
        return { data: { ok: true, retentionLockedUntil: run.retentionLockedUntil } };
      }
      if (name === 'post_backup_runs_by_runId_restore_prepare') {
        const id = `restore_preview${++prepares}`;
        restoration = { id, runId: run.id, status: 'prepared', partialWrite: false, finishedAt: null };
        if (options.lostPrepare && prepares === 1) throw new Error('Lost restore preparation response');
        return { data: { restoreId: id, confirmationToken: `test-confirmation-${id}` } };
      }
      if (name === 'post_backup_restores_by_restoreId_cancel') {
        assert.equal(args.restoreId, restoration.id);
        restoration = { ...restoration, status: 'cancelled', finishedAt: new Date(clock).toISOString() };
        return { data: { ok: true } };
      }
      if (name === 'get_backup_restores_by_restoreId') return { data: { id: args.restoreId, runId: run.id, projectId: child.id,
        organizationId: org, mode: 'in_place', status: args.restoreId !== restoration?.id ? 'cancelled' : restoration.status === 'cancelled' ? 'cancelled'
          : options.restoreFailed || options.restoreFailedAfterApply && exists ? 'failed' : exists ? 'succeeded' : 'prepared' } };
      if (name === 'post_backup_restores_by_restoreId_apply') {
        assert.equal(args.body.confirmationToken, `test-confirmation-${args.restoreId}`);
        assert.equal(args.restoreId, restoration.id);
        exists = true;
        identity.createdAt = new Date(clock).toISOString();
        restoration = { ...restoration, status: options.restoreFailedAfterApply ? 'failed' : 'succeeded', partialWrite: Boolean(options.restoreFailedAfterApply), finishedAt: new Date(clock).toISOString() };
        return { data: { ok: true } };
      }
      if (name === 'delete_projects_by_id_named_volumes') {
        assert.ok(Date.parse(run.retentionLockedUntil) >= clock + 30 * 86400000);
        exists = false;
        if (options.lostRemoval) throw new Error('Lost removal response');
        return { data: { removed: true, retiredContainerId: 'container_preview' } };
      }
      throw new Error(`Unexpected data call ${name}`);
    },
  };
  f.restoration = () => restoration;
  return f;
}

test('expired application data is backed up and protected for thirty days before exact native removal', async () => {
  const f = dataFixture();
  assert.equal((await runPreview(f.args)).dataPurge, 'removed-with-recovery');
  const names = f.calls.map(c => c.name);
  assert.ok(names.indexOf('post_projects_by_id_disable') < names.indexOf('post_backup_policies_by_policyId_run'));
  assert.ok(names.indexOf('post_backup_runs_by_runId_protect') < names.indexOf('delete_projects_by_id_named_volumes'));
  assert.ok(!names.includes('delete_projects_by_id'));
  const removal = f.calls.find(c => c.name === 'delete_projects_by_id_named_volumes');
  assert.equal(removal.args.body.name, `openship-${child.slug}-data`);
  assert.equal(removal.args.body.confirmName, removal.args.body.name);
});

test('absent-volume replay neither backs up again nor extends recovery retention', async () => {
  const f = dataFixture();
  await runPreview(f.args);
  const before = f.calls.length;
  assert.equal((await runPreview(f.args)).dataPurge, 'already-absent');
  assert.ok(!f.calls.slice(before).some(c => /^(post_.*backup|delete_.*named_volumes)/.test(c.name)));
});

test('lost policy, run and removal acknowledgements reconcile durable state without duplicate submissions', async () => {
  const f = dataFixture({ lostPolicy: true, lostSubmission: true, lostRemoval: true });
  assert.equal((await runPreview(f.args)).dataPurge, 'removed-with-recovery');
  for (const name of ['post_projects_by_projectId_backup_policies', 'post_backup_policies_by_policyId_run', 'delete_projects_by_id_named_volumes'])
    assert.equal(f.calls.filter(c => c.name === name).length, 1);
});

test('failed or unverifiable recovery never deletes application data', async () => {
  for (const options of [{ failed: true }, { badArtifact: true }, { noProtection: true }]) {
    const f = dataFixture(options);
    await assert.rejects(runPreview(f.args), /backup failed|artifact unverified|window unverified/);
    assert.ok(!f.calls.some(c => c.name === 'delete_projects_by_id_named_volumes'));
  }
});

test('data expiry remains off by default and never purges open or newly closed previews', async () => {
  for (const mode of ['off', 'open', 'fresh', 'retargeted']) {
    const f = dataFixture();
    if (mode === 'off') f.args.dataExpiry = false;
    if (mode === 'open') f.pr.state = 'open';
    if (mode === 'fresh') f.pr.closed_at = new Date(7 * 86400000).toISOString();
    if (mode === 'retargeted') { f.pr.state = 'open'; f.pr.base.ref = 'another-base'; }
    await runPreview(f.args);
    assert.ok(!f.calls.some(c => /backup|named_volumes/.test(c.name)));
  }
});

test('reopening or resetting the closure clock during backup blocks protection and removal', async () => {
  for (const change of ['reopen', 'fresh']) {
    const f = dataFixture({ onCall(name, state) {
      if (name === 'get_backup_runs_by_runId') {
        if (change === 'reopen') state.pr.state = 'open';
        else state.pr.closed_at = new Date(8 * 86400000).toISOString();
      }
    } });
    await assert.rejects(runPreview(f.args), /reopened|retention changed/);
    assert.ok(!f.calls.some(c => ['post_backup_runs_by_runId_protect', 'delete_projects_by_id_named_volumes'].includes(c.name)));
  }
});


test('reopening restores retained data before enabling or submitting a fresh runtime', async () => {
  const f = dataFixture();
  await runPreview(f.args);
  f.pr.state = 'open';
  f.args.closeOnly = false;
  f.args.dataExpiry = false;
  const before = f.calls.length;
  assert.equal((await runPreview(f.args)).state, 'ready');
  const names = f.calls.slice(before).map(c => c.name);
  assert.ok(names.indexOf('post_backup_restores_by_restoreId_apply') < names.indexOf('post_projects_by_id_enable'));
  assert.ok(names.indexOf('post_backup_restores_by_restoreId_apply') < names.indexOf('post_deployments'));
  assert.ok(!names.includes('post_backup_runs_by_runId_protect'));
});

test('failed retained-data restoration cannot enable or deploy the reopened preview', async () => {
  const options = {};
  const f = dataFixture(options);
  await runPreview(f.args);
  options.restoreFailed = true;
  f.pr.state = 'open';
  f.args.closeOnly = false;
  const before = f.calls.length;
  await assert.rejects(runPreview(f.args), /restore failed/);
  assert.ok(!f.calls.slice(before).some(c => ['post_projects_by_id_enable', 'post_deployments'].includes(c.name)));
});


test('a stalled backup reaches its bound without protection or volume removal', async () => {
  const f = dataFixture({ pending: true });
  await assert.rejects(runPreview(f.args), /backup did not finish within five minutes/);
  assert.ok(!f.calls.some(c => ['post_backup_runs_by_runId_protect', 'delete_projects_by_id_named_volumes'].includes(c.name)));
});

test('changed active deployment invalidates data removal even after backup completion', async () => {
  const f = dataFixture({ onCall(name, state) {
    if (name === 'get_backup_runs_by_runId') state.project.activeDeploymentId = 'dep_changed';
  } });
  await assert.rejects(runPreview(f.args), /data deployment changed/);
  assert.ok(!f.calls.some(c => c.name === 'delete_projects_by_id_named_volumes'));
});


test('a synchronized preview with retained backup policy re-enables after inspecting its existing data', async () => {
  const options = { noProtection: true };
  const f = dataFixture(options);
  await assert.rejects(runPreview(f.args), /window unverified/);
  f.pr.state = 'open';
  f.args.closeOnly = false;
  f.project.enabled = true;
  const before = f.calls.length;
  assert.equal((await runPreview(f.args)).state, 'ready');
  const names = f.calls.slice(before).map(c => c.name);
  assert.ok(names.indexOf('post_projects_by_id_disable') < names.indexOf('post_projects_by_id_enable'));
  assert.equal(f.project.enabled, true);
  assert.ok(!names.includes('post_backup_runs_by_runId_restore_prepare'));
});

test('a stopped same-SHA ready record requires a fresh deployment before publication', async () => {
  const f = fixture({ existing: true });
  const ship = f.args.ship;
  let first = true;
  f.args.ship = async (name, args) => {
    const result = await ship(name, args);
    if (first && name === 'get_deployments_by_id_info' && args.id === f.record.id) {
      first = false;
      result.data.status = 'stopped';
    }
    return result;
  };
  assert.equal((await runPreview(f.args)).state, 'ready');
  assert.equal(f.calls.filter(c => c.name === 'post_deployments').length, 1);
});

test('a completed backup from a previous stop checkpoint is replaced before deletion', async () => {
  const options = { noProtection: true };
  const f = dataFixture(options);
  await assert.rejects(runPreview(f.args), /window unverified/);
  await f.args.sleep(15000);
  options.noProtection = false;
  assert.equal((await runPreview(f.args)).dataPurge, 'removed-with-recovery');
  assert.equal(f.calls.filter(c => c.name === 'post_backup_policies_by_policyId_run').length, 2);
});


test('a replaced named-volume incarnation gets a new backup rather than reusing stale recovery', async () => {
  const options = { noProtection: true };
  const f = dataFixture(options);
  await assert.rejects(runPreview(f.args), /window unverified/);
  options.noProtection = false;
  options.replaceIncarnation = true;
  assert.equal((await runPreview(f.args)).dataPurge, 'removed-with-recovery');
  assert.equal(f.calls.filter(c => c.name === 'post_backup_policies_by_policyId_run').length, 2);
});

test('a pruned recovery tombstone permits fresh preview data without pretending an archive exists', async () => {
  const options = {};
  const f = dataFixture(options);
  await runPreview(f.args);
  options.pruned = true;
  await f.args.sleep(31 * 86400000);
  f.pr.state = 'open';
  f.args.closeOnly = false;
  const before = f.calls.length;
  assert.equal((await runPreview(f.args)).state, 'ready');
  const calls = f.calls.slice(before);
  assert.ok(calls.some(c => c.name === 'get_projects_by_projectId_backup_runs' && c.args.query.includeDeleted === true));
  assert.ok(calls.some(c => c.name === 'post_deployments'));
  assert.ok(!calls.some(c => c.name === 'post_backup_runs_by_runId_restore_prepare'));
});

test('a failed partial restore never becomes healthy merely because its volume now exists', async () => {
  const options = { restoreFailedAfterApply: true };
  const f = dataFixture(options);
  await runPreview(f.args);
  f.pr.state = 'open';
  f.args.closeOnly = false;
  await assert.rejects(runPreview(f.args), /restore failed/);
  const before = f.calls.length;
  await assert.rejects(runPreview(f.args), /volume health unverified/);
  assert.ok(!f.calls.slice(before).some(c => ['post_projects_by_id_enable', 'post_deployments',
    'post_backup_runs_by_runId_restore_prepare'].includes(c.name)));
});

test('an early-deleted recovery tombstone cannot authorize fresh data before its recovery deadline', async () => {
  const options = {};
  const f = dataFixture(options);
  await runPreview(f.args);
  options.pruned = true;
  f.pr.state = 'open';
  f.args.closeOnly = false;
  const before = f.calls.length;
  await assert.rejects(runPreview(f.args), /retained recovery point unavailable/);
  assert.ok(!f.calls.slice(before).some(c => ['post_projects_by_id_enable', 'post_deployments'].includes(c.name)));
});

test('default-off recovery leaves ordinary preview reconciliation free of backup and volume calls', async () => {
  for (const enabled of [true, false]) {
    const f = fixture({ existing: true });
    f.project.enabled = enabled;
    const ship = f.args.ship;
    f.args.ship = async (name, args) => {
      assert.ok(!/backup|named_volumes/.test(name), `Unexpected backup access ${name}`);
      return ship(name, args);
    };
    assert.equal((await runPreview(f.args)).state, 'ready');
  }
});

test('an absent deployed volume without recovery metadata blocks reopening when recovery is configured', async () => {
  const f = dataFixture({ exists: false });
  f.pr.state = 'open';
  f.args.closeOnly = false;
  f.args.dataExpiry = false;
  f.project.enabled = false;
  await assert.rejects(runPreview(f.args), /absent without recovery metadata/);
  assert.ok(!f.calls.some(c => ['post_projects_by_id_enable', 'post_deployments', 'post_backup_runs_by_runId_restore_prepare'].includes(c.name)));
});

test('a lost restore preparation is cancelled by run identity before one fresh preparation', async () => {
  const f = dataFixture({ lostPrepare: true });
  await runPreview(f.args);
  f.pr.state = 'open';
  f.args.closeOnly = false;
  f.args.dataExpiry = false;
  const before = f.calls.length;
  assert.equal((await runPreview(f.args)).state, 'ready');
  const names = f.calls.slice(before).map(c => c.name);
  assert.equal(names.filter(n => n === 'post_backup_runs_by_runId_restore_prepare').length, 2);
  assert.ok(names.indexOf('post_backup_restores_by_restoreId_cancel') < names.lastIndexOf('post_backup_runs_by_runId_restore_prepare'));
  assert.equal(f.restoration().id, 'restore_preview2');
});

test('a replayed prepared restore with a lost token is cancelled before recovery proceeds', async () => {
  const f = dataFixture({ lostPrepare: true });
  await runPreview(f.args);
  f.pr.state = 'open';
  f.args.closeOnly = false;
  const ship = f.args.ship;
  let failCancel = true;
  f.args.ship = async (name, args) => {
    if (failCancel && name === 'post_backup_restores_by_restoreId_cancel') { failCancel = false; throw new Error('Cancel unavailable'); }
    return ship(name, args);
  };
  await assert.rejects(runPreview(f.args), /Cancel unavailable/);
  assert.equal(f.restoration().status, 'prepared');
  assert.equal((await runPreview(f.args)).state, 'ready');
  assert.equal(f.restoration().status, 'succeeded');
});

test('a slow eligibility check refreshes the retention lock to a full thirty days before removal', async () => {
  const f = dataFixture({ slowAfterProtect: true });
  assert.equal((await runPreview(f.args)).dataPurge, 'removed-with-recovery');
  const names = f.calls.map(c => c.name);
  assert.equal(names.filter(n => n === 'post_backup_runs_by_runId_protect').length, 2);
  assert.ok(names.lastIndexOf('post_backup_runs_by_runId_protect') < names.indexOf('delete_projects_by_id_named_volumes'));
});

test('expired application data replaces the retained-data deployment status idempotently', async () => {
  const f = dataFixture();
  await runPreview(f.args);
  const inactive = () => f.calls.filter(c => c.method === 'POST' && c.body?.state === 'inactive').map(c => c.body.description);
  assert.deepEqual(inactive(), ['Preview runtime disabled; application data retained',
    'Preview runtime disabled; application data expired after backup']);
  await runPreview(f.args);
  assert.equal(inactive().length, 2);
});
