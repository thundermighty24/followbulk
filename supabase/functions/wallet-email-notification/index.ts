import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const fromEmail = Deno.env.get("FOLLOWBULK_FROM_EMAIL");
    const supportEmail = "followbulk2026@gmail.com";

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return json({ error: "Server configuration is incomplete." }, 500);
    }

    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Authentication required." }, 401);

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Invalid session." }, 401);

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: adminProfile, error: roleError } = await adminClient
      .from("profiles").select("role").eq("id", authData.user.id).maybeSingle();
    if (roleError) throw roleError;
    if (adminProfile?.role !== "admin") return json({ error: "Administrator access required." }, 403);

    const body = await req.json().catch(() => ({}));
    const requestId = String(body?.request_id || "").trim();
    if (!requestId) return json({ error: "request_id is required." }, 400);

    const { data: walletRequest, error: requestError } = await adminClient
      .from("wallet_requests")
      .select("id,user_id,amount,status,utr_reference,admin_note")
      .eq("id", requestId).maybeSingle();
    if (requestError) throw requestError;
    if (!walletRequest || !["approved", "rejected"].includes(walletRequest.status)) {
      return json({ error: "The wallet request is not in a final review state." }, 409);
    }

    // Until a verified sending domain and Resend key are configured, do not
    // attempt delivery. The wallet approval/rejection remains fully recorded.
    if (!resendApiKey || !fromEmail) {
      return json({ sent: false, reason: "email_not_configured", status: walletRequest.status });
    }

    const { data: customer, error: customerError } = await adminClient
      .from("profiles").select("email,full_name").eq("id", walletRequest.user_id).maybeSingle();
    if (customerError) throw customerError;
    if (!customer?.email) return json({ sent: false, reason: "customer_email_unavailable" });

    const approved = walletRequest.status === "approved";
    const amount = new Intl.NumberFormat("en-IN", {
      style: "currency", currency: "INR",
    }).format(Number(walletRequest.amount) || 0);
    const subject = approved
      ? "Your Followbulk wallet top-up has been approved"
      : "Update about your Followbulk wallet top-up";
    const statusText = approved ? "approved" : "rejected";
    const note = escapeHtml(walletRequest.admin_note || (approved
      ? "Your payment was verified by the Followbulk administrator."
      : "Please contact support if you need clarification."));
    const name = escapeHtml(customer.full_name || "Customer");
    const utr = escapeHtml(walletRequest.utr_reference || "Not provided");
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#202033;line-height:1.6">
        <h2 style="color:#5544a8">Followbulk wallet update</h2>
        <p>Hello ${name},</p>
        <p>Your wallet top-up request for <strong>${amount}</strong> has been <strong>${statusText}</strong>.</p>
        <p><strong>Payment reference:</strong> ${utr}</p>
        <p><strong>Admin note:</strong> ${note}</p>
        ${approved ? "<p>The wallet credit has been recorded in your Followbulk account.</p>" : "<p>No wallet credit was added for this request.</p>"}
        <p>If you have questions, contact <a href="mailto:${supportEmail}">${supportEmail}</a>.</p>
        <p>Thank you,<br>Followbulk Support</p>
      </div>`;

    const resendResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `followbulk-wallet-${walletRequest.id}-${walletRequest.status}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [customer.email],
        reply_to: supportEmail,
        subject,
        html,
      }),
    });

    const resendResult = await resendResponse.json().catch(() => ({}));
    if (!resendResponse.ok) {
      console.error("Resend delivery failed:", resendResponse.status, resendResult);
      return json({ sent: false, reason: "email_provider_error" }, 502);
    }
    return json({ sent: true, status: walletRequest.status });
  } catch (error) {
    console.error("wallet-email-notification error:", error);
    return json({ error: "Unable to process the notification." }, 500);
  }
});
