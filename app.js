
/* =========================================
   FOLLOWBULK - CUSTOMER + ADMIN APPLICATION
   WITH CATEGORY-FILTERED PRICING MANAGEMENT
   ========================================= */

const SUPABASE_URL = "https://genylcxbfrjkwfaepmjc.supabase.co";
const SUPABASE_KEY = "sb_publishable_sT79tQnCQVGHXMn7sDXBew_pmih3eJ6";

const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (id) => document.getElementById(id);

let currentUser = null;
let currentProfile = null;
let isAdmin = false;
let services = [];
let selectedService = null;
let selectedPricingService = null;
let pendingOrderIdempotencyKey = null;
let pendingOrderRequest = null;
const PENDING_ORDER_SESSION_KEY = "followbulk-pending-order-v1";
let authMode = "login";
let customerOrderRows = [];
let adminOrderRows = [];
let adminOrderPage = 0;
const ADMIN_ORDER_PAGE_SIZE = 50;
let adminCustomerRows = [];
let adminFinanceProfiles = new Map();
let adminTopupReconciliationRows = [];
let adminWalletLedgerRows = [];
let customerOrderStatusTimer = null;
let customerOrderStatusRefreshBusy = false;
let lastCustomerOrderStatusRefreshAt = 0;

let defaultMarkup = 30;
let categoryMarkups = {};
let pricingViewData = {};

/* BASIC HELPERS */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function formatRupees(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? "₹" + amount.toFixed(2) : "₹0.00";
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("en-IN");
}

function showToast(message) {
  const toast = $("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 3500);
}

function setMessage(id, message, type = "") {
  const element = $(id);
  if (!element) return;
  element.textContent = message;
  element.className = "message" + (type ? " " + type : "");
}

function setLoading(id, message) {
  const element = $(id);
  if (element) {
    element.textContent = message;
    element.className = "empty";
  }
}

function validMarkup(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 10000;
}

function detectPlatform(service) {
  const text = `${service.name || ""} ${service.category || ""}`.toLowerCase();

  if (/instagram|\binsta\b/.test(text)) return "instagram";
  if (/youtube|\byt\b/.test(text)) return "youtube";
  if (/facebook|\bfb\b/.test(text)) return "facebook";
  if (/telegram|\btg\b/.test(text)) return "telegram";
  if (/tiktok/.test(text)) return "tiktok";
  if (/twitter|\bx\s*(?:followers|likes|views)?\b/.test(text)) return "twitter";
  if (/spotify/.test(text)) return "spotify";
  if (/linkedin/.test(text)) return "linkedin";
  if (/pinterest/.test(text)) return "pinterest";
  if (/snapchat/.test(text)) return "snapchat";
  if (/twitch/.test(text)) return "twitch";

  return "other";
}

function detectCategory(service) {
  const providerCategory = String(service.category || "").trim();
  const explicit = providerCategory.toLowerCase();
  const serviceName = String(service.name || "").toLowerCase();

  // Preserve clear provider-specific categories, but some provider categories
  // intentionally bundle several service types together. For those, classify
  // from the service name so comments/views are not all grouped as likes.
  if (/song\s*promotion/.test(explicit) || /song\s*promotion/.test(serviceName)) {
    return "Instagram Song Promotion";
  }

  const bundledCategory =
    /auto\s*likes?\s*\/\s*views?\s*\/\s*comments?/.test(explicit) ||
    /likes?\s*\/\s*views?\s*\/\s*comments?/.test(explicit) ||
    /comments?\s*\/\s*views?/.test(explicit) ||
    /reactions?\s*\+?\s*views?|views?\s*\+?\s*reactions?/.test(explicit) ||
    /likes?\s*\+\s*followers?/.test(explicit);

  const text = bundledCategory
    ? serviceName
    : (explicit && !["general", "other", "other services", "private"].includes(explicit)
        ? explicit
        : `${serviceName} ${String(service.description || "").toLowerCase()}`);

  // Keep provider services that combine two actions in a dedicated group.
  if (/reaction/.test(text) && /view/.test(text)) return "Reactions & Views";
  if (/like/.test(text) && /follower/.test(text)) return "Likes & Followers";
  if (/story/.test(text)) return "Stories";
  if (/comment\s+likes?/.test(text)) return "Likes & Reactions";
  if (/follower|subscriber|member/.test(text)) return "Followers & Subscribers";
  if (/comment|reply/.test(text)) return "Comments";
  if (/view|impression|watch/.test(text)) return "Views & Watch";
  if (/like|reaction/.test(text)) return "Likes & Reactions";
  if (/share|forward|repost/.test(text)) return "Shares";
  if (/save|bookmark/.test(text)) return "Saves";
  if (/live|stream/.test(text)) return "Live & Streaming";

  return providerCategory || "Other Services";
}

/* CUSTOMER NAVIGATION AND OVERVIEW */
function applyCustomerTheme(theme, announce = false) {
  const allowed = ["ultimate", "cyber", "gaming", "elite", "arctic", "emerald", "sunset", "rose", "mono", "aurora"];
  const selected = allowed.includes(theme) ? theme : "ultimate";
  document.body.dataset.theme = selected;
  document.querySelectorAll("[data-theme-choice]").forEach(button => {
    const active = button.dataset.themeChoice === selected;
    button.classList.toggle("is-selected", active);
    button.setAttribute("aria-pressed", String(active));
  });
  try { localStorage.setItem("followbulk-customer-theme", selected); } catch (_) {}
  const status = $("theme-saved");
  if (status && announce) status.textContent = "Theme saved on this device.";
}

function showCustomerView(view, scroll = true) {
  const sections = {
    dashboard: $("dashboard"),
    services: $("services"),
    order: $("order-now"),
    how: $("how"),
    support: $("support")
  };
  const activeView = view === "wallet" ? "dashboard" : view;
  Object.entries(sections).forEach(([key, element]) => {
    if (!element) return;
    const active = key === activeView;
    element.classList.toggle("view-active", active);
    element.hidden = !active;
    element.style.display = active ? "block" : "none";
  });
  const hero = document.querySelector(".customer-page .hero");
  if (hero) hero.classList.toggle("hidden", Boolean(currentUser));
  const target = view === "wallet" ? $("wallet-panel") : sections[activeView];
  if (scroll && target) {
    target.scrollIntoView({ behavior: "smooth", block: view === "wallet" ? "center" : "start" });
  }
  $("main-nav")?.classList.remove("menu-open");
  $("menu-toggle")?.setAttribute("aria-expanded", "false");
}
function normalizeCustomerOrderStatus(value) {
  const status = String(value || "pending").trim().toLowerCase().replace(/[\\s-]+/g, "_");
  if (["complete", "success", "successful"].includes(status)) return "completed";
  if (["cancel", "canceled"].includes(status)) return "cancelled";
  if (status === "inprogress") return "in_progress";
  return ["pending", "processing", "in_progress", "completed", "partial", "cancelled", "failed", "refunded"].includes(status)
    ? status
    : "pending";
}

function renderCustomerOrderHistory() {
  const holder = $("customer-orders");
  const filter = $("customer-order-status-filter");
  if (!holder) return;

  const selectedStatus = filter?.value || "all";
  const rows = selectedStatus === "all"
    ? customerOrderRows
    : customerOrderRows.filter(order => normalizeCustomerOrderStatus(order.status) === selectedStatus);

  if (!customerOrderRows.length) {
    holder.className = "empty";
    holder.textContent = "No orders yet. Your order activity will appear here.";
    return;
  }
  if (!rows.length) {
    holder.className = "empty";
    holder.textContent = "No orders match this status filter.";
    return;
  }

  holder.className = "customer-order-list";
  holder.innerHTML = rows.map(order => {
    const safeStatus = normalizeCustomerOrderStatus(order.status);
    const orderRef = String(order.id || "").slice(0, 8).toUpperCase();
    const targetUrl = String(order.target_url || "");
    const safeTargetUrl = (targetUrl.toLowerCase().startsWith("https://") || targetUrl.toLowerCase().startsWith("http://")) ? targetUrl : "";
    const updatedAt = order.updated_at || order.created_at;
    return `
      <article class="customer-order-item">
        <div class="customer-order-main">
          <div class="customer-order-title"><strong>${escapeHTML(order.service_name || "Service order")}</strong><span class="customer-order-ref">#${escapeHTML(orderRef)}</span></div>
          <div class="customer-order-meta">
            <span>Qty: ${escapeHTML(order.quantity ?? "—")}</span>
            <span>${escapeHTML(formatDate(order.created_at))}</span>
            <span>Charge: ${escapeHTML(formatRupees(order.charge))}</span>
          </div>
          <details class="customer-order-details">
            <summary>View order details</summary>
            <dl>
              <div><dt>Order reference</dt><dd>#${escapeHTML(String(order.id || "—"))}</dd></div>
              <div><dt>Target URL</dt><dd>${safeTargetUrl ? `<a href="${escapeHTML(safeTargetUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(targetUrl)}</a>` : escapeHTML(targetUrl || "Not available")}</dd></div>
              <div><dt>Quantity</dt><dd>${escapeHTML(order.quantity ?? "—")}</dd></div>
              <div><dt>Amount charged</dt><dd>${escapeHTML(formatRupees(order.charge))}</dd></div>
              <div><dt>Current status</dt><dd>${escapeHTML(safeStatus.replace("_", " "))}</dd></div>
              <div><dt>Start count</dt><dd>${escapeHTML(order.start_count ?? "Not reported")}</dd></div>
              <div><dt>Remaining quantity</dt><dd>${escapeHTML(order.remains ?? "Not reported")}</dd></div>
              <div><dt>Last updated</dt><dd>${escapeHTML(formatDate(updatedAt))}</dd></div>
            </dl>
          </details>
        </div>
        <span class="request-status ${safeStatus}">${escapeHTML(safeStatus.replace("_", " "))}</span>
      </article>`;
  }).join("");
}

const CUSTOMER_ORDER_AUTO_REFRESH_MS = 5 * 60 * 1000;

async function refreshCustomerOrderStatuses(options = {}) {
  const automatic = options.automatic === true;
  const button = $("refresh-customer-orders");
  if (!button || !currentUser || customerOrderStatusRefreshBusy) return;

  // Automatic checks run at most once every five minutes and only while visible.
  if (automatic && (
    document.visibilityState !== "visible" ||
    Date.now() - lastCustomerOrderStatusRefreshAt < CUSTOMER_ORDER_AUTO_REFRESH_MS - 5000
  )) return;

  customerOrderStatusRefreshBusy = true;
  lastCustomerOrderStatusRefreshAt = Date.now();

  const originalLabel = button.textContent;
  button.disabled = true;
  if (!automatic) button.textContent = "Refreshing...";

  try {
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;

    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      throw new Error("Your login session has expired. Please log in again.");
    }

    // Refresh only active provider orders belonging to this signed-in customer.
    // Automatic checks are limited to five orders per cycle; manual refresh allows ten.
    const activeOrders = customerOrderRows
      .filter(order => {
        const status = normalizeCustomerOrderStatus(order.status);
        return Boolean(order.provider_order_id) &&
          ["pending", "processing", "in_progress"].includes(status);
      })
      .slice(0, automatic ? 5 : 10);

    if (!activeOrders.length) {
      await loadCustomerDashboardStats();
      if (!automatic) button.textContent = "No active orders";
      return;
    }

    let refreshed = 0;
    let failed = 0;

    for (const order of activeOrders) {
      try {
        const response = await fetch(`${SUPABASE_URL}/functions/v1/gcsmm-order-status`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${accessToken}`,
            "apikey": SUPABASE_KEY,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ order_id: order.id })
        });

        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) {
          throw new Error(result.message || `Status refresh failed (HTTP ${response.status}).`);
        }
        refreshed++;
      } catch (error) {
        failed++;
        console.error("Order status refresh failed:", order.id, error);
      }
    }

    await loadCustomerDashboardStats();

    if (!automatic) {
      button.textContent = failed
        ? `Updated ${refreshed}; ${failed} failed`
        : `Updated ${refreshed}`;
    } else if (failed) {
      console.warn(`Automatic order status refresh: ${refreshed} updated, ${failed} failed.`);
    }
  } catch (error) {
    console.error("Customer order status refresh error:", error);
    if (!automatic) button.textContent = "Refresh failed";
  } finally {
    customerOrderStatusRefreshBusy = false;
    button.disabled = false;
    if (!automatic) {
      window.setTimeout(() => {
        if (button.isConnected) button.textContent = originalLabel;
      }, 5000);
    }
  }
}

function configureCustomerOrderAutoRefresh() {
  if (customerOrderStatusTimer) {
    window.clearInterval(customerOrderStatusTimer);
    customerOrderStatusTimer = null;
  }

  if (!currentUser || !$("customer-orders")) return;

  customerOrderStatusTimer = window.setInterval(() => {
    if (document.visibilityState === "visible") {
      void refreshCustomerOrderStatuses({ automatic: true });
    }
  }, CUSTOMER_ORDER_AUTO_REFRESH_MS);
}


