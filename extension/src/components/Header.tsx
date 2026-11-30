import { RefreshCw, Settings, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAppStore } from '@/store/useAppStore';

export function Header() {
  const backendState = useAppStore((s) => s.backendState);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const checkBackendStatus = useAppStore((s) => s.checkBackendStatus);

  const badgeVariant =
    backendState === 'online'
      ? 'success'
      : backendState === 'offline'
        ? 'destructive'
        : 'secondary';

  const statusLabel =
    backendState === 'online'
      ? 'API Online'
      : backendState === 'offline'
        ? 'API Offline'
        : 'Checking';

  return (
    <header className="flex items-center justify-between border-b border-zinc-200 bg-white px-3 py-2">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-zinc-900" />
        <div className="leading-tight">
          <h1 className="text-xs font-semibold tracking-tight text-zinc-900">
            JU-VERSE
          </h1>
          <p className="text-[10px] text-zinc-500">SpecPolice &amp; AfterBuy</p>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <Badge variant={badgeVariant}>{statusLabel}</Badge>
        <Button
          variant="ghost"
          size="icon"
          title="Recheck backend status"
          onClick={() => void checkBackendStatus()}
          disabled={backendState === 'checking'}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${backendState === 'checking' ? 'animate-spin' : ''}`}
          />
        </Button>
        <Button
          variant={settingsOpen ? 'outline' : 'ghost'}
          size="icon"
          title="Backend settings"
          onClick={() => setSettingsOpen(!settingsOpen)}
        >
          <Settings className="h-3.5 w-3.5" />
        </Button>
      </div>
    </header>
  );
}
