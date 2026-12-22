// Formatting, CSV export, chart rendering, and small UI helpers.

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtMoney(value, currency = 'Rs.') {
  const n = Number(value) || 0;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${currency} ${abs}`;
}

export function fmtMoneyShort(value, currency = 'Rs.') {
  const n = Number(value) || 0;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 100000) return `${sign}${currency} ${(abs / 1000).toFixed(0)}k`;
  if (abs >= 10000) return `${sign}${currency} ${(abs / 1000).toFixed(1)}k`;
  return `${sign}${currency} ${abs.toLocaleString('en-US', {
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function fmtQty(value) {
  const n = Number(value) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

export function fmtDateNice(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function fmtDateShort(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function addDaysISO(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

export function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exports rows to CSV with UTF-8 BOM so Tamil text renders correctly in Excel.
 */
export function exportCSV(filename, headers, rows) {
  const escapeCell = (val) => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ];
  // \uFEFF = UTF-8 BOM for Microsoft Excel compatibility with Tamil Unicode
  downloadFile(filename, `\uFEFF${lines.join('\r\n')}`, 'text/csv;charset=utf-8;');
}

const chartInstances = {};

export function destroyChart(key) {
  if (chartInstances[key]) {
    chartInstances[key].destroy();
    delete chartInstances[key];
  }
}

export function renderTrendChart(canvasId, dailyPoints, currency) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof window.Chart === 'undefined') return;
  destroyChart(canvasId);

  const labels = dailyPoints.map((d) => fmtDateShort(d.date));
  const sales = dailyPoints.map((d) => d.totalSalesRevenue);
  const purchases = dailyPoints.map((d) => d.totalPurchaseCost);
  const profit = dailyPoints.map((d) => d.netCashProfit);

  chartInstances[canvasId] = new window.Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Purchases',
          data: purchases,
          backgroundColor: 'rgba(234, 179, 8, 0.75)',
          borderColor: 'rgb(202, 138, 4)',
          borderWidth: 1,
          borderRadius: 6,
          order: 2,
        },
        {
          label: 'Sales',
          data: sales,
          backgroundColor: 'rgba(34, 197, 94, 0.75)',
          borderColor: 'rgb(22, 163, 74)',
          borderWidth: 1,
          borderRadius: 6,
          order: 2,
        },
        {
          type: 'line',
          label: 'Net Profit',
          data: profit,
          borderColor: 'rgb(15, 23, 42)',
          backgroundColor: 'rgb(15, 23, 42)',
          borderWidth: 2.5,
          tension: 0.3,
          pointRadius: 4,
          pointHoverRadius: 6,
          order: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          labels: { usePointStyle: true, boxWidth: 8, font: { size: 12 } },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${fmtMoney(ctx.parsed.y, currency)}`,
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(148, 163, 184, 0.18)' },
          ticks: {
            callback: (v) => fmtMoneyShort(v, currency),
            font: { size: 11 },
          },
        },
        x: {
          grid: { display: false },
          ticks: { font: { size: 11 } },
        },
      },
    },
  });
}

export function renderItemProfitChart(canvasId, itemRows, currency) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof window.Chart === 'undefined') return;
  destroyChart(canvasId);

  const sorted = [...itemRows].sort((a, b) => b.cashProfit - a.cashProfit);
  const labels = sorted.map((r) => r.name);
  const values = sorted.map((r) => r.cashProfit);
  const colors = values.map((v) =>
    v > 0 ? 'rgba(22, 163, 74, 0.8)' : v < 0 ? 'rgba(220, 38, 38, 0.8)' : 'rgba(148, 163, 184, 0.7)'
  );

  chartInstances[canvasId] = new window.Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Cash Profit',
          data: values,
          backgroundColor: colors,
          borderRadius: 6,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => `Actual Profit: ${fmtMoney(ctx.parsed.x, currency)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: 'rgba(148, 163, 184, 0.18)' },
          ticks: {
            callback: (v) => fmtMoneyShort(v, currency),
            font: { size: 11 },
          },
        },
        y: {
          grid: { display: false },
          ticks: { font: { size: 12 } },
        },
      },
    },
  });
}