async function loadCustomerDashboardStats() {
  if (!currentUser || !$('customer-order-count')) return;
  const name = currentProfile?.full_name || currentUser.email || 'Customer';
  $('customer-name').textContent = name;
  $('customer-email').textContent = currentUser.email || '';
  $('customer-order-count').textContent = '…';
  $('customer-completed-count').textContent = '…';
  $('customer-total-spend').textContent = '…';
  $('customer-global-orders').textContent = '…';
  $('customer-pending-topups').textContent = '…';

  try {
    const { data, error } = await client.rpc('followbulk_customer_dashboard_stats');
    if (error) throw error;
    const stats = data || {};
    $('customer-order-count').textContent = Number(stats.total_orders || 0).toLocaleString('en-IN');
    $('customer-completed-count').textContent = Number(stats.completed_orders || 0).toLocaleString('en-IN');
    $('customer-total-spend').textContent = formatRupees(stats.total_spend || 0);
    $('customer-global-orders').textContent = Number(stats.platform_orders || 0).toLocaleString('en-IN');
  } catch (error) {
    $('customer-order-count').textContent = '—';
    $('customer-completed-count').textContent = '—';
    $('customer-total-spend').textContent = '—';
    $('customer-global-orders').textContent = '—';
    console.error('Customer dashboard statistics error:', error);
  }

  try {
    const { data: rows, error } = await client.from('orders')
      .select('id,charge,status,created_at,updated_at,service_name,quantity,target_url,start_count,remains,provider_order_id')
      .eq('user_id', currentUser.id)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    customerOrderRows = rows || [];
    renderCustomerOrderHistory();
  } catch (error) {
    customerOrderRows = [];
    const holder = $('customer-orders');
    if (holder) {
      holder.className = "empty";
      holder.textContent = 'Unable to load your order history right now.';
    }
    console.error('Customer order history error:', error);
  }

  try {
    const { data, error } = await client.from('wallet_requests')
      .select('amount').eq('user_id', currentUser.id).eq('status', 'pending');
    if (error) throw error;
    const pendingAmount = (data || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    $('customer-pending-topups').textContent = formatRupees(pendingAmount);
  } catch (error) {
    $('customer-pending-topups').textContent = '—';
    console.error('Pending top-up summary error:', error);
  }
}

/* AUTHENTICATION */

function openAuth(mode) {
  authMode = mode;

  $("auth-title").textContent = mode === "signup" ? "Create account" : "Login";
  $("auth-submit").textContent = mode === "signup" ? "Create account" : "Login";
  $("name-wrap").classList.toggle("hidden", mode !== "signup");

  const authSwitch = $("auth-switch");
  if (authSwitch) {
    authSwitch.textContent = mode === "signup"
      ? "Already registered? Login"
      : "New here? Create an account";
  }

  $("auth-message").textContent = "";
  $("auth-dialog").showModal();
}

function closeAuth() {
  $("auth-dialog").close();
}

async function handleAuth(event) {
  event.preventDefault();

  const email = $("email").value.trim();
  const password = $("password").value;
  const fullName = $("full-name").value.trim();
  const submit = $("auth-submit");

  if (authMode === "signup" && !fullName) {
    setMessage("auth-message", "Please enter your full name.");
    return;
  }

  submit.disabled = true;
  submit.textContent = "Please wait...";

  try {
    if (authMode === "signup") {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName }
        }
      });

      if (error) throw error;

      if (data.session) {
        setMessage("auth-message", "Account created successfully.", "success");
        await refreshSession();
        setTimeout(closeAuth, 800);
      } else {
        setMessage(
          "auth-message",
          "Account created. Check your email if confirmation is required.",
          "success"
        );
      }
    } else {
      const { error } = await client.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      setMessage("auth-message", "Login successful.", "success");
      await refreshSession();
      setTimeout(closeAuth, 500);
    }
  } catch (error) {
    setMessage("auth-message", error.message || "Authentication failed.");
  } finally {
    submit.disabled = false;
    submit.textContent = authMode === "signup" ? "Create account" : "Login";
  }
}

async function logout() {
  const { error } = await client.auth.signOut();

  if (error) {
    showToast(error.message);
    return;
  }

  await refreshSession();
  showToast("Logged out successfully.");
}

/* SESSION AND ROLE */

async function refreshSession() {
  const { data, error } = await client.auth.getSession();
  if (error) console.error(error);
  currentUser = data?.session?.user || null;
  currentProfile = null;
  isAdmin = false;
  if (currentUser) {
    const { data: profile, error: profileError } = await client.from("profiles")
      .select("id,email,full_name,role").eq("id", currentUser.id).maybeSingle();
    if (profileError) console.error("Profile loading error:", profileError);
    else { currentProfile = profile; isAdmin = profile?.role === "admin"; }
  }
  const setText = (id, value) => { const el = $(id); if (el) el.textContent = value; };
  const toggle = (id, hidden) => { const el = $(id); if (el) el.classList.toggle("hidden", hidden); };
  toggle("login-open", !!currentUser);
  toggle("signup-open", !!currentUser);
  toggle("logout", !currentUser);
  toggle("admin-nav", !isAdmin);
  toggle("admin-dashboard", !isAdmin);
  setText("user-label", currentUser ? (currentProfile?.full_name || currentUser.email) : "");
  setText("auth-status", currentUser ? (isAdmin ? "Signed in as administrator" : "Signed in as " + currentUser.email) : "Sign in to view your account");
  setText("account-info", currentUser ? `Welcome, ${currentProfile?.full_name || currentUser.email}. Your account is active.` : "Your account activity will appear here after login.");
  const amount = $("topup-amount"); if (amount) amount.disabled = !currentUser || isAdmin;
  const utr = $("topup-utr"); if (utr) utr.disabled = !currentUser || isAdmin;
  const topupForm = $("topup-form"); if (topupForm) { const submit = topupForm.querySelector("button"); if (submit) submit.disabled = !currentUser || isAdmin; }
  updateOrderFormAvailability();
  if ($("dashboard") && isAdmin) {
    setMessage("topup-message", "You are signed in with an administrator account. Use a separate customer account to submit top-ups.");
    setMessage("order-message", "You are signed in with an administrator account. Use a separate customer account to place orders.");
  }
  // Customer-only account data is loaded only on the customer page.
  if ($("dashboard")) {
    const hero = document.querySelector('.customer-page .hero');
    if (hero) hero.classList.toggle('hidden', !!currentUser);
    if (currentUser && isAdmin) {
      showCustomerView('dashboard', false);
      setText("wallet-requests", "Administrator session detected. Sign in with a customer account to view customer wallet requests.");
      setText("customer-balance", "Admin session");
      setText("customer-dashboard-balance", "—");
      setText("customer-balance-message", "Customer wallet details are hidden while an administrator is signed in.");
      setText("customer-name", "Administrator account");
      setText("customer-email", "Sign out and use your separate customer account to view customer activity.");
      setText("customer-order-count", "—");
      setText("customer-completed-count", "—");
      setText("customer-total-spend", "—");
      setText("customer-global-orders", "—");
      setText("customer-pending-topups", "—");
      setText("customer-orders", "Customer order history is not shown in an administrator session.");
      setMessage("topup-message", "Use a customer account to submit top-ups.");
      setMessage("order-message", "Use a customer account to place orders.");
    } else if (currentUser) {
      showCustomerView('dashboard', false);
      await Promise.all([loadWalletRequests(), loadWalletBalance(), loadCustomerDashboardStats()]);
      if (services.length) await loadCustomerPrices();
    } else {
      setText("wallet-requests", "Sign in to view requests.");
      setText("customer-balance", "₹—");
      setText("customer-dashboard-balance", "₹—");
      setText("customer-balance-message", "Sign in to view your balance.");
      setText("customer-name", "Your account");
      setText("customer-email", "Sign in to see your account details");
      setText("customer-order-count", "—");
      setText("customer-completed-count", "—");
      setText("customer-total-spend", "₹—");
      setText("customer-global-orders", "—");
      setText("customer-pending-topups", "₹—");
      setText("customer-orders", "Sign in to view your orders.");
      document.querySelectorAll('.customer-page .customer-view').forEach(section => section.classList.remove('view-active'));
      const hero = document.querySelector('.customer-page .hero'); if (hero) hero.classList.remove('hidden');
      services.forEach(service => { service.customer_rate = null; });
      renderServices();
    }
  }
  if (isAdmin && $("admin-dashboard")) {
    await loadAdminDashboard();
    await loadAdminPricing();
    showAdminView("overview", false);
    await loadConfiguredQr();
  }
  if (currentUser && !services.length) {
    await loadServices();
  }
  configureCustomerOrderAutoRefresh();
  restorePendingOrderDraft();
}

/* SERVICES */

function inferOrderServiceType(service) {
  const text = `${service.name || ""} ${service.description || ""}`.toLowerCase();
  const types = [
    ["Real / Active", /\breal\b|\bactive\b|\bhuman\b/],
    ["High Quality", /high.?quality|\bhq\b|premium|quality/],
    ["Refill", /refill/],
    ["Non-Drop", /non.?drop|no.?drop/],
    ["Instant Start", /instant|immediate|fast.?start/],
    ["Drip-Feed", /drip.?feed|dripfeed/],
    ["Targeted", /targeted|geo.?target|country.?target/],
    ["Other / Standard", /.*/]
  ];
  return types.find(([, pattern]) => pattern.test(text))[0];
}

function orderPickerBaseServices() {
  const platform = $("order-platform-filter")?.value || "all";
  return services.filter(service => platform === "all" || detectPlatform(service) === platform);
}

function updateOrderPickerOptions() {
  const platformSelect = $("order-platform-filter");
  const categorySelect = $("order-category-filter");
  const typeSelect = $("order-type-filter");
  const serviceSelect = $("order-service-select");
  if (!platformSelect || !categorySelect || !typeSelect || !serviceSelect) return;

  const previous = selectedService ? String(selectedService.id) : serviceSelect.value;
  const oldPlatform = platformSelect.value || "all";
  const platforms = [...new Set(services.map(detectPlatform))].sort();
  const platformLabels = { instagram: "Instagram", youtube: "YouTube", facebook: "Facebook", telegram: "Telegram", tiktok: "TikTok", twitter: "X / Twitter", spotify: "Spotify", linkedin: "LinkedIn", pinterest: "Pinterest", snapchat: "Snapchat", twitch: "Twitch", other: "Other / Unclassified" };
  platformSelect.innerHTML = '<option value="all">All platforms</option>' + platforms.map(value => `<option value="${escapeHTML(value)}">${escapeHTML(platformLabels[value] || value.replace(/^./, c => c.toUpperCase()))}</option>`).join("");
  if (platforms.includes(oldPlatform)) platformSelect.value = oldPlatform;

  const base = orderPickerBaseServices();
  const oldCategory = categorySelect.value || "all";
  const categories = [...new Set(base.map(detectCategory))].sort();
  categorySelect.innerHTML = '<option value="all">All categories</option>' + categories.map(value => `<option value="${escapeHTML(value)}">${escapeHTML(value)}</option>`).join("");
  categorySelect.disabled = !base.length;
  if (categories.includes(oldCategory)) categorySelect.value = oldCategory;

  const category = categorySelect.value;
  const inCategory = base.filter(service => category === "all" || detectCategory(service) === category);
  const oldType = typeSelect.value || "all";
  const types = [...new Set(inCategory.map(inferOrderServiceType))].sort();
  typeSelect.innerHTML = '<option value="all">All service types</option>' + types.map(value => `<option value="${escapeHTML(value)}">${escapeHTML(value)}</option>`).join("");
  typeSelect.disabled = !inCategory.length;
  if (types.includes(oldType)) typeSelect.value = oldType;

  renderOrderServiceOptions(previous);
}

function renderOrderServiceOptions(previous = "") {
  const select = $("order-service-select");
  if (!select) return;
  const platform = $("order-platform-filter")?.value || "all";
  const category = $("order-category-filter")?.value || "all";
  const type = $("order-type-filter")?.value || "all";
  const search = ($("order-service-search")?.value || "").trim().toLowerCase();
  const filtered = services.filter(service => {
    const searchable = `${service.id} ${service.name || ""} ${service.category || ""} ${service.description || ""}`.toLowerCase();
    return (platform === "all" || detectPlatform(service) === platform)
      && (category === "all" || detectCategory(service) === category)
      && (type === "all" || inferOrderServiceType(service) === type)
      && searchable.includes(search);
  });
  const count = $("order-filter-count");
  if (count) count.textContent = `${filtered.length} matching services`;
  const options = filtered.map(service => {
    const rate = Number(service.customer_rate);
    const price = Number.isFinite(rate) && rate > 0 ? ` · ${formatRupees(rate)} / 1,000` : (currentUser ? " · Price unavailable" : " · Login to view price");
    return `<option value="${escapeHTML(service.id)}">${escapeHTML(service.name)}${escapeHTML(price)} · ID ${escapeHTML(service.id)}</option>`;
  }).join("");
  select.innerHTML = `<option value="">${filtered.length ? `Select from ${filtered.length} matching services` : "No matching services — change filters"}</option>${options}`;
  if (previous && filtered.some(service => String(service.id) === String(previous))) select.value = previous;
  else if (selectedService && filtered.some(service => String(service.id) === String(selectedService.id))) select.value = String(selectedService.id);
  else select.value = "";
}

function populateOrderServiceSelect() {
  updateOrderPickerOptions();
}

async function loadServices() {
  const list = $("services-list");
  if (!currentUser) {
    services = [];
    if (list) list.innerHTML = '<div class="empty">Please log in to browse the service catalogue and view INR prices.</div>';
    if ($("service-count")) $("service-count").textContent = "Sign in to view services";
    renderServices();
    return;
  }

  if (list) list.innerHTML = '<div class="empty">Loading services...</div>';

  try {
    const functionName = isAdmin
      ? "followbulk_admin_services_catalogue"
      : "followbulk_customer_services_catalogue";
    const { data, error } = await client.rpc(functionName);
    if (error) throw error;

    services = data || [];

    updateCategoryOptions();
    if (isAdmin) {
      populatePricingCategories();
      populatePricingServiceCategories();
    }

    renderServices();
    populateOrderServiceSelect();
  } catch (error) {
    if (list) list.innerHTML = '<div class="empty">Unable to load services. Please refresh and try again.</div>';
    if ($("service-count")) $("service-count").textContent = "Service catalogue unavailable";
    console.error("Secure service catalogue loading error:", error);
  }
}

/* CUSTOMER SELLING PRICES */

