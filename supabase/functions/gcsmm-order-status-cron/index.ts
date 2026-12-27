import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GCSMM_API_KEY = Deno.env.get("GCSMM_API_KEY") ?? "";
const CRON_SECRET = Deno.env.get("ORDER_STATUS_CRON_SECRET") ?? "";
const GCSMM_URL = "https://www.gcsmm.in/api/v2";
const MAX_ORDERS = 10;
const ACTIVE = ["pending", "processing", "in_progress"];

function response(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

function normalizeStatus(value: unknown) {
  if (typeof value !== "string") return null;
  const status = value.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  const map: Record<string, string> = {
    pending: "pending",
    processing: "processing",
    "in progress": "in_progress",
    completed: "completed",
    complete: "completed",
    partial: "partial",
    "partially completed": "partial",
    canceled: "cancelled",
    cancelled: "cancelled",
    failed: "failed",
    refunded: "refunded"
  };
  return map[status] ?? null;
}

function safeInteger(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

async function fetchStatus(providerId: string) {
  const body = new URLSearchParams({ key: GCSMM_API_KEY, action: "status", order: providerId });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const result = await fetch(GCSMM_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: controller.signal
    });
    const raw = await result.text();
    if (!result.ok) throw new Error("GCSMM HTTP " + result.status);
    let json: unknown;
    try { json = JSON.parse(raw); } catch { throw new Error("Invalid GCSMM JSON"); }
    if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("Unexpected GCSMM response");
    const data = json as Record<string, unknown>;
    if (typeof data.error === "string" && data.error.trim()) throw new Error("GCSMM status lookup failed");
    const status = normalizeStatus(data.status);
    if (!status) throw new Error("Unknown GCSMM status");
    return {
      status,
      startCount: safeInteger(data.start_count),
      remains: safeInteger(data.remains),
      charge: typeof data.charge === "number" && Number.isFinite(data.charge) && data.charge >= 0
        ? data.charge
        : (typeof data.charge === "string" && /^\d+(?:\.\d+)?$/.test(data.charge.trim())
          ? Number(data.charge.trim())
          : null)
    };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return response(405, { success: false, message: "POST required." });
  if (!CRON_SECRET) return response(503, { success: false, message: "Scheduler secret is not configured." });

  const supplied = req.headers.get("x-followbulk-cron-secret") ?? "";
  if (!safeEqual(supplied, CRON_SECRET)) return response(401, { success: false, message: "Not authorized." });

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !GCSMM_API_KEY) {
    return response(503, { success: false, message: "Server configuration is incomplete." });
  }

  try {
    const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: orders, error: claimError } = await db.rpc(
      "followbulk_claim_orders_for_status_check",
      { p_limit: MAX_ORDERS }
    );
    if (claimError) {
      console.error("Order claim failed:", claimError.message);
      return response(500, { success: false, message: "Could not claim status-check orders." });
    }

    let updated = 0;
    let failed = 0;
    let skipped = 0;

    for (const order of (Array.isArray(orders) ? orders : [])) {
      const id = String(order.order_id ?? "");
      const userId = String(order.user_id ?? "");
      const providerId = String(order.provider_order_id ?? "").trim();
      const claimedUpdatedAt = String(order.order_updated_at ?? "");

      if (!id || !userId || !Number.isFinite(Date.parse(claimedUpdatedAt)) ||
          !/^[A-Za-z0-9_-]{1,128}$/.test(providerId)) {
        failed++;
        console.error("Invalid claimed order record:", id || "unknown");
        continue;
      }

      try {
        const provider = await fetchStatus(providerId);
        // Status and eligible refund are committed atomically in Postgres.
        const { data: result, error } = await db.rpc("followbulk_apply_provider_status", {
          p_order_id: id,
          p_user_id: userId,
          p_provider_order_id: providerId,
          p_expected_updated_at: claimedUpdatedAt,
          p_status: provider.status,
          p_start_count: provider.startCount,
          p_remains: provider.remains,
          p_provider_charge: provider.charge
        });

        if (error) {
          failed++;
          console.error("Atomic order status/refund failed:", id, error.message);
        } else {
          const outcome = Array.isArray(result) ? result[0] : result;
          if (!outcome?.applied) skipped++;
          else updated++;
        }
      } catch (error) {
        failed++;
        console.error("GCSMM check failed:", id, String(error));
        // The claim timestamp permits retry after 10 minutes.
      }
    }

    return response(200, {
      success: failed === 0,
      claimed: Array.isArray(orders) ? orders.length : 0,
      updated,
      failed,
      skipped
    });
  } catch (error) {
    console.error("Scheduled status worker failed:", String(error));
    return response(500, { success: false, message: "Status worker failed." });
  }
});