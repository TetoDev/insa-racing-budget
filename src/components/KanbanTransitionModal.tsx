import { revalidate, useAction } from "@solidjs/router";
import {
  CheckCircle2,
  ExternalLink,
  Receipt,
  ShoppingCart,
  Upload,
  X
} from "lucide-solid";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { DepartmentId, RequestStatus } from "~/lib/constants";
import { formatCentsPlain, formatEur, parseEurToCents } from "~/lib/format";
import { getDepartmentLabel, getRequestStatusLabel } from "~/lib/i18n";
import type { KanbanColumnId, KanbanTransitionOption } from "~/lib/kanban";
import {
  cancelOrderAction,
  counterResponseAction,
  reviewRequestAction,
  stageTwoSelectionAction,
  withdrawRequestAction
} from "~/server/rpc";
import { useI18n } from "./AppContext";
import { DepartmentBadge, RequestStatusBadge } from "./Badges";

export interface KanbanOptionSummary {
  id: string;
  label: string;
  unitPriceCents: number;
  priceCents: number;
  drawbacks: string;
  notes: string | null;
  productUrl: string | null;
}

export interface KanbanBoardItem {
  id: string;
  requestCode: string;
  title: string;
  department: DepartmentId;
  carSystem: string;
  quantity: number;
  status: RequestStatus;
  creatorId: string | null;
  creatorName: string;
  creatorTitle: string;
  creatorAvatarId: string | null;
  hasApproverResponse: boolean;
  optionCount: number;
  minPriceCents: number;
  maxPriceCents: number;
  selectedOptionId: string | null;
  selectedOptionLabel: string | null;
  selectedOptionPriceCents: number | null;
  shippingCents: number;
  importFeeCents: number;
  effectiveTotalCents: number | null;
  photoCount: number;
  docCount: number;
  firstPhotoId: string | null;
  dateIso: string;
  actualOrderedAt: string | null;
  options: KanbanOptionSummary[];
}

export interface KanbanTransitionTarget {
  item: KanbanBoardItem;
  move: KanbanTransitionOption;
}

const TONE_BTN_CLASS: Record<KanbanTransitionOption["buttonTone"], string> = {
  sky: "bg-sky-600 hover:bg-sky-700 text-white",
  amber: "bg-amber-600 hover:bg-amber-700 text-white",
  emerald: "bg-emerald-600 hover:bg-emerald-700 text-white",
  violet: "bg-violet-600 hover:bg-violet-700 text-white",
  orange: "bg-orange-600 hover:bg-orange-700 text-white",
  rose: "bg-rose-600 hover:bg-rose-700 text-white",
  slate: "bg-slate-800 hover:bg-slate-900 dark:bg-slate-200 dark:text-slate-950 dark:hover:bg-white text-white"
};

