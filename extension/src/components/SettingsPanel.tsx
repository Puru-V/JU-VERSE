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
    <section className="border-b border-zinc-200 bg-zinc-50 px-3 py-2.5 text-xs">
      <form onSubmit={handleSave} className="space-y-2">
        <div className="flex items-center justify-between">
          <label
            htmlFor="backend-url-input"
            className="text-[11px] font-medium text-zinc-700"
          >
            Local Backend URL
          </label>
          <button
            type="button"
            className="text-[11px] text-zinc-500 underline hover:text-zinc-900 cursor-pointer"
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
        <div className="mt-2.5 grid grid-cols-2 gap-1.5 border-t border-zinc-200 pt-2 text-[11px] text-zinc-600">
          <div>
            <span className="text-zinc-400">DB:</span>{' '}
            <span className="font-medium text-zinc-800">
              {systemStatus.database.status}
            </span>
          </div>
          <div>
            <span className="text-zinc-400">Scrapingdog:</span>{' '}
            <span className="font-medium text-zinc-800">
              {systemStatus.scrapingdog.configured ? 'configured' : 'not set'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
