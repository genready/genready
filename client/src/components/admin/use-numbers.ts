import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';

/** The numbers at an address. The old ones stay until those of another period are there. */
export function useNumbers<T>(address: string): UseQueryResult<T> {
  return useQuery<T>({ queryKey: [address], placeholderData: keepPreviousData });
}
