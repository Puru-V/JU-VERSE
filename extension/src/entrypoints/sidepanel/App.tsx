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

    let panelWindowId: number | null = null;

    const getPanelWindowId = async (): Promise<number | null> => {
      if (panelWindowId !== null) return panelWindowId;
      if (typeof chrome !== 'undefined' && chrome.windows?.getCurrent) {
        try {
          const win = await chrome.windows.getCurrent();
          if (typeof win?.id === 'number') {
            panelWindowId = win.id;
            return panelWindowId;
          }
        } catch {
          // ignore window lookup errors
        }
      }
      return null;
    };

    const syncActiveTab = async () => {
      if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
      const winId = await getPanelWindowId();
      const [tab] = await chrome.tabs.query(
        winId !== null
          ? { active: true, windowId: winId }
          : { active: true, currentWindow: true },
      );
      if (!tab) return;
      if (panelWindowId === null && typeof tab.windowId === 'number') {
        panelWindowId = tab.windowId;
      }
      setActiveTab(tab.url ?? '', tab.title ?? '');
      void tryDetectLocationFromTab(tab);
    };

    void syncActiveTab();

    if (typeof chrome === 'undefined' || !chrome.tabs) return;

    const handleActivated = (activeInfo: { tabId: number; windowId: number }) => {
      if (panelWindowId !== null && activeInfo.windowId !== panelWindowId) {
        return;
      }
      void syncActiveTab();
    };

    const handleUpdated = (
      _tabId: number,
      changeInfo: { status?: string; url?: string },
      tab: chrome.tabs.Tab,
    ) => {
      if (!tab.active) return;
      if (panelWindowId !== null && tab.windowId !== panelWindowId) {
        return;
      }
      if (!tab.url) return;
      if (changeInfo.url || changeInfo.status === 'complete') {
        setActiveTab(tab.url, tab.title ?? '');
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
    <div className="flex h-screen w-full flex-col bg-[#F6F7F9] text-[#111827]">
      <Header />
      {settingsOpen && <SettingsPanel />}
      <TabStatusBar />
      <NavTabs />
    </div>
  );
}