async function loadCustomerPrices() {
  if (!currentUser || isAdmin) return;

  try {
    const { data, error } = await client.rpc("followbulk_customer_services_catalogue");
    if (error) throw error;

    services = data || [];
    updateCategoryOptions();
    renderServices();
    populateOrderServiceSelect();

    if (selectedService) {
      selectedService = services.find(
        service => String(service.id) === String(selectedService.id)
      ) || null;

      if (selectedService) {
        const rateLabel = $("selected-service-rate");
        if (rateLabel) {
          rateLabel.textContent = Number.isFinite(Number(selectedService.customer_rate))
            ? formatRupees(selectedService.customer_rate)
            : "Price unavailable";
        }
        updateOrderEstimate();
        updateOrderFormAvailability();
      }
    }
  } catch (error) {
    console.error("Secure customer catalogue could not be loaded:", error);
    services = [];
    renderServices();
    populateOrderServiceSelect();
    if ($("service-count")) $("service-count").textContent = "Service catalogue unavailable";
  }
}

/* SERVICE CATEGORY FILTERS */

function updateCategoryOptions() {
  if (!$("platform-filter") || !$("category-filter")) return;
  const platform = $("platform-filter").value;

  const categories = [...new Set(
    services
      .filter(service =>
        platform === "all" || detectPlatform(service) === platform
      )
      .map(detectCategory)
  )].sort();

  const select = $("category-filter");
  const previous = select.value;

  select.innerHTML = '<option value="all">All categories</option>';

  categories.forEach(category => {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    select.appendChild(option);
  });

  if (categories.includes(previous)) {
    select.value = previous;
  }
}

function renderServices() {
  if (!$("services-list") || !$("service-search") || !$("platform-filter") || !$("category-filter")) return;
  const search = $("service-search").value.trim().toLowerCase();
  const platform = $("platform-filter").value;
  const category = $("category-filter").value;

  const filtered = services.filter(service => {
    const servicePlatform = detectPlatform(service);
    const serviceCategory = detectCategory(service);

    const searchable = [
      service.id,
      service.name,
      service.category,
      service.description,
      serviceCategory,
      servicePlatform
    ].join(" ").toLowerCase();

    return (
      (platform === "all" || servicePlatform === platform) &&
      (category === "all" || serviceCategory === category) &&
      searchable.includes(search)
    );
  });

  $("service-count").textContent =
    `Showing ${filtered.length} of ${services.length} services`;

  const list = $("services-list");

  if (!filtered.length) {
    list.innerHTML = '<div class="empty">No services found. Try another search or filter.</div>';
    return;
  }

  list.innerHTML = filtered.map(service => `
    <article class="service-row">
      <div class="service-info">
        <strong>${escapeHTML(service.name)}</strong>
        <div class="service-tags">
          <span>${escapeHTML(detectPlatform(service))}</span>
          <span>${escapeHTML(detectCategory(service))}</span>
        </div>
      </div>

      <div class="service-price">
        <strong>${
          Number.isFinite(Number(service.customer_rate))
            ? formatRupees(service.customer_rate)
            : "Login to view price"
        }</strong>
        <small>per 1,000</small>
      </div>

      <div class="service-limits">
        <small>Min: ${escapeHTML(service.min_quantity)}</small>
        <small>Max: ${escapeHTML(service.max_quantity)}</small>
      </div>

      <button class="btn btn-small select-service"
        data-id="${escapeHTML(service.id)}">
        Select
      </button>
    </article>
  `).join("");
}

function selectService(id) {
  selectedService = services.find(
    service => String(service.id) === String(id)
  );

  if (!selectedService) return;

  $("selected-service-name").value = selectedService.name;
  if ($("order-service-select")) $("order-service-select").value = String(selectedService.id);

  $("selected-service-rate").textContent =
    Number.isFinite(Number(selectedService.customer_rate))
      ? formatRupees(selectedService.customer_rate)
      : "Login to view price";

  $("selected-service-min").textContent = selectedService.min_quantity;
  $("selected-service-max").textContent = selectedService.max_quantity;

  const min = Number(selectedService.min_quantity);
  const max = Number(selectedService.max_quantity);
  const quantityInput = $("order-quantity");

  quantityInput.min = Number.isSafeInteger(min) && min > 0 ? String(min) : "1";
  quantityInput.max = Number.isSafeInteger(max) && max >= min ? String(max) : "";
  quantityInput.value = quantityInput.min;

  setMessage(
    "order-message",
    currentUser
      ? "Service selected. Enter your target URL and quantity."
      : "Service selected. Please log in before placing an order."
  );

  updateOrderEstimate();
  updateOrderFormAvailability();
  showCustomerView('order', false);

  $("order-now").scrollIntoView({
    behavior: "smooth",
    block: "center"
  });
}

function getOrderQuantityIssue() {
  if (!selectedService) return null;

  const quantityInput = $("order-quantity");
  const rawQuantity = quantityInput?.value ?? "";
  const quantity = Number(rawQuantity);
  const min = Number(selectedService.min_quantity);
  const max = Number(selectedService.max_quantity);

  if (rawQuantity.trim() === "" || !Number.isSafeInteger(quantity)) {
    return "Enter a whole-number quantity.";
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) {
    return "This service has invalid quantity limits. Please refresh the catalogue.";
  }
  if (quantity < min) {
    return `Minimum quantity for this service is ${min}.`;
  }
  if (quantity > max) {
    return `Maximum quantity for this service is ${max}.`;
  }
  return null;
}

function updateOrderFormAvailability() {
  const button = $("place-order-button");
  const urlInput = $("order-target-url");
  const quantityInput = $("order-quantity");

  if (!button || !urlInput || !quantityInput) return;

  const quantityIssue = getOrderQuantityIssue();
  const canOrder = Boolean(currentUser && !isAdmin && selectedService);
  button.disabled = !canOrder || Boolean(quantityIssue);
  urlInput.disabled = !currentUser || isAdmin;
  quantityInput.disabled = !canOrder;

  urlInput.placeholder = selectedService
    ? "Paste the link to your target post, profile or video"
    : "Choose a service first";
  quantityInput.placeholder = selectedService
    ? `Enter quantity (${selectedService.min_quantity}–${selectedService.max_quantity})`
    : "Choose a service first";
  quantityInput.setAttribute("aria-invalid", quantityIssue ? "true" : "false");

  const message = $("order-message");
  if (quantityIssue) {
    setMessage("order-message", quantityIssue, "warning");
  } else if (message && /^(Enter a whole-number quantity|Minimum quantity for this service|Maximum quantity for this service|This service has invalid quantity limits)/.test(message.textContent.trim())) {
    setMessage("order-message", currentUser
      ? "Quantity is valid. Enter your target URL and continue."
      : "Quantity is valid. Please log in before placing an order.");
  }
}

function updateOrderEstimate() {
  const estimate = $("order-estimated-total");
  if (!estimate) return;

  const rate = Number(selectedService?.customer_rate);
  const quantity = Number($("order-quantity")?.value);
  const quantityIssue = getOrderQuantityIssue();

  if (!selectedService || quantityIssue || !Number.isFinite(rate) || rate <= 0) {
    estimate.textContent = "—";
    updateOrderFormAvailability();
    return;
  }

  estimate.textContent = formatRupees(rate * quantity / 1000);
  updateOrderFormAvailability();
}

function createOrderIdempotencyKey() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }

  return "fb-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

function readPendingOrderRequest() {
  if (!currentUser) return null;
  if (pendingOrderRequest?.user_id === currentUser.id) return pendingOrderRequest;

  try {
    const raw = window.sessionStorage.getItem(PENDING_ORDER_SESSION_KEY);
    if (!raw) return null;

    const saved = JSON.parse(raw);
    if (
      saved?.user_id !== currentUser.id ||
      typeof saved.idempotency_key !== "string" ||
      saved.idempotency_key.length < 8 ||
      !Number.isSafeInteger(Number(saved.service_id)) ||
      !Number.isSafeInteger(Number(saved.quantity)) ||
      typeof saved.target_url !== "string"
    ) return null;

    return saved;
  } catch (_) {
    return null;
  }
}

function persistPendingOrderRequest(request) {
  pendingOrderRequest = request;
  pendingOrderIdempotencyKey = request.idempotency_key;
  try {
    window.sessionStorage.setItem(PENDING_ORDER_SESSION_KEY, JSON.stringify(request));
  } catch (error) {
    console.warn("Pending order could not be saved for this browser tab:", error);
  }
}

function clearPendingOrderRequest() {
  pendingOrderRequest = null;
  pendingOrderIdempotencyKey = null;
  try {
    window.sessionStorage.removeItem(PENDING_ORDER_SESSION_KEY);
  } catch (_) {}
}

function restorePendingOrderDraft() {
  if (!currentUser || isAdmin || !$("order-now")) return;

  const pending = readPendingOrderRequest();
  if (!pending) return;

  pendingOrderRequest = pending;
  pendingOrderIdempotencyKey = pending.idempotency_key;

  const service = services.find(item => String(item.id) === String(pending.service_id));
  if (!service) {
    setMessage(
      "order-message",
      "A previous order request is still awaiting confirmation. Its service is no longer in the active catalogue. Please contact Followbulk support and do not create the same order again."
    );
    return;
  }

  selectedService = service;
  const name = $("selected-service-name");
  const rate = $("selected-service-rate");
  const minLabel = $("selected-service-min");
  const maxLabel = $("selected-service-max");
  const quantityInput = $("order-quantity");
  const targetInput = $("order-target-url");
  const serviceSelect = $("order-service-select");

  if (name) name.value = service.name || "";
  if (rate) rate.textContent = Number.isFinite(Number(service.customer_rate))
    ? formatRupees(service.customer_rate)
    : "Login to view price";
  if (minLabel) minLabel.textContent = service.min_quantity;
  if (maxLabel) maxLabel.textContent = service.max_quantity;

  if (quantityInput) {
    quantityInput.min = String(service.min_quantity || 1);
    quantityInput.max = String(service.max_quantity || "");
    quantityInput.value = String(pending.quantity);
  }
  if (targetInput) targetInput.value = pending.target_url;
  if (serviceSelect) serviceSelect.value = String(service.id);

  updateOrderEstimate();
  showCustomerView("order", false);
  setMessage(
    "order-message",
    "A previous request is awaiting confirmation. Its original service, target and quantity have been restored. Retry only this same request; do not change its details or create a new order."
  );
  const button = $("place-order-button");
  if (button) button.textContent = "Retry same request";
}

async function submitOrder(event) {
  event.preventDefault();

  if (!currentUser) {
    setMessage("order-message", "Please log in before placing an order.");
    openAuth("login");
    return;
  }

  if (isAdmin) {
    setMessage("order-message", "Orders can only be placed from a customer account. Please log out and sign in with your customer account.");
    return;
  }

  if (!selectedService) {
    setMessage("order-message", "Please select a service from the catalogue first.");
    return;
  }

  const quantity = Number($("order-quantity").value);
  const targetUrl = $("order-target-url").value.trim();
  const min = Number(selectedService.min_quantity);
  const max = Number(selectedService.max_quantity);
  const customerRate = Number(selectedService.customer_rate);

  if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity < min || quantity > max) {
    setMessage("order-message", `Enter a whole-number quantity between ${min} and ${max}.`);
    return;
  }

  if (!Number.isFinite(customerRate) || customerRate <= 0) {
    setMessage("order-message", "The selling price is unavailable. Refresh the catalogue and try again.");
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch (_) {
    setMessage("order-message", "Enter a valid target URL, including https://");
    return;
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol) || targetUrl.length > 2000) {
    setMessage("order-message", "Enter a valid http or https target URL (maximum 2,000 characters).");
    return;
  }

  const button = $("place-order-button");
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = "Submitting order...";
  setMessage("order-message", "Checking your login and submitting your order...");

  // Store the request key and exact payload before sending. sessionStorage
  // survives a page refresh in this tab but is scoped to the signed-in customer.
  const requestDetails = {
    user_id: currentUser.id,
    service_id: Number(selectedService.id),
    service_name: selectedService.name || "",
    quantity,
    target_url: targetUrl
  };
  const savedPendingRequest = readPendingOrderRequest();

  if (savedPendingRequest) {
    const isSameRequest =
      Number(savedPendingRequest.service_id) === requestDetails.service_id &&
      Number(savedPendingRequest.quantity) === requestDetails.quantity &&
      savedPendingRequest.target_url === requestDetails.target_url;

    if (!isSameRequest) {
      restorePendingOrderDraft();
      setMessage(
        "order-message",
        "A previous order is still unresolved. Followbulk restored its original details. Retry that same request or contact support before placing a different order."
      );
      button.disabled = false;
      button.textContent = "Retry same request";
      return;
    }

    persistPendingOrderRequest(savedPendingRequest);
  } else {
    persistPendingOrderRequest({
      ...requestDetails,
      idempotency_key: createOrderIdempotencyKey()
    });
  }

  try {
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;

    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      clearPendingOrderRequest();
      setMessage("order-message", "Your login session has expired. Please log in again.");
      openAuth("login");
      return;
    }

    const response = await fetch(`${SUPABASE_URL}/functions/v1/gcsmm-place-order`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "apikey": SUPABASE_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        service_id: Number(selectedService.id),
        quantity,
        target_url: targetUrl,
        idempotency_key: pendingOrderIdempotencyKey
      })
    });

    const result = await response.json().catch(() => ({}));

    if (result.pending) {
      setMessage(
        "order-message",
        `${result.message || "Your order is awaiting provider verification."} Order reference: ${result.order_id || "available in your order records"}. Do not submit a new order for this request.`
      );
      await Promise.all([loadWalletBalance(), isAdmin ? loadAdminOrders() : loadCustomerDashboardStats()]);
      return;
    }

    if (result.refunded) {
      clearPendingOrderRequest();
      setMessage("order-message", `${result.message || "The provider rejected the order and your wallet was refunded."} Reference: ${result.order_id || "—"}`, "success");
      await Promise.all([loadWalletBalance(), isAdmin ? loadAdminOrders() : loadCustomerDashboardStats()]);
      return;
    }

    if (response.ok && result.success) {
      const existingOrder = result.order || {};

      if (result.existing && !existingOrder.provider_order_id) {
        setMessage(
          "order-message",
          "This request already exists but its provider reference is not yet confirmed. Order reference: " +
            (existingOrder.id || "—") +
            ". Please do not create another request for the same order."
        );
      } else {
        clearPendingOrderRequest();
        setMessage(
          "order-message",
          `${result.message || "Your order was successfully submitted."} Order reference: ${existingOrder.id || "—"}. Provider reference: ${existingOrder.provider_order_id || "pending"}.`,
          "success"
        );
        $("order-target-url").value = "";
        $("order-quantity").value = $("order-quantity").min || "1";
        updateOrderEstimate();
      }

      await Promise.all([
        loadWalletBalance(),
        isAdmin ? Promise.all([loadAdminOrders(), loadAdminStats()]) : loadCustomerDashboardStats()
      ]);
      return;
    }

    // Server errors and unusual 202 responses may follow a committed order.
    // Preserve the key for these ambiguous outcomes so a retry cannot duplicate it.
    if (response.status >= 500 || response.status === 202) {
      setMessage(
        "order-message",
        "The server could not confirm the final result. Your original request key and details have been saved in this tab. Retry only this same request; do not create a new order."
      );
    } else {
      clearPendingOrderRequest();
      setMessage("order-message", result.message || `Order could not be submitted (HTTP ${response.status}). Please review your details and try again.`);
    }

    if (response.status === 401) {
      await refreshSession();
      openAuth("login");
    }

    await Promise.all([loadWalletBalance(), isAdmin ? loadAdminOrders() : loadCustomerDashboardStats()]);

  } catch (error) {
    console.error("Followbulk order submission error:", error);
    setMessage(
      "order-message",
      "We could not confirm the server response. Do not create a new order. You can press the button again to safely retry this same request."
    );
  } finally {
    button.disabled = !(currentUser && selectedService);
    button.textContent = pendingOrderIdempotencyKey ? "Retry same request" : originalLabel;
  }
}

