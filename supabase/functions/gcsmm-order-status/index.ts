import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GCSMM_API_KEY = Deno.env.get("GCSMM_API_KEY") ?? "";

const ALLOWED_ORIGIN = "https://thundermighty24.github.io";
const GCSMM_URL = "https://www.gcsmm.in/api/v2";

const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders,
  });
}

function normalizeProviderStatus(value: unknown):
  | "pending"
  | "processing"
  | "in_progress"
  | "completed"
  | "partial"
  | "cancelled"
  | "failed"
  | "refunded"
  | null {
  if (typeof value !== "string") return null;

  const status = value.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");

  switch (status) {
    case "pending":
      return "pending";
    case "processing":
      return "processing";
    case "in progress":
      return "in_progress";
    case "completed":
    case "complete":
      return "completed";
    case "partial":
    case "partially completed":
      return "partial";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "failed":
      return "failed";
    case "refunded":
      return "refunded";
    default:
      return null;
  }
}

function toSafeNonNegativeInteger(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }

  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return reply(405, { success: false, message: "POST method required." });
  }

  const origin = req.headers.get("origin");
  if (origin && origin !== ALLOWED_ORIGIN) {
    return reply(403, { success: false, message: "Origin not allowed." });
  }

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY || !GCSMM_API_KEY) {
    console.error("Order-status function is missing a required server secret.");
    return reply(500, { success: false, message: "Server configuration is incomplete." });
  }

  try {
    // Authenticate the customer. The customer can refresh only their own order.
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return reply(401, { success: false, message: "Please log in again." });
    }

    const token = authorization.slice(7).trim();
    if (!token) {
      return reply(401, { success: false, message: "Please log in again." });
    }

    const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) {
      return reply(401, { success: false, message: "Your login session is invalid or expired." });
    }

    const userId = authData.user.id;

    let body: Record<string, unknown>;
    try {
      const parsedBody: unknown = await req.json();
      if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
        return reply(400, { success: false, message: "A valid order_id is required." });
      }
      body = parsedBody as Record<string, unknown>;
    } catch {
      return reply(400, { success: false, message: "Request body must be valid JSON." });
    }

    const orderId = typeof body.order_id === "string" ? body.order_id.trim() : "";
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(orderId)) {
      return reply(400, { success: false, message: "A valid order_id is required." });
    }

    const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Restrict lookup to the authenticated customer's own row.
    const { data: order, error: orderError } = await adminClient
      .from("orders")
      .select("id,user_id,provider_order_id,status,quantity,updated_at")
      .eq("id", orderId)
      .eq("user_id", userId)
      .maybeSingle();

    if (orderError) {
      console.error("Order lookup failed:", orderError.message);
      return reply(500, { success: false, message: "Unable to look up this order." });
    }

    if (!order) {
      return reply(404, { success: false, message: "Order not found for this account." });
    }

    const providerOrderId = String(order.provider_order_id ?? "").trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(providerOrderId)) {
      return reply(409, {
        success: false,
        message: "This order does not have a valid provider order reference yet.",
      });
    }

    // Ask GCSMM for the latest status of this one provider order.
    const providerBody = new URLSearchParams({
      key: GCSMM_API_KEY,
      action: "status",
      order: providerOrderId,
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);

    let providerResponse: Response;
    let providerText: string;
    try {
      providerResponse = await fetch(GCSMM_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: providerBody.toString(),
        signal: controller.signal,
      });
      providerText = await providerResponse.text();
    } catch (error) {
      console.error("GCSMM status request failed:", String(error));
      return reply(502, { success: false, message: "GCSMM status could not be reached. No order or wallet data was changed." });
    } finally {
      clearTimeout(timeout);
    }

    if (!providerResponse.ok) {
      console.error("GCSMM status returned HTTP", providerResponse.status);
      return reply(502, { success: false, message: "GCSMM could not verify the order status. No order or wallet data was changed." });
    }

    let providerData: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(providerText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Unexpected status response shape");
      }
      providerData = parsed as Record<string, unknown>;
    } catch (error) {
      console.error("GCSMM returned invalid status JSON:", String(error));
      return reply(502, { success: false, message: "GCSMM returned an unreadable status response. No order data was changed." });
    }

    if (typeof providerData.error === "string" && providerData.error.trim()) {
      console.error("GCSMM status error:", providerData.error.slice(0, 200));
      return reply(502, { success: false, message: "GCSMM could not find or verify this provider order." });
    }

    const providerStatus = typeof providerData.status === "string" ? providerData.status.trim() : "";
    const normalizedStatus = normalizeProviderStatus(providerStatus);
    if (!normalizedStatus) {
      console.error("Unsupported GCSMM order status:", providerStatus.slice(0, 100));
      return reply(502, {
        success: false,
        message: "GCSMM returned an unfamiliar order status. No order data was changed.",
        provider_status: providerStatus.slice(0, 100),
      });
    }

    const startCount = toSafeNonNegativeInteger(providerData.start_count);
    const remains = toSafeNonNegativeInteger(providerData.remains);

    const providerCharge = typeof providerData.charge === "number" &&
      Number.isFinite(providerData.charge) && providerData.charge >= 0
      ? providerData.charge
      : (typeof providerData.charge === "string" &&
          /^\d+(?:\.\d+)?$/.test(providerData.charge.trim())
        ? Number(providerData.charge.trim())
        : null);

    // Use the same atomic database path as the scheduled worker so customer
    // refreshes cannot mark a terminal status without its eligible refund.
    const { data: appliedResult, error: updateError } = await adminClient.rpc(
      "followbulk_apply_provider_status",
      {
        p_order_id: order.id,
        p_user_id: userId,
        p_provider_order_id: providerOrderId,
        p_expected_updated_at: order.updated_at,
        p_status: normalizedStatus,
        p_start_count: startCount,
        p_remains: remains,
        p_provider_charge: providerCharge,
      },
    );

    if (updateError) {
      console.error("Atomic GCSMM status/refund failed:", updateError.message);
      return reply(500, { success: false, message: "Followbulk could not safely apply this status. Please refresh later." });
    }

    const outcome = Array.isArray(appliedResult) ? appliedResult[0] : appliedResult;
    if (!outcome?.applied) {
      return reply(409, { success: false, message: "This order changed during refresh or needs more provider information. Please try again shortly." });
    }

    const { data: updatedOrder, error: readBackError } = await adminClient
      .from("orders")
      .select("id,provider_order_id,status,quantity,charge,start_count,remains,updated_at")
      .eq("id", order.id)
      .eq("user_id", userId)
      .maybeSingle();

    if (readBackError || !updatedOrder) {
      console.error("Order status read-back failed:", readBackError?.message ?? "No row returned");
      return reply(500, { success: false, message: "The status was applied, but Followbulk could not reload the order. Please refresh." });
    }

    return reply(200, {
      success: true,
      message: "Order status refreshed successfully.",
      provider_status: providerStatus,
      order: updatedOrder,
    });
  } catch (error) {
    console.error("Order-status function error:", String(error));
    return reply(500, { success: false, message: "An unexpected server error occurred." });
  }
});
