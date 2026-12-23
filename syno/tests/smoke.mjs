// Runs inside the smoke.sh container, on the Node.js the SPK ships.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const API = 'http://127.0.0.1:2283/api';
const FIXTURES =
  'https://raw.githubusercontent.com/immich-app/test-assets/ee92ed3e9e209a07a8a6ed5e7f78e58f73f04034/formats';

const headers = {};
const request = async (path, options = {}) => {
  const response = await fetch(API + path, { ...options, headers: { ...headers, ...options.headers } });
  assert.ok(response.ok, `${path}: ${response.status} ${response.ok ? '' : await response.text()}`);
  return response.json();
};
const post = (path, body) =>
  request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

const poll = async (what, seconds, check) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) {
    const result = await check();
    if (result) {
      return result;
    }
  }
  assert.fail(`timed out waiting for ${what}`);
};

await poll('the server', 300, () =>
  fetch(`${API}/server/ping`).then(
    (response) => response.ok,
    () => false,
  ),
);

const credentials = { email: 'smoke@example.com', password: 'smoke-password' };
await post('/auth/admin-sign-up', { ...credentials, name: 'Smoke' });
const { accessToken } = await post('/auth/login', credentials);
headers.authorization = `Bearer ${accessToken}`;

const about = await request('/server/about');
console.log(`immich ${about.version}, node ${about.nodejs}, libvips ${about.libvips}`);

const page = await fetch('http://127.0.0.1:2283/');
assert.match(await page.text(), /<html/i, 'web app is not served');
await poll('the core plugin', 60, async () => (await request('/plugins')).length > 0);

const fixture = async (path) => {
  const response = await fetch(`${FIXTURES}/${path}`);
  assert.ok(response.ok, `${path}: ${response.status}`);
  return [basename(path), await response.arrayBuffer()];
};
const video = '/tmp/video.mp4';
execFileSync('/var/packages/immich/target/bin/ffmpeg', [
  ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360', '-pix_fmt', 'yuv420p', video],
]);

const files = [
  await fixture('heic/IMG_2682.heic'),
  await fixture('heic/10bit-HDR-Rec2020-HLG.hif'),
  await fixture('avif/8bit-sRGB.avif'),
  await fixture('jxl/8bit-sRGB.jxl'),
  await fixture('jpg/8bit-HDR-P3-gainmap-iso.jpg'),
  await fixture('png/density_plot.png'),
  await fixture('webp/denali.webp'),
  await fixture('raw/Nikon/D80/glarus.nef'),
  ['drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><circle cx="320" cy="240" r="200"/></svg>'],
  ['video.mp4', readFileSync(video)],
];

const failures = [];
for (const [name, data] of files) {
  try {
    const body = new FormData();
    const date = new Date().toISOString();
    body.set('assetData', new Blob([data]), name);
    body.set('fileCreatedAt', date);
    body.set('fileModifiedAt', date);
    const { id } = await request('/assets', { method: 'POST', body });

    for (const [size, type] of [
      ['preview', 'image/jpeg'],
      ['thumbnail', 'image/webp'],
    ]) {
      await poll(`${size} of ${name}`, 90, async () => {
        const response = await fetch(`${API}/assets/${id}/thumbnail?size=${size}`, { headers, redirect: 'manual' });
        const bytes = await response.arrayBuffer();
        return response.status === 200 && response.headers.get('content-type') === type && bytes.byteLength > 0;
      });
    }
    if (name === 'IMG_2682.heic') {
      // Its GPS position is only named when the geodata was imported.
      await poll('reverse geocoding', 30, async () => (await request(`/assets/${id}`)).exifInfo?.country);
    }
    console.log(`ok ${name}`);
  } catch (error) {
    console.error(`FAILED ${name}: ${error.message}`);
    failures.push(name);
  }
}
assert.deepEqual(failures, []);
