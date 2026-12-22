import {
  DEFAULT_SETTINGS,
  EXPENSE_CATEGORIES,
  slugify,
  todayISO,
} from './seed-data.js';
import {
  aggregateReports,
  calcEntryRow,
  getItemEconomics,
  num,
  round2,
  summarizeDay,
} from './calc.js';
import {
  clearSavedFirebaseConfig,
  getSavedFirebaseConfig,
  saveFirebaseConfig,
  shopDB,
} from './db.js';
import {
  addDaysISO,
  downloadFile,
  esc,
  exportCSV,
  fmtDateNice,
  fmtMoney,
  fmtQty,
  renderItemProfitChart,
  renderTrendChart,
  showToast,
} from './ui.js';

// ==================== App State ====================

const state = {
  tab: 'dashboard',
  authUser: null,
  userProfile: null,
  isAdmin: false,
  usersList: [],

  settings: { ...DEFAULT_SETTINGS },
  items: [],
  itemsById: {},
  logs: [],
  logsByDate: {},

  selectedDate: todayISO(),
  draftEntries: [], // [{ itemId, name, subtitle, unitCost, parcelQty, parcelPrice, purchasedUnits, soldParcels, looseSoldUnits }]
  draftExpenses: [], // [{ id, label, category, amount }]
  draftNotes: '',
  dirty: false,

  menuSearch: '',
  menuFilter: 'all',

  reportRange: 'month',
  reportFrom: '',
  reportTo: '',
  lastReportData: null,
};

const $ = (id) => document.getElementById(id);

function cur() {
  return state.settings?.currency || 'Rs.';
}

function money(val) {
  return fmtMoney(val, cur());
}

function profitClass(val) {
  if (val > 0) return 'val-profit';
  if (val < 0) return 'val-loss';
  return 'val-zero';
}

// ==================== Initialization & Auth Gate ====================

function showAuthView(viewName) {
  $('auth-screen').classList.remove('hidden');
  $('app-shell').classList.add('hidden');
  $('entry-sticky-bar').classList.add('hidden');

  ['auth-loading', 'auth-no-fb-view', 'auth-login-view', 'auth-no-profile-view'].forEach((id) => {
    $(id).classList.toggle('hidden', id !== viewName);
  });
}

function setAuthError(msg) {
  const el = $('auth-error-box');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  $('auth-success-box').classList.add('hidden');
  el.textContent = msg;
  el.classList.remove('hidden');
}

function setAuthSuccess(msg) {
  const el = $('auth-success-box');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  $('auth-error-box').classList.add('hidden');
  el.textContent = msg;
  el.classList.remove('hidden');
}

function clearAppSessionData() {
  state.authUser = null;
  state.userProfile = null;
  state.isAdmin = false;
  state.usersList = [];
  state.items = [];
  state.itemsById = {};
  state.logs = [];
  state.logsByDate = {};
  state.draftEntries = [];
  state.draftExpenses = [];
  state.draftNotes = '';
  state.dirty = false;
  state.lastReportData = null;
  updateDirtyIndicator();
}

function applyRoleUI() {
  const isAdmin = state.isAdmin;
  document.querySelectorAll('[data-admin-only]').forEach((el) => {
    el.classList.toggle('hidden', !isAdmin);
  });

  const rolePill = $('header-role-pill');
  rolePill.textContent = isAdmin ? 'ADMIN' : 'USER';
  rolePill.className = `role-pill ${isAdmin ? 'admin' : 'user'}`;

  const displayName =
    state.userProfile?.displayName ||
    state.authUser?.email?.split('@')[0] ||
    (isAdmin ? 'Admin' : 'User');
  $('header-user-name').textContent = displayName;
  $('header-user-chip').title = `${displayName} (${state.authUser?.email || ''}) — ${
    isAdmin ? 'Admin' : 'User'
  }`;
}

async function handleAuthStateChange(user) {
  if (!user) {
    clearAppSessionData();
    setAuthError('');
    showAuthView('auth-login-view');
    return;
  }

  showAuthView('auth-loading');
  let profile = null;
  let profileError = null;
  try {
    profile = await shopDB.getUserProfile(user.uid);
  } catch (err) {
    profileError = shopDB.friendlyError(err);
  }

  if (profileError || !profile || profile.active === false) {
    state.authUser = user;
    state.userProfile = null;
    state.isAdmin = false;
    $('auth-profile-email').textContent = user.email || '—';
    $('auth-profile-uid').textContent = user.uid || '—';

    if (profileError) {
      $('auth-no-profile-msg').textContent = `Could not verify your role: ${profileError}`;
    } else if (!profile) {
      $('auth-no-profile-msg').textContent =
        'Your login works, but no role profile exists in Firestore users/{uid} yet.';
    } else {
      $('auth-no-profile-msg').textContent =
        'Your account has been disabled by the Admin. Contact the shop owner to re-enable it.';
    }
    showAuthView('auth-no-profile-view');
    return;
  }

  // Authorized Admin or User!
  shopDB.currentProfile = profile;
  state.authUser = user;
  state.userProfile = profile;
  state.isAdmin = profile.role === 'admin';

  try {
    if (state.isAdmin) {
      await shopDB.ensureSeededIfAdmin(true);
    }
    await reloadAllData();
  } catch (err) {
    $('auth-profile-email').textContent = user.email || '—';
    $('auth-profile-uid').textContent = user.uid || '—';
    $('auth-no-profile-msg').textContent = `Error loading shop data: ${shopDB.friendlyError(err)}`;
    showAuthView('auth-no-profile-view');
    return;
  }

  updateDbBadge();
  applySettingsToHeader();
  applyRoleUI();
  loadDraftForDate(state.selectedDate);

  $('auth-screen').classList.add('hidden');
  $('app-shell').classList.remove('hidden');

  const startTab = state.isAdmin ? 'dashboard' : 'daily';
  switchTab(startTab);
  renderAll();
}

async function bootstrap() {
  populateExpenseCategories();
  bindEvents();
  showAuthView('auth-loading');

  const initResult = await shopDB.init();
  updateDbBadge();

  if (shopDB.mode !== 'firebase') {
    if (initResult.error) {
      showToast('Firebase failed to initialize. Check your config.', 'error');
    }
    showAuthView('auth-no-fb-view');
    return;
  }

  shopDB.watchAuth(handleAuthStateChange);
}

async function reloadAllData() {
  const [settings, items, logs] = await Promise.all([
    shopDB.getSettings(),
    shopDB.getItems(),
    shopDB.getAllLogs(),
  ]);

  state.settings = { ...DEFAULT_SETTINGS, ...settings };
  state.items = items;
  state.itemsById = Object.fromEntries(items.map((i) => [i.id, i]));
  state.logs = logs;
  state.logsByDate = Object.fromEntries(logs.map((l) => [l.date, l]));

  const toggleLoose = $('toggle-loose-col');
  if (toggleLoose) {
    toggleLoose.checked = state.settings.showLooseColumn !== false;
  }
}

function populateExpenseCategories() {
  const select = $('exp-category');
  if (!select) return;
  select.innerHTML = EXPENSE_CATEGORIES.map(
    (c) => `<option value="${esc(c)}">${esc(c)}</option>`
  ).join('');
}

function applySettingsToHeader() {
  const name = state.settings.shopName || 'My Food Shop';
  $('header-shop-name').textContent = name;
  document.title = `${name} — Profit Tracker`;
}

function updateDbBadge() {
  const badge = $('btn-open-settings');
  const label = $('db-status-label');
  const fbBadge = $('settings-fb-badge');
  const fbStatusText = $('settings-fb-status-text');
  const syncBtn = $('btn-fb-sync-local');
  const discBtn = $('btn-fb-disconnect');
  const errBox = $('settings-fb-error');

  if (shopDB.mode === 'firebase') {
    if (badge) badge.className = 'db-badge connected hide-mobile';
    if (label) label.textContent = `Firebase: ${shopDB.projectId}`;
    fbBadge.className = 'badge badge-profit';
    fbBadge.textContent = `Connected (${shopDB.projectId})`;
    fbStatusText.textContent =
      'Connected to Firebase Auth & Cloud Firestore.';
    syncBtn.classList.toggle('hidden', !(state.isAdmin && shopDB.hasLegacyLocalData()));
    discBtn.classList.toggle('hidden', !state.isAdmin);
  } else {
    if (badge) badge.className = 'db-badge local hide-mobile';
    if (label) label.textContent = 'Not Connected';
    fbBadge.className = 'badge badge-warn';
    fbBadge.textContent = 'Not Connected';
    fbStatusText.textContent =
      'Paste your Firebase config below to enable Admin & User login with Cloud Firestore.';
    syncBtn.classList.add('hidden');
    discBtn.classList.add('hidden');
  }

  if (shopDB.lastError) {
    errBox.textContent = shopDB.lastError;
    errBox.classList.remove('hidden');
  } else {
    errBox.classList.add('hidden');
  }
}

