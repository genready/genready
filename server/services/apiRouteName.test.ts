import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apiRouteName } from './apiRouteName';

describe('apiRouteName', () => {
  it.each([
    ['/reports', '/reports'],
    ['/', '/'],
    ['/domains/5f0c3a52-7c55-4c8e-9d0e-0a1b2c3d4e5f/fix-plan', '/domains/:id/fix-plan'],
    ['/artifacts/robots_txt/merge', '/artifacts/robots_txt/merge'],
    ['/analyze/https%3a%2f%2fsecret.example', '/analyze/:id'],
    ['/analyze/https://secret.example/page', '/analyze/:id//:id/:id'],
    ['/secret', '/:id'],
    ['/constructor', '/:id'],
  ])('%s is %s', (endpoint, name) => expect(apiRouteName(endpoint)).toBe(name));

  it('knows each word of each v1 route', () => {
    const files = ['../routes/', '../ee/routes/'].flatMap((folder) => {
      const url = new URL(folder, import.meta.url);
      return readdirSync(url)
        .filter((file) => /^apiV1\w*\.ts$/.test(file))
        .map((file) => readFileSync(new URL(file, url), 'utf8'));
    });
    const paths = files.flatMap((text) =>
      [...text.matchAll(/router\.(?:get|post|put|patch|delete)\(\s*'([^']+)'/g)].map(([, p]) => p),
    );
    expect(paths.length).toBeGreaterThan(30);
    for (const path of paths) expect(apiRouteName(path)).toBe(path.replace(/:\w+/g, ':id'));
  });
});