/* CUSTOMER WALLET */

async function submitTopup(event) {
  event.preventDefault();

  if (!currentUser) {
    setMessage("topup-message", "Please login before submitting a top-up request.");
    return;
  }

  if (isAdmin) {
    setMessage("topup-message", "Wallet top-ups can only be submitted from a customer account. Please log out and sign in with your customer account.");
    return;
  }

  const amount = Number($("topup-amount").value);
  const utr = $("topup-utr").value.trim();

  if (!Number.isFinite(amount) || amount <= 0) {
    setMessage("topup-message", "Enter a valid amount.");
    return;
  }

  if (!utr) {
    setMessage("topup-message", "Enter your UPI payment reference.");
    return;
  }

  const button = $("topup-form").querySelector("button");
  button.disabled = true;
  button.textContent = "Submitting...";

  try {
    const { error } = await client
      .from("wallet_requests")
      .insert({
        user_id: currentUser.id,
        amount,
        utr_reference: utr,
        status: "pending"
      });

    if (error) throw error;

    setMessage("topup-message", "Request submitted for manual verification.", "success");

    $("topup-form").reset();
    await Promise.all([loadWalletRequests(), loadCustomerDashboardStats()]);

  } catch (error) {
    const duplicateReference =
      error?.code === "23505" ||
      /duplicate key value violates unique constraint/i.test(String(error?.message || ""));

    if (duplicateReference) {
      setMessage(
        "topup-message",
        "This payment reference appears to have been submitted already. Check your top-up history and do not submit the same payment again."
      );
      await loadWalletRequests();
    } else {
      setMessage("topup-message", error.message || "Unable to submit request.");
    }
  } finally {
    button.disabled = !currentUser || isAdmin;
    button.textContent = "Submit top-up request";
  }
}

async function loadWalletRequests() {
  if (!currentUser) return;

  const holder = $("wallet-requests");
  holder.textContent = "Loading requests...";

  try {
    const { data, error } = await client
      .from("wallet_requests")
      .select("id,amount,utr_reference,status,created_at,admin_note")
      .eq("user_id", currentUser.id)
      .order("created_at", { ascending: false })
      .limit(10);

    if (error) throw error;

    if (!data?.length) {
      holder.textContent = "No top-up requests yet.";
      return;
    }

    holder.innerHTML = data.map(request => `
      <div class="request-row">
        <div>
          <strong>${formatRupees(request.amount)}</strong>
          <small>
            ${escapeHTML(request.utr_reference)}
            · ${formatDate(request.created_at)}
          </small>

          ${request.admin_note
            ? `<small>Admin note: ${escapeHTML(request.admin_note)}</small>`
            : ""}
        </div>

        <span class="request-status ${escapeHTML(request.status)}">
          ${escapeHTML(request.status)}
        </span>
      </div>
    `).join("");

  } catch (error) {
    holder.textContent = "Unable to load your requests.";
    console.error("Wallet request error:", error);
  }
}

async function loadWalletBalance() {
  if (!currentUser) return;

  try {
    const { data, error } = await client.rpc("wallet_balance");

    if (error) throw error;

    const formattedBalance = formatRupees(data);
    $("customer-balance").textContent = formattedBalance;
    $("customer-dashboard-balance").textContent = formattedBalance;
    $("customer-balance-message").textContent = "Balance from your wallet ledger.";

  } catch (error) {
    $("customer-balance").textContent = "Unavailable";
    $("customer-dashboard-balance").textContent = "Unavailable";
    $("customer-balance-message").textContent = "Balance could not be loaded.";

    console.error("Wallet balance error:", error);
  }
}

/* ADMIN DASHBOARD */

async function loadAdminDashboard() {
  if (!currentUser || !isAdmin) return;

  setLoading("admin-wallet-list", "Loading wallet requests...");

  // Load only the overview and wallet queue at sign-in.
  // Customer and order histories are loaded when their workspaces are opened.
  await Promise.all([
    loadAdminStats(),
    loadAdminWalletRequests()
  ]);
}

