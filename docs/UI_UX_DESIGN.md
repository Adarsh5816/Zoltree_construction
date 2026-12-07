# Zoltree SiteBooks — UI/UX Design & Visual Identity

**Product:** Zoltree SiteBooks  
**Tagline:** ABSORB AND UPGRADE  

---

## 1. Visual Identity & Brand Tokens

- **Official Logo Policy:** Mount the user-supplied official Zoltree logo file directly inside `<ZoltreeLogo />` without redesigning, altering, or replacing it with generic icons. Never use the logo as a decorative icon inside unrelated buttons or tables.
- **Color System:**
  - **Primary Brand Navy:** `#0B1F3A` (Navigation rail, top header, primary brand surfaces, invoice header banner)
  - **Deep Navy Hover / Active:** `#132D52`
  - **Zoltree Accent Green-to-Teal Gradient:** `linear-gradient(135deg, #10B981 0%, #0D9488 100%)` (Primary CTAs, active indicators, brand progress bars)
  - **Accent Teal:** `#0D9488` | **Accent Emerald:** `#10B981`
  - **Canvas Background:** `#F8FAFC` (Clean neutral content background)
  - **Card Surface:** `#FFFFFF` with `1px solid #E2E8F0` border
  - **Semantic Status Colors:**
    - Paid / Settled / Present: `#059669` (Emerald 600) on `#ECFDF5`
    - Pending / Partial / Half-Day: `#D97706` (Amber 600) on `#FFFBEB`
    - Overdue / Outstanding / Conflict / Absent: `#DC2626` (Red 600) on `#FEF2F2`
    - Holiday / No-Work: `#475569` (Slate 600) on `#F1F5F9`
- **Typography:** `Inter` / `Plus Jakarta Sans` for UI, `JetBrains Mono` / `tabular-nums` for all currency figures, worker codes, and quantities so columns align cleanly.

---

## 2. Mobile-First Responsive Layout

Construction supervisors operate on smartphones in bright outdoor environments with gloves or one hand.

1. **Desktop (`>= 1024px`):**
   - Left persistent Dark Navy Sidebar (`260px`, collapsible) displaying the official Zoltree logo + tagline, navigation groups, and active organization switcher / badge.
   - Top bar with global date range filter (on dashboard), quick-add action (`+ Attendance`, `+ Purchase`, `+ Payment`), notification bell, and user profile menu.
2. **Mobile (`< 1024px`):**
   - Compact Navy top header (`56px`) showing current page title + offline/online indicator + quick organization info.
   - **Persistent Mobile Bottom Navigation Bar (`64px` height):**
     1. `Home` (Dashboard)
     2. `Projects` (Sites & Calendars)
     3. `Attend` (Prominent Emerald-Teal center quick action for Multi-Select Attendance)
     4. `Workers` (Master Directory & Balances)
     5. `More` (Purchases, Payments, Invoices, Reports, Telegram Link, Settings)
   - Minimum touch target size: `44px x 44px` across all checkboxes, attendance segment pills, and calendar cells.

---

## 3. Core Screen Flows

### 3.1 Consolidated Company Dashboard
- **Sticky Date Filter Bar:** Presets (`Today`, `Daily`, `Weekly`, `Monthly`, `Quarterly`, `Yearly`, `Custom`) + clear pill showing `"Period: <start> – <end> (IST)"` and `"Balances as of <end>"`.
- **KPI Grid:** Organized into 3 semantic bands:
  1. **Projects & Operations:** Active Projects, Completed Projects, Missing Daily Updates (clickable alert badge).
  2. **Labour & Workforce:** Registered Workers, Active Workers, Present Today, Worker-Days, Wages Earned, Wages Paid, Outstanding Wages, Worker Advances.
  3. **Finance, Vendors & Billing:** Total Expenses (Labour + Purchase), Vendor Outstanding, Customer Advances, Total Invoiced, Payments Received, Outstanding Invoices, Project Cash Balances, Budget Utilization %.
- **7 Recharts Visualizations:** Responsive containers with custom Navy/Emerald/Teal/Amber tooltips formatted in organization currency.

### 3.2 Project Detail — 10-Tab Architecture
Horizontal scrollable pill-tabs on mobile, clean underlined tabs on desktop:
1. **Overview:** Project KPIs, budget progress, manager/supervisors, owner contact card, recent activity.
2. **Weekly Calendar:** 7-day grid (prev/next week + Monthly toggle). Each day card shows worker count, labour ₹, purchase ₹, total ₹, status badge (`Marked`, `Missing`, `Holiday`, `No Work`). Tapping a day opens the **Daily Site Record Sheet/View** with quick actions.
3. **Labour Attendance:** Direct launchpad for Mode A Multi-Select Individual Attendance and Mode B Group Labour.
4. **Workers:** Project-assigned workers with project-specific earnings & quick assign/unassign.
5. **Purchases:** Itemized & quick purchase log + receipt thumbnails + vendor payment status.
6. **Accounts:** Project ledger reconciliation (incurred vs. cash outflow, customer advances, payables, cash balance).
7. **Invoices:** Draft/issued invoices + "Generate Invoice from Eligible Expenses" wizard.
8. **Documents:** Project drawings, contracts, permits (private S3 upload/download).
9. **Site Progress:** Daily work descriptions + photo gallery timeline.
10. **Location:** "Capture Current GPS Location" button (browser Geolocation API), lat/lng/accuracy/timestamp display, embedded map preview link, Open in Google Maps, Share via WhatsApp, Share via Telegram.

### 3.3 High-Speed Multi-Select Attendance Flow
1. Select Date (defaults to Today) & Work Segment.
2. Sticky search bar + Category chips (`All`, `Mason`, `Helper`, ...) + Scope toggle (`Project Workers` / `All Company Workers`) + Action chips (`Select All`, `Clear`, `Copy Previous Day`, `Recent`).
3. Worker Cards: Tap anywhere on card to toggle selection. When selected, inline quick-pills expand smoothly: `[Full Day] [Half Day] [Hourly] [OT Hrs] [Allowance]`.
4. Live sticky bottom summary bar: `"14 Selected • 13.5 Units • ₹11,850 Total"` -> `[Review & Confirm]`.
5. Confirmation Modal: Shows itemized worker wages, flags any cross-project conflict warnings (requiring Manager/Owner exception justification if > 1.0 day), and commits atomically.
