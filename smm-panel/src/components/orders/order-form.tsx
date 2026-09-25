"use client";

import { useMemo, useState } from "react";
import { useFormState } from "react-dom";
import { CheckCircle2, Clock, RefreshCw, XCircle } from "lucide-react";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { FieldError, FormFeedback, SubmitButton } from "@/components/shared/form-controls";
import { placeOrderAction } from "@/app/actions/orders";
import { validateLink } from "@/lib/link-validators";
import { formatUsd } from "@/lib/format";
import type { CatalogCategory, CatalogService } from "@/server/catalog/catalog";

interface Props {
  categories: CatalogCategory[];
  services: CatalogService[];
  balance: string;
  initial?: { serviceId?: string; link?: string; quantity?: number };
  compact?: boolean;
}

/**
 * Order form with live pricing calculator, per-platform link validation and drip-feed.
 * The server re-validates everything; client checks are for instant feedback only.
 */
export function OrderForm({ categories, services, balance, initial, compact }: Props) {
  const [state, action] = useFormState(placeOrderAction, null);
  const initialService = services.find((s) => s.id === initial?.serviceId) ?? services[0];
  const [categoryId, setCategoryId] = useState(
    initialService?.categoryId ?? categories[0]?.id ?? "",
  );
  const [serviceId, setServiceId] = useState(initialService?.id ?? "");
  const [link, setLink] = useState(initial?.link ?? "");
  const [quantity, setQuantity] = useState<number>(initial?.quantity ?? initialService?.min ?? 0);
  const [comments, setComments] = useState("");
  const [dripfeed, setDripfeed] = useState(false);
  const [runs, setRuns] = useState(2);
  const [interval, setIntervalMinutes] = useState(60);
  // Stable per-form idempotency token: double submits resolve to the same order.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const categoryServices = useMemo(
    () => services.filter((s) => s.categoryId === categoryId),
    [services, categoryId],
  );
  const service = services.find((s) => s.id === serviceId);

  const isComments = service?.type === "CUSTOM_COMMENTS";
  const commentCount = comments.split(/\r?\n/).filter((c) => c.trim()).length;
  const perRun = isComments ? commentCount : quantity;
  const total = perRun * (dripfeed ? runs : 1);
  const charge = service ? (Number(service.rate) * total) / 1000 : 0;
  const insufficient = charge > Number(balance);

  const linkCheck = link ? validateLink(link, service?.platform) : null;
  const qtyError =
    service && perRun > 0 && (perRun < service.min || perRun > service.max)
      ? `Must be between ${service.min.toLocaleString()} and ${service.max.toLocaleString()}`
      : null;

  const onCategory = (id: string) => {
    setCategoryId(id);
    const first = services.find((s) => s.categoryId === id);
    if (first) {
      setServiceId(first.id);
      setQuantity(first.min);
    }
  };

  if (!service)
    return <p className="text-sm text-muted-foreground">No services are available right now.</p>;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <input type="hidden" name="serviceId" value={service.id} />
      <FormFeedback state={state} />

      <div className={compact ? "space-y-4" : "grid gap-4 sm:grid-cols-2"}>
        <div className="space-y-2">
          <Label htmlFor="category">Category</Label>
          <Select id="category" value={categoryId} onChange={(e) => onCategory(e.target.value)}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="service">Service</Label>
          <Select
            id="service"
            value={serviceId}
            onChange={(e) => {
              setServiceId(e.target.value);
              const s = services.find((x) => x.id === e.target.value);
              if (s) setQuantity(s.min);
              if (!s?.dripfeed) setDripfeed(false);
            }}
          >
            {categoryServices.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.publicId} · {s.name} — {formatUsd(s.rate)}/1k
              </option>
            ))}
          </Select>
        </div>
      </div>

      {!compact && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          <span>
            Min {service.min.toLocaleString()} · Max {service.max.toLocaleString()}
          </span>
          {service.averageTime && (
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" /> {service.averageTime}
            </span>
          )}
          {service.refill && (
            <span className="flex items-center gap-1">
              <RefreshCw className="h-3 w-3" /> {service.refillDays}-day refill
            </span>
          )}
          {service.description && <span className="basis-full">{service.description}</span>}
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="link">Link</Label>
        <div className="relative">
          <Input
            id="link"
            name="link"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://"
            required
            className="pr-9"
          />
          {linkCheck && (
            <span className="absolute right-3 top-1/2 -translate-y-1/2">
              {linkCheck.ok ? (
                <CheckCircle2 className="h-4 w-4 text-success" />
              ) : (
                <XCircle className="h-4 w-4 text-destructive" />
              )}
            </span>
          )}
        </div>
        {linkCheck && !linkCheck.ok && (
          <p className="text-xs text-destructive">{linkCheck.error}</p>
        )}
        <FieldError state={state} name="link" />
      </div>

      {isComments ? (
        <div className="space-y-2">
          <Label htmlFor="comments">Comments (one per line)</Label>
          <Textarea
            id="comments"
            name="comments"
            rows={6}
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            required
          />
          <p className="text-xs text-muted-foreground">{commentCount} comment(s)</p>
        </div>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="quantity">{dripfeed ? "Quantity per run" : "Quantity"}</Label>
          <Input
            id="quantity"
            name="quantity"
            type="number"
            inputMode="numeric"
            min={service.min}
            max={service.max}
            value={Number.isFinite(quantity) ? quantity : ""}
            onChange={(e) => setQuantity(Number(e.target.value))}
            required
          />
          {qtyError && <p className="text-xs text-destructive">{qtyError}</p>}
        </div>
      )}

      {service.dripfeed && !isComments && (
        <div className="space-y-3 rounded-md border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              name="dripfeed"
              checked={dripfeed}
              onChange={(e) => setDripfeed(e.target.checked)}
            />
            Drip-feed (deliver gradually)
          </label>
          {dripfeed && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="runs">Runs</Label>
                <Input
                  id="runs"
                  name="runs"
                  type="number"
                  min={2}
                  value={runs}
                  onChange={(e) => setRuns(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="interval">Interval (minutes)</Label>
                <Input
                  id="interval"
                  name="interval"
                  type="number"
                  min={5}
                  value={interval}
                  onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                />
              </div>
              <p className="col-span-2 text-xs text-muted-foreground">
                {total.toLocaleString()} total over ~{Math.round(((runs - 1) * interval) / 60)}h
              </p>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between rounded-md bg-accent px-4 py-3">
        <div>
          <p className="text-xs text-muted-foreground">Total charge</p>
          <p className="text-xl font-semibold tabular-nums">{formatUsd(charge)}</p>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          <p>{total.toLocaleString()} units</p>
          <p className={insufficient ? "font-medium text-destructive" : ""}>
            Balance {formatUsd(balance)}
          </p>
        </div>
      </div>

      <SubmitButton
        className="w-full"
        pendingText="Placing order…"
        disabled={Boolean(qtyError) || (linkCheck !== null && !linkCheck.ok)}
      >
        {insufficient ? "Insufficient balance — add funds first" : "Place order"}
      </SubmitButton>
    </form>
  );
}
