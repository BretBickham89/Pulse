"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { assertAdmin } from "@/server/auth/session";
import { adjust, credit } from "@/server/wallet/ledger";
import { encrypt, randomToken } from "@/server/security/crypto";
import { getProvider } from "@/server/providers/factory";
import { instrumented } from "@/server/providers/instrumentation";
import { jsonProviderConfigSchema } from "@/server/providers/json-api-provider";
import { addOrderLog, recomputeOrder } from "@/server/orders/lifecycle";
import { cancelOrder } from "@/server/orders/order-service";
import { enqueueParts } from "@/server/queue/queues";
import {
  SETTINGS_GROUPS,
  updateSettingsGroup,
  type SettingsGroup,
} from "@/server/settings/settings";
import { parseProxyUrl } from "@/server/proxies/pool";
import { resolveAlerts } from "@/server/observability/alerts";
import { runAction, formToObject } from "@/server/actions/run";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { PLATFORMS } from "@/lib/link-validators";
import { toDecimal } from "@/lib/money";
import { logger } from "@/server/observability/logger";
import type { ActionResult } from "@/lib/action-result";

/** Every admin mutation is audit-logged with the acting admin. */
function audit(adminId: string, action: string, meta: Record<string, unknown>) {
  logger.info({ audit: true, adminId, action, ...meta }, `admin: ${action}`);
}

const bool = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());
const optInt = z.preprocess(
  (v) => (v === "" || v === undefined ? undefined : v),
  z.coerce.number().int().optional(),
);

// ───────────── Users ─────────────

export async function adjustBalanceAction(
  userId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const { amount, reason } = z
      .object({
        amount: z.coerce.number().refine((v) => v !== 0, "Amount cannot be zero"),
        reason: z.string().trim().min(3).max(200),
      })
      .parse(formToObject(form));
    await prisma.$transaction((tx) => adjust(tx, userId, amount, reason, admin.id));
    audit(admin.id, "adjust_balance", { userId, amount, reason });
    revalidatePath(`/admin/users/${userId}`);
    return { ok: true, message: "Balance adjusted" };
  });
}

export async function updateUserAction(
  userId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const data = z
      .object({
        role: z.enum(["USER", "ADMIN"]),
        isBanned: bool,
        bannedReason: z.string().max(200).optional(),
        dailyOrderLimit: optInt,
      })
      .parse({ ...formToObject(form), isBanned: form.get("isBanned") ?? "false" });
    if (userId === admin.id && (data.role !== "ADMIN" || data.isBanned)) {
      throw new ValidationError("You cannot demote or ban yourself");
    }
    await prisma.user.update({
      where: { id: userId },
      data: {
        role: data.role,
        isBanned: data.isBanned,
        bannedReason: data.isBanned ? (data.bannedReason ?? null) : null,
        dailyOrderLimit: data.dailyOrderLimit ?? null,
      },
    });
    if (data.isBanned)
      await prisma.apiKey.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    audit(admin.id, "update_user", { userId, ...data });
    revalidatePath(`/admin/users/${userId}`);
    return { ok: true, message: "User updated" };
  });
}

// ───────────── Categories ─────────────

const categorySchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(60),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, "Slug may contain lowercase letters, numbers and dashes"),
  icon: z.string().max(40).optional(),
  platform: z.string().max(40).optional(),
  sortOrder: z.coerce.number().int().default(0),
  isActive: bool,
});

export async function saveCategoryAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const { id, ...data } = categorySchema.parse({
      ...formToObject(form),
      isActive: form.get("isActive") ?? "false",
    });
    if (id) await prisma.category.update({ where: { id }, data });
    else await prisma.category.create({ data });
    audit(admin.id, "save_category", { id, name: data.name });
    revalidatePath("/admin/categories");
    return { ok: true, message: "Category saved" };
  });
}

export async function deleteCategoryAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const count = await prisma.service.count({ where: { categoryId: id } });
    if (count > 0) throw new ConflictError("Move or delete this category's services first");
    await prisma.category.delete({ where: { id } });
    audit(admin.id, "delete_category", { id });
    revalidatePath("/admin/categories");
    return { ok: true };
  });
}

// ───────────── Services ─────────────

