const corsHeaders = {
  "Access-Control-Allow-Origin": "https://thundermighty24.github.io",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-sync-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "POST method required" }, 405);
  }

  try {
    // 1. Require the private sync secret before reading provider/database data.
    const expectedSecret = Deno.env.get("GCSMM_SYNC_SECRET");
    const suppliedSecret = req.headers.get("x-sync-secret");

    if (!expectedSecret || suppliedSecret !== expectedSecret) {
      return jsonResponse({ error: "Unauthorized sync request" }, 401);
    }

    // 2. Read server-side credentials only.
    const gcsmmKey = Deno.env.get("GCSMM_API_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const secretKeysText = Deno.env.get("SUPABASE_SECRET_KEYS");
    const legacyServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    let supabaseKey = legacyServiceKey;

    if (secretKeysText) {
      try {
        const secretKeys = JSON.parse(secretKeysText);
        supabaseKey = secretKeys?.default || supabaseKey;
      } catch {
        throw new Error("SUPABASE_SECRET_KEYS is not valid JSON");
      }
    }

    if (!gcsmmKey || !supabaseUrl || !supabaseKey) {
      throw new Error("A required server secret is missing");
    }

    // Record the start of this full sync. After every valid batch succeeds,
    // any previously active service not refreshed by this catalogue is
    // deactivated so discontinued provider services are not offered to customers.
    const syncStartedAt = new Date().toISOString();

    // 3. Fetch the GCSMM catalogue with a 30-second timeout.
    const providerBody = new URLSearchParams({
      key: gcsmmKey,
      action: "services",
    });

    const providerResponse = await fetch("https://www.gcsmm.in/api/v2", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: providerBody,
      signal: AbortSignal.timeout(30_000),
    });

    const providerText = await providerResponse.text();

    if (!providerResponse.ok) {
      console.error(
        "GCSMM HTTP error:",
        providerResponse.status,
        "Ray ID:",
        providerResponse.headers.get("cf-ray"),
      );
      throw new Error(`GCSMM provider returned HTTP ${providerResponse.status}`);
    }

    let providerServices: unknown;
    try {
      providerServices = JSON.parse(providerText);
    } catch {
      throw new Error("GCSMM returned invalid JSON");
    }

    if (!Array.isArray(providerServices)) {
      const providerMessage =
        providerServices && typeof providerServices === "object" &&
          "error" in providerServices
          ? String((providerServices as { error: unknown }).error)
          : "GCSMM service list is not an array";
      throw new Error(providerMessage);
    }

    // 4. Validate and convert provider records.
    const rows: Array<Record<string, unknown>> = [];
    let skipped = 0;
    let skipped_out_of_range = 0;
    const MAX_POSTGRES_INTEGER = 2_147_483_647;

    for (const item of providerServices) {
      if (!item || typeof item !== "object") {
        skipped++;
        continue;
      }

      const service = item as Record<string, unknown>;
      const providerId = service.service;
      const name = service.name;
      const rate = Number(service.rate);
      const min = Number.parseInt(String(service.min), 10);
      const max = Number.parseInt(String(service.max), 10);

      if (
        providerId === undefined ||
        providerId === null ||
        !String(providerId).trim() ||
        typeof name !== "string" ||
        !name.trim() ||
        !Number.isFinite(rate) ||
        rate <= 0 ||
        !Number.isInteger(min) ||
        !Number.isInteger(max) ||
        min < 0 ||
        max < min ||
        !Number.isSafeInteger(min) ||
        !Number.isSafeInteger(max)
      ) {
        skipped++;
        continue;
      }

      // PostgreSQL integer columns are signed 32-bit. Skip only the
      // provider records that exceed this supported range so the rest
      // of the catalogue can still be imported.
      if (min > MAX_POSTGRES_INTEGER || max > MAX_POSTGRES_INTEGER) {
        skipped++;
        skipped_out_of_range++;
        console.warn("Skipped service with quantity limit outside database range", {
          provider_service_id: String(providerId),
          min_quantity: min,
          max_quantity: max,
        });
        continue;
      }

      rows.push({
        provider_service_id: String(providerId),
        name: name.trim(),
        category: String(service.category || service.type || "General").trim() ||
          "General",
        description: service.description || service.desc
          ? String(service.description || service.desc)
          : null,
        rate,
        min_quantity: min,
        max_quantity: max,
      });
    }

    if (rows.length === 0) {
      throw new Error("No valid services were received from GCSMM");
    }

    // 5. Upsert in batches of 100. Provider catalogue fields are refreshed;
    // Followbulk markup fields are intentionally untouched.
    const batchSize = 100;
    let synced = 0;

    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize);
      const databaseResponse = await fetch(
        `${supabaseUrl}/rest/v1/services?on_conflict=provider_service_id`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "apikey": supabaseKey,
            "Authorization": `Bearer ${supabaseKey}`,
            "Prefer": "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify(batch),
          signal: AbortSignal.timeout(30_000),
        },
      );

      if (!databaseResponse.ok) {
        const errorText = await databaseResponse.text();
        console.error(
          "Database import failed:",
          databaseResponse.status,
          errorText.slice(0, 1000),
        );
        throw new Error(
          `Database import failed with HTTP ${databaseResponse.status}`,
        );
      }

      synced += batch.length;
    }

    // 6. Deactivate previously active services that were absent from the
    // completed provider catalogue. This runs only after every valid batch
    // was imported successfully; existing inactive flags remain unchanged.
    const staleUrl = new URL(`${supabaseUrl}/rest/v1/services`);
    staleUrl.searchParams.set("updated_at", `lt.${syncStartedAt}`);
    staleUrl.searchParams.set("active", "eq.true");

    const staleResponse = await fetch(staleUrl.toString(), {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "apikey": supabaseKey,
        "Authorization": `Bearer ${supabaseKey}`,
        "Prefer": "return=representation",
      },
      body: JSON.stringify({ active: false }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!staleResponse.ok) {
      const errorText = await staleResponse.text();
      console.error("Stale service deactivation failed:", staleResponse.status, errorText.slice(0, 1000));
      throw new Error("Catalogue imported, but stale service deactivation failed");
    }

    const deactivatedRows = await staleResponse.json();
    const deactivated = Array.isArray(deactivatedRows) ? deactivatedRows.length : 0;

    // 7. Report the result.
    return jsonResponse({
      success: true,
      message: "GCSMM services synced successfully",
      provider_total: providerServices.length,
      synced,
      skipped,
      skipped_out_of_range,
      deactivated,
      batches: Math.ceil(rows.length / batchSize),
    });
  } catch (error) {
    console.error("Service sync failed:", error);

    const message = error instanceof Error
      ? error.name === "TimeoutError"
        ? "A provider or database request timed out. No further sync batches were attempted."
        : error.message
      : "Unknown service sync error";

    return jsonResponse(
      {
        success: false,
        error: message,
      },
      500,
    );
  }
});
