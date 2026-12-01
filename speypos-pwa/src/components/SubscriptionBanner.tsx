import { useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSubscription } from '@/contexts/useSubscription';
import { useTranslation } from '@/lib/i18n';
import { daysUntil, interpolate } from '@/lib/subscriptionNotices';

export function SubscriptionBanner() {
  const { status, isChecking, checkNow } = useSubscription();
  const { t } = useTranslation();
  const [checkQueued, setCheckQueued] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);

  if (!status) return null;

  const subscription = status.subscription;
  const daysToTrialEnd = daysUntil(status.trial_ends_at, status.effective_now);
  const configurationError = status.last_check_error === 'SUBSCRIPTION_NOT_CONFIGURED';
  const blockingState = status.access_state === 'unlinked_trial' || status.access_state === 'restricted';
  const clockAhead = status.clock_ahead_detected;
  if (!blockingState && !status.clock_rollback_detected && !clockAhead && !configurationError) return null;

  let title = t('subscription.title');
  let description: string | null = null;
  let tone = 'border-warning/50 bg-warning/10 text-foreground';

  if (status.access_state === 'unlinked_trial') {
    title = t('subscription.trialTitle');
    description = interpolate(t('subscription.trialNotice'), { days: daysToTrialEnd ?? 0 });
    tone = 'border-primary/30 bg-primary/5 text-foreground';
  } else if (status.access_state === 'restricted') {
    title = t('subscription.restrictedTitle');
    description = subscription?.reason === 'manual' && subscription.message
      ? subscription.message
      : t('subscription.restrictedNotice');
    tone = 'border-destructive/50 bg-destructive/10 text-destructive';
  }

  if (configurationError) {
    description = description
      ? `${description} ${t('subscription.notConfigured')}`
      : t('subscription.notConfigured');
  }

  const handleCheckNow = async () => {
    const result = await checkNow();
    setCheckFailed(Boolean(result.error));
    setCheckQueued(Boolean(result.data?.queued && !result.data.completed && !result.error));
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={`shrink-0 border-b px-4 py-2 ${tone}`}
    >
      <div className="flex items-center gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{title}</p>
          {description && <p className="text-sm">{description}</p>}
          {status.clock_rollback_detected && (
            <p className="mt-1 text-sm font-medium">{t('subscription.clockWarning')}</p>
          )}
          {clockAhead && (
            <p className="mt-1 text-sm font-medium">{t('subscription.clockAheadWarning')}</p>
          )}
          {checkQueued && <p className="mt-1 text-xs">{t('subscription.checkQueued')}</p>}
          {checkFailed && <p className="mt-1 text-xs">{t('subscription.checkFailed')}</p>}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isChecking}
          className="shrink-0"
          onClick={() => void handleCheckNow()}
        >
          <RefreshCw className={`h-4 w-4 ${isChecking ? 'animate-spin' : ''}`} />
          {t('subscription.checkNow')}
        </Button>
      </div>
    </div>
  );
}