const serviceSchema = z
  .object({
    name: z.string().trim().min(1).max(150),
    categoryId: z.string().min(1),
    description: z.string().max(2000).optional(),
    type: z.enum(["DEFAULT", "CUSTOM_COMMENTS"]),
    platform: z.enum(PLATFORMS as [string, ...string[]]),
    ratePer1000: z.coerce.number().positive().max(1_000_000),
    minQuantity: z.coerce.number().int().min(1),
    maxQuantity: z.coerce.number().int().min(1),
    isActive: bool,
    dripfeedEnabled: bool,
    refillEnabled: bool,
    refillDays: optInt,
    cancelEnabled: bool,
    averageTime: z.string().max(60).optional(),
    sortOrder: z.coerce.number().int().default(0),
  })
  .refine((v) => v.maxQuantity >= v.minQuantity, {
    message: "Max must be ≥ min",
    path: ["maxQuantity"],
  })
  .refine((v) => !v.refillEnabled || (v.refillDays && v.refillDays > 0), {
    message: "Refill days required",
    path: ["refillDays"],
  });

function serviceFormData(form: FormData) {
  const raw = formToObject(form);
  for (const k of ["isActive", "dripfeedEnabled", "refillEnabled", "cancelEnabled"])
    raw[k] = raw[k] ?? "false";
  return raw;
}

export async function saveServiceAction(
  serviceId: string | null,
  _prev: ActionResult<{ id: string }> | null,
  form: FormData,
): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const data = serviceSchema.parse(serviceFormData(form));
    const service = serviceId
      ? await prisma.service.update({ where: { id: serviceId }, data })
      : await prisma.service.create({ data });
    audit(admin.id, "save_service", { serviceId: service.id, rate: data.ratePer1000 });
    revalidatePath("/admin/services");
    revalidatePath(`/admin/services/${service.id}`);
    return { ok: true, message: "Service saved", data: { id: service.id } };
  });
}

const mappingSchema = z.object({
  providerId: z.string().min(1),
  externalServiceId: z.string().trim().min(1).max(64),
  costPer1000: z.coerce.number().min(0),
  minQuantity: z.coerce.number().int().min(1),
  maxQuantity: z.coerce.number().int().min(1),
  priority: z.coerce.number().int().default(0),
  refillSupported: bool,
  cancelSupported: bool,
  isActive: bool,
});

export async function saveMappingAction(
  serviceId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const raw = formToObject(form);
    for (const k of ["refillSupported", "cancelSupported", "isActive"]) raw[k] = raw[k] ?? "false";
    const data = mappingSchema.parse(raw);
    await prisma.serviceProvider.upsert({
      where: { serviceId_providerId: { serviceId, providerId: data.providerId } },
      create: { serviceId, ...data },
      update: data,
    });
    const service = await prisma.service.findUniqueOrThrow({ where: { id: serviceId } });
    audit(admin.id, "save_mapping", { serviceId, providerId: data.providerId });
    revalidatePath(`/admin/services/${serviceId}`);
    const margin = service.ratePer1000.sub(data.costPer1000);
    return {
      ok: true,
      message: margin.lte(0)
        ? `Saved — warning: cost ≥ selling price (margin ${margin.toFixed(4)})`
        : "Provider mapping saved",
    };
  });
}

export async function deleteMappingAction(mappingId: string): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const m = await prisma.serviceProvider.delete({ where: { id: mappingId } });
    audit(admin.id, "delete_mapping", { mappingId });
    revalidatePath(`/admin/services/${m.serviceId}`);
    return { ok: true };
  });
}

/**
 * Import provider services into the catalog with a markup. Existing mappings for the
 * same provider service are skipped, so the import is safe to re-run.
 */
export async function importServicesAction(
  providerId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const { categoryId, markupPercent, externalIds, platform } = z
      .object({
        categoryId: z.string().min(1),
        markupPercent: z.coerce.number().min(0).max(1000),
        externalIds: z.string().min(1, "Select at least one service"),
        platform: z.enum(PLATFORMS as [string, ...string[]]).default("generic"),
      })
      .parse({ ...formToObject(form), externalIds: form.getAll("externalIds").join(",") });

    const ids = new Set(externalIds.split(","));
    const { adapter } = await getProvider(providerId);
    const remote = (await instrumented(providerId, "services", () => adapter.getServices())).filter(
      (s) => ids.has(s.externalServiceId),
    );
    const existing = new Set(
      (
        await prisma.serviceProvider.findMany({
          where: { providerId },
          select: { externalServiceId: true },
        })
      ).map((m) => m.externalServiceId),
    );

    let created = 0;
    for (const s of remote) {
      if (existing.has(s.externalServiceId)) continue;
      const cost = toDecimal(s.rate);
      await prisma.service.create({
        data: {
          name: s.name.slice(0, 150),
          categoryId,
          platform,
          ratePer1000: cost.mul(1 + markupPercent / 100).toDecimalPlaces(4),
          minQuantity: s.min,
          maxQuantity: s.max,
          refillEnabled: s.refill,
          refillDays: s.refill ? 30 : null,
          cancelEnabled: s.cancel,
          dripfeedEnabled: true,
          providers: {
            create: {
              providerId,
              externalServiceId: s.externalServiceId,
              costPer1000: cost,
              minQuantity: s.min,
              maxQuantity: s.max,
              refillSupported: s.refill,
              cancelSupported: s.cancel,
            },
          },
        },
      });
      created++;
    }
    audit(admin.id, "import_services", { providerId, created });
    revalidatePath("/admin/services");
    return { ok: true, message: `Imported ${created} service(s)` };
  });
}

