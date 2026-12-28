import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ApiKeyScopeList } from './api-key-scope-list';

const render = (scopes: string[]) => renderToString(<ApiKeyScopeList scopes={scopes} />);

describe('ApiKeyScopeList', () => {
  it('names every permission a key carries, with its scope id', () => {
    const html = render(['analyze', 'report:read']);

    expect(html).toContain('Run page scans');
    expect(html).toContain('analyze');
    expect(html).toContain('Read reports');
    expect(html).toContain('report:read');
    expect(html).toContain('aria-label="Permissions"');
  });

  it('still shows a scope it has no label for, by id', () => {
    expect(render(['future:scope'])).toContain('future:scope');
  });

  it('says so when a key has no permissions', () => {
    expect(render([])).toContain('No permissions');
  });
});
