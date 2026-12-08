import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findCompatIssues } from './mediaCompat';

const feeds = [
  { key: 'instagram-feed' as const, label: 'Instagram Feed' },
  { key: 'facebook-feed' as const, label: 'Facebook Feed' },
];
const media = (width: number, height: number) => [{ url: 'x', width, height, ratio: width / height }];

test('feed do Instagram e do Facebook aceita imagem 3:4 (1:1.33)', () => {
  assert.equal(findCompatIssues(feeds, media(1080, 1440)).length, 0);
  assert.equal(findCompatIssues(feeds, media(1080, 1436)).length, 0);
});

test('feed continua avisando imagem vertical 9:16', () => {
  assert.equal(findCompatIssues(feeds, media(1080, 1920)).length, 2);
});
