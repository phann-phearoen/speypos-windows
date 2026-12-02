import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { healthApi, systemApi } from '@/lib/api';
import { useSetup } from '@/contexts/SetupContext';
import { useToast } from '@/hooks/use-toast';
import { useTranslation } from '@/lib/i18n';

export type ReloadReason = 'telegram' | 'cloudSync' | 'localization';
export type ReloadStatus = 'idle' | 'sending' | 'waiting' | 'success' | 'error';

interface ReloadContextValue {
  pendingReasons: ReloadReason[];
  status: ReloadStatus;
  requestReload: (reason: ReloadReason) => void;
  reload: () => Promise<void>;
}

const ReloadContext = createContext<ReloadContextValue | null>(null);

const POLL_INTERVAL_MS = 200;
const MAX_POLL_ATTEMPTS = 300;

export function ReloadProvider({ children }: { children: ReactNode }) {
  const { setIsRebooting } = useSetup();
  const { toast } = useToast();
  const { t } = useTranslation();
  const [pendingReasons, setPendingReasons] = useState<ReloadReason[]>([]);
  const [status, setStatus] = useState<ReloadStatus>('idle');

  const requestReload = useCallback((reason: ReloadReason) => {
    setPendingReasons(prev => (prev.includes(reason) ? prev : [...prev, reason]));
  }, []);

  const reload = useCallback(async () => {
    setIsRebooting(true);
    setStatus('sending');

    try {
      await systemApi.reboot();
    } catch {
      // Expected - server may already be shutting down
    }

    setStatus('waiting');
    let attempts = 0;
    let serverWentOffline = false;

    const poll = async () => {
      attempts++;
      const response = await healthApi.check();
      if (!response.data) {
        serverWentOffline = true;
      } else if (serverWentOffline) {
        setStatus('success');
        setPendingReasons([]);
        toast({
          title: t('admin.store.restartSuccess'),
          description: t('admin.store.restartSuccessDesc'),
        });
        setTimeout(() => window.location.reload(), 1500);
        return;
      }

      if (attempts < MAX_POLL_ATTEMPTS) {
        setTimeout(poll, POLL_INTERVAL_MS);
      } else {
        setStatus('error');
        setIsRebooting(false);
        toast({
          title: t('admin.store.restartTimeout'),
          description: t('admin.store.restartTimeoutDesc'),
          variant: 'destructive',
        });
      }
    };

    setTimeout(poll, 500);
  }, [setIsRebooting, t, toast]);

  return (
    <ReloadContext.Provider value={{ pendingReasons, status, requestReload, reload }}>
      {children}
    </ReloadContext.Provider>
  );
}

export function useReload() {
  const context = useContext(ReloadContext);
  if (!context) {
    throw new Error('useReload must be used within a ReloadProvider');
  }
  return context;
}