// ==================== Navigation ====================

function switchTab(tabName) {
  if (!state.isAdmin && (tabName === 'dashboard' || tabName === 'reports')) {
    tabName = 'daily';
  }
  state.tab = tabName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  $('entry-sticky-bar').classList.toggle('hidden', tabName !== 'daily');

  if (tabName === 'dashboard' && state.isAdmin) renderDashboard();
  if (tabName === 'daily') renderDailyEntry();
  if (tabName === 'menu') renderMenu();
  if (tabName === 'reports' && state.isAdmin) renderReports();

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function changeSelectedDate(newDate) {
  if (!newDate || newDate === state.selectedDate) return;
  if (state.dirty) {
    const ok = confirm(
      `You have unsaved changes for ${state.selectedDate}. Discard them and switch to ${newDate}?`
    );
    if (!ok) {
      $('dash-date-input').value = state.selectedDate;
      $('entry-date-input').value = state.selectedDate;
      return;
    }
  }
  state.selectedDate = newDate;
  $('dash-date-input').value = newDate;
  $('entry-date-input').value = newDate;
  loadDraftForDate(newDate);
  renderDashboard();
  renderDailyEntry();
}

function renderAll() {
  $('dash-date-input').value = state.selectedDate;
  $('entry-date-input').value = state.selectedDate;
  if (state.isAdmin) renderDashboard();
  renderDailyEntry();
  renderMenu();
  if (state.isAdmin) renderReports();
}

// ==================== Draft Builder for Daily Entry ====================

function loadDraftForDate(dateStr) {
  const existing = state.logsByDate[dateStr];
  const existingMap = new Map();
  if (existing?.entries) {
    for (const e of existing.entries) {
      existingMap.set(e.itemId, e);
    }
  }

  const activeItems = state.items.filter((i) => i.active !== false);
  const rows = [];
  const usedIds = new Set();

  for (const item of activeItems) {
    const saved = existingMap.get(item.id);
    usedIds.add(item.id);
    rows.push({
      itemId: item.id,
      name: item.name,
      subtitle: item.subtitle || '',
      // Use snapshotted prices if this day already has saved activity for this item
      unitCost: saved ? num(saved.unitCost, item.purchaseUnitPrice) : num(item.purchaseUnitPrice),
      parcelQty: saved ? Math.max(1, num(saved.parcelQty, item.parcelQty)) : Math.max(1, num(item.parcelQty, 1)),
      parcelPrice: saved ? num(saved.parcelPrice, item.parcelSellPrice) : num(item.parcelSellPrice),
      purchasedUnits: saved ? num(saved.purchasedUnits) : 0,
      soldParcels: saved ? num(saved.soldParcels) : 0,
      looseSoldUnits: saved ? num(saved.looseSoldUnits) : 0,
    });
  }

  // Keep any archived/deleted items that had activity saved on that date
  if (existing?.entries) {
    for (const e of existing.entries) {
      if (!usedIds.has(e.itemId) && (e.purchasedUnits > 0 || e.soldParcels > 0 || e.looseSoldUnits > 0)) {
        rows.push({ ...e });
      }
    }
  }

  state.draftEntries = rows;
  state.draftExpenses = existing?.expenses
    ? existing.expenses.map((ex) => ({ ...ex }))
    : [];
  state.draftNotes = existing?.notes || '';
  state.dirty = false;
  updateDirtyIndicator();
}

function getDraftSummary() {
  return summarizeDay(
    {
      date: state.selectedDate,
      entries: state.draftEntries,
      expenses: state.draftExpenses,
      notes: state.draftNotes,
    },
    state.itemsById
  );
}

function markDirty() {
  state.dirty = true;
  updateDirtyIndicator();
}

function updateDirtyIndicator() {
  const pill = $('unsaved-indicator');
  if (!pill) return;
  pill.classList.toggle('hidden', !state.dirty);
}

// ==================== Alerts Helper ====================

function getPricingIssueItems() {
  return state.items
    .filter((i) => i.active !== false)
    .map((item) => ({ item, econ: getItemEconomics(item) }))
    .filter(({ econ }) => econ.status === 'loss' || econ.status === 'breakeven');
}

function buildPricingAlertHTML(issues, showLink = true) {
  if (!issues.length) return '';
  const losses = issues.filter((x) => x.econ.status === 'loss');
  const evens = issues.filter((x) => x.econ.status === 'breakeven');
  const parts = [];
  if (losses.length) {
    parts.push(
      `<strong>Loss per parcel:</strong> ${losses
        .map((x) => `${esc(x.item.name)} (${money(x.econ.profitPerParcel)})`)
        .join(', ')}`
    );
  }
  if (evens.length) {
    parts.push(
      `<strong>Break-even (Rs. 0 profit):</strong> ${evens
        .map((x) => esc(x.item.name))
        .join(', ')}`
    );
  }
  return `
    <div class="alert-banner ${losses.length ? 'danger' : ''}">
      <div>
        <strong>⚠️ Price check recommended:</strong> Some items from your sheet have selling price lower than or equal to purchase cost.<br/>
        <span>${parts.join(' · ')}</span>
      </div>
      ${
        showLink
          ? `<button type="button" class="btn btn-sm" data-goto-tab="menu">Review Prices</button>`
          : ''
      }
    </div>
  `;
}

// ==================== TAB 1: DASHBOARD ====================

function renderDashboard() {
  $('dashboard-date-label').textContent = fmtDateNice(state.selectedDate);
  const log = state.logsByDate[state.selectedDate] || {
    date: state.selectedDate,
    entries: [],
    expenses: [],
    notes: '',
  };
  const summary = summarizeDay(log, state.itemsById);

  // KPIs
  $('dash-kpi-sales').textContent = money(summary.totalSalesRevenue);
  $('dash-kpi-sales-meta').textContent = `${fmtQty(summary.totalSoldParcels)} parcels · ${fmtQty(
    summary.totalSoldUnits
  )} total pcs sold`;

  $('dash-kpi-purchases').textContent = money(summary.totalPurchaseCost);
  $('dash-kpi-purchases-meta').textContent = `${fmtQty(summary.totalPurchasedUnits)} pcs bought`;

  $('dash-kpi-expenses').textContent = money(summary.totalExpenses);
  $('dash-kpi-expenses-meta').textContent = `${summary.expenses.length} expense item${
    summary.expenses.length === 1 ? '' : 's'
  }`;

  const profitCard = $('dash-kpi-profit-card');
  const profitVal = $('dash-kpi-profit');
  const marginChip = $('dash-kpi-margin');
  profitCard.classList.toggle('kpi-profit', summary.netCashProfit >= 0);
  profitCard.classList.toggle('kpi-loss', summary.netCashProfit < 0);
  profitVal.textContent = money(summary.netCashProfit);
  profitVal.className = `kpi-value ${summary.netCashProfit >= 0 ? 'positive' : 'negative'}`;
  marginChip.textContent = `${summary.profitMarginPct}%`;
  marginChip.className = `kpi-chip ${summary.netCashProfit >= 0 ? 'profit' : 'loss'}`;
  $('dash-kpi-profit-meta').textContent = `Gross (sold): ${money(
    summary.grossProfit
  )} · Unsold cost: ${money(summary.totalUnsoldCost)}`;

  // Alert container
  const alerts = [];
  if (summary.oversoldCount > 0) {
    alerts.push(
      `<div class="alert-banner"><div><strong>Stock note:</strong> ${summary.oversoldCount} item(s) have more units sold than purchased on ${esc(
        state.selectedDate
      )}. Check if yesterday's leftover stock was used or purchase quantity was skipped.</div></div>`
    );
  }
  alerts.push(buildPricingAlertHTML(getPricingIssueItems(), true));
  const alertEl = $('dash-alert-container');
  alertEl.innerHTML = alerts.join('');
  alertEl.querySelectorAll('[data-goto-tab]').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.gotoTab));
  });

  // Trend chart (last 14 active/recent days ending at selectedDate or latest)
  const sortedLogs = state.logs
    .map((l) => summarizeDay(l, state.itemsById))
    .filter((d) => d.hasActivity)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);

  if (sortedLogs.length === 0) {
    $('dash-trend-wrap').classList.add('hidden');
    $('dash-trend-empty').classList.remove('hidden');
  } else {
    $('dash-trend-wrap').classList.remove('hidden');
    $('dash-trend-empty').classList.add('hidden');
    renderTrendChart('dash-trend-chart', sortedLogs, cur());
  }

  // Item profit chart (selected day)
  const activeRows = summary.rows.filter((r) => r.hasActivity);
  if (activeRows.length === 0) {
    $('dash-item-wrap').classList.add('hidden');
    $('dash-item-empty').classList.remove('hidden');
  } else {
    $('dash-item-wrap').classList.remove('hidden');
    $('dash-item-empty').classList.add('hidden');
    renderItemProfitChart('dash-item-chart', activeRows, cur());
  }

  // Breakdown table
  const tbody = $('dash-breakdown-body');
  const tfoot = $('dash-breakdown-foot');
  if (activeRows.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align: center; padding: 30px; color: var(--text-muted);">
          No purchases or sales entered for ${esc(fmtDateNice(state.selectedDate))}.
          Click <strong>+ Enter Purchases &amp; Sales</strong> to start.
        </td>
      </tr>
    `;
    tfoot.innerHTML = '';
  } else {
    tbody.innerHTML = activeRows
      .map((r) => {
        const leftText =
          r.remainingUnits > 0
            ? `${fmtQty(r.remainingUnits)} left`
            : r.remainingUnits < 0
            ? `<span class="badge badge-warn">+${fmtQty(Math.abs(r.remainingUnits))} extra</span>`
            : '0';
        return `
          <tr>
            <td class="item-cell">
              <div class="item-name">${esc(r.name)}</div>
              ${r.subtitle ? `<div class="item-sub">${esc(r.subtitle)}</div>` : ''}
            </td>
            <td class="col-buy num">${fmtQty(r.purchasedUnits)}</td>
            <td class="col-buy num">${money(r.purchaseCost)}</td>
            <td class="col-sell num">${fmtQty(r.soldParcels)}${
          r.looseSoldUnits > 0 ? ` <span class="unit-tag">+${fmtQty(r.looseSoldUnits)}pc</span>` : ''
        }</td>
            <td class="col-sell num">${money(r.salesRevenue)}</td>
            <td class="num">${leftText}</td>
            <td class="num ${profitClass(r.grossProfit)}">${money(r.grossProfit)}</td>
            <td class="num ${profitClass(r.cashProfit)}">${money(r.cashProfit)}</td>
          </tr>
        `;
      })
      .join('');

    tfoot.innerHTML = `
      <tr>
        <td>Totals (Before Extra Expenses)</td>
        <td class="num">${fmtQty(summary.totalPurchasedUnits)}</td>
        <td class="num">${money(summary.totalPurchaseCost)}</td>
        <td class="num">${fmtQty(summary.totalSoldParcels)}</td>
        <td class="num">${money(summary.totalSalesRevenue)}</td>
        <td class="num">${fmtQty(summary.totalRemainingUnits)} left</td>
        <td class="num ${profitClass(summary.grossProfit)}">${money(summary.grossProfit)}</td>
        <td class="num ${profitClass(summary.totalSalesRevenue - summary.totalPurchaseCost)}">${money(
      summary.totalSalesRevenue - summary.totalPurchaseCost
    )}</td>
      </tr>
    `;
  }
}

// ==================== TAB 2: DAILY ENTRY ====================

function applyLooseColumnVisibility() {
  const show = state.settings.showLooseColumn !== false;
  document.querySelectorAll('#entry-table .loose-col').forEach((el) => {
    el.classList.toggle('hidden', !show);
  });
  const sellGroupTh = $('entry-sell-group-th');
  if (sellGroupTh) {
    sellGroupTh.setAttribute('colspan', show ? '4' : '3');
  }
}

function renderDailyEntry() {
  $('entry-date-nice').textContent = fmtDateNice(state.selectedDate);
  $('entry-date-input').value = state.selectedDate;
  $('entry-notes').value = state.draftNotes || '';

  const tbody = $('entry-table-body');
  tbody.innerHTML = state.draftEntries
    .map((entry, idx) => {
      const r = calcEntryRow(entry, state.itemsById[entry.itemId] || {});
      const leftHtml = formatLeftCell(r);
      return `
        <tr data-row-idx="${idx}">
          <td class="item-cell">
            <div class="item-name">${esc(r.name)}</div>
            <div class="item-sub">
              ${r.subtitle ? `<span>${esc(r.subtitle)}</span>` : ''}
              <span class="badge badge-neutral">${fmtQty(r.parcelQty)} pc / pkt</span>
            </div>
          </td>
          <td class="col-buy num">${money(r.purchaseUnitPrice)}</td>
          <td class="col-buy center">
            <div class="qty-control">
              <button type="button" class="step-btn" data-action="step" data-idx="${idx}" data-field="purchasedUnits" data-delta="-1">−</button>
              <input
                type="number"
                class="qty-input buy-input"
                min="0"
                step="1"
                data-idx="${idx}"
                data-field="purchasedUnits"
                value="${entry.purchasedUnits || ''}"
                placeholder="0"
                aria-label="${esc(r.name)} purchased quantity"
              />
              <button type="button" class="step-btn" data-action="step" data-idx="${idx}" data-field="purchasedUnits" data-delta="1">+</button>
              <button type="button" class="step-btn quick-plus hide-mobile" data-action="step" data-idx="${idx}" data-field="purchasedUnits" data-delta="10">+10</button>
            </div>
          </td>
          <td class="col-buy num" data-cell="purchaseCost">${money(r.purchaseCost)}</td>

          <td class="col-sell num">${money(r.parcelSellPrice)}</td>
          <td class="col-sell center">
            <div class="qty-control">
              <button type="button" class="step-btn" data-action="step" data-idx="${idx}" data-field="soldParcels" data-delta="-1">−</button>
              <input
                type="number"
                class="qty-input sell-input"
                min="0"
                step="1"
                data-idx="${idx}"
                data-field="soldParcels"
                value="${entry.soldParcels || ''}"
                placeholder="0"
                aria-label="${esc(r.name)} sold parcels"
              />
              <button type="button" class="step-btn" data-action="step" data-idx="${idx}" data-field="soldParcels" data-delta="1">+</button>
              <button type="button" class="step-btn quick-plus hide-mobile" data-action="step" data-idx="${idx}" data-field="soldParcels" data-delta="5">+5</button>
            </div>
            <div class="unit-tag" data-cell="unitsUsed">${fmtQty(r.unitsUsedByParcels)} pcs</div>
          </td>
          <td class="col-sell center loose-col">
            <input
              type="number"
              class="qty-input qty-input-sm sell-input"
              min="0"
              step="1"
              data-idx="${idx}"
              data-field="looseSoldUnits"
              value="${entry.looseSoldUnits || ''}"
              placeholder="0"
              aria-label="${esc(r.name)} loose units sold"
            />
          </td>
          <td class="col-sell num" data-cell="salesRevenue">${money(r.salesRevenue)}</td>

          <td class="num" data-cell="remaining">${leftHtml}</td>
          <td class="num ${profitClass(r.grossProfit)}" data-cell="grossProfit">${money(r.grossProfit)}</td>
          <td class="num ${profitClass(r.cashProfit)}" data-cell="cashProfit">${money(r.cashProfit)}</td>
        </tr>
      `;
    })
    .join('');

  applyLooseColumnVisibility();
  updateEntryTotals();
  renderExpensesList();
}

function formatLeftCell(r) {
  if (!r.hasActivity) return '<span class="val-zero">—</span>';
  if (r.remainingUnits > 0) {
    return `<span>${fmtQty(r.remainingUnits)} pc</span>`;
  }
  if (r.remainingUnits < 0) {
    return `<span class="badge badge-warn">+${fmtQty(Math.abs(r.remainingUnits))} over</span>`;
  }
  return '<span class="badge badge-profit">Sold out</span>';
}

function updateEntryRowDOM(idx) {
  const tr = document.querySelector(`#entry-table-body tr[data-row-idx="${idx}"]`);
  if (!tr) return;
  const entry = state.draftEntries[idx];
  const r = calcEntryRow(entry, state.itemsById[entry.itemId] || {});

  tr.querySelector('[data-cell="purchaseCost"]').textContent = money(r.purchaseCost);
  tr.querySelector('[data-cell="unitsUsed"]').textContent = `${fmtQty(r.unitsUsedByParcels)} pcs`;
  tr.querySelector('[data-cell="salesRevenue"]').textContent = money(r.salesRevenue);
  tr.querySelector('[data-cell="remaining"]').innerHTML = formatLeftCell(r);

  const grossCell = tr.querySelector('[data-cell="grossProfit"]');
  grossCell.textContent = money(r.grossProfit);
  grossCell.className = `num ${profitClass(r.grossProfit)}`;

  const cashCell = tr.querySelector('[data-cell="cashProfit"]');
  cashCell.textContent = money(r.cashProfit);
  cashCell.className = `num ${profitClass(r.cashProfit)}`;

  updateEntryTotals();
}

