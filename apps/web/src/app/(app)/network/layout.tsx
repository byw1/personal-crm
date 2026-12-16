import { NetworkTabs } from '@/components/network/network-tabs';

export const metadata = { title: 'Network' };

/** Network: warm intros, the graph, places and travel, gatherings, gifts. */
export default function NetworkLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <NetworkTabs />
      {children}
    </div>
  );
}