// ───────────── Providers ─────────────

const providerSchema = z.object({
  name: z.string().trim().min(1).max(60),
  apiUrl: z
    .string()
    .url()
    .refine(
      (u) => u.startsWith("https://") || process.env.NODE_ENV !== "production",
      "Provider URL must use HTTPS",
    ),
  apiKey: z.string().max(500).optional(),
  apiType: z.enum(["SMM", "JSON"]),
  isActive: bool,
  priority: z.coerce.number().int().default(0),
  rateLimitPerMinute: z.coerce.number().int().min(1).max(10_000),
  minDelayMs: z.coerce.number().int().min(0).max(600_000),
  timeoutMs: z.coerce.number().int().min(1000).max(120_000),
  lowBalanceThreshold: z.coerce.number().min(0),
  useProxy: bool,
  webhookIps: z.string().max(2000).optional(),
  config: z.string().max(20_000).optional(),
});

export async function saveProviderAction(
  providerId: string | null,
  _prev: ActionResult<{ id: string }> | null,
  form: FormData,
): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const raw = formToObject(form);
    for (const k of ["isActive", "useProxy"]) raw[k] = raw[k] ?? "false";
    const data = providerSchema.parse(raw);

    let config: Prisma.InputJsonValue | undefined;
    if (data.config?.trim()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.config);
      } catch {
        throw new ValidationError("Config must be valid JSON");
      }
      if (data.apiType === "JSON") jsonProviderConfigSchema.parse(parsed);
      config = parsed as Prisma.InputJsonValue;
    } else if (data.apiType === "JSON") {
      throw new ValidationError("JSON API providers require an endpoint config");
    }
    if (!providerId && !data.apiKey) throw new ValidationError("API key is required");

    const common = {
      name: data.name,
      apiUrl: data.apiUrl,
      apiType: data.apiType,
      isActive: data.isActive,
      priority: data.priority,
      rateLimitPerMinute: data.rateLimitPerMinute,
      minDelayMs: data.minDelayMs,
      timeoutMs: data.timeoutMs,
      lowBalanceThreshold: data.lowBalanceThreshold,
      useProxy: data.useProxy,
      webhookIps: (data.webhookIps ?? "").split(/[\s,]+/).filter(Boolean),
      config,
      // Blank key on edit = keep the stored one (it is never sent back to the browser).
      ...(data.apiKey ? { apiKeyEncrypted: encrypt(data.apiKey) } : {}),
    };
    const provider = providerId
      ? await prisma.provider.update({ where: { id: providerId }, data: common })
      : await prisma.provider.create({
          data: { ...common, apiKeyEncrypted: encrypt(data.apiKey!) },
        });
    audit(admin.id, "save_provider", { providerId: provider.id, keyChanged: Boolean(data.apiKey) });
    revalidatePath("/admin/providers");
    return { ok: true, message: "Provider saved", data: { id: provider.id } };
  });
}