async function loadAdminStats() {
  try {
    const results = await Promise.all([
      client.from("profiles").select("id", { count: "exact", head: true }).eq("role", "customer"),
      client.from("orders").select("id", { count: "exact", head: true }),
      client.from("wallet_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      client.rpc("followbulk_admin_services_catalogue")
    ]);

    const [customers, orders, pending, serviceCatalogue] = results;

    if (customers.error) throw customers.error;
    if (orders.error) throw orders.error;
    if (pending.error) throw pending.error;
    if (serviceCatalogue.error) throw serviceCatalogue.error;

    $("admin-customer-count").textContent = customers.count ?? 0;
    $("admin-order-count").textContent = orders.count ?? 0;
    $("admin-pending-count").textContent = pending.count ?? 0;
    $("admin-service-count").textContent = (serviceCatalogue.data || []).length;

  } catch (error) {
    setMessage("admin-message", "Some dashboard statistics could not be loaded: " + error.message);
    console.error("Admin stats error:", error);
  }
}

async function loadAdminWalletRequests() {
  if (!isAdmin) return;

  const holder = $("admin-wallet-list");

  try {
    const [pendingRequests, recentReviewedRequests] = await Promise.all([
      fetchAllAdminRows(() => client.from("wallet_requests")
        .select("id,user_id,amount,utr_reference,status,created_at,admin_note")
        .eq("status", "pending")
        .order("created_at", { ascending: false }).order("id", { ascending: true })),
      (async () => {
        const result = await client.from("wallet_requests")
          .select("id,user_id,amount,utr_reference,status,created_at,admin_note")
          .neq("status", "pending")
          .order("created_at", { ascending: false }).order("id", { ascending: true })
          .range(0, 99);
        if (result.error) throw result.error;
        return result.data || [];
      })()
    ]);
    const data = [...pendingRequests, ...recentReviewedRequests]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    if (!data.length) {
      holder.textContent = "No wallet requests found.";
      return;
    }

    const userIds = [...new Set(data.map(item => item.user_id))];

    let profiles = [];
    for (let index = 0; index < userIds.length; index += 200) {
      const idBatch = userIds.slice(index, index + 200);
      const profileBatch = await fetchAllAdminRows(() => client.from("profiles")
        .select("id,email,full_name").in("id", idBatch).order("id", { ascending: true }));
      profiles.push(...profileBatch);
    }
    const profileMap = new Map(profiles.map(profile => [profile.id, profile]));

    holder.innerHTML = data.map(request => {
      const profile = profileMap.get(request.user_id) || {};
      const pending = request.status === "pending";

      return `
        <div class="admin-request-row">
          <div class="admin-request-details">
            <strong>
              ${formatRupees(request.amount)}
              · ${escapeHTML(profile.full_name || profile.email || "Customer")}
            </strong>
            <small>Email: ${escapeHTML(profile.email || "Not available")}</small>
            <small>UTR: ${escapeHTML(request.utr_reference)}</small>
            <small>Submitted: ${formatDate(request.created_at)}</small>
            <span class="request-status ${escapeHTML(request.status)}">${escapeHTML(request.status)}</span>
            ${request.admin_note ? `<small>Note: ${escapeHTML(request.admin_note)}</small>` : ""}
          </div>

          ${pending ? `
            <div class="admin-actions">
              <button class="btn btn-small approve-wallet" data-id="${escapeHTML(request.id)}">Approve</button>
              <button class="btn btn-small btn-danger reject-wallet" data-id="${escapeHTML(request.id)}">Reject</button>
            </div>
          ` : ""}
        </div>
      `;
    }).join("");

  } catch (error) {
    holder.textContent = "Unable to load wallet requests: " + error.message;
    console.error("Admin wallet error:", error);
  }
}


async function approveWalletRequest(requestId) {
  if (!isAdmin) return;

  const confirmed = confirm(
    "Approve this wallet request?\n\nOnly approve after independently verifying the payment in your UPI app."
  );

  if (!confirmed) return;

  setMessage("admin-message", "Processing approval...");

  try {
    const { error } = await client.rpc("approve_wallet_request", {
      p_request_id: requestId,
      p_admin_note: "Payment manually verified by administrator."
    });

    if (error) throw error;

    showToast("Wallet request approved.");
    setMessage("admin-message", "Request approved and ledger credit recorded.", "success");

    await Promise.all([loadAdminWalletRequests(), loadAdminStats()]);

  } catch (error) {
    setMessage("admin-message", "Approval failed: " + error.message);
    console.error("Approval error:", error);
  }
}

async function rejectWalletRequest(requestId) {
  if (!isAdmin) return;

  const note = prompt("Enter a reason for rejecting this request:");

  if (note === null) return;

  if (!note.trim()) {
    showToast("Please enter a rejection reason.");
    return;
  }

  setMessage("admin-message", "Processing rejection...");

  try {
    const { data, error } = await client.rpc("reject_wallet_request", {
      p_request_id: requestId,
      p_admin_note: note.trim()
    });

    if (error) throw error;
    if (!data) throw new Error("The database did not confirm the rejection.");

    showToast("Wallet request rejected.");
    setMessage("admin-message", "Request rejected.", "success");

    await Promise.all([loadAdminWalletRequests(), loadAdminStats()]);

  } catch (error) {
    setMessage("admin-message", "Rejection failed: " + error.message);
    console.error("Rejection error:", error);
  }
}

/* ADMIN TRANSACTIONS AND PAYMENT RECONCILIATION */
function getTopupReconciliation(request, ledgerRows) {
  const matching = ledgerRows.filter(entry =>
    entry.user_id === request.user_id &&
    String(entry.entry_type || "").toLowerCase() === "credit" &&
    String(entry.reference_type || "").toLowerCase() === "wallet_request" &&
    String(entry.reference_id || "") === String(request.id)
  );
  const matchingAmount = matching.filter(entry =>
    Math.abs((Number(entry.amount) || 0) - (Number(request.amount) || 0)) < 0.01
  );
  let state = "pending";
  let label = "Awaiting review";
  let detail = "No wallet credit should be created until payment is independently verified.";
  if (request.status === "rejected" && matching.length === 0) {
    state = "rejected";
    label = "Rejected";
    detail = request.admin_note || "Request was rejected; no credit expected.";
  } else if (request.status === "pending" && matching.length > 0) {
    state = "issue";
    label = "Credit before approval";
    detail = "A wallet credit references this request while the request is still pending. Investigate before taking action.";
  } else if (request.status === "rejected" && matching.length > 0) {
    state = "issue";
    label = "Credit on rejected request";
    detail = "A wallet credit references a request marked rejected. Review the payment and ledger records.";
  } else if (request.status === "approved" && matching.length === 1 && matchingAmount.length === 1) {
    state = "matched";
    label = "Matched ledger credit";
    detail = "One credit matches the customer, request reference and amount.";
  } else if (request.status === "approved") {
    state = "issue";
    if (matching.length > 1) {
      label = "Multiple matching credits";
      detail = "More than one wallet credit references this top-up request. Review the ledger.";
    } else if (matching.length === 1 && matchingAmount.length === 0) {
      label = "Amount mismatch";
      detail = "A credit references this request, but its amount differs from the submitted request.";
    } else {
      label = "Missing ledger credit";
      detail = "The request is approved, but no matching wallet credit was found.";
    }
  }
  return { request, matching, state, label, detail };
}

function renderAdminTopupReconciliation() {
  const holder = $("admin-reconcile-list");
  if (!holder) return;
  const query = String($("admin-reconcile-search")?.value || "").trim().toLowerCase();
  const filter = String($("admin-reconcile-status")?.value || "all").toLowerCase();
  const rows = adminTopupReconciliationRows.filter(row => {
    const request = row.request;
    const profile = adminFinanceProfiles.get(request.user_id) || {};
    const haystack = [profile.full_name, profile.email, request.utr_reference, request.id, request.amount, request.admin_note].join(" ").toLowerCase();
    return (filter === "all" || row.state === filter) && (!query || haystack.includes(query));
  });
  const count = $("admin-reconcile-result-count");
  if (count) count.textContent = "Showing " + rows.length + " of " + adminTopupReconciliationRows.length + " top-up requests.";
  if (!rows.length) {
    holder.className = "empty";
    holder.textContent = adminTopupReconciliationRows.length ? "No top-up requests match these filters." : "No wallet top-up requests found.";
    return;
  }
  holder.className = "admin-finance-list";
  holder.innerHTML = rows.map(row => {
    const request = row.request;
    const profile = adminFinanceProfiles.get(request.user_id) || {};
    const statusClass = row.state === "matched" ? "matched" : row.state === "issue" ? "issue" : row.state === "pending" ? "pending" : "rejected";
    const ledger = row.matching[0];
    return '<article class="admin-finance-row"><div class="admin-finance-row-main"><strong>' +
      formatRupees(request.amount) + ' · ' + escapeHTML(profile.full_name || profile.email || "Customer") +
      '</strong><small>' + escapeHTML(profile.email || "Email unavailable") +
      '</small><small>UTR / payment reference: ' + escapeHTML(request.utr_reference || "Not supplied") +
      '</small><small>Request: ' + escapeHTML(request.id) +
      '</small><small>Submitted: ' + formatDate(request.created_at) +
      '</small>' + (request.admin_note ? '<small>Admin note: ' + escapeHTML(request.admin_note) + '</small>' : '') +
      (ledger ? '<small>Ledger entry: ' + escapeHTML(ledger.id) + ' · ' + formatDate(ledger.created_at) + '</small>' : '') +
      '<small>' + escapeHTML(row.detail) + '</small></div><span class="admin-reconcile-badge ' +
      statusClass + '">' + escapeHTML(row.label) + '</span></article>';
  }).join("");
}

function renderAdminWalletLedger() {
  const holder = $("admin-ledger-list");
  if (!holder) return;
  const query = String($("admin-ledger-search")?.value || "").trim().toLowerCase();
  const typeFilter = String($("admin-ledger-type")?.value || "all").toLowerCase();
  const rows = adminWalletLedgerRows.filter(entry => {
    const profile = adminFinanceProfiles.get(entry.user_id) || {};
    const type = String(entry.entry_type || "").toLowerCase();
    const haystack = [profile.full_name, profile.email, entry.description, entry.reference_type, entry.reference_id, entry.id, entry.amount].join(" ").toLowerCase();
    return (typeFilter === "all" || type === typeFilter) && (!query || haystack.includes(query));
  });
  const count = $("admin-ledger-result-count");
  if (count) count.textContent = "Showing " + rows.length + " of " + adminWalletLedgerRows.length + " ledger entries.";
  if (!rows.length) {
    holder.className = "empty";
    holder.textContent = adminWalletLedgerRows.length ? "No ledger entries match these filters." : "No wallet ledger entries found.";
    return;
  }
  holder.className = "admin-finance-list";
  holder.innerHTML = rows.map(entry => {
    const profile = adminFinanceProfiles.get(entry.user_id) || {};
    const type = String(entry.entry_type || "adjustment").toLowerCase();
    const rawAmount = Number(entry.amount) || 0;
    const signedAmount = type === "debit" ? -Math.abs(rawAmount) : (type === "adjustment" ? rawAmount : Math.abs(rawAmount));
    const amountText = (signedAmount < 0 ? "−" : "+") + formatRupees(Math.abs(signedAmount));
    const typeClass = ["credit", "debit", "refund", "adjustment"].includes(type) ? type : "adjustment";
    return '<article class="admin-finance-row"><div class="admin-finance-row-main"><strong>' +
      escapeHTML(profile.full_name || profile.email || "Customer") +
      '</strong><small>' + escapeHTML(profile.email || "Email unavailable") +
      '</small><small>' + escapeHTML(entry.description || "Wallet " + type) +
      '</small><small>' + formatDate(entry.created_at) + ' · ' + escapeHTML(type) +
      '</small><small>Reference: ' + escapeHTML(entry.reference_type || "—") + ' · ' + escapeHTML(entry.reference_id || "—") +
      '</small><small>Entry ID: ' + escapeHTML(entry.id) +
      '</small></div><div class="admin-finance-amount ' + typeClass + '">' + amountText + '</div></article>';
  }).join("");
}

async function loadAdminTransactions() {
  if (!currentUser || !isAdmin) return;
  const reconciliationHolder = $("admin-reconcile-list");
  const ledgerHolder = $("admin-ledger-list");
  if (reconciliationHolder) reconciliationHolder.textContent = "Loading top-up reconciliation...";
  if (ledgerHolder) ledgerHolder.textContent = "Loading wallet ledger...";
  setMessage("admin-transaction-message", "Reading wallet records. No balances will be changed.");
  try {
    const [financeProfiles, walletRequests, financeLedger] = await Promise.all([
      fetchAllAdminRows(() => client.from("profiles").select("id,email,full_name,role")
        .order("id", { ascending: true })),
      fetchAllAdminRows(() => client.from("wallet_requests")
        .select("id,user_id,amount,utr_reference,status,created_at,admin_note")
        .order("created_at", { ascending: false }).order("id", { ascending: true })),
      fetchAllAdminRows(() => client.from("wallet_ledger")
        .select("id,user_id,amount,entry_type,reference_type,reference_id,description,created_at")
        .order("created_at", { ascending: false }).order("id", { ascending: true }))
    ]);
    adminFinanceProfiles = new Map(financeProfiles.map(profile => [profile.id, profile]));
    adminWalletLedgerRows = financeLedger;
    const requestIds = walletRequests.map(request => request.id);
    let topupCreditRows = [];
    for (let index = 0; index < requestIds.length; index += 200) {
      const requestIdBatch = requestIds.slice(index, index + 200);
      const creditBatch = await fetchAllAdminRows(() => client.from("wallet_ledger")
        .select("id,user_id,amount,entry_type,reference_type,reference_id,description,created_at")
        .in("reference_id", requestIdBatch)
        .eq("reference_type", "wallet_request")
        .eq("entry_type", "credit")
        .order("created_at", { ascending: false }).order("id", { ascending: true }));
      topupCreditRows.push(...creditBatch);
    }
    adminTopupReconciliationRows = walletRequests.map(request =>
      getTopupReconciliation(request, topupCreditRows)
    );
    const matched = adminTopupReconciliationRows.filter(row => row.state === "matched").length;
    const pending = adminTopupReconciliationRows.filter(row => row.state === "pending").length;
    const issues = adminTopupReconciliationRows.filter(row => row.state === "issue").length;
    if ($("admin-ledger-count")) $("admin-ledger-count").textContent = adminWalletLedgerRows.length.toLocaleString("en-IN");
    if ($("admin-reconciled-count")) $("admin-reconciled-count").textContent = matched.toLocaleString("en-IN");
    if ($("admin-reconcile-pending")) $("admin-reconcile-pending").textContent = pending.toLocaleString("en-IN");
    if ($("admin-reconcile-issues")) $("admin-reconcile-issues").textContent = issues.toLocaleString("en-IN");
    renderAdminTopupReconciliation();
    renderAdminWalletLedger();
    setMessage("admin-transaction-message", "All available finance records loaded in batches. Reconciliation compares request IDs, customer IDs and exact amounts. Read-only; no balances changed.", "success");
  } catch (error) {
    if (reconciliationHolder) {
      reconciliationHolder.className = "empty";
      reconciliationHolder.textContent = "Unable to load top-up reconciliation: " + error.message;
    }
    if (ledgerHolder) {
      ledgerHolder.className = "empty";
      ledgerHolder.textContent = "Unable to load wallet ledger: " + error.message;
    }
    setMessage("admin-transaction-message", "Finance records could not be loaded: " + error.message);
    console.error("Admin transaction workspace error:", error);
  }
}

/* ADMIN CUSTOMERS */

function renderAdminCustomers() {
  const holder = $("admin-customer-list");
  if (!holder) return;
  const query = String($("admin-customer-search")?.value || "").trim().toLowerCase();
  const filtered = adminCustomerRows.filter(profile =>
    [profile.full_name, profile.email, profile.id].join(" ").toLowerCase().includes(query)
  );
  const count = $("admin-customer-result-count");
  if (count) count.textContent = `Showing ${filtered.length} of ${adminCustomerRows.length} customer accounts. Order totals reflect the full order history loaded in batches.`;
  if (!adminCustomerRows.length) {
    holder.className = "empty";
    holder.textContent = "No customer accounts found.";
    return;
  }
  if (!filtered.length) {
    holder.className = "empty";
    holder.textContent = "No customers match your search.";
    return;
  }
  holder.className = "admin-customer-directory";
  holder.innerHTML = filtered.map(profile => {
    const stats = profile._stats || { total: 0, completed: 0, pending: 0, failed: 0, spend: 0, orders: [] };
    const wallet = profile._wallet || { balance: null, transactions: [], pendingTopupCount: 0, pendingTopupAmount: 0 };
    const recentOrders = stats.orders.slice(0, 5);
    const transactions = wallet.transactions.slice(0, 10);
    const walletBalance = wallet.balance === null ? "Unavailable" : formatRupees(wallet.balance);
    return `
      <article class="admin-customer-card">
        <div class="admin-customer-heading">
          <div>
            <strong>${escapeHTML(profile.full_name || "Unnamed customer")}</strong>
            <small>${escapeHTML(profile.email || "Email unavailable")}</small>
            <small>Joined: ${formatDate(profile.created_at)}</small>
            <small>Account: ${escapeHTML(String(profile.id || "").slice(0, 8))}…</small>
          </div>
          <span class="request-status">${escapeHTML(profile.role || "customer")}</span>
        </div>
        <div class="admin-customer-metrics">
          <div><strong>${stats.total}</strong><small>Total orders</small></div>
          <div><strong>${stats.completed}</strong><small>Completed</small></div>
          <div><strong>${stats.pending}</strong><small>Active / pending</small></div>
          <div><strong>${stats.failed}</strong><small>Failed / cancelled / partial</small></div>
          <div><strong>${stats.spend === null ? "Unavailable" : formatRupees(stats.spend)}</strong><small>Net recorded order spend</small></div>
          <div><strong>${escapeHTML(walletBalance)}</strong><small>Current wallet balance</small></div>
        </div>
        <div class="admin-customer-wallet-note">
          Pending top-ups: <strong>${wallet.topupsAvailable ? wallet.pendingTopupCount : "Unavailable"}</strong>
          · Requested: <strong>${wallet.topupsAvailable ? formatRupees(wallet.pendingTopupAmount) : "Unavailable"}</strong>
        </div>
        <details class="admin-customer-history">
          <summary>View recent orders (${stats.orders.length})</summary>
          ${recentOrders.length ? recentOrders.map(order => `
            <div class="admin-customer-order">
              <div><strong>${escapeHTML(order.service_name || "Service order")}</strong><small>${formatDate(order.created_at)} · Qty ${escapeHTML(order.quantity ?? "—")}</small></div>
              <div><strong>${formatRupees(order.charge)}</strong><small>${escapeHTML(order.status || "pending")}</small></div>
            </div>
          `).join("") : '<p class="admin-customer-empty">No orders placed yet.</p>'}
        </details>
        <details class="admin-customer-history">
          <summary>View wallet transactions (${wallet.transactions.length})</summary>
          ${!wallet.transactionsAvailable ? '<p class="admin-customer-empty">Wallet transaction history is unavailable. Check admin ledger access.</p>' : (transactions.length ? transactions.map(entry => {
            const type = String(entry.entry_type || "adjustment").toLowerCase();
            const rawAmount = Number(entry.amount) || 0;
            const signedAmount = type === "debit" ? -Math.abs(rawAmount) : (type === "adjustment" ? rawAmount : Math.abs(rawAmount));
            const amountLabel = (signedAmount < 0 ? "−" : "+") + formatRupees(Math.abs(signedAmount));
            return `
              <div class="admin-customer-order admin-wallet-transaction">
                <div><strong>${escapeHTML(entry.description || (type.charAt(0).toUpperCase() + type.slice(1)))}</strong><small>${formatDate(entry.created_at)} · ${escapeHTML(type)}${entry.reference_type ? " · " + escapeHTML(entry.reference_type) : ""}</small></div>
                <div><strong>${amountLabel}</strong><small>${escapeHTML(entry.reference_id || "")}</small></div>
              </div>
            `;
          }).join("") : '<p class="admin-customer-empty">No wallet ledger transactions found.</p>')}
        </details>
      </article>
    `;
  }).join("");
}

async function fetchAllAdminRows(buildQuery, pageSize = 500) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const result = await buildQuery().range(offset, offset + pageSize - 1);
    if (result.error) throw result.error;
    const batch = result.data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
}

