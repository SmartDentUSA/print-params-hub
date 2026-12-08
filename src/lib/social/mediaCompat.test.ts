import { describe, expect, it } from 'vitest';
import { findCompatIssues } from './mediaCompat';

const feeds = [
  { key: 'instagram-feed' as const, label: 'Instagram Feed' },
  { key: 'facebook-feed' as const, label: 'Facebook Feed' },
];
const media = (width: number, height: number) => [{ url: 'x', width, height, ratio: width / height }];

describe('proporção de imagem no feed', () => {
  it('aceita 3:4 (1:1.33) no feed do Instagram e do Facebook', () => {
    expect(findCompatIssues(feeds, media(1080, 1440))).toEqual([]);
    expect(findCompatIssues(feeds, media(1080, 1436))).toEqual([]);
  });
  it('continua avisando imagem vertical 9:16 no feed', () => {
    expect(findCompatIssues(feeds, media(1080, 1920))).toHaveLength(2);
  });
});
