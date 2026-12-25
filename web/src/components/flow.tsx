import { Bike, Check, MapPin, Truck } from "lucide-react";
import {
  checkLoad,
  DELIVERY_AREA_LABELS,
  formatRange,
  formatWeight,
  ORDER_STATUS_LABELS,
  ORDER_STEPS,
  RWANDA_DISTRICTS,
  STATUS_OWNER,
  stepIndex,
  suggestDeliveryWay,
  waysForArea,
  type DeliveryArea,
  type DeliveryWay,
  type DeliveryWayCode,
  type OrderStatus,
} from "@jgo/shared";
import { useConfig } from "../lib/branding";
import { cx } from "./ui";
import { t, tn } from '../lib/i18n';

/**
 * The five steps of an order. Staff see who owns each step (Sales, Finance,
 * Store …); customers see what it means for them.
 */
export function FlowSteps({
  status,
  audience = "staff",
  className,
}: {
  status: OrderStatus;
  audience?: "staff" | "customer";
  className?: string;
}) {
  const current = stepIndex(status);
  const cancelled = status === "CANCELLED";
  const problem = status === "PROBLEM_REPORTED";
  const done = status === "DELIVERED" || status === "RESOLVED";
  const label = (i: number) =>
    audience === "customer"
      ? t(ORDER_STEPS[i].customerLabel)
      : t(ORDER_STEPS[i].staffLabel);
  return (
    <div className={className}>
      <ol className="grid grid-cols-5 gap-1" aria-label={t('Order progress')}>
        {ORDER_STEPS.map((s, i) => {
          const complete =
            !cancelled && (i < current || (done && i === current));
          const active = !cancelled && !done && i === current;
          return (
            <li
              key={s.status}
              className="min-w-0"
              aria-current={active ? "step" : undefined}
            >
              <div
                className={cx(
                  "h-1.5 rounded-full",
                  complete
                    ? "bg-brand"
                    : active
                      ? problem
                        ? "bg-red-500"
                        : "bg-accent"
                      : "bg-ink-200",
                )}
              />
              <p
                className={cx(
                  "mt-2 hidden items-center gap-1 truncate text-[12.5px] font-semibold sm:flex",
                  complete
                    ? "text-ink-800"
                    : active
                      ? problem
                        ? "text-red-700"
                        : "text-ink-900"
                      : "text-ink-400",
                )}
              >
                {complete && (
                  <Check
                    className="size-3.5 shrink-0 text-brand"
                    strokeWidth={3}
                  />
                )}
                <span className="truncate">
                  {t(audience === "customer" ? s.customerLabel : s.staffLabel)}
                </span>
              </p>
            </li>
          );
        })}
      </ol>
      {/* Small screens: one line instead of five squeezed labels. */}
      <p className="mt-2 text-[13px] font-semibold text-ink-800 sm:hidden">
        {cancelled
          ? t('Cancelled')
          : done
            ? t('Done · {step}', { step: label(4) })
            : t('Step {n} of 5 · {step}', { n: current + 1, step: label(current) })}
      </p>
    </div>
  );
}

/** "Next: Finance — Confirm the payment" */
export function NextStep({
  status,
  className,
}: {
  status: OrderStatus;
  className?: string;
}) {
  const o = STATUS_OWNER[status];
  if (!o.role)
    return (
      <p className={cx("text-sm font-medium text-ink-500", className)}>
        {t(ORDER_STATUS_LABELS[status])}
      </p>
    );
  return (
    <p className={cx("text-sm text-ink-600", className)}>
      <span className="font-semibold text-ink-900">{t('Next: {label}', { label: t(o.label) })}</span> —{" "}
      {t(o.action)}
    </p>
  );
}

/**
 * How full a load is against a delivery way's range: the minimum is marked,
 * one trip's maximum is the end of the bar, and extra trips are spelled out.
 */
export function LoadMeter({
  way,
  totalKg,
  compact = false,
}: {
  way: DeliveryWay;
  totalKg: number;
  compact?: boolean;
}) {
  const load = checkLoad(way, totalKg);
  const minPct = Math.min(100, (way.minKg / way.maxKg) * 100);
  const fillPct = Math.min(100, load.fill * 100);
  const tone =
    load.state === "OK"
      ? "bg-emerald-500"
      : load.state === "OVER_MAX"
        ? "bg-brand"
        : "bg-amber-400";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="tabular text-sm font-semibold text-ink-900">
          {formatWeight(load.totalKg)}{" "}
          <span className="font-normal text-ink-500">{t('of {way}', { way: formatRange(way) })}
          </span>
        </p>
        {load.trips > 1 && (
          <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand">
            {tn(load.trips, '{n} trip', '{n} trips')}</span>
        )}
      </div>
      <div
        className="relative mt-2 h-2.5 overflow-hidden rounded-full bg-ink-100"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={way.maxKg}
        aria-valuenow={load.totalKg}
      >
        <div
          className={cx("h-full rounded-full transition-[width]", tone)}
          style={{ width: `${fillPct}%` }}
        />
        <div
          className="absolute inset-y-0 w-0.5 bg-ink-500/60"
          style={{ left: `${minPct}%` }}
          title={t('Minimum {weight}', { weight: formatWeight(way.minKg) })}
        />
      </div>
      {!compact && (
        <p
          className={cx(
            "mt-1.5 text-xs",
            load.state === "BELOW_MIN"
              ? "text-amber-700"
              : load.state === "OVER_MAX"
                ? "text-brand"
                : "text-ink-500",
          )}
        >
          {loadMessage(way, load)}
        </p>
      )}
    </div>
  );
}