async function loadAdminCustomers() {
  if (!isAdmin) return;
  const holder = $("admin-customer-list");
  if (!holder) return;
  holder.textContent = "Loading customer activity and wallet data...";
  try {
    const [profiles, allOrders] = await Promise.all([
      fetchAllAdminRows(() => client.from("profiles").select("id,email,full_name,role,created_at")
        .eq("role", "customer").order("created_at", { ascending: false }).order("id", { ascending: true })),
      fetchAllAdminRows(() => client.from("orders").select("id,user_id,service_name,quantity,charge,status,created_at")
        .order("created_at", { ascending: false }).order("id", { ascending: true }))
    ]);
    const ids = profiles.map(profile => profile.id);
    const orderMap = new Map();
    allOrders.forEach(order => {
      if (!orderMap.has(order.user_id)) orderMap.set(order.user_id, []);
      orderMap.get(order.user_id).push(order);
    });

    const customerOrderIds = allOrders.map(order => order.id).filter(Boolean);
    const refundTotals = new Map();
    let refundsAvailable = true;
    if (customerOrderIds.length) {
      try {
        for (let index = 0; index < customerOrderIds.length; index += 200) {
          const idBatch = customerOrderIds.slice(index, index + 200).map(String);
          const refundRows = await fetchAllAdminRows(() => client.from("wallet_ledger")
            .select("reference_id,amount")
            .eq("reference_type", "order")
            .eq("entry_type", "refund")
            .in("reference_id", idBatch));
          refundRows.forEach(row => {
            const key = String(row.reference_id);
            refundTotals.set(key, (refundTotals.get(key) || 0) + (Number(row.amount) || 0));
          });
        }
      } catch (refundError) {
        refundsAvailable = false;
        console.warn("Admin customer refund totals unavailable:", refundError);
      }
    }

    let ledgerRows = [];
    let pendingTopups = [];
    let ledgerAvailable = true;
    let topupsAvailable = true;
    if (ids.length) {
      try {
        for (let index = 0; index < ids.length; index += 200) {
          const idBatch = ids.slice(index, index + 200);
          const batchRows = await fetchAllAdminRows(() => client.from("wallet_ledger")
            .select("id,user_id,amount,entry_type,reference_type,reference_id,description,created_at")
            .in("user_id", idBatch)
            .order("created_at", { ascending: false }).order("id", { ascending: true }));
          ledgerRows.push(...batchRows);
        }
      } catch (ledgerError) {
        ledgerAvailable = false;
        console.warn("Admin wallet ledger history unavailable:", ledgerError);
      }
      try {
        for (let index = 0; index < ids.length; index += 200) {
          const idBatch = ids.slice(index, index + 200);
          const batchRows = await fetchAllAdminRows(() => client.from("wallet_requests")
            .select("id,user_id,amount,status,created_at")
            .in("user_id", idBatch)
            .eq("status", "pending")
            .order("created_at", { ascending: false }).order("id", { ascending: true }));
          pendingTopups.push(...batchRows);
        }
      } catch (topupError) {
        topupsAvailable = false;
        console.warn("Pending top-up summary unavailable:", topupError);
      }
    }

    const ledgerMap = new Map();
    ledgerRows.forEach(entry => {
      if (!ledgerMap.has(entry.user_id)) ledgerMap.set(entry.user_id, []);
      ledgerMap.get(entry.user_id).push(entry);
    });
    const topupMap = new Map();
    pendingTopups.forEach(request => {
      if (!topupMap.has(request.user_id)) topupMap.set(request.user_id, []);
      topupMap.get(request.user_id).push(request);
    });

    const enrichedProfiles = await Promise.all(profiles.map(async profile => {
      let balance = null;
      try {
        const result = await client.rpc("wallet_balance", { p_user_id: profile.id });
        if (result.error) throw result.error;
        const parsed = Number(result.data);
        if (!Number.isFinite(parsed)) throw new Error("Wallet balance returned a non-numeric value.");
        balance = parsed;
      } catch (error) {
        console.warn("Admin customer wallet balance unavailable:", profile.id, error);
      }
      const orders = orderMap.get(profile.id) || [];
      const statuses = orders.map(order => String(order.status || "pending").toLowerCase());
      const requests = topupMap.get(profile.id) || [];
      return {
        ...profile,
        _stats: {
          total: orders.length,
          completed: statuses.filter(status => status === "completed").length,
          pending: statuses.filter(status => ["pending", "processing", "in_progress"].includes(status)).length,
          failed: statuses.filter(status => ["failed", "cancelled", "partial"].includes(status)).length,
          spend: refundsAvailable ? orders.reduce((sum, order) => {
            const gross = Number(order.charge) || 0;
            const refunded = refundTotals.get(String(order.id)) || 0;
            return sum + Math.max(0, gross - refunded);
          }, 0) : null,
          orders
        },
        _wallet: {
          balance,
          transactions: ledgerMap.get(profile.id) || [],
          transactionsAvailable: ledgerAvailable,
          topupsAvailable,
          pendingTopupCount: requests.length,
          pendingTopupAmount: requests.reduce((sum, request) => sum + (Number(request.amount) || 0), 0)
        }
      };
    }));
    adminCustomerRows = enrichedProfiles;
    renderAdminCustomers();
  } catch (error) {
    holder.textContent = "Unable to load customer activity: " + error.message;
    console.error("Admin customer activity error:", error);
  }
}


/* ADMIN ACTIVITY LOG */
async function loadAdminActivityLog() {
  if (!currentUser || !isAdmin) return;
  const holder = $("admin-activity-list");
  const count = $("admin-activity-count");
  if (!holder) return;
  holder.textContent = "Loading administrator activity...";
  try {
    const { data, error } = await client.from("admin_activity_log")
      .select("id,actor_id,action,entity_type,entity_id,summary,before_data,after_data,created_at")
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(200);
    if (error) throw error;
    const rows = data || [];
    if (count) count.textContent = rows.length.toLocaleString("en-IN") + " recent events";
    if (!rows.length) {
      holder.className = "empty";
      holder.textContent = "No administrator changes have been recorded yet. New supported changes will appear here.";
      return;
    }
    holder.className = "admin-finance-list";
    holder.innerHTML = rows.map(entry => {
      const details = [];
      if (entry.before_data && Object.keys(entry.before_data).length) details.push("Before: " + JSON.stringify(entry.before_data));
      if (entry.after_data && Object.keys(entry.after_data).length) details.push("After: " + JSON.stringify(entry.after_data));
      return '<article class="admin-finance-row"><div class="admin-finance-row-main">' +
        '<strong>' + escapeHTML(entry.summary || entry.action) + '</strong>' +
        '<small>' + escapeHTML(entry.entity_type || "record") + ' · ' + escapeHTML(entry.entity_id || "—") + '</small>' +
        '<small>Administrator ID: ' + escapeHTML(entry.actor_id || "Unavailable") + '</small>' +
        '<small>' + escapeHTML(details.join(" · ") || "No field details") + '</small>' +
        '</div><div class="admin-finance-amount">' + escapeHTML(formatDate(entry.created_at)) + '</div></article>';
    }).join("");
  } catch (error) {
    holder.className = "empty";
    holder.textContent = "Unable to load administrator activity: " + error.message;
    console.error("Admin activity log error:", error);
  }
}

/* ADMIN ORDERS */

function orderNeedsProviderReview(order) {
  const status = normalizeCustomerOrderStatus(order.status);
  return !order.provider_order_id && ["pending", "processing", "in_progress"].includes(status);
}

const ADMIN_ORDER_STALE_AFTER_MS = 30 * 60 * 1000;

function orderNeedsStatusCheck(order, now = Date.now()) {
  const status = normalizeCustomerOrderStatus(order.status);
  if (!order.provider_order_id || !["pending", "processing", "in_progress"].includes(status)) {
    return false;
  }

  const lastUpdatedAt = Date.parse(order.updated_at || order.created_at || "");
  return Number.isFinite(lastUpdatedAt) && (now - lastUpdatedAt) >= ADMIN_ORDER_STALE_AFTER_MS;
}

function renderAdminOrders() {
  const holder = $("admin-order-list");
  if (!holder) return;
  const query = String($("admin-order-search")?.value || "").trim().toLowerCase();
  const statusFilter = String($("admin-order-status-filter")?.value || "all").toLowerCase();
  const filtered = adminOrderRows.filter(order => {
    const profile = order._profile || {};
    const status = normalizeCustomerOrderStatus(order.status);
    const haystack = [
      order.id, order.provider_order_id, order.service_name, order.target_url,
      order.quantity, order.charge, profile.full_name, profile.email
    ].join(" ").toLowerCase();
    const statusMatches = statusFilter === "all"
      || (statusFilter === "needs_provider_review" && orderNeedsProviderReview(order))
      || (statusFilter === "needs_status_check" && orderNeedsStatusCheck(order))
      || status === statusFilter;
    return statusMatches && (!query || haystack.includes(query));
  });
  const counter = $("admin-order-result-count");
  const totalPages = Math.max(1, Math.ceil(filtered.length / ADMIN_ORDER_PAGE_SIZE));
  adminOrderPage = Math.min(adminOrderPage, totalPages - 1);
  const pageRows = filtered.slice(adminOrderPage * ADMIN_ORDER_PAGE_SIZE, (adminOrderPage + 1) * ADMIN_ORDER_PAGE_SIZE);
  if (counter) counter.textContent = `Showing ${filtered.length ? adminOrderPage * ADMIN_ORDER_PAGE_SIZE + 1 : 0}-${Math.min((adminOrderPage + 1) * ADMIN_ORDER_PAGE_SIZE, filtered.length)} of ${filtered.length} matching orders; ${adminOrderRows.length} total loaded.`;
  if (!adminOrderRows.length) {
    holder.className = "empty";
    holder.textContent = "No orders found.";
    return;
  }
  if (!filtered.length) {
    holder.className = "empty";
    holder.textContent = "No orders match your search or status filter.";
    return;
  }
  holder.className = "";
  holder.innerHTML = pageRows.map(order => {
    const profile = order._profile || {};
    const status = normalizeCustomerOrderStatus(order.status);
    const safeStatus = status;
    const providerReview = orderNeedsProviderReview(order);
    const staleStatus = orderNeedsStatusCheck(order);
    return `
      <div class="admin-list-row">
        <div>
          <strong>${escapeHTML(order.service_name || "Service")}</strong>
          ${providerReview ? '<small class="warning">Provider reference missing. Check the GCSMM dashboard before attempting a resubmission or refund.</small><button class="btn btn-small attach-provider-id" type="button" data-id="' + escapeHTML(order.id) + '">Attach verified GCSMM ID</button>' : ""}
          ${staleStatus ? '<small class="warning">Status has not updated for 30+ minutes. Check this order in GCSMM; do not resubmit it based only on this alert.</small>' : ""}
          <small>Customer: ${escapeHTML(profile.full_name || profile.email || "Unknown")}</small>
          <small>Email: ${escapeHTML(profile.email || "Unavailable")}</small>
          <small>Order: ${escapeHTML(order.id || "—")}</small>
          <small>Target: ${escapeHTML(order.target_url || "—")}</small>
          <small>Quantity: ${escapeHTML(order.quantity)}</small>
          <small>Charge: ${formatRupees(order.charge)}</small>
          <small>Provider order: ${escapeHTML(order.provider_order_id || "Not submitted")}</small>
          <small>Start count: ${escapeHTML(order.start_count ?? "—")}</small>
          <small>Remaining: ${escapeHTML(order.remains ?? "—")}</small>
          <small>Created: ${formatDate(order.created_at)}</small>
          <small>Last updated: ${formatDate(order.updated_at || order.created_at)}</small>
        </div>
        <span class="request-status ${safeStatus}">${escapeHTML(status)}</span>
      </div>
    `;
  }).join("");
  const pager = document.createElement("div");
  pager.className = "admin-order-pagination";
  pager.innerHTML = `<button type="button" class="btn btn-small" data-order-page="prev" ${adminOrderPage === 0 ? "disabled" : ""}>Previous</button><span>Page ${adminOrderPage + 1} of ${totalPages}</span><button type="button" class="btn btn-small" data-order-page="next" ${adminOrderPage >= totalPages - 1 ? "disabled" : ""}>Next</button>`;
  holder.appendChild(pager);
  pager.querySelectorAll("[data-order-page]").forEach(button => {
    button.addEventListener("click", () => {
      adminOrderPage += button.dataset.orderPage === "next" ? 1 : -1;
      renderAdminOrders();
    });
  });
}

async function attachVerifiedProviderOrderId(orderId) {
  if (!currentUser || !isAdmin) return;

  const order = adminOrderRows.find(item => String(item.id) === String(orderId));
  if (!order || !orderNeedsProviderReview(order)) {
    showToast("This order is no longer awaiting provider review. Refresh the order list.");
    return;
  }

  const providerOrderId = String(prompt(
    "Enter the GCSMM order ID you found in the provider dashboard.\n\nFirst confirm that the service, target link and quantity match this Followbulk order."
  ) || "").trim();

  if (!providerOrderId) return;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(providerOrderId)) {
    setMessage("admin-message", "That provider ID has an invalid format. No changes were made.");
    return;
  }

  try {
    const { data: duplicateRows, error: duplicateError } = await client
      .from("orders")
      .select("id")
      .eq("provider_order_id", providerOrderId)
      .neq("id", order.id)
      .limit(1);

    if (duplicateError) throw duplicateError;
    if (duplicateRows?.length) {
      setMessage("admin-message", "That GCSMM order ID is already linked to a different Followbulk order. No changes were made.");
      return;
    }

    const customerLabel = order._profile?.full_name || order._profile?.email || "customer";
    const confirmed = confirm(
      "Attach this verified GCSMM reference?\n\n" +
      "Followbulk order: " + order.id + "\n" +
      "Customer: " + customerLabel + "\n" +
      "Service: " + (order.service_name || "Service") + "\n" +
      "Quantity: " + order.quantity + "\n" +
      "GCSMM order ID: " + providerOrderId + "\n\n" +
      "Only the missing provider reference and updated timestamp will be saved. The wallet balance, charge and order status will not be changed."
    );

    if (!confirmed) return;

    setMessage("admin-message", "Saving verified GCSMM reference...");

    const { data: updated, error: updateError } = await client
      .from("orders")
      .update({
        provider_order_id: providerOrderId,
        updated_at: new Date().toISOString()
      })
      .eq("id", order.id)
      .is("provider_order_id", null)
      .in("status", ["pending", "processing", "in_progress"])
      .select("id,provider_order_id")
      .maybeSingle();

    if (updateError) throw updateError;

    if (!updated || updated.provider_order_id !== providerOrderId) {
      setMessage("admin-message", "No reference was changed. This order may already have been updated. Refresh the order list and check its current state.");
      await loadAdminOrders();
      return;
    }

    setMessage("admin-message", "Verified GCSMM reference attached. No wallet or order charge was changed.", "success");
    showToast("Provider reference saved.");
    await loadAdminOrders();
  } catch (error) {
    console.error("Provider reference reconciliation failed:", error);
    setMessage("admin-message", "Could not attach provider reference: " + (error.message || "Unknown error"));
  }
}

