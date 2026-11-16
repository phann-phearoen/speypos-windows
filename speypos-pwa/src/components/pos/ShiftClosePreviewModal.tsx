import { useState, useEffect, useRef } from 'react';
import { Loader2, ChevronDown, ChevronUp, Clock, Package, HandCoins, Ban } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { orderApi, shiftApi } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { useCurrency } from '@/lib/currency';
import { useDateTime } from '@/lib/datetime';
import type { CupSizeSummary, Order, OrderItem } from '@/types/pos';
import { Badge } from '@/components/ui/badge';
import { sortCupSizeSummaries } from '@/lib/cupSizeSort';

interface ShiftClosePreviewModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  shiftId: string;
  staffName: string;
}

const ORDERS_PER_PAGE = 10;

export function ShiftClosePreviewModal({
  open,
  onClose,
  onConfirm,
  shiftId,
  staffName,
}: ShiftClosePreviewModalProps) {
  const { t } = useTranslation();
  const { format: formatPrice } = useCurrency();
  const { formatTime } = useDateTime();
  const [orders, setOrders] = useState<Order[]>([]);
  const [cupSizeSummary, setCupSizeSummary] = useState<CupSizeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [closing, setClosing] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());
  const orderListRef = useRef<HTMLDivElement>(null);

  // Fetch orders when modal opens
  useEffect(() => {
    if (open && shiftId) {
      loadOrders();
    }
  }, [open, shiftId]);

  const loadOrders = async () => {
    setLoading(true);
    const [ordersResult, reportResult] = await Promise.all([
      orderApi.getOrdersByShift(shiftId),
      shiftApi.getSalesReport(shiftId),
    ]);
    if (!ordersResult.error && ordersResult.data) {
      // Sort by created_at descending (newest first)
      const sorted = [...ordersResult.data].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
      setOrders(sorted);
    } else {
      setOrders([]);
    }
    setCupSizeSummary(reportResult.data?.cupSizeSummary || []);
    setLoading(false);
    setCurrentPage(1);
    setExpandedOrders(new Set());
  };

  const handleConfirm = async () => {
    setClosing(true);
    try {
      await onConfirm();
    } finally {
      setClosing(false);
    }
  };

  const toggleOrderExpand = (orderId: string) => {
    setExpandedOrders((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) {
        next.delete(orderId);
      } else {
        next.add(orderId);
      }
      return next;
    });
  };

  const changePage = (page: number) => {
    setCurrentPage(page);
    if (orderListRef.current) {
      orderListRef.current.scrollTop = 0;
    }
  };

  // Calculate summary stats - exclude voided orders from revenue
  const nonVoidedOrders = orders.filter((o) => o.status !== 'voided');
  const totalOrders = orders.length;
  const totalItems = nonVoidedOrders.reduce((sum, o) => sum + (o.total_items || o.items?.length || 0), 0);
  const totalRevenue = nonVoidedOrders.reduce((sum, o) => sum + (o.total_amount || o.total || 0), 0);

  // Pagination
  const totalPages = Math.ceil(orders.length / ORDERS_PER_PAGE);
  const paginatedOrders = orders.slice(
    (currentPage - 1) * ORDERS_PER_PAGE,
    currentPage * ORDERS_PER_PAGE
  );

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-6xl min-h-[90dvh] max-h-[90dvh] flex flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{t('shift.closePreview.title')}</DialogTitle>
        </DialogHeader>

        <div className="min-h-0 flex-1 flex flex-col">
          {/* Staff info */}
          <div className="shrink-0 text-sm text-muted-foreground mb-3">
            {t('shift.closePreview.staff')}: <span className="font-medium text-foreground">{staffName}</span>
          </div>

          {loading ? (
            <div className="flex-1 flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              <span className="ml-2 text-muted-foreground">{t('shift.closePreview.loading')}</span>
            </div>
          ) : orders.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-12 text-muted-foreground">
              {t('shift.closePreview.noOrders')}
            </div>
          ) : (
            <>
              {/* Summary Stats */}
              <div className={`shrink-0 grid gap-4 mb-4 ${cupSizeSummary.length > 0 ? 'md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : ''}`}>
                <div className="bg-muted/50 rounded-lg p-4 grid grid-cols-2 sm:grid-cols-3 gap-4 break-words">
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

                {cupSizeSummary.length > 0 && (
                  <div className="border border-border px-4 py-3 rounded-lg">
                    <div className="text-xs font-medium text-muted-foreground mb-2">
                      {t('shift.cupSizeSummary')}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      {sortCupSizeSummaries(cupSizeSummary).map((cupSize) => (
                        <span key={cupSize.id || 'unknown'}>
                          {cupSize.name}: <span className="font-medium">{cupSize.quantity}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Order List */}
              <div
                ref={orderListRef}
                role="region"
                aria-label={t('admin.orderHistory.orders')}
                tabIndex={0}
                className="min-h-0 flex-1 overflow-y-auto pr-2"
              >
                <div className="space-y-2 pb-4">
                  {paginatedOrders.map((order, idx) => {
                    const orderNum = (currentPage - 1) * ORDERS_PER_PAGE + idx + 1;
                    const displayOrderNumber =
                      typeof order.order_number === 'number' && order.order_number > 0
                        ? order.order_number <= 999
                          ? order.order_number.toString().padStart(3, '0')
                          : order.order_number.toString()
                        : String(orderNum);
                    const isExpanded = expandedOrders.has(order.id || '');
                    const orderTotal = order.total_amount || order.total || 0;
                    const itemCount = order.total_items || order.items?.length || 0;

                    return (
                      <div
                        key={order.id}
                        className={`border border-border rounded-lg overflow-hidden ${
                          order.status === 'voided' ? 'opacity-60' : ''
                        }`}
                      >
                        <button
                          onClick={() => order.id && toggleOrderExpand(order.id)}
                          className="w-full flex flex-wrap items-center justify-between gap-2 p-3 hover:bg-muted/50 transition-colors text-left"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="text-sm font-medium text-muted-foreground">
                              #{displayOrderNumber}
                            </span>
                            <span className="text-sm">
                              {order.created_at ? formatTime(order.created_at) : '—'}
                            </span>
                            <span className="text-sm text-muted-foreground">
                              {itemCount} {t('order.items')}
                            </span>
                            {order.status === 'voided' && (
                              <Badge className="bg-orange-500/20 text-orange-700 border-orange-500/30 text-xs">
                                <Ban className="w-3 h-3 mr-1" />
                                {t('admin.orderHistory.statusVoided')}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`font-medium ${order.status === 'voided' ? 'line-through text-muted-foreground' : ''}`}>
                              {formatPrice(orderTotal)}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4 text-muted-foreground" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-muted-foreground" />
                            )}
                          </div>
                        </button>

                        {isExpanded && order.items && (
                          <div className="border-t border-border bg-muted/30 p-3 space-y-2">
                            {order.items.map((item: OrderItem) => (
                              <div key={item.id} className="flex justify-between gap-3 text-sm">
                                <div className="min-w-0 break-words">
                                  <span>{item.quantity}× {item.menu_item_name}</span>
                                  {item.customizations?.length > 0 && (
                                    <div className="text-xs text-muted-foreground ml-4">
                                      {item.customizations.map((c) => c.name).join(', ')}
                                    </div>
                                  )}
                                </div>
                                <span className="shrink-0 text-muted-foreground">
                                  {formatPrice(item.unit_price)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="shrink-0 flex items-center justify-center gap-2 pt-3 border-t border-border">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => changePage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                  >
                    {t('common.prev')}
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    {currentPage} / {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => changePage(Math.min(totalPages, currentPage + 1))}
                    disabled={currentPage === totalPages}
                  >
                    {t('common.next')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={closing}>
            {t('common.cancel')}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={closing || loading}
            className="bg-warning text-warning-foreground hover:bg-warning/90"
          >
            {closing ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                {t('shift.closePreview.closing')}
              </>
            ) : (
              t('shift.closePreview.confirm')
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
