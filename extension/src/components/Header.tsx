import { RefreshCw, Settings } from 'lucide-react';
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
      ? 'API online'
      : backendState === 'offline'
        ? 'API offline'
        : 'Checking';

  return (
    <header className="flex items-center justify-between gap-3 border-b border-[#DFD4C7] bg-[#FAF3EB] px-4 py-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="jv-logo-mark" aria-hidden="true" />
        <span className="text-[15px] font-bold tracking-[-0.045em] text-[#222729]">
          JU-VERSE
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <Badge
          variant={badgeVariant}
          className="jv-mono text-[10px] tracking-[0.04em]"
        >
          {statusLabel}
        </Badge>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Recheck backend status"
          title="Recheck backend status"
          onClick={() => void checkBackendStatus()}
          disabled={backendState === 'checking'}
        >
          <RefreshCw
            aria-hidden="true"
            className={`h-3.5 w-3.5 ${backendState === 'checking' ? 'animate-spin' : ''}`}
          />
        </Button>
        <Button
          variant={settingsOpen ? 'outline' : 'ghost'}
          size="icon"
          aria-label="Backend settings"
          aria-expanded={settingsOpen}
          title="Backend settings"
          onClick={() => setSettingsOpen(!settingsOpen)}
        >
          <Settings aria-hidden="true" className="h-3.5 w-3.5" />
        </Button>
      </div>
    </header>
  );
}
