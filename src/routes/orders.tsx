import { Title } from "@solidjs/meta";
import { A, createAsync, useSearchParams } from "@solidjs/router";
import { ArrowRight, Package } from "lucide-solid";
import { For, Show, Suspense, createMemo, createSignal } from "solid-js";
import { useApp, useI18n } from "~/components/AppContext";
import { DepartmentBadge, RequestStatusBadge } from "~/components/Badges";
import { KanbanBoard, ViewModeToggle } from "~/components/KanbanBoard";
import {
  KanbanTransitionModal,
  type KanbanBoardItem,
  type KanbanTransitionTarget
} from "~/components/KanbanTransitionModal";
import { SearchInputBar } from "~/components/SearchInputBar";
import { filterBudgetItemsByQuery } from "~/lib/budget-analytics";
import { formatDate, formatEur } from "~/lib/format";
import { ORDERS_KANBAN_COLUMNS } from "~/lib/kanban";
import { queryBudgetSnapshot } from "~/server/rpc";

export default function OrdersPage() {
  const app = useApp();
  const { locale, t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = createSignal("");
  const [purchaseFilter, setPurchaseFilter] = createSignal<"all" | "approved_to_buy" | "order">("all");
  const [transitionTarget, setTransitionTarget] = createSignal<KanbanTransitionTarget | null>(null);

  const viewMode = (): "list" | "kanban" =>
    searchParams.view === "kanban" ? "kanban" : "list";
  const setViewMode = (mode: "list" | "kanban") =>
    setSearchParams({ view: mode === "kanban" ? "kanban" : undefined }, { replace: true });

  const snapshot = createAsync(async () => {
    const sid = app.selectedSeasonId();
    if (!sid) return null;
    return queryBudgetSnapshot({ seasonId: sid, periodUnit: "month" });
  });

  const activeSnapshot = () => snapshot.latest ?? snapshot();

  const filteredOrders = createMemo(() => {
    const data = activeSnapshot();
    if (!data) return [];
    const base =
      purchaseFilter() === "all"
        ? data.provisionalSpendings
        : data.provisionalSpendings.filter(o => o.status === purchaseFilter());
    return filterBudgetItemsByQuery(base, search());
  });

  const filteredTotalCents = createMemo(() =>
    filteredOrders().reduce((sum, ord) => sum + ord.provisionalTotalCents, 0)
  );

  const kanbanOrders = createMemo<KanbanBoardItem[]>(() => {
    const data = activeSnapshot();
    if (!data) return [];
    return filterBudgetItemsByQuery(data.provisionalSpendings, search()).map(ord => ({
      id: ord.id,
      requestCode: ord.requestCode,
      title: ord.title,
      department: ord.department,
      carSystem: ord.carSystem,
      quantity: 1,
      status: ord.status,
      creatorId: null,
      creatorName: ord.creatorName,
      creatorTitle: "",
      creatorAvatarId: null,
      hasApproverResponse: true,
      optionCount: 1,
      minPriceCents: ord.basePriceCents,
      maxPriceCents: ord.basePriceCents,
      selectedOptionId: null,
      selectedOptionLabel: ord.chosenOptionLabel,
      selectedOptionPriceCents: ord.basePriceCents,
      shippingCents: ord.shippingCents,
      importFeeCents: ord.importFeeCents,
      effectiveTotalCents: ord.provisionalTotalCents,
      photoCount: 0,
      docCount: ord.attachments.length,
      firstPhotoId: null,
      dateIso: ord.actualOrderedAt ?? ord.orderedAt,
      actualOrderedAt: ord.actualOrderedAt,
      options: []
    }));
  });

  return (
    <div class="space-y-5">
      <Title>{t().orders.pageTitle} — {t().appName}</Title>

      <div class="space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 class="text-2xl font-bold text-slate-900 dark:text-slate-100">{t().orders.heading}</h1>
            <p class="text-sm text-slate-500 dark:text-slate-400">
              {t().orders.subtitle}
            </p>
          </div>
          <ViewModeToggle mode={viewMode()} onChange={setViewMode} />
        </div>

        <Suspense>
          <Show when={activeSnapshot()}>
            {data => (
              <div class="grid gap-3 sm:grid-cols-3">
                <div class="rounded-xl border border-violet-200 dark:border-violet-900/70 bg-violet-50 dark:bg-violet-950/50 px-4 py-3">
                  <div class="text-[11px] font-semibold uppercase text-violet-700 dark:text-violet-400">
                    {t().orders.toBuyBanner(data().analytics.counts.approvedToBuy)}
                  </div>
                  <div class="mt-0.5 text-xl font-extrabold tabular-nums text-violet-900 dark:text-violet-200">
                    {formatEur(data().analytics.provisionalToBuyCents, locale())}
                  </div>
                </div>
                <div class="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/50 px-4 py-3">
                  <div class="text-[11px] font-semibold uppercase text-amber-700 dark:text-amber-400">
                    {t().orders.boughtBanner(data().analytics.counts.boughtOrders)}
                  </div>
                  <div class="mt-0.5 text-xl font-extrabold tabular-nums text-amber-900 dark:text-amber-200">
                    {formatEur(data().analytics.provisionalOrderedCents, locale())}
                  </div>
                </div>
                <div class="rounded-xl border border-orange-200 dark:border-orange-900/70 bg-orange-50 dark:bg-orange-950/50 px-4 py-3">
                  <div class="text-[11px] font-semibold uppercase text-orange-700 dark:text-orange-400">
                    {t().orders.totalBanner}
                  </div>
                  <div class="mt-0.5 text-xl font-extrabold tabular-nums text-orange-900 dark:text-orange-200">
                    {formatEur(data().analytics.provisionalSpendingsCents, locale())}
                  </div>
                </div>
              </div>
            )}
          </Show>
        </Suspense>
      </div>

      <Suspense
        fallback={
          <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-400 dark:text-slate-500">
            {t().orders.loading}
          </div>
        }
      >
        <Show
          when={activeSnapshot()}
          fallback={
            <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-400 dark:text-slate-500">
              {t().orders.loading}
            </div>
          }
        >
        {data => (
          <Show
            when={viewMode() === "list"}
            fallback={
              <div class="space-y-4">
                <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <SearchInputBar
                    value={search()}
                    onInput={setSearch}
                    placeholder={t().orders.searchPlaceholder}
                    class="w-full sm:max-w-md"
                  />
                  <span class="text-xs text-slate-500 dark:text-slate-400">
                    {t().kanban.ordersBoardHint}
                  </span>
                </div>
                <KanbanBoard
                  columns={ORDERS_KANBAN_COLUMNS}
                  items={kanbanOrders()}
                  seasonActive={!app.isViewingArchived()}
                  onSelectTransition={setTransitionTarget}
                  columnLabel={col => t().kanban.columns[col]}
                  ordersMode
                />
              </div>
            }
          >
          <Show
            when={data().provisionalSpendings.length > 0}
            fallback={
              <div class="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center space-y-2">
                <Package class="h-8 w-8 text-slate-300 dark:text-slate-600 mx-auto" />
                <p class="text-sm font-medium text-slate-600 dark:text-slate-400">
                  {t().orders.empty}
                </p>
              </div>
            }
          >
            <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
              <div class="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
                <div class="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPurchaseFilter("all")}
                    class={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      purchaseFilter() === "all"
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    }`}
                  >
                    {t().orders.filterAll(data().provisionalSpendings.length)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPurchaseFilter("approved_to_buy")}
                    class={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      purchaseFilter() === "approved_to_buy"
                        ? "bg-violet-700 text-white dark:bg-violet-600"
                        : "bg-violet-50 text-violet-800 hover:bg-violet-100 dark:bg-violet-950/60 dark:text-violet-300 dark:hover:bg-violet-900/60"
                    }`}
                  >
                    {t().orders.filterToBuy(data().analytics.counts.approvedToBuy)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPurchaseFilter("order")}
                    class={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      purchaseFilter() === "order"
                        ? "bg-orange-600 text-white dark:bg-orange-500"
                        : "bg-orange-50 text-orange-800 hover:bg-orange-100 dark:bg-orange-950/60 dark:text-orange-300 dark:hover:bg-orange-900/60"
                    }`}
                  >
                    {t().orders.filterBought(data().analytics.counts.boughtOrders)}
                  </button>
                </div>

                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <SearchInputBar
                    value={search()}
                    onInput={setSearch}
                    placeholder={t().orders.searchPlaceholder}
                    class="w-full sm:max-w-md"
                  />
                  <div class="text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-400 tabular-nums shrink-0">
                    <Show
                      when={search().trim().length > 0 || purchaseFilter() !== "all"}
                      fallback={<span>{t().orders.activeCount(data().provisionalSpendings.length)}</span>}
                    >
                      <span>
                        {t().orders.showingCount(filteredOrders().length, data().provisionalSpendings.length)} ·{" "}
                        <strong class="text-orange-700 dark:text-orange-400">{formatEur(filteredTotalCents(), locale())}</strong>
                      </span>
                    </Show>
                  </div>
                </div>
              </div>
              <div class="overflow-x-auto">
                <table class="w-full text-left text-sm">
                  <thead class="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <tr>
                      <th class="px-4 py-3">{t().common.idLabel}</th>
                      <th class="px-4 py-3">{t().orders.colOrderOption}</th>
                      <th class="px-4 py-3">{t().common.department}</th>
                      <th class="px-4 py-3 text-right">{t().orders.colBase}</th>
                      <th class="px-4 py-3 text-right">{t().orders.colShipping}</th>
                      <th class="px-4 py-3 text-right">{t().orders.colImport}</th>
                      <th class="px-4 py-3 text-right">{t().orders.colProvTotal}</th>
                      <th class="px-4 py-3">{t().orders.colOrdered}</th>
                      <th class="px-4 py-3"></th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                    <Show
                      when={filteredOrders().length > 0}
                      fallback={
                        <tr>
                          <td colSpan={9} class="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                            {t().orders.emptyFiltered}{" "}
                            <button
                              type="button"
                              onClick={() => {
                                setSearch("");
                                setPurchaseFilter("all");
                              }}
                              class="text-red-600 dark:text-red-400 font-semibold hover:underline cursor-pointer"
                            >
                              {t().common.clearFilters}
                            </button>
                          </td>
                        </tr>
                      }
                    >
                      <For each={filteredOrders()}>
                        {ord => (
                          <tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                            <td class="px-4 py-3 font-mono text-xs font-bold whitespace-nowrap">
                              <A
                                href={`/requests/${ord.requestCode}`}
                                class="text-red-600 dark:text-red-400 hover:underline"
                              >
                                {ord.requestCode}
                              </A>
                            </td>
                            <td class="px-4 py-3">
                              <div class="flex flex-wrap items-center gap-2">
                                <A
                                  href={`/requests/${ord.requestCode}`}
                                  class="font-semibold text-slate-900 dark:text-slate-100 hover:text-red-600 dark:hover:text-red-400"
                                >
                                  {ord.title}
                                </A>
                                <RequestStatusBadge status={ord.status} />
                              </div>
                              <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{ord.chosenOptionLabel}</div>
                              <Show when={ord.carSystem}>
                                <div class="mt-1 inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                  {ord.carSystem}
                                </div>
                              </Show>
                            </td>
                            <td class="px-4 py-3">
                              <DepartmentBadge department={ord.department} />
                            </td>
                            <td class="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                              {formatEur(ord.basePriceCents, locale())}
                            </td>
                            <td class="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                              {formatEur(ord.shippingCents, locale())}
                            </td>
                            <td class="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                              {formatEur(ord.importFeeCents, locale())}
                            </td>
                            <td
                              class={`px-4 py-3 text-right tabular-nums font-bold ${
                                ord.status === "approved_to_buy"
                                  ? "text-violet-700 dark:text-violet-400"
                                  : "text-orange-700 dark:text-orange-400"
                              }`}
                            >
                              {formatEur(ord.provisionalTotalCents, locale())}
                            </td>
                            <td class="px-4 py-3 text-xs whitespace-nowrap">
                              <Show
                                when={ord.status === "order"}
                                fallback={
                                  <span class="font-medium text-violet-700 dark:text-violet-300">
                                    {t().orders.notBoughtYet}
                                  </span>
                                }
                              >
                                <span class="text-slate-500 dark:text-slate-400">
                                  {formatDate(ord.actualOrderedAt ?? ord.orderedAt, locale())}
                                </span>
                              </Show>
                            </td>
                            <td class="px-4 py-3 text-right whitespace-nowrap">
                              <A
                                href={`/requests/${ord.requestCode}`}
                                class="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white"
                              >
                                {ord.status === "approved_to_buy"
                                  ? t().orders.markBoughtOrInvoiceBtn
                                  : t().orders.manageInvoiceBtn}
                                <ArrowRight class="h-3 w-3" />
                              </A>
                            </td>
                          </tr>
                        )}
                      </For>
                    </Show>
                  </tbody>
                </table>
              </div>
            </div>
          </Show>
          </Show>
          )}
        </Show>
      </Suspense>

      <KanbanTransitionModal
        target={transitionTarget()}
        onClose={() => setTransitionTarget(null)}
        onCompleted={() => {}}
        columnLabel={col => t().kanban.columns[col]}
      />
    </div>
  );
}
