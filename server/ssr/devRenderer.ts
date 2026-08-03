import type { QueryClient } from '@tanstack/react-query';

export async function createDevRenderer() {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  return {
    assetTags: '<script type="module" src="/src/entry-client.tsx"></script>',
    renderApp: async (url: string, qc: QueryClient) => {
      const mod = (await vite.ssrLoadModule('/src/entry-server.tsx')) as {
        render(u: string, q: QueryClient): Promise<string>;
      };
      return mod.render(url, qc);
    },
  };
}
