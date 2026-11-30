/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { androidLinks, FALLBACK_URL, iosLink, primaryLink } from '../sunset';

test('android uses the market:// scheme with an https fallback', () => {
  const links = androidLinks('com.example.app');
  assert.equal(links.native, 'market://details?id=com.example.app');
  assert.equal(links.web, 'https://play.google.com/store/apps/details?id=com.example.app');
});

test('ios link needs a numeric App Store id', () => {
  assert.equal(iosLink('1234567890'), 'https://apps.apple.com/app/id1234567890');
  assert.equal(iosLink(null), null);
  assert.equal(iosLink('not-an-id'), null);
});

test('primary link: store per platform, website when there is no listing', () => {
  assert.deepEqual(primaryLink('android', { androidPackage: 'com.example.app' }), {
    kind: 'android',
    url: 'market://details?id=com.example.app',
  });
  assert.deepEqual(primaryLink('ios', { iosAppId: '42' }), {
    kind: 'ios',
    url: 'https://apps.apple.com/app/id42',
  });
  assert.deepEqual(primaryLink('ios', { iosAppId: null }), { kind: 'web', url: FALLBACK_URL });
  assert.deepEqual(primaryLink('web'), { kind: 'web', url: FALLBACK_URL });
});