export async function testProviderAction(providerId: string): Promise<ActionResult> {
  await assertAdmin();
  try {
    const { adapter } = await getProvider(providerId);
    const started = Date.now();
    const { balance, currency } = await instrumented(providerId, "test_connection", () =>
      adapter.getBalance(),
    );
    await prisma.provider.update({
      where: { id: providerId },
      data: {
        balance: toDecimal(balance),
        currency,
        health: "HEALTHY",
        lastCheckedAt: new Date(),
        lastError: null,
      },
    });
    revalidatePath(`/admin/providers/${providerId}`);
    return {
      ok: true,
      message: `Connected in ${Date.now() - started}ms — balance ${balance} ${currency}`,
    };
  } catch (err) {
    // Admins need the real provider error to debug credentials/URLs.
    return {
      ok: false,
      error: `Connection failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function rotateWebhookSecretAction(
  providerId: string,
): Promise<ActionResult<{ secret: string }>> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const secret = `whsec_${randomToken(24)}`;
    await prisma.provider.update({
      where: { id: providerId },
      data: { webhookSecretEncrypted: encrypt(secret) },
    });
    audit(admin.id, "rotate_webhook_secret", { providerId });
    revalidatePath(`/admin/providers/${providerId}`);
    return {
      ok: true,
      message: "New secret generated — share it with the provider now; it won't be shown again.",
      data: { secret },
    };
  });
}

// ───────────── Orders ─────────────

export async function refundOrderAction(
  orderId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const { amount, reason } = z
      .object({ amount: z.coerce.number().positive(), reason: z.string().trim().min(3).max(200) })
      .parse(formToObject(form));
    await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      const refundable = order.charge.sub(order.refundedAmount);
      if (toDecimal(amount).gt(refundable))
        throw new ValidationError(`At most $${refundable.toFixed(4)} can be refunded`);
      // Conditional increment guards against two admins refunding concurrently.
      const claimed = await tx.order.updateMany({
        where: { id: orderId, refundedAmount: order.refundedAmount },
        data: { refundedAmount: { increment: amount } },
      });
      if (claimed.count === 0) throw new ConflictError("Order changed, please retry");
      await credit(tx, {
        userId: order.userId,
        amount,
        type: "REFUND",
        method: "ADMIN",
        orderId,
        description: `Manual refund on order #${order.publicId}: ${reason}`,
        metadata: { adminId: admin.id },
      });
      await addOrderLog(tx, orderId, `Refunded $${toDecimal(amount).toFixed(4)}: ${reason}`, {
        actor: "ADMIN",
        meta: { adminId: admin.id },
      });
    });
    audit(admin.id, "refund_order", { orderId, amount, reason });
    revalidatePath(`/admin/orders/${orderId}`);
    return { ok: true, message: "Refund issued" };
  });
}

export async function overrideOrderStatusAction(
  orderId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const { status, remains, note } = z
      .object({
        status: z.enum(["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "CANCELLED"]),
        remains: optInt,
        note: z.string().trim().min(3, "Add a note for the audit trail").max(200),
      })
      .parse(formToObject(form));
    const terminal = ["COMPLETED", "PARTIAL", "CANCELLED"].includes(status);
    await prisma.order.update({
      where: { id: orderId },
      data: {
        status,
        remains: remains ?? (status === "COMPLETED" ? 0 : undefined),
        completedAt: terminal ? new Date() : null,
      },
    });
    await addOrderLog(prisma, orderId, `Status manually set to ${status}: ${note}`, {
      status,
      actor: "ADMIN",
      meta: { adminId: admin.id },
    });
    audit(admin.id, "override_status", { orderId, status, note });
    revalidatePath(`/admin/orders/${orderId}`);
    return { ok: true, message: "Status updated (no automatic refund — use Refund if needed)" };
  });
}

export async function adminCancelOrderAction(orderId: string): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    await cancelOrder(orderId, { userId: admin.id, isAdmin: true });
    audit(admin.id, "cancel_order", { orderId });
    revalidatePath(`/admin/orders/${orderId}`);
    return { ok: true, message: "Cancellation requested" };
  });
}

/** REVIEW/FAILED part → back to QUEUED (admin verified it was NOT placed at the provider). */
export async function retryPartAction(partId: string): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const part = await prisma.orderPart.findUniqueOrThrow({
      where: { id: partId },
      include: { order: true },
    });
    if (part.status !== "REVIEW" && part.status !== "FAILED")
      throw new ConflictError("Only parts in review or failed can be retried");
    if (!["PENDING", "PROCESSING"].includes(part.order.status))
      throw new ConflictError("Order is already finalized");
    await prisma.orderPart.update({
      where: { id: partId },
      data: {
        status: "QUEUED",
        placingAt: null,
        providerId: null,
        externalOrderId: null,
        triedProviderIds: [],
        lastError: null,
      },
    });
    await enqueueParts([partId]);
    await resolveAlerts(`part-review:${partId}`);
    await addOrderLog(prisma, part.orderId, `Part #${part.sequence + 1} re-queued by admin`, {
      actor: "ADMIN",
    });
    audit(admin.id, "retry_part", { partId });
    revalidatePath(`/admin/orders/${part.orderId}`);
    return { ok: true, message: "Part re-queued" };
  });
}

