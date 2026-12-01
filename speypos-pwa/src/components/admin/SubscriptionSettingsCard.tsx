import { useState } from 'react';
import { AlertTriangle, CalendarClock, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useSubscription } from '@/contexts/useSubscription';
import { useTranslation } from '@/lib/i18n';
import { getRenewalNotice, interpolate } from '@/lib/subscriptionNotices';
import type { SubscriptionAccessState, SubscriptionStatus } from '@/lib/api';

function formatLastValidDay(value: string | null, language: string, unknown: string): string {
  if (!value) return unknown;
  const boundary = new Date(value).getTime();
  if (Number.isNaN(boundary)) return unknown;
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(boundary - 1));
}

function validUntil(status: SubscriptionStatus): string | null {
  const subscription = status.subscription;
  switch (status.access_state) {
    case 'unlinked_trial':
      return status.trial_ends_at;
    case 'active':
      return subscription?.cancel_effective_at ?? subscription?.paid_until ?? null;
    case 'grace':
      return subscription?.grace_until ?? null;
    default:
      return null;
  }
}

export function SubscriptionSettingsCard() {
  const { status, isLoading, isChecking, checkNow } = useSubscription();
  const { t, language } = useTranslation();
  const [checkQueued, setCheckQueued] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);

  const renewalNotice = status ? getRenewalNotice(status) : null;
  const validUntilAt = status ? validUntil(status) : null;
  const accessStateLabels: Record<SubscriptionAccessState, string> = {
    unlinked_trial: t('subscription.trial'),
    active: t('subscription.active'),
    grace: t('subscription.grace'),
    restricted: t('subscription.restricted'),
  };

  const handleCheckNow = async () => {
    setCheckQueued(false);
    setCheckFailed(false);
    const result = await checkNow();
    setCheckFailed(Boolean(result.error));
    setCheckQueued(Boolean(result.data?.queued && !result.data.completed && !result.error));
  };

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
              <CalendarClock className="h-5 w-5 text-primary" />
            </div>
            <CardTitle className="text-lg">{t('subscription.title')}</CardTitle>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isChecking}
            onClick={() => void handleCheckNow()}
          >
            <RefreshCw className={`h-4 w-4 ${isChecking ? 'animate-spin' : ''}`} />
            {t('subscription.checkNow')}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <p className="text-sm text-muted-foreground">{t('common.loading')}</p>}
        {!isLoading && !status && (
          <p role="status" className="text-sm text-muted-foreground">{t('subscription.none')}</p>
        )}
        {renewalNotice && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <div>
              <p className="font-medium">{t('subscription.activeTitle')}</p>
              <p>
                {interpolate(
                  t(renewalNotice.kind === 'canceled' ? 'subscription.canceledNotice' : 'subscription.activeNotice'),
                  { days: renewalNotice.days },
                )}
              </p>
            </div>
          </div>
        )}
        {status && (
          <dl className="grid grid-cols-3 gap-3 text-sm">
            <div>
              <dt className="text-muted-foreground">{t('subscription.statusLabel')}</dt>
              <dd className="font-medium">{accessStateLabels[status.access_state]}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('subscription.plan')}</dt>
              <dd className="font-medium">{status.subscription?.plan_name ?? t('common.unknown')}</dd>
            </div>
            {validUntilAt && (
              <div>
                <dt className="text-muted-foreground">{t('subscription.validUntil')}</dt>
                <dd className="font-medium">{formatLastValidDay(validUntilAt, language, t('common.unknown'))}</dd>
              </div>
            )}
          </dl>
        )}
        {checkQueued && <p role="status" className="text-sm text-muted-foreground">{t('subscription.checkQueued')}</p>}
        {checkFailed && <p role="alert" className="text-sm text-destructive">{t('subscription.checkFailed')}</p>}
      </CardContent>
    </Card>
  );
}
