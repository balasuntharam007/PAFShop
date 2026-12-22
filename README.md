# Food Shop Profit Tracker (Firebase Firestore)

A lightweight, mobile-friendly web app for tracking daily food purchases (**Yellow sheet**), parcel/packet sales (**Green sheet**), shop expenses, leftover stock, and **actual daily profit** — backed by **Firebase Cloud Firestore** (with automatic **Local Mode** so you can start using it immediately before setting up Firebase).

## Features

- **Dashboard**: Sales revenue, total purchases, extra expenses, **Actual Net Profit**, gross profit on sold items, unsold stock value, 14-day trend chart, per-item profit chart, and printable daily summary.
- **Daily Entry**: Color-coded **Yellow (Purchase)** and **Green (Selling)** entry sheet with quick `+1 / +5 / +10` touch buttons, optional loose-pieces sold column, leftover/oversold stock tracking, extra shop expenses (bags, gas, transport, wage, etc.), day notes, and **Copy Previous Day's Purchases**.
- **Menu & Prices**: Pre-loaded with the exact 13 items from your uploaded sheets (with Tamil + English names). Add, edit, delete, search, filter, or reset prices anytime. Past saved days keep their snapshotted prices so future price changes never corrupt history.
- **Reports & History**: Filter by `7 Days`, `This Month`, `30 Days`, `All Time`, or custom date range. Includes item-wise profitability, clickable day-by-day history, printable report, and **UTF-8 CSV export** (Tamil characters open cleanly in Microsoft Excel).
- **Firebase Cloud Firestore + Local Mode**: Works offline/locally out of the box, then seamlessly connects to Firebase Firestore via the **Settings** button (or `js/firebase-config.js`), including one-click **Push Local Data to Firebase** and JSON Backup/Restore.

## Exact Profit Formulas

- **Cost per Parcel** = `Purchase Unit Price × Parcel Qty`
- **Gross Profit (on Sold Items)** = `Sales Revenue − (Units Sold × Purchase Unit Price)`
- **Actual Net Cash Profit** = `Sales Revenue − Total Daily Purchase Cost − Daily Shop Expenses`
- **Adjusted Profit (if unsold stock is carried over)** = `Gross Profit − Daily Shop Expenses`

## Pre-loaded Price Check (From Your Uploaded Sheets)

| Food Item | Buy Price / pc | Parcel Qty | Cost / Parcel | Sell Price / Parcel | Profit / Parcel |
| --- | ---: | ---: | ---: | ---: | ---: |
| இடியப்பம் (Idiyappam) | 8.00 | 10 | 80.00 | 200.00 | **+120.00** |
| புட்டு (Puttu) | 95.00 | 1 | 95.00 | 200.00 | **+105.00** |
| பரோட்டா (Parotta) | 35.00 | 3 | 105.00 | 200.00 | **+95.00** |
| இட்லி (Idli) | 30.00 | 3 | 90.00 | 200.00 | **+110.00** |
| தோசை (Dosai) | 35.00 | 3 | 105.00 | 200.00 | **+95.00** |
| Poori | 40.00 | 3 | 120.00 | 200.00 | **+80.00** |
| Rolls | 40.00 | 1 | 40.00 | 20.00 | **−20.00 (Check!)** |
| U.Vadai | 60.00 | 1 | 60.00 | 20.00 | **−40.00 (Check!)** |
| P.Vadai | 30.00 | 1 | 30.00 | 20.00 | **−10.00 (Check!)** |
| Ediyappa Kothu | 150.00 | 1 | 150.00 | 150.00 | **0.00 (Break-even)** |
| Noodles | 150.00 | 1 | 150.00 | 150.00 | **0.00 (Break-even)** |
| puttu kothu | 150.00 | 1 | 150.00 | 150.00 | **0.00 (Break-even)** |
| Others | 100.00 | 1 | 100.00 | 150.00 | **+50.00** |

The app flags loss and break-even items automatically so you can update them in **Menu & Prices** anytime.

## Run Locally

Because this app uses ES modules (`<script type="module">`), open it through a tiny local web server rather than double-clicking `index.html`:

- **Windows**: Double-click `start-shop-app.bat`, **OR**
- **Command line**:
  ```bash
  cd food-shop-tracker
  python -m http.server 8080
  ```
  Then open http://localhost:8080 in your browser.

## Connect Firebase Cloud Firestore

1. Open [Firebase Console](https://console.firebase.google.com/) and create a free project.
2. Go to **Build → Firestore Database → Create database** (start in **Test mode** for quick personal setup).
3. Go to **Project Settings → General → Your apps → Web (`</>`)** and copy your `firebaseConfig`.
4. Either:
   - **Option A (In-App)**: Open the app, click **Local Mode** (top-right), paste your `firebaseConfig`, and click **Test & Connect Firebase**.
   - **Option B (Code)**: Paste the values into `js/firebase-config.js`.
5. Your 13 food items seed into Firestore automatically. If you already recorded local data, click **Push Local Data to Firebase** inside the Settings modal.

### Firestore Collections

- `users/{uid}` — Role-based login profiles (`uid`, `email`, `displayName`, `role`: `"admin" | "user"`, `active`: `true | false`)
- `items/{itemId}` — Food menu master list (`name`, `subtitle`, `purchaseUnitPrice`, `parcelQty`, `parcelSellPrice`, `sortOrder`, `active`)
- `daily_logs/{YYYY-MM-DD}` — Daily sheet (`entries[]`, `expenses[]`, `notes`, `updatedAt`, `updatedBy`)
- `settings/shop` — Shop name, currency, UI preferences

## Admin & User Login Setup (Locks Entire App)

Nobody can view or edit the app without signing in with a Firebase Auth account that has an active profile in `users/{uid}`.

| Role | Access |
| --- | --- |
| **`admin`** | Full access: Dashboard, Daily Entry, Menu & Prices (add/edit/delete/reset), Reports & History (CSV/print), Shop Settings, Users & Roles, Firebase config, JSON Backup/Restore |
| **`user` (Staff)** | Counter access: Daily Entry (enter & save purchases, sales, expenses, notes) and Menu & Prices (read-only). No Dashboard, Reports, Settings, or price editing. |

### One-Time Setup Steps

1. In [Firebase Console](https://console.firebase.google.com/), open your project (`my-food-shop-2e835`).
2. Go to **Build → Authentication → Get started → Sign-in method → Email/Password → Enable → Save**.
3. Go to **Authentication → Users → Add user** → enter your **Admin email & password** → click **Add user** → **copy the UID** shown in the table.
4. Go to **Build → Firestore Database → Start collection**:
   - Collection ID: `users`
   - Document ID: paste your **Admin UID**
   - Add fields:
     - `email` (string): your admin email
     - `displayName` (string): e.g. `Shop Owner`
     - `role` (string): `admin`
     - `active` (boolean): `true`
5. Go to **Firestore Database → Rules**, paste the contents of `firestore.rules`, and click **Publish**.
6. Sign in to the web app with your Admin email & password.
7. Open **⚙️ Settings → Users & Roles** to create **Staff (`user`)** logins (or additional Admins), change roles, or disable accounts anytime.

> **Tip for multiple devices (Phone + PC):** Put your `firebaseConfig` values into `js/firebase-config.js` on GitHub so every phone and computer opens straight to the Login screen automatically.

## Optional: Deploy Free to Firebase Hosting

```bash
npm install -g firebase-tools
firebase login
cp .firebaserc.example .firebaserc   # replace with your project ID
firebase deploy --only hosting,firestore:rules
```
