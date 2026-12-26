import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMetrics, metricsTokenValid } from '../lib/monitor-metrics.mjs';

const TOKEN = 't'.repeat(32);

test('metrics: servers and host become Prometheus gauges, labels are escaped', () => {
  const text = renderMetrics({
    host: { cpuPercent: 12.5, memory: { usedPercent: 40 }, disks: [{ path: 'C:\\srv', freeBytes: 1000 }, { path: 'D:', freeBytes: null }] },
    instances: [{ id: 'a', name: 'My "Server"', up: true, players: [1, 2], maxClients: 18, latencyMs: 31 }, { id: 'b', name: 'b', up: false, players: [], maxClients: null, latencyMs: null }],
  });
  assert.match(text, /^cod4x_server_up\{instance="a",name="My \\"Server\\""\} 1$/m);
  assert.match(text, /^cod4x_server_up\{instance="b",name="b"\} 0$/m);
  assert.match(text, /^cod4x_server_players\{instance="a",name="My \\"Server\\""\} 2$/m);
  assert.doesNotMatch(text, /players\{instance="b"/, 'a down server has no player sample');
  assert.match(text, /^cod4x_host_disk_free_bytes\{path="C:\\\\srv"\} 1000$/m);
  assert.doesNotMatch(text, /path="D:"/, 'unreadable disks are left out');
  assert.match(text, /^cod4x_host_cpu_percent 12.5$/m);
  assert.equal(renderMetrics(null), '\n');
});

test('metrics: the token needs 32 characters and an exact Bearer match', () => {
  assert.equal(metricsTokenValid(TOKEN, `Bearer ${TOKEN}`), true);
  assert.equal(metricsTokenValid(TOKEN, `Bearer ${TOKEN}x`), false);
  assert.equal(metricsTokenValid(TOKEN, TOKEN), false);
  assert.equal(metricsTokenValid(TOKEN, undefined), false);
  assert.equal(metricsTokenValid('short', 'Bearer short'), false);
  assert.equal(metricsTokenValid(undefined, 'Bearer '), false);
});
