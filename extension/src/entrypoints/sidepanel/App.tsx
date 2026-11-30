import { useEffect } from 'react';
import { Header } from '@/components/Header';
import { NavTabs } from '@/components/NavTabs';
import { SettingsPanel } from '@/components/SettingsPanel';
import { TabStatusBar } from '@/components/TabStatusBar';
import { useAppStore } from '@/store/useAppStore';

export function App() {
  const init = useAppStore((s) => s.init);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const settingsOpen = useAppStore((s) => s.settingsOpen);

  useEffect(() => {
    void init();

    const syncActiveTab = async () => {
      if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      setActiveTab(tab?.url ?? '', tab?.title ?? '');
    };

    void syncActiveTab();

    if (typeof chrome === 'undefined' || !chrome.tabs) return;

    const handleActivated = () => {
      void syncActiveTab();
    };

    const handleUpdated = (
      _tabId: number,
      changeInfo: { status?: string; url?: string },
      tab: chrome.tabs.Tab,
    ) => {
      if (tab.active && (changeInfo.url || changeInfo.status === 'complete')) {
        setActiveTab(tab.url ?? '', tab.title ?? '');
      }
    };

    chrome.tabs.onActivated.addListener(handleActivated);
    chrome.tabs.onUpdated.addListener(handleUpdated);

    return () => {
      chrome.tabs.onActivated.removeListener(handleActivated);
      chrome.tabs.onUpdated.removeListener(handleUpdated);
    };
  }, [init, setActiveTab]);

  return (
    <div className="flex h-screen w-full flex-col bg-white text-zinc-900">
      <Header />
      {settingsOpen && <SettingsPanel />}
      <TabStatusBar />
      <NavTabs />
    </div>
  );
}
