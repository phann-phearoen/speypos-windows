import { useState, useEffect } from 'react';
import { Loader2, ChevronDown, ChevronUp, Clock, Package, CalendarDays, Users, HandCoins, Ban } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { shiftApi } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { useCurrency } from '@/lib/currency';
import { useDateTime, formatDateString } from '@/lib/datetime';
import type { DayCloseCompletion, DayClosePreviewResponse } from '@/types/pos';
import { Badge } from '@/components/ui/badge';
import { sortCupSizeSummaries } from '@/lib/cupSizeSort';

interface DayClosePreviewModalProps {
  open: boolean;
  onClose: () => void;
  onComplete: (completion: DayCloseCompletion) => void;
  targetDate?: string;
}

const ORDERS_PER_PAGE = 10;

export function DayClosePreviewModal({
  open,
  onClose,
  onComplete,
  targetDate,
}: DayClosePreviewModalProps) {
  const { t } = useTranslation();
  const { format: formatPrice } = useCurrency();
  const { formatTime } = useDateTime();
  const [preview, setPreview] = useState<DayClosePreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedShifts, setExpandedShifts] = useState<Set<string>>(new Set());
  const [shiftPages, setShiftPages] = useState<Record<string, number>>({});

  // Fetch preview when modal opens
  useEffect(() => {
    if (open) {
      loadPreview();
    }
  }, [open, targetDate]);

  const loadPreview = async () => {
    setLoading(true);
    setError(null);
    setShiftPages({});
    const { data, error: apiError } = await shiftApi.getCloseDayPreview(targetDate);
    if (apiError) {
      setError(apiError);
      setPreview(null);
    } else if (data) {
      setPreview(data);
      // Expand all shifts by default
      const allShiftIds = new Set<string>(data.shifts?.map((s: { id: string }) => s.id) || []);
      setExpandedShifts(allShiftIds);
    }
    setLoading(false);
  };

  const handleConfirm = async () => {
    if (closing) {
      return;
    }

    setClosing(true);
    setError(null);
    const result = await shiftApi.closeDay(targetDate);
    if (result.errorCode === 'DAY_ALREADY_CLOSED') {
      setClosing(false);
      onComplete({
        status: 'already-closed',
        businessDate: preview?.businessDate || targetDate || '',
        business_day_status: 'CLOSED',
        message: result.error || t('shift.dayClose.alreadyClosed'),
      });
      return;
    }

    if (result.error) {
      setError(result.error);
      setClosing(false);
    } else {
      setClosing(false);
      onComplete({
        status: 'closed',
        businessDate: result.data?.businessDate || preview?.businessDate || targetDate || '',
        business_day_status: result.data?.business_day_status ?? preview?.business_day_status ?? null,
        response: result.data,
      });
    }
  };

  const toggleShiftExpand = (shiftId: string) => {
    setExpandedShifts((prev) => {
      const next = new Set(prev);
      if (next.has(shiftId)) {
        next.delete(shiftId);
      } else {
        next.add(shiftId);
      }
      return next;
    });
  };

  const getShiftPage = (shiftId: string) => shiftPages[shiftId] || 1;
  const setShiftPage = (shiftId: string, page: number) => {
    setShiftPages((prev) => ({ ...prev, [shiftId]: page }));
  };

  // Calculate summary stats - exclude voided orders from revenue
  const shifts = preview?.shifts || [];
  const businessDayAlreadyClosed = preview?.business_day_status === 'CLOSED';
  const businessDateLabel = preview?.businessDate ? formatDateString(preview.businessDate) : null;
  const totalShifts = shifts.length;
  const totalOrders = shifts.reduce((sum, s) => sum + (s.orders?.length || 0), 0);
  const nonVoidedShiftOrders = (s: typeof shifts[0]) => (s.orders || []).filter(o => o.status !== 'voided');
  const totalItems = shifts.reduce(
    (sum, s) => sum + (nonVoidedShiftOrders(s).reduce((oSum, o) => oSum + (o.total_items || o.items?.length || 0), 0)),
    0
  );
  const totalRevenue = shifts.reduce(
    (sum, s) => sum + (nonVoidedShiftOrders(s).reduce((oSum, o) => oSum + (o.total_amount || o.total || 0), 0)),
    0
  );

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-6xl min-h-[90dvh] max-h-[90dvh] flex flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{t('shift.dayClose.title')}</DialogTitle>
          {/* Business Date */}
          {businessDateLabel && (
            <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
              <CalendarDays className="w-4 h-4 text-muted-foreground" />
              <span className="text-muted-foreground">{t('shift.dayClose.businessDate')}:</span>
              <span className="font-medium">{businessDateLabel}</span>
            </div>
          )}
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto pr-2">
          {loading ? (
            <div className="flex-1 flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              <span className="ml-2 text-muted-foreground">{t('shift.dayClose.loading')}</span>
            </div>
          ) : error ? (
            <div className="flex-1 flex items-center justify-center py-12 text-destructive">
              {error}
            </div>
          ) : !preview || shifts.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-12 text-muted-foreground">
              {t('shift.dayClose.noShifts')}
            </div>
          ) : (
            <>
              {businessDayAlreadyClosed && (
                <div className="mb-3 p-3 rounded-md border border-amber-300 bg-amber-50 text-amber-800 text-sm">
                  {t('shift.dayClose.alreadyClosed')}
                </div>
              )}

              {/* Summary Stats */}
              <div className={`grid gap-4 mb-4 ${preview.cupSizeSummary.length > 0 ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : ''}`}>
                <div className="bg-muted/50 rounded-lg p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 break-words">
                  <div className="min-w-0 flex items-center gap-2">
                    <Users className="w-4 h-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-lg font-semibold">{totalShifts}</div>
                      <div className="text-xs text-muted-foreground">{t('shift.dayClose.shifts')}</div>
                    </div>
                  </div>
                  <div className="min-w-0 flex items-center gap-2">
                    <Package className="w-4 h-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-lg font-semibold">{totalOrders}</div>
                      <div className="text-xs text-muted-foreground">{t('admin.orderHistory.orders')}</div>
                    </div>
                  </div>
                  <div className="min-w-0 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-lg font-semibold">{totalItems}</div>
                      <div className="text-xs text-muted-foreground">{t('admin.orderHistory.items')}</div>
                    </div>
                  </div>
                  <div className="min-w-0 flex items-center gap-2">
                    <HandCoins className="w-4 h-4 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-lg font-semibold">{formatPrice(totalRevenue)}</div>
                      <div className="text-xs text-muted-foreground">{t('admin.orderHistory.revenue')}</div>
                    </div>
                  </div>
                </div>

                {preview.cupSizeSummary.length > 0 && (
                  <div className="border border-border px-4 py-3 rounded-lg">
                    <div className="text-xs font-medium text-muted-foreground mb-2">
                      {t('shift.cupSizeSummary')}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      {sortCupSizeSummaries(preview.cupSizeSummary).map((cupSize) => (
                        <span key={cupSize.id || 'unknown'}>
                          {cupSize.name}: <span className="font-medium">{cupSize.quantity}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Shifts List */}
              <div>
                <div className="space-y-3 pb-4">
                  {shifts.map((shift, shiftIdx) => {
                    const isExpanded = expandedShifts.has(shift.id);
                    const shiftOrders = shift.orders || [];
                    const shiftNonVoided = shiftOrders.filter(o => o.status !== 'voided');
                    const shiftTotal = shiftNonVoided.reduce((sum, o) => sum + (o.total_amount || o.total || 0), 0);
                    const shiftOrderCount = shiftOrders.length;
                    const staffName = shift.staff?.name || t('common.unknown');

                    // Pagination for this shift
                    const currentPage = getShiftPage(shift.id);
                    const totalPages = Math.ceil(shiftOrders.length / ORDERS_PER_PAGE);
                    const paginatedOrders = shiftOrders.slice(
                      (currentPage - 1) * ORDERS_PER_PAGE,
                      currentPage * ORDERS_PER_PAGE
                    );

                    return (
                      <Collapsible
                        key={shift.id}
                        open={isExpanded}
                        onOpenChange={() => toggleShiftExpand(shift.id)}
                      >
                        <CollapsibleTrigger asChild>
                          <button className="w-full flex flex-wrap items-center justify-between gap-2 p-4 bg-card border border-border rounded-lg hover:bg-muted/50 transition-colors text-left">
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="text-sm font-medium text-muted-foreground">
                                {t('shift.dayClose.shiftNum').replace('{{num}}', String(shiftIdx + 1))}
                              </span>
                              <span className="font-medium">{staffName}</span>
                              <span className="text-sm text-muted-foreground">
                                ({shiftOrderCount} {t('admin.orderHistory.orders')})
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{formatPrice(shiftTotal)}</span>
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-muted-foreground" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-muted-foreground" />
                              )}
                            </div>
                          </button>
                        </CollapsibleTrigger>

                        <CollapsibleContent>
                          <div className="mt-2 ml-4 space-y-2">
                            {paginatedOrders.length === 0 ? (
                              <div className="text-sm text-muted-foreground py-2">
                                {t('shift.closePreview.noOrders')}
                              </div>
                            ) : (
                              paginatedOrders.map((order, orderIdx) => {
                                const orderNum = (currentPage - 1) * ORDERS_PER_PAGE + orderIdx + 1;
                                const displayOrderNumber =
                                  typeof order.order_number === 'number' && order.order_number > 0
                                    ? order.order_number <= 999
                                      ? order.order_number.toString().padStart(3, '0')
                                      : order.order_number.toString()
                                    : String(orderNum);
                                const orderTotal = order.total_amount || order.total || 0;
                                const itemCount = order.total_items || order.items?.length || 0;
                                const isVoided = order.status === 'voided';

                                return (
                                  <div
                                    key={order.id}
                                    className={`flex flex-wrap items-center justify-between gap-2 p-2 bg-muted/30 rounded text-sm ${isVoided ? 'opacity-60' : ''}`}
                                  >
                                    <div className="flex flex-wrap items-center gap-3">
                                      <span className="text-muted-foreground">#{displayOrderNumber}</span>
                                      <span>{order.created_at ? formatTime(order.created_at) : '—'}</span>
                                      <span className="text-muted-foreground">
                                        {itemCount} {t('order.items')}
                                      </span>
                                      {isVoided && (
                                        <Badge className="bg-orange-500/20 text-orange-700 border-orange-500/30 text-xs">
                                          <Ban className="w-3 h-3 mr-1" />
                                          {t('admin.orderHistory.statusVoided')}
                                        </Badge>
                                      )}
                                    </div>
                                    <span className={`font-medium ${isVoided ? 'line-through text-muted-foreground' : ''}`}>
                                      {formatPrice(orderTotal)}
                                    </span>
                                  </div>
                                );
                              })
                            )}

                            {/* Pagination for shift orders */}
                            {totalPages > 1 && (
                              <div className="flex items-center justify-center gap-2 pt-2">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setShiftPage(shift.id, Math.max(1, currentPage - 1));
                                  }}
                                  disabled={currentPage === 1}
                                >
                                  {t('common.prev')}
                                </Button>
                                <span className="text-xs text-muted-foreground">
                                  {currentPage} / {totalPages}
                                </span>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setShiftPage(shift.id, Math.min(totalPages, currentPage + 1));
                                  }}
                                  disabled={currentPage === totalPages}
                                >
                                  {t('common.next')}
                                </Button>
                              </div>
                            )}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={closing}>
            {t('common.cancel')}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={closing || loading || !preview || shifts.length === 0 || businessDayAlreadyClosed}
            className="bg-warning text-warning-foreground hover:bg-warning/90"
          >
            {closing ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                {t('shift.dayClose.closing')}
              </>
            ) : (
              t('shift.dayClose.confirm')
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
