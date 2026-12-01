import { parseProductUrl } from '@/lib/urlParser';

async function updateActionBadgeForTab(
  tabId: number,
  url: string | undefined,
): Promise<void> {
  if (!chrome.action?.setBadgeText) return;
  const parsed = parseProductUrl(url);
  try {
    if (parsed.supported) {
      await chrome.action.setBadgeBackgroundColor({
        tabId,
        color: '#E86F12',
      });
      if (chrome.action.setBadgeTextColor) {
        await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' });
      }
      await chrome.action.setBadgeText({ tabId, text: '360' });
    } else {
      await chrome.action.setBadgeText({ tabId, text: '' });
    }
  } catch {
    // Tab may have closed before badge updated
  }
}

export default defineBackground(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((error: unknown) => {
        console.error('Parakh360: Failed to set side panel behavior', error);
      });
  }

  if (chrome.tabs) {
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (changeInfo.url || changeInfo.status === 'complete') {
        void updateActionBadgeForTab(tabId, tab.url);
      }
    });

    chrome.tabs.onActivated.addListener(({ tabId }) => {
      chrome.tabs
        .get(tabId)
        .then((tab) => updateActionBadgeForTab(tabId, tab.url))
        .catch(() => {});
    });
  }
});
