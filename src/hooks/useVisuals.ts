import type { VisualsCatalog } from '@shared/types';
import { useQuery } from '@tanstack/react-query';

export function useVisuals(enabled: boolean) {
  return useQuery<VisualsCatalog>({
    queryKey: ['visuals', 'v6'],
    queryFn: async () => {
      const res = await fetch('/data/visuals.json?v=6');
      if (!res.ok) throw new Error('Failed to load visuals');
      return (await res.json()) as VisualsCatalog;
    },
    enabled,
    staleTime: 30 * 60_000,
  });
}
