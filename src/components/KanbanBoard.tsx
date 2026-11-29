import { A } from "@solidjs/router";
import {
  FileText,
  GripVertical,
  Image as ImageIcon,
  Kanban as KanbanIcon,
  LayoutList,
  MoveRight
} from "lucide-solid";
import { For, Show, createMemo, createSignal } from "solid-js";
import { formatDate, formatEur } from "~/lib/format";
import {
  getAvailableKanbanMoves,
  getRequestKanbanColumn,
  resolveKanbanDrop,
  summarizeKanbanColumnMoney,
  type KanbanColumnId
} from "~/lib/kanban";
import { useApp, useI18n } from "./AppContext";
import { DepartmentBadge, RequestStatusBadge, UserAvatar } from "./Badges";
import type { KanbanBoardItem, KanbanTransitionTarget } from "./KanbanTransitionModal";

export function ViewModeToggle(props: {
  mode: "list" | "kanban";
  onChange: (mode: "list" | "kanban") => void;
}) {
  const { t } = useI18n();
  return (
    <div
      role="group"
      aria-label={t().kanban.viewToggleAria}
      class="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shadow-2xs"
    >
      <button
        type="button"
        data-testid="view-mode-list"
        aria-pressed={props.mode === "list"}
        onClick={() => props.onChange("list")}
        class={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
          props.mode === "list"
            ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
            : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        }`}
      >
        <LayoutList class="h-3.5 w-3.5" />
        <span>{t().kanban.listViewBtn}</span>
      </button>
      <button
        type="button"
        data-testid="view-mode-kanban"
        aria-pressed={props.mode === "kanban"}
        onClick={() => props.onChange("kanban")}
        class={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
          props.mode === "kanban"
            ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
            : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        }`}
      >
        <KanbanIcon class="h-3.5 w-3.5" />
        <span>{t().kanban.kanbanViewBtn}</span>
      </button>
    </div>
  );
}

const COLUMN_THEME: Record<
  KanbanColumnId,
  { borderTop: string; headerBg: string; dot: string; countPill: string }
> = {
  pending_review: {
    borderTop: "border-t-4 border-t-amber-500",
    headerBg: "bg-amber-50/70 dark:bg-amber-950/30",
    dot: "bg-amber-500",
    countPill: "bg-amber-100 text-amber-800 dark:bg-amber-900/70 dark:text-amber-200"
  },
  counter_proposed: {
    borderTop: "border-t-4 border-t-indigo-500",
    headerBg: "bg-indigo-50/70 dark:bg-indigo-950/30",
    dot: "bg-indigo-500",
    countPill: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/70 dark:text-indigo-200"
  },
  option_selection: {
    borderTop: "border-t-4 border-t-sky-500",
    headerBg: "bg-sky-50/70 dark:bg-sky-950/30",
    dot: "bg-sky-500",
    countPill: "bg-sky-100 text-sky-800 dark:bg-sky-900/70 dark:text-sky-200"
  },
  approved_to_buy: {
    borderTop: "border-t-4 border-t-violet-500",
    headerBg: "bg-violet-50/70 dark:bg-violet-950/30",
    dot: "bg-violet-500",
    countPill: "bg-violet-100 text-violet-800 dark:bg-violet-900/70 dark:text-violet-200"
  },
  order: {
    borderTop: "border-t-4 border-t-orange-500",
    headerBg: "bg-orange-50/70 dark:bg-orange-950/30",
    dot: "bg-orange-500",
    countPill: "bg-orange-100 text-orange-800 dark:bg-orange-900/70 dark:text-orange-200"
  },
  spending: {
    borderTop: "border-t-4 border-t-emerald-500",
    headerBg: "bg-emerald-50/70 dark:bg-emerald-950/30",
    dot: "bg-emerald-500",
    countPill: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/70 dark:text-emerald-200"
  },
  archived: {
    borderTop: "border-t-4 border-t-slate-400",
    headerBg: "bg-slate-100/80 dark:bg-slate-800/70",
    dot: "bg-slate-400",
    countPill: "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
  }
};