function updateEntryTotals() {
  const s = getDraftSummary();
  const showLoose = state.settings.showLooseColumn !== false;

  $('entry-table-foot').innerHTML = `
    <tr>
      <td>Daily Totals</td>
      <td class="num"></td>
      <td class="center">${fmtQty(s.totalPurchasedUnits)} pcs</td>
      <td class="num">${money(s.totalPurchaseCost)}</td>
      <td class="num"></td>
      <td class="center">${fmtQty(s.totalSoldParcels)} pkts</td>
      ${showLoose ? `<td class="center loose-col">${fmtQty(s.rows.reduce((a, r) => a + r.looseSoldUnits, 0))} pcs</td>` : ''}
      <td class="num">${money(s.totalSalesRevenue)}</td>
      <td class="num">${fmtQty(s.totalRemainingUnits)} left</td>
      <td class="num ${profitClass(s.grossProfit)}">${money(s.grossProfit)}</td>
      <td class="num ${profitClass(s.totalSalesRevenue - s.totalPurchaseCost)}">${money(
    s.totalSalesRevenue - s.totalPurchaseCost
  )}</td>
    </tr>
  `;

  $('entry-expense-total-badge').textContent = money(s.totalExpenses);
  $('entry-summary-gross').textContent = money(s.grossProfit);
  $('entry-summary-gross').className = `val ${profitClass(s.grossProfit)}`;
  $('entry-summary-unsold').textContent = money(s.totalUnsoldCost);
  $('entry-summary-adjusted').textContent = money(s.adjustedProfit);
  $('entry-summary-adjusted').className = `val ${profitClass(s.adjustedProfit)}`;
  $('entry-summary-net').textContent = money(s.netCashProfit);
  $('entry-summary-net').className = `val ${profitClass(s.netCashProfit)}`;

  $('sticky-buy').textContent = money(s.totalPurchaseCost);
  $('sticky-sell').textContent = money(s.totalSalesRevenue);
  $('sticky-exp').textContent = money(s.totalExpenses);
  $('sticky-net').textContent = money(s.netCashProfit);
  $('sticky-net-wrap').className = `summary-metric ${s.netCashProfit >= 0 ? 'profit' : 'loss'}`;

  const alertEl = $('entry-alert-container');
  if (s.oversoldCount > 0) {
    alertEl.innerHTML = `
      <div class="alert-banner">
        <div><strong>Heads up:</strong> ${s.oversoldCount} item(s) show more units sold than purchased today. Make sure you entered the full purchased quantity (or note carried-over stock from yesterday).</div>
      </div>
    `;
  } else {
    alertEl.innerHTML = '';
  }
}

