// Pre-loaded food items matching the shop owner's Yellow (Purchase) & Green (Selling) price sheets.
// All prices and parcel sizes can be edited anytime inside the Menu & Prices tab.

export const DEFAULT_SETTINGS = {
  shopName: 'My Food Shop',
  currency: 'Rs.',
  autoSave: false,
  showLooseColumn: true,
};

export const SEED_ITEMS = [
  {
    id: 'idiyappam',
    name: 'இடியப்பம்',
    subtitle: 'Idiyappam',
    purchaseUnitPrice: 8.0,
    parcelQty: 10,
    parcelSellPrice: 200.0,
    sortOrder: 1,
    active: true,
  },
  {
    id: 'puttu',
    name: 'புட்டு',
    subtitle: 'Puttu',
    purchaseUnitPrice: 95.0,
    parcelQty: 1,
    parcelSellPrice: 200.0,
    sortOrder: 2,
    active: true,
  },
  {
    id: 'parotta',
    name: 'பரோட்டா',
    subtitle: 'Parotta',
    purchaseUnitPrice: 35.0,
    parcelQty: 3,
    parcelSellPrice: 200.0,
    sortOrder: 3,
    active: true,
  },
  {
    id: 'idli',
    name: 'இட்லி',
    subtitle: 'Idli',
    purchaseUnitPrice: 30.0,
    parcelQty: 3,
    parcelSellPrice: 200.0,
    sortOrder: 4,
    active: true,
  },
  {
    id: 'dosai',
    name: 'தோசை',
    subtitle: 'Dosai',
    purchaseUnitPrice: 35.0,
    parcelQty: 3,
    parcelSellPrice: 200.0,
    sortOrder: 5,
    active: true,
  },
  {
    id: 'poori',
    name: 'Poori',
    subtitle: 'பூரி',
    purchaseUnitPrice: 40.0,
    parcelQty: 3,
    parcelSellPrice: 200.0,
    sortOrder: 6,
    active: true,
  },
  {
    id: 'rolls',
    name: 'Rolls',
    subtitle: 'ரோல்ஸ்',
    purchaseUnitPrice: 40.0,
    parcelQty: 1,
    parcelSellPrice: 20.0,
    sortOrder: 7,
    active: true,
  },
  {
    id: 'u-vadai',
    name: 'U.Vadai',
    subtitle: 'உளுந்து வடை',
    purchaseUnitPrice: 60.0,
    parcelQty: 1,
    parcelSellPrice: 20.0,
    sortOrder: 8,
    active: true,
  },
  {
    id: 'p-vadai',
    name: 'P.Vadai',
    subtitle: 'பருப்பு வடை',
    purchaseUnitPrice: 30.0,
    parcelQty: 1,
    parcelSellPrice: 20.0,
    sortOrder: 9,
    active: true,
  },
  {
    id: 'ediyappa-kothu',
    name: 'Ediyappa Kothu',
    subtitle: 'இடியப்ப கொத்து',
    purchaseUnitPrice: 150.0,
    parcelQty: 1,
    parcelSellPrice: 150.0,
    sortOrder: 10,
    active: true,
  },
  {
    id: 'noodles',
    name: 'Noodles',
    subtitle: 'நூடுல்ஸ்',
    purchaseUnitPrice: 150.0,
    parcelQty: 1,
    parcelSellPrice: 150.0,
    sortOrder: 11,
    active: true,
  },
  {
    id: 'puttu-kothu',
    name: 'puttu kothu',
    subtitle: 'புட்டு கொத்து',
    purchaseUnitPrice: 150.0,
    parcelQty: 1,
    parcelSellPrice: 150.0,
    sortOrder: 12,
    active: true,
  },
  {
    id: 'others',
    name: 'Others',
    subtitle: 'மற்றவை',
    purchaseUnitPrice: 100.0,
    parcelQty: 1,
    parcelSellPrice: 150.0,
    sortOrder: 13,
    active: true,
  },
];

export const EXPENSE_CATEGORIES = [
  'Parcel Bags / Boxes',
  'Gas / Fuel',
  'Transport / Delivery',
  'Helper Wage',
  'Oil / Ingredients',
  'Electricity / Rent',
  'Other',
];

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function slugify(text) {
  const clean = String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || `item-${Date.now()}`;
}