async function loadAdminOrders() {
  if (!currentUser || !isAdmin) return;
  const holder = $("admin-order-list");
  if (!holder) return;
  holder.textContent = "Loading orders...";
  try {
    const orders = await fetchAllAdminRows(() => client.from("orders")
      .select("id,user_id,provider_order_id,service_name,target_url,quantity,charge,status,start_count,remains,created_at,updated_at")
      .order("created_at", { ascending: false }).order("id", { ascending: true }));
    const userIds = [...new Set(orders.map(order => order.user_id))];
    let profiles = [];
    for (let index = 0; index < userIds.length; index += 200) {
      const idBatch = userIds.slice(index, index + 200);
      const profileBatch = await fetchAllAdminRows(() => client.from("profiles")
        .select("id,email,full_name").in("id", idBatch).order("id", { ascending: true }));
      profiles.push(...profileBatch);
    }
    const profileMap = new Map(profiles.map(profile => [profile.id, profile]));
    adminOrderRows = orders.map(order => ({ ...order, _profile: profileMap.get(order.user_id) || {} }));
    adminOrderPage = 0;
    const providerReviewCount = adminOrderRows.filter(orderNeedsProviderReview).length;
    const providerReviewAlert = $("admin-provider-review-alert");
    if (providerReviewAlert) {
      providerReviewAlert.hidden = providerReviewCount === 0;
      providerReviewAlert.textContent = providerReviewCount
        ? `${providerReviewCount} of ${adminOrderRows.length} loaded orders have no provider reference and are awaiting review. Check GCSMM manually before taking action.`
        : "";
    }

    const staleStatusCount = adminOrderRows.filter(orderNeedsStatusCheck).length;
    const staleStatusAlert = $("admin-stale-order-alert");
    if (staleStatusAlert) {
      staleStatusAlert.hidden = staleStatusCount === 0;
      staleStatusAlert.textContent = staleStatusCount
        ? `${staleStatusCount} active provider-linked orders among ${adminOrderRows.length} loaded orders have not updated for at least 30 minutes. Use the GCSMM dashboard to verify status; this alert does not mean an order failed.`
        : "";
    }
    // Calculate net sales after recorded customer refunds across the loaded order history.
    // Refund ledger amounts are customer-side INR credits, not provider API charge values.
    const orderIds = adminOrderRows.map(order => order.id).filter(Boolean);
    let refundTotals = new Map();
    for (let index = 0; index < orderIds.length; index += 200) {
      const idBatch = orderIds.slice(index, index + 200).map(String);
      const refundRows = await fetchAllAdminRows(() => client.from("wallet_ledger")
        .select("reference_id,amount")
        .eq("reference_type", "order")
        .eq("entry_type", "refund")
        .in("reference_id", idBatch));
      refundRows.forEach(row => {
        const key = String(row.reference_id);
        refundTotals.set(key, (refundTotals.get(key) || 0) + (Number(row.amount) || 0));
      });
    }
    const sales = adminOrderRows.reduce((sum, order) => {
      const gross = Number(order.charge) || 0;
      const refunded = refundTotals.get(String(order.id)) || 0;
      return sum + Math.max(0, gross - refunded);
    }, 0);
    const completed = adminOrderRows.filter(order =>
      ["completed", "complete", "success", "successful"].includes(String(order.status || "").toLowerCase())
    ).length;
    if ($("admin-recent-sales")) $("admin-recent-sales").textContent = formatRupees(sales);
    if ($("admin-recent-completed")) $("admin-recent-completed").textContent = String(completed);
    renderAdminOrders();
  } catch (error) {
    holder.textContent = "Unable to load orders: " + error.message;
    console.error("Admin orders error:", error);
  }
}

/* =========================================
   ADMIN PRICING MANAGEMENT
   ========================================= */

async function loadAdminPricing() {
  if (!currentUser || !isAdmin) return;

  setMessage("admin-pricing-message", "Loading pricing settings...");

  try {
    const { data, error } = await client.rpc("followbulk_admin_get_pricing_config");
    if (error) throw error;

    const config = data || {};
    defaultMarkup = Number(config.default_markup ?? 30);

    if ($("default-markup")) {
      $("default-markup").value = defaultMarkup;
    }

    categoryMarkups = {};
    (Array.isArray(config.categories) ? config.categories : []).forEach(item => {
      categoryMarkups[item.category] = Number(item.markup_percent);
    });

    pricingPlatformOptions("pricing-category-platform");
    pricingPlatformOptions("pricing-service-platform");
    populatePricingCategories();
    populatePricingServiceCategories();

    setMessage("admin-pricing-message", "Secure pricing settings loaded.", "success");
  } catch (error) {
    setMessage("admin-pricing-message", "Unable to load pricing settings: " + error.message);
    console.error("Admin pricing load error:", error);
  }
}

/* CATEGORY MARKUP DROPDOWN */

function pricingPlatformOptions(selectId, preserve = true) {
  const select = $(selectId);
  if (!select) return;
  const previous = preserve ? select.value : "all";
  const labels = { instagram:"Instagram", youtube:"YouTube", facebook:"Facebook", telegram:"Telegram", tiktok:"TikTok", twitter:"X / Twitter", spotify:"Spotify", linkedin:"LinkedIn", pinterest:"Pinterest", snapchat:"Snapchat", twitch:"Twitch", other:"Other / Unclassified" };
  const platforms = [...new Set(services.map(detectPlatform))].sort();
  select.innerHTML = '<option value="all">All platforms</option>' +
    platforms.map(value => `<option value="${escapeHTML(value)}">${escapeHTML(labels[value] || value)}</option>`).join("");
  select.value = platforms.includes(previous) ? previous : "all";
}

function getPricingPlatformServices(selectId) {
  const platform = $(selectId)?.value || "all";
  return services.filter(service => platform === "all" || detectPlatform(service) === platform);
}

function populatePricingCategories() {
  const select = $("pricing-category");
  if (!select) return;
  const previous = select.value;
  const categories = [...new Set(getPricingPlatformServices("pricing-category-platform")
    .map(service => String(service.category || "").trim()).filter(Boolean))].sort((a,b) => a.localeCompare(b));
  select.innerHTML = '<option value="">Choose a category</option>' +
    categories.map(category => `<option value="${escapeHTML(category)}">${escapeHTML(category)}</option>`).join("");
  select.disabled = !categories.length;
  if (categories.includes(previous)) select.value = previous;
  updateCategoryMarkupField();
}

function updateCategoryMarkupField() {
  const category = $("pricing-category")?.value;
  const input = $("category-markup");
  if (!input) return;
  input.value = category && Object.prototype.hasOwnProperty.call(categoryMarkups, category) ? categoryMarkups[category] : "";
}

/* INDIVIDUAL PRICING CASCADE: PLATFORM → CATEGORY → TYPE → SEARCH */
function populatePricingServiceCategories() {
  const select = $("pricing-service-category");
  if (!select) return;
  const previous = select.value;
  const categories = [...new Set(getPricingPlatformServices("pricing-service-platform")
    .map(service => String(service.category || "").trim()).filter(Boolean))].sort((a,b) => a.localeCompare(b));
  select.innerHTML = '<option value="all">All categories</option>' +
    categories.map(category => `<option value="${escapeHTML(category)}">${escapeHTML(category)}</option>`).join("");
  select.disabled = !categories.length;
  select.value = categories.includes(previous) ? previous : "all";
  populatePricingServiceTypes();
}

function populatePricingServiceTypes() {
  const select = $("pricing-service-type");
  if (!select) return;
  const category = $("pricing-service-category")?.value || "all";
  const base = getPricingPlatformServices("pricing-service-platform")
    .filter(service => category === "all" || String(service.category || "") === category);
  const previous = select.value || "all";
  const types = [...new Set(base.map(inferOrderServiceType))].sort((a,b) => a.localeCompare(b));
  select.innerHTML = '<option value="all">All service types</option>' +
    types.map(type => `<option value="${escapeHTML(type)}">${escapeHTML(type)}</option>`).join("");
  select.disabled = !types.length;
  select.value = types.includes(previous) ? previous : "all";
  renderPricingServiceList();
}

/* SAVE DEFAULT MARKUP */

async function saveDefaultMarkup() {
  if (!isAdmin) return;

  const value = Number($("default-markup")?.value);
  if (!validMarkup(value)) {
    setMessage("admin-pricing-message", "Enter a markup between 0 and 10000.");
    return;
  }

  const button = $("save-default-markup");
  if (button) button.disabled = true;
  setMessage("admin-pricing-message", "Saving default markup...");

  try {
    const { data, error } = await client.rpc("followbulk_admin_set_default_markup", {
      p_markup: value
    });
    if (error) throw error;
    if (data !== true) throw new Error("The database did not confirm the markup update.");

    defaultMarkup = value;
    setMessage("admin-pricing-message", "Default markup saved securely.", "success");
    showToast("Default markup updated.");
    await refreshPricingAfterChange();
  } catch (error) {
    setMessage("admin-pricing-message", "Unable to save default markup: " + error.message);
    console.error("Default markup save error:", error);
  } finally {
    if (button) button.disabled = false;
  }
}

/* SAVE CATEGORY MARKUP */

async function saveCategoryMarkup() {
  if (!isAdmin) return;

  const category = $("pricing-category")?.value;
  const value = Number($("category-markup")?.value);

  if (!category) {
    setMessage("category-pricing-message", "Please choose a category.");
    return;
  }
  if (!validMarkup(value)) {
    setMessage("category-pricing-message", "Enter a markup between 0 and 10000.");
    return;
  }

  const button = $("save-category-markup");
  if (button) button.disabled = true;
  setMessage("category-pricing-message", "Saving category markup...");

  try {
    const { data, error } = await client.rpc("followbulk_admin_set_category_markup", {
      p_category: category,
      p_markup: value
    });
    if (error) throw error;
    if (data !== true) throw new Error("The database did not confirm the category markup update.");

    categoryMarkups[category] = value;
    setMessage("category-pricing-message", "Category markup saved securely.", "success");
    showToast("Category markup updated.");
    await refreshPricingAfterChange();
  } catch (error) {
    setMessage("category-pricing-message", "Unable to save category markup: " + error.message);
    console.error("Category markup save error:", error);
  } finally {
    if (button) button.disabled = false;
  }
}

/* RESET CATEGORY MARKUP */

async function resetCategoryMarkup() {
  if (!isAdmin) return;

  const category = $("pricing-category")?.value;
  if (!category) {
    setMessage("category-pricing-message", "Please choose a category.");
    return;
  }
  if (!confirm(`Remove the custom markup for ${category}?`)) return;

  setMessage("category-pricing-message", "Resetting category markup...");

  try {
    const { data, error } = await client.rpc("followbulk_admin_reset_category_markup", {
      p_category: category
    });
    if (error) throw error;
    if (data !== true) throw new Error("The database did not confirm the category reset.");

    delete categoryMarkups[category];
    updateCategoryMarkupField();
    setMessage(
      "category-pricing-message",
      "Category markup removed. The category will inherit default markup unless a service has its own override.",
      "success"
    );
    await refreshPricingAfterChange();
  } catch (error) {
    setMessage("category-pricing-message", "Unable to reset category markup: " + error.message);
    console.error("Category markup reset error:", error);
  }
}

/* SEARCH AND FILTER INDIVIDUAL SERVICES */

function renderPricingServiceList() {
  const holder = $("pricing-service-list");
  if (!holder) return;

  const search = ($("pricing-service-search")?.value || "")
    .trim()
    .toLowerCase();

  const selectedPlatform = $("pricing-service-platform")?.value || "all";
  const selectedCategory = $("pricing-service-category")?.value || "all";
  const selectedType = $("pricing-service-type")?.value || "all";

  const filtered = services.filter(service => {
    const searchable = [
      service.name,
      service.category,
      service.description,
      service.id,
      service.provider_service_id
    ].join(" ").toLowerCase();

    const matchesSearch = searchable.includes(search);

    const matchesPlatform = selectedPlatform === "all" || detectPlatform(service) === selectedPlatform;
    const matchesCategory = selectedCategory === "all" || String(service.category || "") === selectedCategory;
    const matchesType = selectedType === "all" || inferOrderServiceType(service) === selectedType;

    return matchesSearch && matchesPlatform && matchesCategory && matchesType;
  });

  if (!search && selectedPlatform === "all" && selectedCategory === "all" && selectedType === "all") {
    holder.innerHTML = '<div class="empty pricing-picker-empty">Choose a category or type a service name / provider ID to find a service. The full catalogue will not be loaded into this list.</div>';
    return;
  }

  if (!filtered.length) {
    holder.innerHTML = '<div class="empty">No matching services found.</div>';
    return;
  }

  const visibleServices = filtered.slice(0, 8);
  const moreNote = filtered.length > visibleServices.length
    ? `<p class="admin-results-note">Showing 8 of ${filtered.length} matches. Refine your search to narrow the list.</p>`
    : "";

  holder.innerHTML = visibleServices.map(service => `
    <div class="admin-list-row">
      <div>
        <strong>${escapeHTML(service.name)}</strong>
        <small>${escapeHTML(service.category || "Uncategorized")}</small>
        <small>Provider rate: ${formatRupees(service.rate)} per 1,000</small>
      </div>

      <button class="btn btn-small pricing-select-service"
        data-id="${escapeHTML(service.id)}">
        Edit markup
      </button>
    </div>
  `).join("") + moreNote;
}

/* SELECT ONE SERVICE */

