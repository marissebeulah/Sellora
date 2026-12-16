import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordingFor } from '../server/usbphone.js';

// Xiaomi names recordings "Name(09XXXXXXXXX)_YYYYMMDDHHMMSS.mp3" in Philippine time.
test('USB phone: a call is matched to its recording by number and start time', () => {
  const started = '2026-12-01T02:30:05.000Z'; // 10:30:05 in Manila
  const files = [
    { dir: '/r', name: 'Juan(09171234567)_20261130103000.mp3', size: 900 }, // same number, the day before
    { dir: '/r', name: 'Maria 🌸(09181112222)_20261201103002.mp3', size: 800 }, // other number
    { dir: '/r', name: 'Juan(09171234567)_20261201103003.mp3', size: 1000 }, // this call
    { dir: '/r', name: '09171234567_20261201103003.txt', size: 5 }, // not audio
  ];
  assert.equal(recordingFor(files, '+639171234567', started)?.name, 'Juan(09171234567)_20261201103003.mp3');
  assert.equal(recordingFor([{ dir: '/r', name: '09171234567_20261201103003.m4a', size: 1 }], '+639171234567', started)?.ext, 'm4a');
  assert.equal(recordingFor(files, '+639190000000', started), null);
});