export function KanbanTransitionModal(props: {
  target: KanbanTransitionTarget | null;
  onClose: () => void;
  onCompleted: () => Promise<void> | void;
  columnLabel: (col: KanbanColumnId) => string;
}) {
  const { locale, t } = useI18n();

  const runReview = useAction(reviewRequestAction);
  const runWithdraw = useAction(withdrawRequestAction);
  const runCounterResp = useAction(counterResponseAction);
  const runStage2 = useAction(stageTwoSelectionAction);
  const runCancelOrder = useAction(cancelOrderAction);

  const [comment, setComment] = createSignal("");
  const [selectedOptionId, setSelectedOptionId] = createSignal("");
  const [shippingEur, setShippingEur] = createSignal("0.00");
  const [importFeeEur, setImportFeeEur] = createSignal("0.00");
  const [proofFiles, setProofFiles] = createSignal<File[]>([]);
  const [invoiceFile, setInvoiceFile] = createSignal<File | null>(null);
  const [finalAmountEur, setFinalAmountEur] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  createEffect(() => {
    const tgt = props.target;
    if (!tgt) return;
    setComment("");
    setSelectedOptionId(tgt.item.options[0]?.id ?? "");
    setShippingEur(formatCentsPlain(tgt.item.shippingCents));
    setImportFeeEur(formatCentsPlain(tgt.item.importFeeCents));
    setProofFiles([]);
    setInvoiceFile(null);
    const provisionalCents =
      tgt.item.effectiveTotalCents ??
      tgt.item.selectedOptionPriceCents ??
      tgt.item.minPriceCents;
    setFinalAmountEur(formatCentsPlain(provisionalCents));
    setError("");
  });

  const liveBuyTotalCents = createMemo(() => {
    const tgt = props.target;
    if (!tgt) return 0;
    const base = tgt.item.selectedOptionPriceCents ?? 0;
    const ship = parseEurToCents(shippingEur() || "0", { allowZero: true }) ?? 0;
    const imp = parseEurToCents(importFeeEur() || "0", { allowZero: true }) ?? 0;
    return base + ship + imp;
  });

  const actionMeta = () => {
    const tgt = props.target;
    const tr = t().kanban;
    if (!tgt) return { title: "", subtitle: "", cta: "" };
    const a = tgt.move.action;
    switch (a) {
      case "approver_approve":
        return {
          title: tr.modal.approveTitle,
          subtitle: tr.modal.approveSubtitle,
          cta: t().requestDetail.approveStage2Btn
        };
      case "approver_counter_propose":
        return {
          title: tr.modal.counterTitle,
          subtitle: tr.modal.counterSubtitle,
          cta: t().requestDetail.counterProposeBtn
        };
      case "approver_deny":
        return {
          title: tr.modal.denyTitle,
          subtitle: tr.modal.denySubtitle,
          cta: t().requestDetail.denyArchiveBtn
        };
      case "requestor_withdraw":
        return {
          title: tr.modal.withdrawTitle,
          subtitle: tr.modal.withdrawSubtitle,
          cta: t().requestDetail.withdrawArchiveBtn
        };
      case "requestor_accept_counter":
        return {
          title: tr.modal.acceptCounterTitle,
          subtitle: tr.modal.acceptCounterSubtitle,
          cta: t().requestDetail.acceptCounterBtn
        };
      case "requestor_counter_argue":
        return {
          title: tr.modal.counterArgueTitle,
          subtitle: tr.modal.counterArgueSubtitle,
          cta: t().requestDetail.sendCounterArgBtn
        };
      case "requestor_deny_counter":
        return {
          title: tr.modal.denyCounterTitle,
          subtitle: tr.modal.denyCounterSubtitle,
          cta: t().requestDetail.denyArchiveBtn
        };
      case "approver_select_option":
        return {
          title: tr.modal.selectOptionTitle,
          subtitle: tr.modal.selectOptionSubtitle,
          cta: t().requestDetail.confirmOptionBtn
        };
      case "approver_deny_stage2":
        return {
          title: tr.modal.denyStage2Title,
          subtitle: tr.modal.denyStage2Subtitle,
          cta: t().requestDetail.denyArchiveBtn
        };
      case "approver_mark_bought":
        return {
          title: t().requestDetail.markBoughtHeading,
          subtitle: t().requestDetail.markBoughtSubtitle,
          cta: t().requestDetail.markBoughtBtn
        };
      case "approver_upload_invoice":
        return {
          title: t().requestDetail.invoiceHeading,
          subtitle: t().requestDetail.invoiceSubtitle,
          cta: t().requestDetail.uploadInvoiceBtn
        };
      case "approver_cancel_order":
        return {
          title: t().requestDetail.cancelOrderHeading,
          subtitle: tr.modal.cancelOrderSubtitle,
          cta: t().requestDetail.cancelOrderBtn
        };
      default:
        return {
          title: tr.modal.genericTitle,
          subtitle: "",
          cta: t().common.saveChanges
        };
    }
  };

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    const tgt = props.target;
    if (!tgt) return;

    setBusy(true);
    setError("");

    try {
      const { item, move } = tgt;

      if (move.action === "approver_mark_bought") {
        const fd = new FormData();
        fd.set("shippingEur", shippingEur());
        fd.set("importFeeEur", importFeeEur());
        fd.set("comment", comment());
        for (const f of proofFiles()) {
          fd.append("proofFiles", f);
        }
        const res = await fetch(`/api/requests/${item.id}/mark-bought`, {
          method: "POST",
          body: fd
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || t().requestDetail.failedMarkBoughtErr);
      } else if (move.action === "approver_upload_invoice") {
        const file = invoiceFile();
        if (!file) {
          throw new Error(t().requestDetail.selectInvoiceRequiredErr);
        }
        const fd = new FormData();
        fd.set("invoiceFile", file);
        fd.set("finalAmountEur", finalAmountEur());
        fd.set("comment", comment());
        const res = await fetch(`/api/requests/${item.id}/invoice`, {
          method: "POST",
          body: fd
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || t().requestDetail.failedInvoiceErr);
      } else if (
        move.action === "approver_approve" ||
        move.action === "approver_counter_propose" ||
        move.action === "approver_deny"
      ) {
        const decision =
          move.action === "approver_approve"
            ? "approve"
            : move.action === "approver_counter_propose"
              ? "counter_propose"
              : "deny";
        const fd = new FormData();
        fd.set("requestId", item.id);
        fd.set("decision", decision);
        fd.set("comment", comment());
        const res = await runReview(fd);
        if (res instanceof Error) throw res;
      } else if (move.action === "requestor_withdraw") {
        const fd = new FormData();
        fd.set("requestId", item.id);
        fd.set("reason", comment());
        const res = await runWithdraw(fd);
        if (res instanceof Error) throw res;
      } else if (
        move.action === "requestor_accept_counter" ||
        move.action === "requestor_counter_argue" ||
        move.action === "requestor_deny_counter"
      ) {
        const decision =
          move.action === "requestor_accept_counter"
            ? "accept"
            : move.action === "requestor_counter_argue"
              ? "counter_argue"
              : "deny";
        const fd = new FormData();
        fd.set("requestId", item.id);
        fd.set("decision", decision);
        fd.set("comment", comment());
        const res = await runCounterResp(fd);
        if (res instanceof Error) throw res;
      } else if (
        move.action === "approver_select_option" ||
        move.action === "approver_deny_stage2"
      ) {
        const decision = move.action === "approver_select_option" ? "confirm_option" : "deny";
        if (decision === "confirm_option" && !selectedOptionId()) {
          throw new Error(t().kanban.modal.optionRequiredErr);
        }
        const fd = new FormData();
        fd.set("requestId", item.id);
        fd.set("decision", decision);
        fd.set("optionId", selectedOptionId());
        fd.set("comment", comment());
        const res = await runStage2(fd);
        if (res instanceof Error) throw res;
      } else if (move.action === "approver_cancel_order") {
        const fd = new FormData();
        fd.set("requestId", item.id);
        fd.set("reason", comment());
        const res = await runCancelOrder(fd);
        if (res instanceof Error) throw res;
      }

      await revalidate(["requests-list", "request-detail", "budget-snapshot", "audit-logs"]);
      await props.onCompleted();
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t().kanban.modal.failedGenericErr);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Show when={props.target}>
      {tgt => (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 overflow-y-auto"
          onClick={() => !busy() && props.onClose()}
        >
          <div
            class="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden my-8"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div class="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4 bg-slate-50/70 dark:bg-slate-800/50">
              <div class="space-y-1 min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="rounded bg-slate-900 dark:bg-slate-800 px-2 py-0.5 font-mono text-xs font-bold text-white">
                    {tgt().item.requestCode}
                  </span>
                  <DepartmentBadge department={tgt().item.department} />
                  <RequestStatusBadge status={tgt().item.status} />
                  <span class="text-xs font-semibold text-slate-400">→</span>
                  <span class="rounded-full border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 px-2.5 py-0.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {props.columnLabel(tgt().move.targetColumn)}
                  </span>
                </div>
                <h2 class="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                  {actionMeta().title}
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  {tgt().item.title} · {getDepartmentLabel(locale(), tgt().item.department)}
                  <Show when={tgt().item.quantity > 1}>
                    {" "}
                    · {t().requests.quantityBadge(tgt().item.quantity)}
                  </Show>
                </p>
              </div>
              <button
                type="button"
                disabled={busy()}
                onClick={() => props.onClose()}
                class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label={t().common.close}
              >
                <X class="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} class="p-5 space-y-4">
              <Show when={actionMeta().subtitle}>
                <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {actionMeta().subtitle}
                </p>
              </Show>

              {/* Option selection picker (Stage 2 -> Approved To Buy) */}
              <Show when={tgt().move.inputMode === "option_select"}>
                <div class="space-y-2 max-h-64 overflow-y-auto pr-1">
                  <Show
                    when={tgt().item.options.length > 0}
                    fallback={
                      <p class="text-xs text-rose-600 dark:text-rose-400">
                        {t().kanban.modal.noOptionsAvailable}
                      </p>
                    }
                  >
                    <For each={tgt().item.options}>
                      {(opt, idx) => (
                        <label
                          class={`block rounded-xl border p-3 cursor-pointer transition-colors ${
                            selectedOptionId() === opt.id
                              ? "border-violet-500 bg-violet-50/70 dark:bg-violet-950/40"
                              : "border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40 hover:border-slate-300 dark:hover:border-slate-600"
                          }`}
                        >
                          <div class="flex items-start gap-2.5">
                            <input
                              type="radio"
                              name="kanbanOptionId"
                              value={opt.id}
                              checked={selectedOptionId() === opt.id}
                              onChange={() => setSelectedOptionId(opt.id)}
                              class="mt-1 h-4 w-4 accent-violet-600"
                            />
                            <div class="flex-1 min-w-0 space-y-1">
                              <div class="flex items-start justify-between gap-2">
                                <div class="text-xs font-bold text-slate-900 dark:text-slate-100">
                                  #{idx() + 1} · {opt.label}
                                </div>
                                <div class="text-right shrink-0">
                                  <div class="text-sm font-extrabold tabular-nums text-slate-900 dark:text-slate-100">
                                    {formatEur(opt.priceCents, locale())}
                                  </div>
                                  <Show when={tgt().item.quantity > 1}>
                                    <div class="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                      {t().requestDetail.unitPriceBreakdown(
                                        tgt().item.quantity,
                                        formatEur(opt.unitPriceCents, locale())
                                      )}
                                    </div>
                                  </Show>
                                </div>
                              </div>
                              <Show when={opt.drawbacks}>
                                <p class="text-[11px] text-rose-700 dark:text-rose-300">
                                  <span class="font-semibold">{t().requestDetail.drawbacksPrefix}</span>{" "}
                                  {opt.drawbacks}
                                </p>
                              </Show>
                              <Show when={opt.notes}>
                                <p class="text-[11px] text-slate-500 dark:text-slate-400">
                                  {opt.notes}
                                </p>
                              </Show>
                              <Show when={opt.productUrl}>
                                <a
                                  href={opt.productUrl!}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={e => e.stopPropagation()}
                                  class="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline"
                                >
                                  <ExternalLink class="h-3 w-3" />
                                  {t().requestDetail.openProductLink}
                                </a>
                              </Show>
                            </div>
                          </div>
                        </label>
                      )}
                    </For>
                  </Show>
                </div>
              </Show>

              {/* Mark as Bought fields (Approved To Buy -> Order) */}
              <Show when={tgt().move.inputMode === "mark_bought"}>
                <div class="rounded-xl border border-violet-200 dark:border-violet-800/70 bg-violet-50/50 dark:bg-violet-950/30 p-3 flex items-center justify-between text-xs">
                  <span class="text-slate-600 dark:text-slate-300">
                    {t().requestDetail.selectedOptionBase}:{" "}
                    <strong>{formatEur(tgt().item.selectedOptionPriceCents ?? 0, locale())}</strong>
                  </span>
                  <span class="font-extrabold tabular-nums text-orange-700 dark:text-orange-400">
                    {t().requestDetail.provisionalTotal}: {formatEur(liveBuyTotalCents(), locale())}
                  </span>
                </div>

                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      {t().requestDetail.shippingEurLabel}
                    </label>
                    <input
                      type="text"
                      value={shippingEur()}
                      onInput={e => setShippingEur(e.currentTarget.value)}
                      class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 tabular-nums focus:border-violet-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      {t().requestDetail.importEurLabel}
                    </label>
                    <input
                      type="text"
                      value={importFeeEur()}
                      onInput={e => setImportFeeEur(e.currentTarget.value)}
                      class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 tabular-nums focus:border-violet-500 focus:outline-none"
                    />
                  </div>
                </div>

                <label class="flex items-center gap-2 rounded-lg border border-dashed border-violet-300 dark:border-violet-800 bg-violet-50/60 dark:bg-violet-950/40 px-3 py-2 text-xs text-violet-900 dark:text-violet-200 cursor-pointer">
                  <Upload class="h-4 w-4 text-violet-600 dark:text-violet-400" />
                  <span>
                    {proofFiles().length > 0
                      ? t().requestDetail.markBoughtProofsSelected(proofFiles().length)
                      : t().requestDetail.attachOrderProof}
                  </span>
                  <input
                    type="file"
                    multiple
                    class="hidden"
                    onChange={e =>
                      setProofFiles(
                        e.currentTarget.files ? Array.from(e.currentTarget.files) : []
                      )
                    }
                  />
                </label>
              </Show>

              {/* Upload Invoice fields (-> Final Spending) */}
              <Show when={tgt().move.inputMode === "upload_invoice"}>
                <label class="flex items-center gap-2 rounded-lg border border-dashed border-emerald-400 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/50 px-3.5 py-3 text-xs font-medium text-emerald-900 dark:text-emerald-200 cursor-pointer">
                  <Upload class="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span class="truncate">
                    {invoiceFile() ? invoiceFile()!.name : t().requestDetail.selectInvoicePrompt}
                  </span>
                  <input
                    type="file"
                    required
                    accept=".pdf,.png,.jpg,.jpeg,.webp"
                    class="hidden"
                    onChange={e => setInvoiceFile(e.currentTarget.files?.[0] ?? null)}
                  />
                </label>

                <div>
                  <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    {t().requestDetail.finalAmountLabel}
                  </label>
                  <input
                    type="text"
                    required
                    value={finalAmountEur()}
                    onInput={e => setFinalAmountEur(e.currentTarget.value)}
                    class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 tabular-nums focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </Show>

              {/* Comment / Reason textarea */}
              <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  {tgt().move.inputMode === "comment_required"
                    ? t().kanban.modal.commentRequiredLabel
                    : t().kanban.modal.commentOptionalLabel}
                </label>
                <textarea
                  rows={tgt().move.inputMode === "comment_required" ? 3 : 2}
                  required={tgt().move.inputMode === "comment_required"}
                  value={comment()}
                  onInput={e => setComment(e.currentTarget.value)}
                  placeholder={
                    tgt().move.action === "approver_mark_bought"
                      ? t().requestDetail.markBoughtCommentPlaceholder
                      : tgt().move.action === "approver_upload_invoice"
                        ? t().requestDetail.invoiceCommentPlaceholder
                        : tgt().move.action === "approver_cancel_order"
                          ? t().requestDetail.cancelOrderPlaceholder
                          : tgt().move.inputMode === "comment_required"
                            ? t().kanban.modal.commentRequiredPlaceholder
                            : t().kanban.modal.commentOptionalPlaceholder
                  }
                  class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-red-500 focus:outline-none"
                />
              </div>

              <Show when={error()}>
                <p class="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {error()}
                </p>
              </Show>

              <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy()}
                  onClick={() => props.onClose()}
                  class="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {t().common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={
                    busy() ||
                    (tgt().move.inputMode === "option_select" && !selectedOptionId())
                  }
                  class={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer ${
                    TONE_BTN_CLASS[tgt().move.buttonTone]
                  }`}
                >
                  <Show when={tgt().move.action === "approver_mark_bought"}>
                    <ShoppingCart class="h-3.5 w-3.5" />
                  </Show>
                  <Show when={tgt().move.action === "approver_upload_invoice"}>
                    <Receipt class="h-3.5 w-3.5" />
                  </Show>
                  <Show when={tgt().move.action === "approver_approve"}>
                    <CheckCircle2 class="h-3.5 w-3.5" />
                  </Show>
                  {busy() ? t().common.saving : actionMeta().cta}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Show>
  );
}