/** REVIEW part → PROCESSING with the provider order id the admin found in the provider panel. */
export async function linkPartAction(
  partId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const externalOrderId = z.string().trim().min(1).max(64).parse(form.get("externalOrderId"));
    const part = await prisma.orderPart.findUniqueOrThrow({ where: { id: partId } });
    if (part.status !== "REVIEW") throw new ConflictError("Only parts in review can be linked");
    if (!part.providerId) throw new ValidationError("Part has no provider assigned");
    await prisma.orderPart.update({
      where: { id: partId },
      data: {
        status: "PROCESSING",
        externalOrderId,
        placingAt: null,
        submittedAt: new Date(),
        remains: part.quantity,
      },
    });
    await resolveAlerts(`part-review:${partId}`);
    await addOrderLog(
      prisma,
      part.orderId,
      `Part #${part.sequence + 1} linked to provider order ${externalOrderId}`,
      { actor: "ADMIN" },
    );
    await recomputeOrder(part.orderId);
    audit(admin.id, "link_part", { partId, externalOrderId });
    revalidatePath(`/admin/orders/${part.orderId}`);
    return { ok: true, message: "Part linked; status sync will track it" };
  });
}

/** REVIEW part → FAILED (admin confirmed it was not placed). Undelivered units get refunded. */
export async function failPartAction(partId: string): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const part = await prisma.orderPart.findUniqueOrThrow({ where: { id: partId } });
    if (part.status !== "REVIEW") throw new ConflictError("Only parts in review can be failed");
    await prisma.orderPart.update({
      where: { id: partId },
      data: { status: "FAILED", remains: part.quantity, placingAt: null, completedAt: new Date() },
    });
    await resolveAlerts(`part-review:${partId}`);
    await addOrderLog(prisma, part.orderId, `Part #${part.sequence + 1} marked failed by admin`, {
      actor: "ADMIN",
    });
    await recomputeOrder(part.orderId);
    audit(admin.id, "fail_part", { partId });
    revalidatePath(`/admin/orders/${part.orderId}`);
    return { ok: true, message: "Part failed; refund applied when the order finalizes" };
  });
}

// ───────────── Settings, proxies, alerts, tickets ─────────────

export async function saveSettingsAction(
  group: SettingsGroup,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    if (!SETTINGS_GROUPS.includes(group)) throw new NotFoundError("Settings group");
    let value: unknown;
    try {
      value = JSON.parse(String(form.get("value") ?? "{}"));
    } catch {
      throw new ValidationError("Settings must be valid JSON");
    }
    await updateSettingsGroup(group, value);
    audit(admin.id, "save_settings", { group });
    revalidatePath("/admin/settings");
    return { ok: true, message: `${group} settings saved` };
  });
}

export async function addProxyAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const lines = String(form.get("proxies") ?? "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 500);
    if (!lines.length) throw new ValidationError("Enter at least one proxy URL");
    let added = 0;
    for (const line of lines) {
      const { url, displayHost } = parseProxyUrl(line);
      await prisma.proxy.create({
        data: {
          urlEncrypted: encrypt(url),
          displayHost,
          label: String(form.get("label") ?? "") || null,
        },
      });
      added++;
    }
    audit(admin.id, "add_proxies", { added });
    revalidatePath("/admin/settings");
    return { ok: true, message: `Added ${added} prox${added === 1 ? "y" : "ies"}` };
  });
}

export async function toggleProxyAction(id: string, isActive: boolean): Promise<ActionResult> {
  return runAction(async () => {
    await assertAdmin();
    await prisma.proxy.update({
      where: { id },
      data: { isActive, ...(isActive ? { failCount: 0 } : {}) },
    });
    revalidatePath("/admin/settings");
    return { ok: true };
  });
}

export async function deleteProxyAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await assertAdmin();
    await prisma.proxy.delete({ where: { id } });
    revalidatePath("/admin/settings");
    return { ok: true };
  });
}

export async function resolveAlertAction(id: string): Promise<ActionResult> {
  return runAction(async () => {
    await assertAdmin();
    await prisma.alert.update({ where: { id }, data: { resolvedAt: new Date() } });
    revalidatePath("/admin");
    return { ok: true };
  });
}

export async function staffReplyAction(
  ticketId: string,
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  return runAction(async () => {
    const admin = await assertAdmin();
    const body = z.string().trim().min(1).max(5000).parse(form.get("message"));
    const close = form.get("close") === "on";
    await prisma.$transaction([
      prisma.ticketMessage.create({ data: { ticketId, authorId: admin.id, body, isStaff: true } }),
      prisma.ticket.update({
        where: { id: ticketId },
        data: { status: close ? "CLOSED" : "ANSWERED" },
      }),
    ]);
    revalidatePath(`/admin/tickets/${ticketId}`);
    return { ok: true };
  });
}
