import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DEFAULT_BACKEND_URL } from '@/lib/storage';
import { useAppStore } from '@/store/useAppStore';

export function SettingsPanel() {
  const backendUrl = useAppStore((s) => s.backendUrl);
  const systemStatus = useAppStore((s) => s.systemStatus);
  const updateBackendUrl = useAppStore((s) => s.updateBackendUrl);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  const [draftUrl, setDraftUrl] = useState(backendUrl);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    void updateBackendUrl(draftUrl);
  };

  return (
    <section
      aria-label="Backend settings"
      className="border-b border-[#DFD4C7] bg-[#F3E8DC] px-4 py-3 text-xs"
    >
      <form onSubmit={handleSave} className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="backend-url-input" className="jv-meta">
            Local Backend URL
          </label>
          <button
            type="button"
            className="text-[12px] font-medium text-[#0B5E42] underline underline-offset-3 hover:text-[#084631]"
            onClick={() => setDraftUrl(DEFAULT_BACKEND_URL)}
          >
            Reset default
          </button>
        </div>

        <div className="flex gap-1.5">
          <Input
            id="backend-url-input"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder="http://localhost:8000"
          />
          <Button type="submit" size="sm">
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSettingsOpen(false)}
          >
            Close
          </Button>
        </div>
      </form>

      {systemStatus && (
        <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-[#DFD4C7] pt-2 text-[11px] text-[#5C554E]">
          <div>
            <span className="jv-meta mr-1">DB</span>
            <span className="font-semibold text-[#222729]">
              {systemStatus.database.status}
            </span>
          </div>
          <div>
            <span className="jv-meta mr-1">Scrapingdog</span>
            <span className="font-semibold text-[#222729]">
              {systemStatus.scrapingdog.configured ? 'configured' : 'not set'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
