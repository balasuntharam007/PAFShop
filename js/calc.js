// Pure profit & unit-economics calculation helpers.

export function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function round2(value) {
  return Math.round((num(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Unit economics for a menu item (Yellow = Purchase, Green = Selling).
 */
export function getItemEconomics(item) {
  const purchaseUnitPrice = num(item.purchaseUnitPrice);
  const parcelQty = Math.max(1, num(item.parcelQty, 1));
  const parcelSellPrice = num(item.parcelSellPrice);

  const costPerParcel = round2(purchaseUnitPrice * parcelQty);
  const sellPerUnit = round2(parcelSellPrice / parcelQty);
  const profitPerParcel = round2(parcelSellPrice - costPerParcel);
  const profitPerUnit = round2(sellPerUnit - purchaseUnitPrice);
  const marginPercent =
    parcelSellPrice > 0 ? round2((profitPerParcel / parcelSellPrice) * 100) : 0;

  let status = 'profit';
  if (profitPerParcel < 0) status = 'loss';
  else if (profitPerParcel === 0) status = 'breakeven';

  return {
    purchaseUnitPrice,
    parcelQty,
    parcelSellPrice,
    costPerParcel,
    sellPerUnit,
    profitPerParcel,
    profitPerUnit,
    marginPercent,
    status,
  };
}

/**
 * Calculate numbers for one item row inside a daily log.
 * Uses snapshotted prices stored in the entry (when present) so past days
 * remain accurate even if menu prices change later.
 */
export function calcEntryRow(entry, fallbackItem = {}) {
  const purchaseUnitPrice = num(
    entry?.unitCost !== undefined && entry?.unitCost !== null
      ? entry.unitCost
      : fallbackItem.purchaseUnitPrice
  );
  const parcelQty = Math.max(
    1,
    num(
      entry?.parcelQty !== undefined && entry?.parcelQty !== null
        ? entry.parcelQty
        : fallbackItem.parcelQty,
      1
    )
  );
  const parcelSellPrice = num(
    entry?.parcelPrice !== undefined && entry?.parcelPrice !== null
      ? entry.parcelPrice
      : fallbackItem.parcelSellPrice
  );

  const purchasedUnits = Math.max(0, num(entry?.purchasedUnits));
  const soldParcels = Math.max(0, num(entry?.soldParcels));
  const looseSoldUnits = Math.max(0, num(entry?.looseSoldUnits));
  const looseSellOverride =
    entry?.looseSellAmount !== undefined && entry?.looseSellAmount !== null && entry?.looseSellAmount !== ''
      ? Math.max(0, num(entry.looseSellAmount))
      : null;

  const unitsUsedByParcels = round2(soldParcels * parcelQty);
  const totalSoldUnits = round2(unitsUsedByParcels + looseSoldUnits);

  const purchaseCost = round2(purchasedUnits * purchaseUnitPrice);
  const parcelRevenue = round2(soldParcels * parcelSellPrice);
  const sellPerUnit = parcelSellPrice / parcelQty;
  const looseRevenue =
    looseSellOverride !== null
      ? round2(looseSellOverride)
      : round2(looseSoldUnits * sellPerUnit);
  const salesRevenue = round2(parcelRevenue + looseRevenue);

  const cogs = round2(totalSoldUnits * purchaseUnitPrice);
  const grossProfit = round2(salesRevenue - cogs);
  const cashProfit = round2(salesRevenue - purchaseCost);

  const remainingUnits = round2(purchasedUnits - totalSoldUnits);
  const unsoldCostValue = remainingUnits > 0 ? round2(remainingUnits * purchaseUnitPrice) : 0;
  const oversoldUnits = remainingUnits < 0 ? round2(Math.abs(remainingUnits)) : 0;

  return {
    itemId: entry?.itemId || fallbackItem.id,
    name: entry?.name || fallbackItem.name || 'Item',
    subtitle: fallbackItem.subtitle || entry?.subtitle || '',
    purchaseUnitPrice,
    parcelQty,
    parcelSellPrice,
    purchasedUnits,
    soldParcels,
    looseSoldUnits,
    unitsUsedByParcels,
    totalSoldUnits,
    purchaseCost,
    parcelRevenue,
    looseRevenue,
    salesRevenue,
    cogs,
    grossProfit,
    cashProfit,
    remainingUnits,
    unsoldCostValue,
    oversoldUnits,
    hasActivity: purchasedUnits > 0 || soldParcels > 0 || looseSoldUnits > 0,
  };
}

/**
 * Summarize a single daily log document.
 */
export function summarizeDay(log, itemsById = {}) {
  const entries = Array.isArray(log?.entries) ? log.entries : [];
  const expenses = Array.isArray(log?.expenses) ? log.expenses : [];

  const rows = entries.map((e) => calcEntryRow(e, itemsById[e.itemId] || {}));

  const totalPurchaseCost = round2(rows.reduce((s, r) => s + r.purchaseCost, 0));
  const totalSalesRevenue = round2(rows.reduce((s, r) => s + r.salesRevenue, 0));
  const totalCOGS = round2(rows.reduce((s, r) => s + r.cogs, 0));
  const totalUnsoldCost = round2(rows.reduce((s, r) => s + r.unsoldCostValue, 0));
  const totalPurchasedUnits = round2(rows.reduce((s, r) => s + r.purchasedUnits, 0));
  const totalSoldParcels = round2(rows.reduce((s, r) => s + r.soldParcels, 0));
  const totalSoldUnits = round2(rows.reduce((s, r) => s + r.totalSoldUnits, 0));
  const totalRemainingUnits = round2(rows.reduce((s, r) => s + Math.max(0, r.remainingUnits), 0));
  const oversoldCount = rows.filter((r) => r.oversoldUnits > 0).length;

  const totalExpenses = round2(expenses.reduce((s, ex) => s + Math.max(0, num(ex.amount)), 0));

  // Gross Profit on sold items (excludes unsold stock & extra shop expenses)
  const grossProfit = round2(totalSalesRevenue - totalCOGS);

  // Actual Net Cash Profit (money received from sales minus all food bought & daily expenses)
  const netCashProfit = round2(totalSalesRevenue - totalPurchaseCost - totalExpenses);

  // Adjusted Profit if unsold items are kept for tomorrow (Gross Profit - Expenses)
  const adjustedProfit = round2(grossProfit - totalExpenses);

  const profitMarginPct =
    totalSalesRevenue > 0 ? round2((netCashProfit / totalSalesRevenue) * 100) : 0;

  return {
    date: log?.date || '',
    notes: log?.notes || '',
    updatedAt: log?.updatedAt || null,
    rows,
    expenses,
    totalPurchaseCost,
    totalSalesRevenue,
    totalCOGS,
    totalExpenses,
    totalUnsoldCost,
    totalPurchasedUnits,
    totalSoldParcels,
    totalSoldUnits,
    totalRemainingUnits,
    oversoldCount,
    grossProfit,
    netCashProfit,
    adjustedProfit,
    profitMarginPct,
    hasActivity: totalPurchaseCost > 0 || totalSalesRevenue > 0 || totalExpenses > 0,
  };
}

/**
 * Aggregate multiple daily summaries into a period report + per-item breakdown.
 */
export function aggregateReports(logs, itemsById = {}) {
  const dailySummaries = logs
    .map((log) => summarizeDay(log, itemsById))
    .filter((d) => d.hasActivity)
    .sort((a, b) => a.date.localeCompare(b.date));

  let totalSales = 0;
  let totalPurchases = 0;
  let totalExpenses = 0;
  let totalCOGS = 0;
  let totalUnsoldCost = 0;
  let totalParcels = 0;
  let totalUnitsBought = 0;
  let totalUnitsSold = 0;

  let bestDay = null;
  let worstDay = null;
  const itemTotalsMap = new Map();

  for (const day of dailySummaries) {
    totalSales += day.totalSalesRevenue;
    totalPurchases += day.totalPurchaseCost;
    totalExpenses += day.totalExpenses;
    totalCOGS += day.totalCOGS;
    totalUnsoldCost += day.totalUnsoldCost;
    totalParcels += day.totalSoldParcels;
    totalUnitsBought += day.totalPurchasedUnits;
    totalUnitsSold += day.totalSoldUnits;

    if (!bestDay || day.netCashProfit > bestDay.netCashProfit) bestDay = day;
    if (!worstDay || day.netCashProfit < worstDay.netCashProfit) worstDay = day;

    for (const row of day.rows) {
      if (!row.hasActivity) continue;
      if (!itemTotalsMap.has(row.itemId)) {
        itemTotalsMap.set(row.itemId, {
          itemId: row.itemId,
          name: itemsById[row.itemId]?.name || row.name,
          subtitle: itemsById[row.itemId]?.subtitle || row.subtitle || '',
          purchasedUnits: 0,
          soldParcels: 0,
          looseSoldUnits: 0,
          totalSoldUnits: 0,
          remainingUnits: 0,
          purchaseCost: 0,
          salesRevenue: 0,
          cogs: 0,
          grossProfit: 0,
          cashProfit: 0,
        });
      }
      const acc = itemTotalsMap.get(row.itemId);
      acc.purchasedUnits = round2(acc.purchasedUnits + row.purchasedUnits);
      acc.soldParcels = round2(acc.soldParcels + row.soldParcels);
      acc.looseSoldUnits = round2(acc.looseSoldUnits + row.looseSoldUnits);
      acc.totalSoldUnits = round2(acc.totalSoldUnits + row.totalSoldUnits);
      acc.remainingUnits = round2(acc.remainingUnits + Math.max(0, row.remainingUnits));
      acc.purchaseCost = round2(acc.purchaseCost + row.purchaseCost);
      acc.salesRevenue = round2(acc.salesRevenue + row.salesRevenue);
      acc.cogs = round2(acc.cogs + row.cogs);
      acc.grossProfit = round2(acc.grossProfit + row.grossProfit);
      acc.cashProfit = round2(acc.cashProfit + row.cashProfit);
    }
  }

  totalSales = round2(totalSales);
  totalPurchases = round2(totalPurchases);
  totalExpenses = round2(totalExpenses);
  totalCOGS = round2(totalCOGS);
  totalUnsoldCost = round2(totalUnsoldCost);

  const grossProfit = round2(totalSales - totalCOGS);
  const netCashProfit = round2(totalSales - totalPurchases - totalExpenses);
  const activeDays = dailySummaries.length;
  const avgDailyProfit = activeDays > 0 ? round2(netCashProfit / activeDays) : 0;
  const profitMarginPct = totalSales > 0 ? round2((netCashProfit / totalSales) * 100) : 0;

  const itemBreakdown = Array.from(itemTotalsMap.values()).sort(
    (a, b) => b.cashProfit - a.cashProfit
  );

  return {
    dailySummaries,
    activeDays,
    totalSales,
    totalPurchases,
    totalExpenses,
    totalCOGS,
    totalUnsoldCost,
    totalParcels: round2(totalParcels),
    totalUnitsBought: round2(totalUnitsBought),
    totalUnitsSold: round2(totalUnitsSold),
    grossProfit,
    netCashProfit,
    avgDailyProfit,
    profitMarginPct,
    bestDay,
    worstDay,
    itemBreakdown,
  };
}
