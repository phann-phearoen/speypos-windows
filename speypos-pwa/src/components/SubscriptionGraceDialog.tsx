import { useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useSubscription } from '@/contexts/useSubscription';
import { useTranslation } from '@/lib/i18n';
import { daysUntil, interpolate } from '@/lib/subscriptionNotices';

const DISMISSED_KEY = 'speypos.subscription.graceDialogDismissed';

function readDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDismissed() {
  try {
    window.sessionStorage.setItem(DISMISSED_KEY, '1');
  } catch {
    // Keep the dialog dismissed in memory if session storage is unavailable.
  }
}

export function SubscriptionGraceDialog() {
  const { status, isChecking, checkNow } = useSubscription();
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(readDismissed);
  const [checkQueued, setCheckQueued] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);

  if (!status || status.access_state !== 'grace' || dismissed) return null;

  const daysToGraceEnd = daysUntil(status.subscription?.grace_until ?? null, status.effective_now);
  const urgent = daysToGraceEnd !== null && daysToGraceEnd <= 2;

  const handleIgnore = () => {
    writeDismissed();
    setDismissed(true);
  };

  const handleCheckNow = async () => {
    const result = await checkNow();
    setCheckFailed(Boolean(result.error));
    setCheckQueued(Boolean(result.data?.queued && !result.data.completed && !result.error));
  };

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) handleIgnore(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className={`flex items-center gap-2 ${urgent ? 'text-destructive' : ''}`}>
            <AlertTriangle className={`h-5 w-5 shrink-0 ${urgent ? '' : 'text-warning'}`} aria-hidden="true" />
            {t('subscription.graceTitle')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {interpolate(t('subscription.graceNotice'), { days: daysToGraceEnd ?? 0 })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {status.clock_rollback_detected && (
          <p className="text-sm font-medium">{t('subscription.clockWarning')}</p>
        )}
        {status.clock_ahead_detected && (
          <p className="text-sm font-medium">{t('subscription.clockAheadWarning')}</p>
        )}
        {checkQueued && <p role="status" className="text-sm text-muted-foreground">{t('subscription.checkQueued')}</p>}
        {checkFailed && <p role="status" className="text-sm text-destructive">{t('subscription.checkFailed')}</p>}
        <AlertDialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={isChecking}
            onClick={() => void handleCheckNow()}
          >
            <RefreshCw className={`h-4 w-4 ${isChecking ? 'animate-spin' : ''}`} />
            {t('subscription.checkNow')}
          </Button>
          <Button type="button" onClick={handleIgnore}>{t('subscription.ignore')}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