export function KanbanBoard(props: {
  columns: readonly KanbanColumnId[];
  items: readonly KanbanBoardItem[];
  seasonActive: boolean;
  onSelectTransition: (target: KanbanTransitionTarget) => void;
  columnLabel: (col: KanbanColumnId) => string;
  ordersMode?: boolean;
}) {
  const app = useApp();
  const { locale, t } = useI18n();

  const [draggingId, setDraggingId] = createSignal<string | null>(null);
  const [hoverCol, setHoverCol] = createSignal<KanbanColumnId | null>(null);
  const [openMoveCardId, setOpenMoveCardId] = createSignal<string | null>(null);

  const draggingItem = createMemo(() => {
    const id = draggingId();
    return id ? (props.items.find(i => i.id === id) ?? null) : null;
  });

  const grouped = createMemo(() => {
    const map = new Map<KanbanColumnId, KanbanBoardItem[]>();
    for (const col of props.columns) {
      map.set(col, []);
    }
    for (const item of props.items) {
      const col = getRequestKanbanColumn(item.status);
      const bucket = map.get(col);
      if (bucket) bucket.push(item);
    }
    return map;
  });

  const containerClass = () =>
    props.columns.length <= 2
      ? "grid gap-4 md:grid-cols-2 items-start"
      : "flex gap-3.5 overflow-x-auto pb-3 items-start";

  const columnWidthClass = () =>
    props.columns.length <= 2 ? "w-full" : "w-[285px] sm:w-[300px] shrink-0";

  return (
    <div class={containerClass()} data-testid="kanban-board">
      <For each={props.columns}>
        {colId => {
          const theme = COLUMN_THEME[colId];
          const colItems = () => grouped().get(colId) ?? [];
          const money = () => summarizeKanbanColumnMoney(colId, colItems());

          const validDrop = () => {
            const d = draggingItem();
            if (!d) return null;
            return resolveKanbanDrop({
              userId: app.user()?.id ?? "",
              role: app.user()?.role,
              seasonActive: props.seasonActive,
              status: d.status,
              creatorId: d.creatorId ?? "",
              hasApproverResponse: d.hasApproverResponse,
              targetColumn: colId
            });
          };

          const isSameColDragging = () => {
            const d = draggingItem();
            return d ? getRequestKanbanColumn(d.status) === colId : false;
          };

          const isMutedForDrag = () =>
            Boolean(draggingItem()) && !validDrop() && !isSameColDragging();

          return (
            <section
              data-testid={`kanban-col-${colId}`}
              onDragOver={e => {
                if (validDrop()) {
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                  setHoverCol(colId);
                }
              }}
              onDragLeave={() => {
                if (hoverCol() === colId) setHoverCol(null);
              }}
              onDrop={e => {
                e.preventDefault();
                const res = validDrop();
                const item = draggingItem();
                setDraggingId(null);
                setHoverCol(null);
                if (res && item) {
                  props.onSelectTransition({ item, move: res });
                }
              }}
              class={`${columnWidthClass()} rounded-2xl border bg-slate-100/70 dark:bg-slate-900/75 shadow-xs overflow-hidden transition-all ${theme.borderTop} ${
                hoverCol() === colId && validDrop()
                  ? "border-sky-500 ring-2 ring-sky-400/70 bg-sky-50/40 dark:bg-sky-950/30"
                  : validDrop()
                    ? "border-dashed border-sky-400 dark:border-sky-600"
                    : "border-slate-200 dark:border-slate-800"
              } ${isMutedForDrag() ? "opacity-55" : ""}`}
            >
              {/* Column Header */}
              <div class={`px-3.5 py-3 border-b border-slate-200 dark:border-slate-800 ${theme.headerBg}`}>
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class={`h-2.5 w-2.5 rounded-full shrink-0 ${theme.dot}`} />
                    <h3 class="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-100 truncate">
                      {props.columnLabel(colId)}
                    </h3>
                  </div>
                  <span
                    class={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums shrink-0 ${theme.countPill}`}
                  >
                    {colItems().length}
                  </span>
                </div>
                <div class="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>
                    {money().isCommitted
                      ? t().kanban.columnCommittedPrefix
                      : t().kanban.columnEstimatePrefix}
                  </span>
                  <span class="font-semibold text-slate-700 dark:text-slate-200">
                    {formatEur(money().totalCents, locale())}
                  </span>
                </div>
              </div>

              {/* Drop indicator banner when dragging over valid target */}
              <Show when={validDrop()}>
                <div
                  class={`mx-2.5 mt-2.5 rounded-lg border border-dashed px-2.5 py-1.5 text-center text-[11px] font-semibold ${
                    hoverCol() === colId
                      ? "border-sky-500 bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100"
                      : "border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-300 bg-white/70 dark:bg-slate-950/50"
                  }`}
                >
                  {t().kanban.dropHerePrompt}
                </div>
              </Show>

              {/* Cards Stack */}
              <div class="p-2.5 space-y-2.5 max-h-[calc(100vh-19rem)] min-h-[180px] overflow-y-auto">
                <Show
                  when={colItems().length > 0}
                  fallback={
                    <div class="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-950/30 py-8 px-3 text-center text-xs text-slate-400 dark:text-slate-500">
                      {t().kanban.emptyColumn}
                    </div>
                  }
                >
                  <For each={colItems()}>
                    {item => {
                      const availableMoves = () =>
                        getAvailableKanbanMoves({
                          userId: app.user()?.id ?? "",
                          role: app.user()?.role,
                          seasonActive: props.seasonActive,
                          status: item.status,
                          creatorId: item.creatorId ?? "",
                          hasApproverResponse: item.hasApproverResponse
                        });
                      const isDraggable = () => availableMoves().length > 0;
                      const isMoveMenuOpen = () => openMoveCardId() === item.id;

                      return (
                        <article
                          data-testid={`kanban-card-${item.requestCode}`}
                          draggable={isDraggable()}
                          onDragStart={e => {
                            if (!isDraggable()) {
                              e.preventDefault();
                              return;
                            }
                            setDraggingId(item.id);
                            setOpenMoveCardId(null);
                            if (e.dataTransfer) {
                              e.dataTransfer.effectAllowed = "move";
                              e.dataTransfer.setData("text/plain", item.id);
                            }
                          }}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setHoverCol(null);
                          }}
                          class={`rounded-xl border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-slate-950 p-3 shadow-xs transition-all space-y-2 ${
                            draggingId() === item.id
                              ? "opacity-45 ring-2 ring-sky-400 scale-[0.98]"
                              : "hover:border-slate-300 dark:hover:border-slate-600 hover:shadow-sm"
                          } ${isDraggable() ? "cursor-grab active:cursor-grabbing" : ""}`}
                        >
                          {/* Top metadata row */}
                          <div class="flex items-start justify-between gap-1.5">
                            <div class="flex flex-wrap items-center gap-1 min-w-0">
                              <span class="rounded bg-slate-900 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                                {item.requestCode}
                              </span>
                              <DepartmentBadge department={item.department} />
                              <Show when={item.quantity > 1}>
                                <span class="rounded bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                                  {t().requests.quantityBadge(item.quantity)}
                                </span>
                              </Show>
                            </div>
                            <Show when={isDraggable()}>
                              <GripVertical
                                class="h-4 w-4 text-slate-300 dark:text-slate-600 shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                            </Show>
                          </div>

                          <Show when={colId === "archived"}>
                            <div>
                              <RequestStatusBadge status={item.status} />
                            </div>
                          </Show>

                          {/* Title link */}
                          <div>
                            <A
                              href={`/requests/${item.requestCode}`}
                              class="text-sm font-bold text-slate-900 dark:text-slate-100 hover:text-red-600 dark:hover:text-red-400 line-clamp-2 leading-snug"
                            >
                              {item.title}
                            </A>
                            <Show when={item.selectedOptionLabel}>
                              <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {item.selectedOptionLabel}
                              </div>
                            </Show>
                          </div>

                          {/* Car System & Media pills */}
                          <Show when={item.carSystem}>
                            <div class="inline-flex max-w-full items-center rounded bg-slate-100 dark:bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300 truncate">
                              {item.carSystem}
                            </div>
                          </Show>

                          {/* Cost & Avatar footer */}
                          <div class="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/80">
                            <div class="flex items-center gap-1.5 min-w-0">
                              <UserAvatar
                                name={item.creatorName}
                                avatarId={item.creatorAvatarId}
                                size="sm"
                              />
                              <div class="min-w-0">
                                <div class="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                                  {item.creatorName}
                                </div>
                                <div class="text-[10px] text-slate-400 dark:text-slate-500">
                                  {props.ordersMode && item.status === "approved_to_buy"
                                    ? t().orders.notBoughtYet
                                    : formatDate(item.dateIso, locale())}
                                </div>
                              </div>
                            </div>

                            <div class="text-right shrink-0">
                              <div class="text-xs font-extrabold tabular-nums text-slate-900 dark:text-slate-100">
                                <Show
                                  when={item.effectiveTotalCents !== null}
                                  fallback={
                                    <>
                                      {formatEur(item.minPriceCents, locale())}
                                      <Show when={item.maxPriceCents > item.minPriceCents}>
                                        {" – "}
                                        {formatEur(item.maxPriceCents, locale())}
                                      </Show>
                                    </>
                                  }
                                >
                                  {formatEur(item.effectiveTotalCents!, locale())}
                                </Show>
                              </div>
                              <div class="flex items-center justify-end gap-1.5 text-[10px] text-slate-400 dark:text-slate-500">
                                <Show when={item.optionCount > 0 && !item.selectedOptionLabel}>
                                  <span>{t().requests.optionCountLabel(item.optionCount)}</span>
                                </Show>
                                <Show when={item.photoCount > 0}>
                                  <span class="inline-flex items-center gap-0.5">
                                    <ImageIcon class="h-3 w-3" />
                                    {item.photoCount}
                                  </span>
                                </Show>
                                <Show when={item.docCount > 0}>
                                  <span class="inline-flex items-center gap-0.5">
                                    <FileText class="h-3 w-3" />
                                    {item.docCount}
                                  </span>
                                </Show>
                              </div>
                            </div>
                          </div>

                          {/* Accessible inline Quick-Move bar (for click/mobile/non-drag use) */}
                          <Show when={availableMoves().length > 0}>
                            <div class="pt-1 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5">
                              <div class="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  data-testid={`kanban-move-btn-${item.requestCode}`}
                                  onClick={() =>
                                    setOpenMoveCardId(prev => (prev === item.id ? null : item.id))
                                  }
                                  class="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <MoveRight class="h-3 w-3" />
                                  {t().kanban.moveCardBtn}
                                </button>
                                <A
                                  href={`/requests/${item.requestCode}`}
                                  class="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline"
                                >
                                  {t().kanban.openDetailLink}
                                </A>
                              </div>

                              <Show when={isMoveMenuOpen()}>
                                <div class="flex flex-wrap gap-1 pt-0.5">
                                  <For each={availableMoves()}>
                                    {mv => (
                                      <button
                                        type="button"
                                        data-testid={`kanban-action-${item.requestCode}-${mv.action}`}
                                        onClick={() => {
                                          setOpenMoveCardId(null);
                                          props.onSelectTransition({ item, move: mv });
                                        }}
                                        class="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500 cursor-pointer"
                                      >
                                        → {t().kanban.moveActionLabel(mv.action)}
                                      </button>
                                    )}
                                  </For>
                                </div>
                              </Show>
                            </div>
                          </Show>
                        </article>
                      );
                    }}
                  </For>
                </Show>
              </div>
            </section>
          );
        }}
      </For>
    </div>
  );
}