function renderExpensesList() {
  const listEl = $('expense-list');
  if (state.draftExpenses.length === 0) {
    listEl.innerHTML = `<div class="form-hint" style="padding: 8px 0;">No extra expenses added for this day yet.</div>`;
    return;
  }
  listEl.innerHTML = state.draftExpenses
    .map(
      (ex, i) => `
      <div class="expense-item">
        <div class="expense-item-info">
          <div class="expense-item-title">${esc(ex.label)}</div>
          <div class="expense-item-cat">${esc(ex.category || 'Other')}</div>
        </div>
        <div class="expense-item-right">
          <strong>${money(ex.amount)}</strong>
          <button type="button" class="btn btn-danger btn-sm btn-icon" data-del-exp="${i}" title="Remove expense">✕</button>
        </div>
      </div>
    `
    )
    .join('');
}

async function saveCurrentDay() {
  const btn = $('btn-save-day');
  btn.disabled = true;
  const origText = btn.textContent;
  btn.textContent = 'Saving...';

  try {
    const cleanEntries = state.draftEntries.map((e) => ({
      itemId: e.itemId,
      name: e.name,
      subtitle: e.subtitle || '',
      unitCost: round2(num(e.unitCost)),
      parcelQty: Math.max(1, num(e.parcelQty, 1)),
      parcelPrice: round2(num(e.parcelPrice)),
      purchasedUnits: Math.max(0, num(e.purchasedUnits)),
      soldParcels: Math.max(0, num(e.soldParcels)),
      looseSoldUnits: Math.max(0, num(e.looseSoldUnits)),
    }));

    const payload = await shopDB.saveDailyLog(state.selectedDate, {
      entries: cleanEntries,
      expenses: state.draftExpenses,
      notes: state.draftNotes,
    });

    state.logsByDate[state.selectedDate] = payload;
    state.logs = Object.values(state.logsByDate).sort((a, b) => a.date.localeCompare(b.date));
    state.dirty = false;
    updateDirtyIndicator();

    showToast(
      `Saved ${state.selectedDate} to Firebase Firestore!`,
      'success'
    );
    if (state.isAdmin) {
      renderDashboard();
      renderReports();
    }
  } catch (err) {
    console.error(err);
    showToast(`Save failed: ${err.message || err}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

function copyPreviousPurchases() {
  const prevDates = Object.keys(state.logsByDate)
    .filter((d) => d < state.selectedDate)
    .sort();
  if (prevDates.length === 0) {
    showToast('No earlier saved day found to copy from.', 'warn');
    return;
  }
  const latestPrevDate = prevDates[prevDates.length - 1];
  const prevLog = state.logsByDate[latestPrevDate];
  const prevMap = new Map((prevLog.entries || []).map((e) => [e.itemId, e]));

  let copied = 0;
  state.draftEntries.forEach((entry) => {
    const p = prevMap.get(entry.itemId);
    if (p && p.purchasedUnits > 0) {
      entry.purchasedUnits = num(p.purchasedUnits);
      copied++;
    }
  });

  if (copied === 0) {
    showToast(`No purchased quantities found on ${latestPrevDate}.`, 'warn');
    return;
  }
  markDirty();
  renderDailyEntry();
  showToast(`Copied ${copied} purchase quantities from ${latestPrevDate}.`, 'success');
}

// ==================== TAB 3: MENU & PRICES ====================

function renderMenu() {
  const search = state.menuSearch.trim().toLowerCase();
  const issues = state.isAdmin ? getPricingIssueItems() : [];
  $('menu-alert-container').innerHTML = buildPricingAlertHTML(issues, false);

  const filtered = state.items.filter((item) => {
    if (item.active === false) return false;
    const econ = getItemEconomics(item);
    if (state.menuFilter === 'profit' && econ.status !== 'profit') return false;
    if (state.menuFilter === 'issue' && econ.status === 'profit') return false;
    if (search) {
      const hay = `${item.name} ${item.subtitle || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const tbody = $('menu-table-body');
  const colSpan = state.isAdmin ? 10 : 9;
  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${colSpan}" style="text-align: center; padding: 28px; color: var(--text-muted);">
          No matching food items found.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered
    .map((item) => {
      const e = getItemEconomics(item);
      const badge =
        e.status === 'profit'
          ? `<span class="badge badge-profit">Profit</span>`
          : e.status === 'loss'
          ? `<span class="badge badge-loss">Loss!</span>`
          : `<span class="badge badge-warn">Break-even</span>`;
      const actionsCell = state.isAdmin
        ? `<td class="center no-print">
            <button type="button" class="btn btn-sm" data-edit-item="${esc(item.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm btn-icon" data-delete-item="${esc(item.id)}" title="Delete item">🗑</button>
          </td>`
        : '';
      return `
        <tr>
          <td class="item-cell">
            <div class="item-name">${esc(item.name)}</div>
            ${item.subtitle ? `<div class="item-sub">${esc(item.subtitle)}</div>` : ''}
          </td>
          <td class="col-buy num">${money(e.purchaseUnitPrice)}</td>
          <td class="col-sell center"><strong>${fmtQty(e.parcelQty)}</strong></td>
          <td class="col-sell num"><strong>${money(e.parcelSellPrice)}</strong></td>
          <td class="col-sell num">${money(e.sellPerUnit)}</td>
          <td class="num">${money(e.costPerParcel)}</td>
          <td class="num ${profitClass(e.profitPerParcel)}">${money(e.profitPerParcel)}</td>
          <td class="num ${profitClass(e.marginPercent)}">${e.marginPercent.toFixed(1)}%</td>
          <td class="center">${badge}</td>
          ${actionsCell}
        </tr>
      `;
    })
    .join('');
}

function openItemModal(item = null) {
  $('item-modal-title').textContent = item ? `Edit: ${item.name}` : 'Add New Food Item';
  $('item-id').value = item?.id || '';
  $('item-name').value = item?.name || '';
  $('item-subtitle').value = item?.subtitle || '';
  $('item-buy-price').value = item ? item.purchaseUnitPrice : '';
  $('item-parcel-qty').value = item ? item.parcelQty : 1;
  $('item-parcel-price').value = item ? item.parcelSellPrice : '';
  $('item-sort-order').value = item?.sortOrder || state.items.length + 1;
  updateItemModalPreview();
  $('item-modal-backdrop').classList.remove('hidden');
}

function closeItemModal() {
  $('item-modal-backdrop').classList.add('hidden');
}

function updateItemModalPreview() {
  const e = getItemEconomics({
    purchaseUnitPrice: $('item-buy-price').value,
    parcelQty: $('item-parcel-qty').value,
    parcelSellPrice: $('item-parcel-price').value,
  });
  $('prev-cost').textContent = money(e.costPerParcel);
  $('prev-profit').textContent = money(e.profitPerParcel);
  $('prev-profit').className = `val ${profitClass(e.profitPerParcel)}`;
  $('prev-margin').textContent = `${e.marginPercent.toFixed(1)}%`;
  $('prev-margin').className = `val ${profitClass(e.marginPercent)}`;
}

async function handleItemFormSubmit(ev) {
  ev.preventDefault();
  const existingId = $('item-id').value.trim();
  const name = $('item-name').value.trim();
  if (!name) return;

  let id = existingId;
  if (!id) {
    id = slugify($('item-subtitle').value || name);
    if (state.itemsById[id]) id = `${id}-${Date.now().toString().slice(-4)}`;
  }

  const itemPayload = {
    id,
    name,
    subtitle: $('item-subtitle').value.trim(),
    purchaseUnitPrice: round2(num($('item-buy-price').value)),
    parcelQty: Math.max(1, Math.round(num($('item-parcel-qty').value, 1))),
    parcelSellPrice: round2(num($('item-parcel-price').value)),
    sortOrder: Math.max(1, Math.round(num($('item-sort-order').value, state.items.length + 1))),
    active: true,
  };

  try {
    await shopDB.saveItem(itemPayload);
    await reloadAllData();
    // Update draft pricing for items with no activity yet on selected date
    const existingEntry = state.draftEntries.find((d) => d.itemId === id);
    if (existingEntry) {
      existingEntry.name = itemPayload.name;
      existingEntry.subtitle = itemPayload.subtitle;
      if (
        existingEntry.purchasedUnits === 0 &&
        existingEntry.soldParcels === 0 &&
        existingEntry.looseSoldUnits === 0
      ) {
        existingEntry.unitCost = itemPayload.purchaseUnitPrice;
        existingEntry.parcelQty = itemPayload.parcelQty;
        existingEntry.parcelPrice = itemPayload.parcelSellPrice;
      }
    } else if (!state.dirty) {
      loadDraftForDate(state.selectedDate);
    } else {
      state.draftEntries.push({
        itemId: itemPayload.id,
        name: itemPayload.name,
        subtitle: itemPayload.subtitle,
        unitCost: itemPayload.purchaseUnitPrice,
        parcelQty: itemPayload.parcelQty,
        parcelPrice: itemPayload.parcelSellPrice,
        purchasedUnits: 0,
        soldParcels: 0,
        looseSoldUnits: 0,
      });
    }
    closeItemModal();
    renderAll();
    showToast(`Saved "${name}".`, 'success');
  } catch (err) {
    showToast(`Failed to save item: ${err.message || err}`, 'error');
  }
}

// ==================== TAB 4: REPORTS & HISTORY ====================

function getReportDateBounds() {
  const today = todayISO();
  if (state.reportRange === '7') {
    return { from: addDaysISO(today, -6), to: today, label: 'Last 7 Days' };
  }
  if (state.reportRange === '30') {
    return { from: addDaysISO(today, -29), to: today, label: 'Last 30 Days' };
  }
  if (state.reportRange === 'month') {
    const [y, m] = today.split('-');
    return { from: `${y}-${m}-01`, to: today, label: 'This Month' };
  }
  if (state.reportRange === 'custom') {
    return {
      from: state.reportFrom || '0000-01-01',
      to: state.reportTo || '9999-12-31',
      label: `${state.reportFrom || 'Start'} to ${state.reportTo || 'Today'}`,
    };
  }
  return { from: '0000-01-01', to: '9999-12-31', label: 'All Time' };
}

function renderReports() {
  const { from, to, label } = getReportDateBounds();
  const filteredLogs = state.logs.filter((l) => l.date >= from && l.date <= to);
  const report = aggregateReports(filteredLogs, state.itemsById);
  state.lastReportData = { ...report, label };

  $('rep-range-label').textContent = `${label} · ${report.activeDays} active day(s)`;
  $('rep-kpi-sales').textContent = money(report.totalSales);
  $('rep-kpi-sales-meta').textContent = `${fmtQty(report.totalParcels)} parcels · ${report.activeDays} day(s)`;
  $('rep-kpi-purchases').textContent = money(report.totalPurchases);
  $('rep-kpi-purchases-meta').textContent = `${fmtQty(report.totalUnitsBought)} units bought`;
  $('rep-kpi-expenses').textContent = money(report.totalExpenses);
  $('rep-kpi-unsold-meta').textContent = `Unsold stock value: ${money(report.totalUnsoldCost)}`;

  const pCard = $('rep-kpi-profit-card');
  const pVal = $('rep-kpi-profit');
  const pMargin = $('rep-kpi-margin');
  pCard.classList.toggle('kpi-profit', report.netCashProfit >= 0);
  pCard.classList.toggle('kpi-loss', report.netCashProfit < 0);
  pVal.textContent = money(report.netCashProfit);
  pVal.className = `kpi-value ${report.netCashProfit >= 0 ? 'positive' : 'negative'}`;
  pMargin.textContent = `${report.profitMarginPct}%`;
  pMargin.className = `kpi-chip ${report.netCashProfit >= 0 ? 'profit' : 'loss'}`;
  $('rep-kpi-avg-meta').textContent = `Avg/day: ${money(report.avgDailyProfit)}${
    report.bestDay ? ` · Best: ${report.bestDay.date}` : ''
  }`;

  if (report.dailySummaries.length === 0) {
    $('rep-trend-wrap').classList.add('hidden');
    $('rep-empty-state').classList.remove('hidden');
  } else {
    $('rep-trend-wrap').classList.remove('hidden');
    $('rep-empty-state').classList.add('hidden');
    renderTrendChart('rep-trend-chart', report.dailySummaries, cur());
  }

  // Item breakdown table
  const itemsBody = $('rep-items-body');
  if (report.itemBreakdown.length === 0) {
    itemsBody.innerHTML = `
      <tr><td colspan="9" style="text-align:center; padding:26px; color:var(--text-muted);">No item data in this range.</td></tr>
    `;
  } else {
    itemsBody.innerHTML = report.itemBreakdown
      .map(
        (r) => `
        <tr>
          <td class="item-cell">
            <div class="item-name">${esc(r.name)}</div>
            ${r.subtitle ? `<div class="item-sub">${esc(r.subtitle)}</div>` : ''}
          </td>
          <td class="col-buy num">${fmtQty(r.purchasedUnits)}</td>
          <td class="col-buy num">${money(r.purchaseCost)}</td>
          <td class="col-sell num">${fmtQty(r.soldParcels)}${
          r.looseSoldUnits > 0 ? ` <span class="unit-tag">+${fmtQty(r.looseSoldUnits)}pc</span>` : ''
        }</td>
          <td class="col-sell num">${fmtQty(r.totalSoldUnits)}</td>
          <td class="col-sell num">${money(r.salesRevenue)}</td>
          <td class="num">${fmtQty(r.remainingUnits)}</td>
          <td class="num ${profitClass(r.grossProfit)}">${money(r.grossProfit)}</td>
          <td class="num ${profitClass(r.cashProfit)}">${money(r.cashProfit)}</td>
        </tr>
      `
      )
      .join('');
  }

  // Day-by-day history table (newest first)
  const daysBody = $('rep-days-body');
  if (report.dailySummaries.length === 0) {
    daysBody.innerHTML = `
      <tr><td colspan="9" style="text-align:center; padding:26px; color:var(--text-muted);">No daily logs saved in this range.</td></tr>
    `;
  } else {
    daysBody.innerHTML = [...report.dailySummaries]
      .reverse()
      .map(
        (d) => `
        <tr class="clickable-row" data-open-date="${esc(d.date)}">
          <td><strong>${esc(d.date)}</strong><div class="item-sub">${esc(fmtDateNice(d.date))}</div></td>
          <td class="col-buy num">${money(d.totalPurchaseCost)}</td>
          <td class="col-sell num">${money(d.totalSalesRevenue)}</td>
          <td class="num">${money(d.totalExpenses)}</td>
          <td class="num ${profitClass(d.grossProfit)}">${money(d.grossProfit)}</td>
          <td class="num ${profitClass(d.netCashProfit)}">${money(d.netCashProfit)}</td>
          <td class="num">${d.profitMarginPct}%</td>
          <td class="hide-mobile" style="max-width:200px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(
            d.notes || '—'
          )}</td>
          <td class="center no-print">
            <button type="button" class="btn btn-sm" data-open-date="${esc(d.date)}">Edit</button>
          </td>
        </tr>
      `
      )
      .join('');
  }
}

function handleExportCSV() {
  const rep = state.lastReportData;
  if (!rep || rep.dailySummaries.length === 0) {
    showToast('No data to export in this date range.', 'warn');
    return;
  }
  const headers = [
    'Date',
    'Purchases Cost',
    'Sales Revenue',
    'Other Expenses',
    'COGS (Sold)',
    'Gross Profit (Sold)',
    'Actual Net Cash Profit',
    'Margin %',
    'Unsold Stock Cost',
    'Units Bought',
    'Parcels Sold',
    'Notes',
  ];
  const rows = rep.dailySummaries.map((d) => [
    d.date,
    d.totalPurchaseCost,
    d.totalSalesRevenue,
    d.totalExpenses,
    d.totalCOGS,
    d.grossProfit,
    d.netCashProfit,
    d.profitMarginPct,
    d.totalUnsoldCost,
    d.totalPurchasedUnits,
    d.totalSoldParcels,
    d.notes || '',
  ]);
  exportCSV(`food-shop-profit-${todayISO()}.csv`, headers, rows);
  showToast('CSV downloaded!', 'success');
}

// ==================== SETTINGS & FIREBASE MODAL ====================

function openSettingsModal(forceFirebaseOnly = false) {
  const showAdminSections = state.isAdmin && !forceFirebaseOnly;
  $('settings-admin-sections').classList.toggle('hidden', !showAdminSections);
  $('settings-backup-section').classList.toggle('hidden', !showAdminSections);

  if (showAdminSections) {
    $('set-shop-name').value = state.settings.shopName || '';
    $('set-currency').value = state.settings.currency || 'Rs.';
    loadAndRenderUsers();
  }

  const savedCfg = getSavedFirebaseConfig();
  $('fb-config-json').value = savedCfg ? JSON.stringify(savedCfg, null, 2) : '';
  updateDbBadge();
  $('settings-modal-backdrop').classList.remove('hidden');
}

function closeSettingsModal() {
  $('settings-modal-backdrop').classList.add('hidden');
}

async function loadAndRenderUsers() {
  const listEl = $('users-list');
  if (!state.isAdmin || !listEl) return;
  listEl.innerHTML = `<div class="form-hint">Loading users...</div>`;
  try {
    state.usersList = await shopDB.listUsers();
    renderUsersList();
  } catch (err) {
    listEl.innerHTML = `<div class="auth-error">${esc(shopDB.friendlyError(err))}</div>`;
  }
}

function renderUsersList() {
  const listEl = $('users-list');
  if (!listEl) return;
  if (state.usersList.length === 0) {
    listEl.innerHTML = `<div class="form-hint">No user profiles found.</div>`;
    return;
  }
  const myUid = state.authUser?.uid;
  listEl.innerHTML = state.usersList
    .map((u) => {
      const isSelf = u.uid === myUid;
      const isActive = u.active !== false;
      const roleClass = u.role === 'admin' ? 'admin' : 'user';
      return `
        <div class="user-row">
          <div class="user-row-info">
            <div class="user-row-title">
              <span>${esc(u.displayName || u.email || 'User')}</span>
              <span class="role-pill ${roleClass}">${u.role === 'admin' ? 'ADMIN' : 'USER'}</span>
              ${isActive ? '' : '<span class="badge badge-loss">Disabled</span>'}
              ${isSelf ? '<span class="badge badge-neutral">You</span>' : ''}
            </div>
            <div class="user-row-sub">${esc(u.email || '')} · UID: ${esc(u.uid)}</div>
          </div>
          <div class="user-row-actions">
            ${
              isSelf
                ? ''
                : `
                  <button type="button" class="btn btn-sm" data-user-role="${esc(u.uid)}" data-next-role="${
                    u.role === 'admin' ? 'user' : 'admin'
                  }">
                    ${u.role === 'admin' ? 'Make User' : 'Make Admin'}
                  </button>
                  <button type="button" class="btn btn-sm" data-user-active="${esc(u.uid)}" data-next-active="${
                    isActive ? 'false' : 'true'
                  }">
                    ${isActive ? 'Disable' : 'Enable'}
                  </button>
                  <button type="button" class="btn btn-danger btn-sm btn-icon" data-user-del="${esc(
                    u.uid
                  )}" title="Remove access">🗑</button>
                `
            }
          </div>
        </div>
      `;
    })
    .join('');
}