export const WayIcon = ({
  code,
  className,
}: {
  code: DeliveryWayCode;
  className?: string;
}) =>
  code === "CYCLE" ? (
    <Bike className={className} />
  ) : (
    <Truck className={className} />
  );

/**
 * Sales chooses where the order goes (Kigali or outside) and how it travels.
 * Only the delivery ways that serve the chosen area are offered, and the
 * app's suggestion is marked.
 */
export function DeliveryWayPicker({
  area,
  way,
  weightKg,
  onChange,
}: {
  area: DeliveryArea;
  way: DeliveryWayCode | null;
  weightKg: number;
  onChange: (v: { area: DeliveryArea; way: DeliveryWayCode | null }) => void;
}) {
  const { deliveryWays } = useConfig();
  const options = waysForArea(deliveryWays, area);
  const suggested = suggestDeliveryWay(deliveryWays, area, weightKg);
  return (
    <div className="space-y-3">
      <div
        className="inline-flex rounded-lg bg-ink-100 p-0.5"
        role="radiogroup"
        aria-label={t('Delivery area')}
      >
        {(["KIGALI", "OUTSIDE"] as DeliveryArea[]).map((a) => (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={area === a}
            onClick={() =>
              onChange({
                area: a,
                way:
                  suggestDeliveryWay(deliveryWays, a, weightKg)?.code ?? null,
              })
            }
            className={cx(
              "focus-ring inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-semibold transition",
              area === a
                ? "bg-white text-ink-900 shadow-sm"
                : "text-ink-500 hover:text-ink-800",
            )}
          >
            <MapPin className="size-3.5" />
            {t(DELIVERY_AREA_LABELS[a])}
          </button>
        ))}
      </div>
      <div
        className="grid gap-2 sm:grid-cols-2"
        role="radiogroup"
        aria-label={t('Delivery way')}
      >
        {options.map((w) => {
          const selected = way === w.code;
          const alone = checkLoad(w, weightKg);
          return (
            <button
              key={w.code}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange({ area, way: w.code })}
              className={cx(
                "focus-ring flex items-start gap-3 rounded-xl border p-3 text-left transition",
                selected
                  ? "border-brand bg-brand/5 shadow-[0_0_0_1px_var(--brand)]"
                  : "border-ink-200 bg-white hover:border-ink-300",
              )}
            >
              <span
                className={cx(
                  "grid size-9 shrink-0 place-items-center rounded-lg",
                  selected ? "bg-brand text-white" : "bg-ink-100 text-ink-600",
                )}
              >
                <WayIcon code={w.code} className="size-[18px]" />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                  {w.label}
                  {suggested?.code === w.code && (
                    <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[11px] font-semibold text-emerald-700">{t('Suggested')}</span>
                  )}
                </span>
                <span className="mt-0.5 block text-xs text-ink-500">
                  {t('{range} per trip', { range: formatRange(w) })}
                  {alone.trips > 1
                    ? ` · ${t('this order needs {n} trips', { n: alone.trips })}`
                    : alone.state === "BELOW_MIN"
                      ? ` · ${t('waits for other orders')}`
                      : ""}
                </span>
              </span>
            </button>
          );
        })}
        {!options.length && (
          <p className="text-sm text-amber-700">{t('No delivery way serves {area}. Turn one on in Settings → Delivery ways.', { area: t(DELIVERY_AREA_LABELS[area]) })}</p>
        )}
      </div>
    </div>
  );
}

/** District picker grouped by province. The district decides Kigali or outside, so it is a list, not free text. */
export function DistrictSelect({
  value,
  onChange,
  required,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  id?: string;
}) {
  const known = RWANDA_DISTRICTS.some((p) => p.districts.includes(value));
  return (
    <select
      id={id}
      value={value}
      required={required}
      onChange={(e) => onChange(e.target.value)}
      className="focus-ring h-9 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 shadow-sm"
    >
      <option value="">{t('Choose your district…')}</option>
      {value && !known && <option value={value}>{value}</option>}
      {RWANDA_DISTRICTS.map((p) => (
        <optgroup key={p.province} label={t(p.province)}>
          {p.districts.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** The load explanation under a meter, in the chosen language. */
export function loadMessage(way: DeliveryWay, load: ReturnType<typeof checkLoad>) {
  const kg = formatWeight(load.totalKg);
  if (load.state === "EMPTY") return t("Select orders to load.");
  if (load.state === "BELOW_MIN")
    return t("{weight} is below the {min} minimum. Normally this waits for more orders; send it only as a special case.", { weight: kg, min: formatWeight(way.minKg) });
  if (load.state === "OVER_MAX")
    return t("{weight} is more than one trip ({max}). The vehicle makes {n} trips and comes back for the rest.", { weight: kg, max: formatWeight(way.maxKg), n: load.trips });
  return t("{weight} fits in one trip.", { weight: kg });
}
