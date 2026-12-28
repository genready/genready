import { createContext, useContext } from 'react';
import { reportPathFor } from '@/lib/app-paths';

interface DashboardContextValue {
  insideDashboard: boolean;
}

export const DashboardContext = createContext<DashboardContextValue>({
  insideDashboard: false,
});

export function useDashboardContext(): DashboardContextValue {
  return useContext(DashboardContext);
}

/**
 * The address of a page report for a component that the public pages use too.
 * In the app the reader stays in the app. A visitor, or a person who only has
 * the link, gets the address that needs no account.
 */
export function useReportPath(): (id: string) => string {
  const { insideDashboard } = useDashboardContext();
  return (id) => reportPathFor(id, insideDashboard);
}