/**
 * Accepts either strict JSON OR raw JS snippet copied from Firebase Console:
 *   const firebaseConfig = { apiKey: "...", projectId: "...", ... };
 */
function parseFirebaseConfigInput(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) throw new Error('Please paste your firebaseConfig object first.');

  // First try direct JSON
  try {
    return JSON.parse(trimmed);
  } catch {
    // Extract object literal between first '{' and last '}'
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
      throw new Error('Could not find a { ... } config object.');
    }
    const objStr = trimmed
      .slice(start, end + 1)
      // Remove single-line comments safely (don't strip // inside https:// URLs)
      .replace(/(^|\s)\/\/.*$/gm, '$1')
      // Quote unquoted keys like apiKey: -> "apiKey":
      .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
      // Single quotes -> double quotes
      .replace(/'([^']*)'/g, '"$1"')
      // Remove trailing commas
      .replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(objStr);
  }
}

async function handleFirebaseConnect() {
  const btn = $('btn-fb-connect');
  const errBox = $('settings-fb-error');
  errBox.classList.add('hidden');
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = 'Connecting...';

  try {
    const cfg = parseFirebaseConfigInput($('fb-config-json').value);
    await shopDB.testConfigFormat(cfg);
    saveFirebaseConfig(cfg);
    await shopDB.init();
    updateDbBadge();
    closeSettingsModal();
    showToast(`Firebase connected (${cfg.projectId}) — please sign in.`, 'success');
    shopDB.watchAuth(handleAuthStateChange);
  } catch (err) {
    errBox.textContent = shopDB.friendlyError(err);
    errBox.classList.remove('hidden');
    showToast('Firebase connection failed. See error details.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function handleSyncLocalToFirebase() {
  if (!state.isAdmin) {
    showToast('Only Admin can sync local data to Firebase.', 'error');
    return;
  }
  if (!confirm('Push your browser local items, settings, and daily logs to Firebase Firestore?')) {
    return;
  }
  const btn = $('btn-fb-sync-local');
  btn.disabled = true;
  try {
    const res = await shopDB.pushLocalToFirebase();
    await reloadAllData();
    loadDraftForDate(state.selectedDate);
    renderAll();
    showToast(
      `Synced ${res.itemsSynced} items & ${res.logsSynced} daily logs to Firebase!`,
      'success'
    );
  } catch (err) {
    showToast(`Sync failed: ${shopDB.friendlyError(err)}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function handleFirebaseDisconnect() {
  if (!confirm('Clear the saved Firebase config on this browser and sign out?')) return;
  await shopDB.signOut().catch(() => {});
  clearSavedFirebaseConfig();
  clearAppSessionData();
  await shopDB.init();
  updateDbBadge();
  closeSettingsModal();
  showAuthView('auth-no-fb-view');
  showToast('Firebase config cleared on this browser.', 'info');
}

// ==================== Event Bindings ====================

function bindEvents() {
  // ---------- Auth & Login Gate ----------
  $('btn-auth-open-fb').addEventListener('click', () => openSettingsModal(true));
  $('btn-auth-fb-settings').addEventListener('click', () => openSettingsModal(true));

  $('auth-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    const btn = $('btn-auth-submit');
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = 'Signing in...';
    try {
      await shopDB.signIn($('auth-email').value, $('auth-password').value);
      $('auth-password').value = '';
    } catch (err) {
      setAuthError(shopDB.friendlyError(err));
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  $('btn-auth-forgot').addEventListener('click', async () => {
    const email = $('auth-email').value.trim();
    if (!email) {
      setAuthError('Enter your email address above first, then click Forgot password.');
      return;
    }
    try {
      await shopDB.sendPasswordReset(email);
      setAuthSuccess(`Password reset link sent to ${email}. Check your inbox.`);
    } catch (err) {
      setAuthError(shopDB.friendlyError(err));
    }
  });

  $('btn-copy-uid').addEventListener('click', async () => {
    const uid = $('auth-profile-uid').textContent.trim();
    if (!uid || uid === '—') return;
    try {
      await navigator.clipboard.writeText(uid);
      showToast('UID copied!', 'success');
    } catch {
      showToast('Select and copy the UID manually.', 'warn');
    }
  });

  $('btn-recheck-profile').addEventListener('click', () => {
    if (shopDB.currentUser) {
      handleAuthStateChange(shopDB.currentUser);
    }
  });

  const doSignOut = async () => {
    if (state.dirty) {
      const ok = confirm('You have unsaved changes. Sign out anyway?');
      if (!ok) return;
    }
    await shopDB.signOut();
    showToast('Signed out.', 'info');
  };
  $('btn-sign-out').addEventListener('click', doSignOut);
  $('btn-no-profile-signout').addEventListener('click', doSignOut);

  // ---------- Users & Roles Management (Admin only) ----------
  $('btn-refresh-users').addEventListener('click', loadAndRenderUsers);

  $('create-user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.isAdmin) return;
    const btn = $('btn-create-user');
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = 'Creating...';
    try {
      const created = await shopDB.createStaffUser({
        displayName: $('new-user-name').value,
        email: $('new-user-email').value,
        password: $('new-user-password').value,
        role: $('new-user-role').value,
      });
      $('create-user-form').reset();
      showToast(`Created ${created.role} login for ${created.email}!`, 'success');
      await loadAndRenderUsers();
    } catch (err) {
      showToast(`Failed: ${shopDB.friendlyError(err)}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  $('link-uid-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.isAdmin) return;
    const uid = $('link-uid-id').value.trim();
    const email = $('link-uid-email').value.trim();
    const displayName = $('link-uid-name').value.trim() || email.split('@')[0];
    const role = $('link-uid-role').value;
    if (!uid || !email) return;
    try {
      await shopDB.saveUserProfile(uid, {
        uid,
        email,
        displayName,
        role,
        active: true,
        createdAt: new Date().toISOString(),
      });
      $('link-uid-form').reset();
      showToast(`Saved ${role} profile for ${email}.`, 'success');
      await loadAndRenderUsers();
    } catch (err) {
      showToast(`Failed: ${shopDB.friendlyError(err)}`, 'error');
    }
  });

  $('users-list').addEventListener('click', async (e) => {
    if (!state.isAdmin) return;
    const roleBtn = e.target.closest('button[data-user-role]');
    if (roleBtn) {
      const uid = roleBtn.dataset.userRole;
      const nextRole = roleBtn.dataset.nextRole;
      const u = state.usersList.find((x) => x.uid === uid);
      if (!u) return;
      await shopDB.saveUserProfile(uid, { ...u, role: nextRole });
      showToast(`Updated ${u.email} to ${nextRole.toUpperCase()}.`, 'success');
      await loadAndRenderUsers();
      return;
    }
    const activeBtn = e.target.closest('button[data-user-active]');
    if (activeBtn) {
      const uid = activeBtn.dataset.userActive;
      const nextActive = activeBtn.dataset.nextActive === 'true';
      const u = state.usersList.find((x) => x.uid === uid);
      if (!u) return;
      await shopDB.saveUserProfile(uid, { ...u, active: nextActive });
      showToast(`${u.email} ${nextActive ? 'enabled' : 'disabled'}.`, 'info');
      await loadAndRenderUsers();
      return;
    }
    const delBtn = e.target.closest('button[data-user-del]');
    if (delBtn) {
      const uid = delBtn.dataset.userDel;
      const u = state.usersList.find((x) => x.uid === uid);
      if (!u) return;
      if (!confirm(`Remove app access for ${u.email}?`)) return;
      await shopDB.deleteUserProfile(uid);
      showToast(`Removed access for ${u.email}.`, 'info');
      await loadAndRenderUsers();
    }
  });

  // Tab switching
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Dashboard date controls
  $('dash-prev-day').addEventListener('click', () =>
    changeSelectedDate(addDaysISO(state.selectedDate, -1))
  );
  $('dash-next-day').addEventListener('click', () =>
    changeSelectedDate(addDaysISO(state.selectedDate, 1))
  );
  $('dash-today-btn').addEventListener('click', () => changeSelectedDate(todayISO()));
  $('dash-date-input').addEventListener('change', (e) => changeSelectedDate(e.target.value));
  $('dash-go-entry-btn').addEventListener('click', () => switchTab('daily'));
  $('dash-empty-entry-btn').addEventListener('click', () => switchTab('daily'));
  $('dash-print-btn').addEventListener('click', () => window.print());

  // Daily entry date controls
  $('entry-prev-day').addEventListener('click', () =>
    changeSelectedDate(addDaysISO(state.selectedDate, -1))
  );
  $('entry-next-day').addEventListener('click', () =>
    changeSelectedDate(addDaysISO(state.selectedDate, 1))
  );
  $('entry-today-btn').addEventListener('click', () => changeSelectedDate(todayISO()));
  $('entry-date-input').addEventListener('change', (e) => changeSelectedDate(e.target.value));
  $('entry-copy-prev-btn').addEventListener('click', copyPreviousPurchases);
  $('entry-clear-btn').addEventListener('click', () => {
    if (!confirm('Clear all entered quantities and expenses for this day (not saved until you click Save)?')) return;
    state.draftEntries.forEach((e) => {
      e.purchasedUnits = 0;
      e.soldParcels = 0;
      e.looseSoldUnits = 0;
    });
    state.draftExpenses = [];
    state.draftNotes = '';
    markDirty();
    renderDailyEntry();
  });

  // Toggle loose pcs column
  $('toggle-loose-col').addEventListener('change', async (e) => {
    state.settings.showLooseColumn = e.target.checked;
    applyLooseColumnVisibility();
    updateEntryTotals();
    await shopDB.saveSettings(state.settings).catch(() => {});
  });

  // Daily entry table input & steppers (event delegation keeps cursor focus intact!)
  const entryBody = $('entry-table-body');
  entryBody.addEventListener('input', (e) => {
    const input = e.target.closest('input[data-field]');
    if (!input) return;
    const idx = Number(input.dataset.idx);
    const field = input.dataset.field;
    state.draftEntries[idx][field] = Math.max(0, num(input.value, 0));
    markDirty();
    updateEntryRowDOM(idx);
  });

  entryBody.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action="step"]');
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    const field = btn.dataset.field;
    const delta = Number(btn.dataset.delta);
    const nextVal = Math.max(0, num(state.draftEntries[idx][field], 0) + delta);
    state.draftEntries[idx][field] = nextVal;
    const input = entryBody.querySelector(`input[data-idx="${idx}"][data-field="${field}"]`);
    if (input) input.value = nextVal > 0 ? nextVal : '';
    markDirty();
    updateEntryRowDOM(idx);
  });

  // Notes
  $('entry-notes').addEventListener('input', (e) => {
    state.draftNotes = e.target.value;
    markDirty();
  });

  // Expenses form
  $('expense-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const label = $('exp-label').value.trim();
    const category = $('exp-category').value;
    const amount = round2(num($('exp-amount').value));
    if (!label || amount <= 0) return;

    state.draftExpenses.push({
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      category,
      amount,
    });
    $('exp-label').value = '';
    $('exp-amount').value = '';
    markDirty();
    renderExpensesList();
    updateEntryTotals();
  });

  $('expense-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-del-exp]');
    if (!btn) return;
    const idx = Number(btn.dataset.delExp);
    state.draftExpenses.splice(idx, 1);
    markDirty();
    renderExpensesList();
    updateEntryTotals();
  });

  // Save day button
  $('btn-save-day').addEventListener('click', saveCurrentDay);

  // Menu tab events
  $('menu-search').addEventListener('input', (e) => {
    state.menuSearch = e.target.value;
    renderMenu();
  });
  $('menu-filter-pills').addEventListener('click', (e) => {
    const pill = e.target.closest('button[data-filter]');
    if (!pill) return;
    state.menuFilter = pill.dataset.filter;
    $('menu-filter-pills').querySelectorAll('.filter-pill').forEach((p) => {
      p.classList.toggle('active', p === pill);
    });
    renderMenu();
  });
  $('btn-add-item').addEventListener('click', () => {
    if (!state.isAdmin) return;
    openItemModal(null);
  });
  $('btn-reset-seed').addEventListener('click', async () => {
    if (!state.isAdmin) return;
    if (!confirm('Reset Menu & Prices back to the 13 default items from your uploaded sheets? Past daily logs will stay safe.')) return;
    await shopDB.resetItemsToSeed();
    await reloadAllData();
    loadDraftForDate(state.selectedDate);
    renderAll();
    showToast('Menu reset to default Yellow & Green sheet prices.', 'success');
  });

  $('menu-table-body').addEventListener('click', async (e) => {
    if (!state.isAdmin) return;
    const editBtn = e.target.closest('button[data-edit-item]');
    if (editBtn) {
      const item = state.itemsById[editBtn.dataset.editItem];
      if (item) openItemModal(item);
      return;
    }
    const delBtn = e.target.closest('button[data-delete-item]');
    if (delBtn) {
      const item = state.itemsById[delBtn.dataset.deleteItem];
      if (!item) return;
      if (!confirm(`Delete "${item.name}" from the menu? Past saved days keep their history.`)) return;
      await shopDB.deleteItem(item.id);
      await reloadAllData();
      if (!state.dirty) loadDraftForDate(state.selectedDate);
      renderAll();
      showToast(`Deleted "${item.name}".`, 'info');
    }
  });

  // Item modal
  $('item-modal-close').addEventListener('click', closeItemModal);
  $('item-modal-cancel').addEventListener('click', closeItemModal);
  $('item-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('item-modal-backdrop')) closeItemModal();
  });
  ['item-buy-price', 'item-parcel-qty', 'item-parcel-price'].forEach((id) => {
    $(id).addEventListener('input', updateItemModalPreview);
  });
  $('item-form').addEventListener('submit', handleItemFormSubmit);

  // Reports tab events
  $('report-range-pills').addEventListener('click', (e) => {
    const pill = e.target.closest('button[data-range]');
    if (!pill) return;
    state.reportRange = pill.dataset.range;
    $('report-range-pills').querySelectorAll('.filter-pill').forEach((p) => {
      p.classList.toggle('active', p === pill);
    });
    const customBox = $('report-custom-dates');
    customBox.classList.toggle('hidden', state.reportRange !== 'custom');
    if (state.reportRange === 'custom') {
      if (!state.reportFrom) state.reportFrom = addDaysISO(todayISO(), -29);
      if (!state.reportTo) state.reportTo = todayISO();
      $('report-from').value = state.reportFrom;
      $('report-to').value = state.reportTo;
    }
    renderReports();
  });
  $('report-from').addEventListener('change', (e) => {
    state.reportFrom = e.target.value;
    renderReports();
  });
  $('report-to').addEventListener('change', (e) => {
    state.reportTo = e.target.value;
    renderReports();
  });
  $('btn-export-csv').addEventListener('click', handleExportCSV);
  $('btn-print-report').addEventListener('click', () => window.print());

  $('rep-days-body').addEventListener('click', (e) => {
    const row = e.target.closest('[data-open-date]');
    if (!row) return;
    const d = row.dataset.openDate;
    changeSelectedDate(d);
    switchTab('daily');
  });

  // Settings modal (Admin only when signed in)
  $('btn-open-settings').addEventListener('click', () => {
    if (state.isAdmin) openSettingsModal(false);
  });
  $('btn-settings-icon').addEventListener('click', () => {
    if (state.isAdmin) openSettingsModal(false);
  });
  $('settings-modal-close').addEventListener('click', closeSettingsModal);
  $('settings-modal-done').addEventListener('click', closeSettingsModal);
  $('settings-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('settings-modal-backdrop')) closeSettingsModal();
  });

  $('btn-save-shop-settings').addEventListener('click', async () => {
    const next = {
      ...state.settings,
      shopName: $('set-shop-name').value.trim() || 'My Food Shop',
      currency: $('set-currency').value || 'Rs.',
    };
    state.settings = await shopDB.saveSettings(next);
    applySettingsToHeader();
    renderAll();
    showToast('Shop settings saved!', 'success');
  });

  $('btn-fb-connect').addEventListener('click', handleFirebaseConnect);
  $('btn-fb-sync-local').addEventListener('click', handleSyncLocalToFirebase);
  $('btn-fb-disconnect').addEventListener('click', handleFirebaseDisconnect);

  // Backup / Restore
  $('btn-backup-export').addEventListener('click', async () => {
    const backup = await shopDB.exportBackup();
    downloadFile(
      `food-shop-backup-${todayISO()}.json`,
      JSON.stringify(backup, null, 2),
      'application/json'
    );
    showToast('Backup JSON downloaded!', 'success');
  });

  $('input-backup-import').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await shopDB.importBackup(parsed);
      await reloadAllData();
      loadDraftForDate(state.selectedDate);
      applySettingsToHeader();
      renderAll();
      showToast(
        `Restored ${res.itemsImported} items & ${res.logsImported} daily logs!`,
        'success'
      );
    } catch (err) {
      showToast(`Restore failed: ${err.message || err}`, 'error');
    } finally {
      e.target.value = '';
    }
  });

  // Warn before closing tab with unsaved Daily Entry edits
  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

bootstrap();