function selectPricingService(id) {
  selectedPricingService = services.find(
    service => String(service.id) === String(id)
  );

  if (!selectedPricingService) return;

  const service = selectedPricingService;

  const individualMarkup = service.markup_percent;
  const categoryMarkup = categoryMarkups[service.category];

  let effectiveMarkup = defaultMarkup;

  if (categoryMarkup !== undefined) {
    effectiveMarkup = categoryMarkup;
  }

  if (individualMarkup !== null && individualMarkup !== undefined) {
    effectiveMarkup = Number(individualMarkup);
  }

  const customerRate = Number(service.rate) * (1 + effectiveMarkup / 100);

  $("individual-pricing-editor").classList.remove("hidden");

  $("pricing-selected-service").textContent = service.name;

  $("pricing-provider-rate").textContent =
    "Provider rate: " + formatRupees(service.rate) + " per 1,000";

  $("pricing-current-markup").textContent =
    "Effective markup: " + effectiveMarkup + "%";

  $("pricing-customer-rate").textContent =
    "Customer selling price: " + formatRupees(customerRate) + " per 1,000";

  $("individual-markup").value =
    individualMarkup === null || individualMarkup === undefined
      ? ""
      : individualMarkup;

  setMessage(
    "individual-pricing-message",
    individualMarkup === null || individualMarkup === undefined
      ? "This service inherits its markup from its category or the default setting."
      : "This service has an individual markup override."
  );
}

/* SAVE INDIVIDUAL MARKUP */

async function saveIndividualMarkup() {
  if (!isAdmin || !selectedPricingService) {
    setMessage("individual-pricing-message", "Select a service first.");
    return;
  }

  const value = Number($("individual-markup")?.value);
  if (!validMarkup(value)) {
    setMessage("individual-pricing-message", "Enter a markup between 0 and 10000.");
    return;
  }

  const button = $("save-individual-markup");
  if (button) button.disabled = true;
  setMessage("individual-pricing-message", "Saving individual markup...");

  try {
    const { data, error } = await client.rpc("followbulk_admin_set_service_markup", {
      p_service_id: selectedPricingService.id,
      p_markup: value
    });
    if (error) throw error;
    if (data !== true) throw new Error("The database did not confirm the service markup update.");

    const selectedId = selectedPricingService.id;
    setMessage("individual-pricing-message", "Individual service markup saved securely.", "success");
    showToast("Individual service markup updated.");
    await refreshPricingAfterChange();
    selectPricingService(selectedId);
  } catch (error) {
    setMessage("individual-pricing-message", "Unable to save individual markup: " + error.message);
    console.error("Individual markup save error:", error);
  } finally {
    if (button) button.disabled = false;
  }
}

/* RESET INDIVIDUAL MARKUP */

async function resetIndividualMarkup() {
  if (!isAdmin || !selectedPricingService) {
    setMessage("individual-pricing-message", "Select a service first.");
    return;
  }

  if (!confirm("Remove this service's individual markup?")) return;
  setMessage("individual-pricing-message", "Resetting individual markup...");

  try {
    const selectedId = selectedPricingService.id;
    const { data, error } = await client.rpc("followbulk_admin_reset_service_markup", {
      p_service_id: selectedId
    });
    if (error) throw error;
    if (data !== true) throw new Error("The database did not confirm the service markup reset.");

    setMessage(
      "individual-pricing-message",
      "Individual markup removed. The service will inherit category or default markup.",
      "success"
    );
    await refreshPricingAfterChange();
    selectPricingService(selectedId);
  } catch (error) {
    setMessage("individual-pricing-message", "Unable to reset individual markup: " + error.message);
    console.error("Individual markup reset error:", error);
  }
}

/* REFRESH PRICING */

async function refreshPricingAfterChange() {
  await loadAdminPricing();
  await loadServices();
  populatePricingServiceCategories();
  renderPricingServiceList();
}

/* ADMIN WORKSPACE NAVIGATION */
function showAdminView(view, scroll = true) {
  if (!isAdmin) return;
  const panels = document.querySelectorAll("[data-admin-panel]");
  panels.forEach(panel => {
    panel.hidden = panel.dataset.adminPanel !== view;
  });
  const hint = $("admin-view-hint");
  const labels = {
    pricing: "Pricing workspace — search or filter before editing an individual service.",
    wallet: "Wallet workspace — verify the payment in your bank before approving a request.",
    qr: "UPI QR workspace — publish only a QR image you have personally verified.",
    customers: "Customer workspace — review registered customer accounts.",
    orders: "Orders workspace — monitor recorded orders.",
    transactions: "Finance workspace — reconcile top-up requests against wallet-ledger entries.",
    activity: "Administrator activity — review recorded profile, wallet, pricing and order-reference changes.",
    overview: "Dashboard overview."
  };
  if (hint) hint.textContent = labels[view] || labels.overview;
  document.querySelectorAll("[data-admin-view]").forEach(el => {
    el.classList.toggle("is-active", el.dataset.adminView === view);
  });
  $("main-nav")?.classList.remove("menu-open");
  $("menu-toggle")?.setAttribute("aria-expanded", "false");
  const target = view === "overview" ? $("admin-dashboard") : document.querySelector(`[data-admin-panel="${view}"]`);
  if (scroll && target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  if (view === "customers") loadAdminCustomers();
  if (view === "orders") loadAdminOrders();
  if (view === "transactions") loadAdminTransactions();
  if (view === "activity") loadAdminActivityLog();
}

async function loadConfiguredQr() {
  const bucket = "followbulk-assets";
  try {
    const { data } = client.storage.from(bucket).getPublicUrl("payment/upi-qr");
    const url = data?.publicUrl;
    if (!url) return;
    const response = await fetch(url + "?v=" + Date.now(), { method: "HEAD", cache: "no-store" });
    if (!response.ok) return;
    document.querySelectorAll(".upi-qr-image").forEach(img => { img.src = url + "?v=" + Date.now(); });
    const preview = $("admin-qr-preview");
    if (preview) preview.src = url + "?v=" + Date.now();
  } catch (error) {
    console.warn("Using the bundled QR image; remote QR is not configured yet.", error);
  }
}

async function uploadAdminQr() {
  if (!isAdmin || !currentUser) {
    setMessage("admin-qr-message", "Sign in with an administrator account first.");
    return;
  }
  const file = $("admin-qr-file")?.files?.[0];
  if (!file) {
    setMessage("admin-qr-message", "Choose a QR image first.");
    return;
  }
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
    setMessage("admin-qr-message", "Choose a PNG, JPG or WEBP image up to 5 MB.");
    return;
  }
  const button = $("admin-qr-upload");
  if (button) { button.disabled = true; button.textContent = "Uploading…"; }
  try {
    const { error } = await client.storage.from("followbulk-assets").upload("payment/upi-qr", file, {
      upsert: true,
      contentType: file.type,
      cacheControl: "60"
    });
    if (error) throw error;
    await loadConfiguredQr();
    setMessage("admin-qr-message", "QR uploaded. The customer page will now use the new QR.", "success");
    showToast("UPI QR updated.");
  } catch (error) {
    setMessage("admin-qr-message", "QR upload failed: " + error.message);
    console.error("Admin QR upload error:", error);
  } finally {
    if (button) { button.disabled = false; button.textContent = "Upload and publish QR"; }
  }
}

/* =========================================
   EVENT HANDLERS
   ========================================= */

function setupEvents() {
  const on = (id, event, handler) => { const el = $(id); if (el) el.addEventListener(event, handler); };
  on("login-open", "click", () => openAuth("login"));
  on("signup-open", "click", () => openAuth("signup"));
  on("hero-signup", "click", () => openAuth("signup"));
  on("auth-switch", "click", () => openAuth(authMode === "login" ? "signup" : "login"));
  on("auth-form", "submit", handleAuth);
  on("logout", "click", logout);
  on("service-search", "input", renderServices);
  on("platform-filter", "change", () => { if ($("category-filter")) $("category-filter").value = "all"; updateCategoryOptions(); renderServices(); });
  on("category-filter", "change", renderServices);
  on("order-form", "submit", submitOrder);
  on("order-platform-filter", "change", () => {
    if ($("order-category-filter")) $("order-category-filter").value = "all";
    if ($("order-type-filter")) $("order-type-filter").value = "all";
    updateOrderPickerOptions();
  });
  on("order-category-filter", "change", () => {
    if ($("order-type-filter")) $("order-type-filter").value = "all";
    renderOrderServiceOptions();
  });
  on("order-type-filter", "change", renderOrderServiceOptions);
  on("order-service-search", "input", renderOrderServiceOptions);
  on("order-service-select", "change", event => {
    if (!event.target.value) {
      selectedService = null;
      $("selected-service-name").value = "";
      $("selected-service-rate").textContent = "—";
      $("order-target-url").value = "";
      $("order-quantity").value = "";
      $("selected-service-min").textContent = "—";
      $("selected-service-max").textContent = "—";
      updateOrderEstimate();
      updateOrderFormAvailability();
      setMessage("order-message", "Choose a service to continue.");
      return;
    }
    selectService(event.target.value);
  });
  on("order-quantity", "input", updateOrderEstimate);
  on("order-quantity", "change", updateOrderEstimate);
  on("services-list", "click", event => { const button = event.target.closest(".select-service"); if (button) selectService(button.dataset.id); });
  on("refresh-services", "click", loadServices);
  on("service-search", "input", renderServices);
  on("platform-filter", "change", () => {
    updateCategoryOptions();
    renderServices();
  });
  on("category-filter", "change", renderServices);
  on("clear-service-filters", "click", () => {
    if ($("service-search")) $("service-search").value = "";
    if ($("platform-filter")) $("platform-filter").value = "all";
    updateCategoryOptions();
    if ($("category-filter")) $("category-filter").value = "all";
    renderServices();
  });
  on("refresh-customer-orders", "click", refreshCustomerOrderStatuses);
  on("customer-order-status-filter", "change", renderCustomerOrderHistory);
  on("menu-toggle", "click", () => {
    const menu = $("main-nav");
    if (!menu) return;
    const open = menu.classList.toggle("menu-open");
    $("menu-toggle").setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", event => {
    if (!document.body.classList.contains("customer-page")) return;
    const themeButton = event.target.closest("[data-theme-choice]");
    if (themeButton) {
      event.preventDefault();
      applyCustomerTheme(themeButton.dataset.themeChoice, true);
      return;
    }
    const link = event.target.closest("[data-view]");
    if (!link) return;
    event.preventDefault();
    showCustomerView(link.dataset.view);
  });
  on("topup-form", "submit", submitTopup);
  on("admin-refresh-wallet", "click", loadAdminWalletRequests);
  on("admin-refresh-transactions", "click", loadAdminTransactions);
  on("admin-refresh-activity", "click", loadAdminActivityLog);
  on("admin-reconcile-search", "input", renderAdminTopupReconciliation);
  on("admin-reconcile-status", "change", renderAdminTopupReconciliation);
  on("admin-ledger-search", "input", renderAdminWalletLedger);
  on("admin-ledger-type", "change", renderAdminWalletLedger);
  on("admin-refresh-customers", "click", loadAdminCustomers);
  on("admin-customer-search", "input", renderAdminCustomers);
  on("admin-refresh-orders", "click", loadAdminOrders);
  on("admin-order-search", "input", renderAdminOrders);
  on("admin-order-status-filter", "change", renderAdminOrders);
  on("admin-order-list", "click", event => {
    const button = event.target.closest(".attach-provider-id");
    if (button) void attachVerifiedProviderOrderId(button.dataset.id);
  });
  on("admin-wallet-list", "click", event => {
    const approve = event.target.closest(".approve-wallet");
    const reject = event.target.closest(".reject-wallet");
    if (approve) approveWalletRequest(approve.dataset.id);
    if (reject) rejectWalletRequest(reject.dataset.id);
  });
  on("save-default-markup", "click", saveDefaultMarkup);
  on("save-category-markup", "click", saveCategoryMarkup);
  on("reset-category-markup", "click", resetCategoryMarkup);
  on("pricing-category-platform", "change", () => {
    if ($("pricing-category")) $("pricing-category").value = "";
    populatePricingCategories();
  });
  on("pricing-category", "change", updateCategoryMarkupField);
  on("pricing-service-platform", "change", () => {
    if ($("pricing-service-category")) $("pricing-service-category").value = "all";
    if ($("pricing-service-type")) $("pricing-service-type").value = "all";
    populatePricingServiceCategories();
  });
  on("pricing-service-category", "change", () => {
    if ($("pricing-service-type")) $("pricing-service-type").value = "all";
    populatePricingServiceTypes();
  });
  on("pricing-service-type", "change", renderPricingServiceList);
  on("pricing-service-search", "input", renderPricingServiceList);
  on("pricing-service-list", "click", event => { const button = event.target.closest(".pricing-select-service"); if (button) selectPricingService(button.dataset.id); });
  on("save-individual-markup", "click", saveIndividualMarkup);
  on("reset-individual-markup", "click", resetIndividualMarkup);
  on("admin-refresh-pricing", "click", loadAdminPricing);
  on("admin-qr-upload", "click", uploadAdminQr);
  on("admin-qr-file", "change", event => {
    const file = event.target.files?.[0];
    const preview = $("admin-qr-preview");
    if (file && preview) preview.src = URL.createObjectURL(file);
  });
  document.addEventListener("click", event => {
    const viewLink = event.target.closest("[data-admin-view]");
    if (!viewLink || !document.body.classList.contains("admin-page")) return;
    event.preventDefault();
    showAdminView(viewLink.dataset.adminView);
  });
  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "visible" &&
      currentUser &&
      Date.now() - lastCustomerOrderStatusRefreshAt >= CUSTOMER_ORDER_AUTO_REFRESH_MS
    ) {
      void refreshCustomerOrderStatuses({ automatic: true });
    }
  });
  client.auth.onAuthStateChange(() => { setTimeout(() => refreshSession(), 0); });
}

/* START APPLICATION */

async function init() {
  setupEvents();
  showCustomerView("dashboard", false);
  let savedTheme = "ultimate";
  try { savedTheme = localStorage.getItem("followbulk-customer-theme") || "ultimate"; } catch (_) {}
  applyCustomerTheme(savedTheme);

  await refreshSession();
  if (currentUser && !services.length) await loadServices();
  restorePendingOrderDraft();
  if (currentUser && !readPendingOrderRequest()) showCustomerView("dashboard", false);
  await loadConfiguredQr();
}

document.addEventListener("DOMContentLoaded", init);
