// Shared helpers for every page of the ShopKart Support Console.

class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details || [];
  }
}

async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    window.location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    return new Promise(() => {}); // page is navigating away; never resolve
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const formatMoney = (n) => inr.format(Number(n || 0));
const formatDate = (iso) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const humanize = (s) => (s ? s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : '');

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function statusBadge(status, testId) {
  return `<span class="badge badge-${status}"${testId ? ` data-testid="${testId}"` : ''}>${status.replace(/_/g, ' ')}</span>`;
}

function toast(message, type = 'success') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.dataset.testid = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 5000);
}

/** Toasts that should survive a page redirect. */
function queueToast(message, type = 'success') {
  sessionStorage.setItem('pendingToast', JSON.stringify({ message, type }));
}
function flushQueuedToast() {
  const raw = sessionStorage.getItem('pendingToast');
  if (raw) {
    sessionStorage.removeItem('pendingToast');
    const { message, type } = JSON.parse(raw);
    toast(message, type);
  }
}

/** Loads the current user, renders the header, returns { user, build }. Redirects to login if needed. */
async function initPage(activeNav) {
  const me = await api('/me');
  window.SK = { user: me.user, build: me.build };
  renderHeader(me.user, me.build, activeNav);
  flushQueuedToast();
  return me;
}

function renderHeader(user, build, activeNav) {
  const header = document.getElementById('app-header');
  const isSupervisor = user.role === 'SUPERVISOR';
  const canWrite = user.role !== 'VIEWER';
  header.innerHTML = `
    <div class="env-banner">QA environment &middot; build ${escapeHtml(build)}</div>
    <div class="topbar">
      <a class="logo" href="/orders">ShopKart Support</a>
      <nav aria-label="Main navigation">
        <a href="/orders" class="${activeNav === 'orders' ? 'active' : ''}">Orders</a>
        ${canWrite ? `<a href="/orders/new" class="${activeNav === 'create' ? 'active' : ''}">Create Order</a>` : ''}
        ${isSupervisor ? `<a href="/approvals" class="${activeNav === 'approvals' ? 'active' : ''}">Approvals <span class="count-badge hidden" data-testid="approvals-count"></span></a>` : ''}
      </nav>
      <div class="user">
        <span data-testid="logged-in-user">${escapeHtml(user.fullName)}</span>
        <span class="role" data-testid="user-role">${user.role}</span>
        <button class="btn-link" id="logout-btn" type="button">Logout</button>
      </div>
    </div>`;
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  });
  const footer = document.querySelector('footer');
  if (footer) footer.textContent = `ShopKart Support Console · build ${build}`;
  if (isSupervisor) refreshApprovalCount();
}

async function refreshApprovalCount() {
  const badge = document.querySelector('[data-testid="approvals-count"]');
  if (!badge) return;
  const { data } = await api('/refunds?status=PENDING_APPROVAL');
  badge.textContent = data.length;
  badge.classList.toggle('hidden', data.length === 0);
}

/** Show API validation details under matching fields (elements with data-error-for="field"). */
function showFieldErrors(form, details) {
  form.querySelectorAll('[data-error-for]').forEach((el) => (el.textContent = ''));
  for (const d of details || []) {
    const el = form.querySelector(`[data-error-for="${d.field}"]`);
    if (el) el.textContent = d.message;
  }
}
