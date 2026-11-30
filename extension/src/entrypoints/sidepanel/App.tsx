import { useEffect } from 'react';
import { Header } from '@/components/Header';
import { NavTabs } from '@/components/NavTabs';
import { SettingsPanel } from '@/components/SettingsPanel';
import { TabStatusBar } from '@/components/TabStatusBar';
import { isValidPincode, parseProductUrl } from '@/lib/urlParser';
import { useAppStore } from '@/store/useAppStore';

async function tryDetectLocationFromTab(tab: chrome.tabs.Tab | undefined) {
  if (!tab?.id || !tab.url) return;
  const parsed = parseProductUrl(tab.url);
  if (!parsed.supported || !parsed.requiresPincode) return;
  if (typeof chrome === 'undefined' || !chrome.tabs?.sendMessage) return;

  try {
    const response = (await chrome.tabs.sendMessage(tab.id, {
      type: 'GET_VISIBLE_LOCATION',
    })) as
      | { pincode?: string | null; lat?: number | null; lng?: number | null }
      | undefined;
    if (!response) return;
    const detectedPin = response.pincode?.trim() ?? '';
    await useAppStore.getState().setDetectedLocation({
      pincode: isValidPincode(detectedPin) ? detectedPin : null,
      lat: typeof response.lat === 'number' ? response.lat : null,
      lng: typeof response.lng === 'number' ? response.lng : null,
    });
  } catch {
    // Content script not injected yet or page has no visible location — user can still enter PIN manually
  }
}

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
      void tryDetectLocationFromTab(tab);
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
        void tryDetectLocationFromTab(tab);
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
    <div className="flex h-screen w-full flex-col bg-[#18191A] text-[#F4F6F8]">
      <Header />
      {settingsOpen && <SettingsPanel />}
      <TabStatusBar />
      <NavTabs />
    </div>
  );
}
