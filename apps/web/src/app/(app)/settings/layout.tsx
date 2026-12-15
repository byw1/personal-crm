import { SettingsTabs } from './settings-tabs';

export const metadata = { title: 'Settings' };

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-4 text-xl font-semibold">Settings</h1>
      <SettingsTabs />
      {children}
    </div>
  );
}
