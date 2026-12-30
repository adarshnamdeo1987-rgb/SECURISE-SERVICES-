# ShiftGuard ERP — Super Admin Web Dashboard

Yeh ek standalone **Super Admin Web Dashboard** hai jo aapke existing ShiftGuard ERP Cloud Firestore database se real-time connect hota hai. Isme sirf primary Super Admin Google account se login hota hai.

## Setup (Sirf 1 Baar)

1. **Firebase Console me Web App Add Karein**
   - Open: Firebase Console → Project Settings → **Your apps** → **Add app (`</>`)** (Web)
   - App ka naam rakhein: `ShiftGuard Admin Web`
   - Register karke `firebaseConfig` object copy karein (`apiKey`, `authDomain`, `projectId`, `appId`).

2. **Authorized Domain Add Karein**
   - Firebase Console → Authentication → Settings → **Authorized domains**
   - Agar aap GitHub Pages use kar rahe hain to `adarshnamdeo1987-rgb.github.io` add karein.
   - Agar local test kar rahe hain to `localhost` pehle se allowed hota hai.

3. **Dashboard Host / Open Karein**
   - **Option A (GitHub Pages — Free & Instant):**
     - GitHub Repo → Settings → Pages → Source: `Deploy from a branch` (ya Actions se `web-dashboard/` folder deploy karein).
     - Ya `web-dashboard/` folder ko alag se Firebase Hosting / Netlify par drag-and-drop kar dein.
   - **Option B (Local):**
     - `web-dashboard/` folder ke andar `python3 -m http.server 8080` chalayein aur browser me `http://localhost:8080` kholein.

4. **First Login**
   - Pehli baar open hone par **Firebase Web Config** paste karein (sirf aapke browser me save hoga).
   - **Sign in with Google** par click karke `adarshnamdeo1987@gmail.com` select karein.

## Features
- **Overview**: Branches, Employees, On Duty Today, Online Devices, Pending Gate Passes, Tanker Volume & SOS count
- **Employees & Access**: Live search, **Access Permission** dropdown (`View Only`, `View & Reports`, `Branch Add/Edit & Reports`, `Super Admin (All Access)`), Login Enable/Disable toggle, CSV export
- **Admin Roles**: Manager / Client permission updates
- **Attendance**: Date filter & CSV export
- **Branches, Gate Passes, Tankers, SOS Alerts & Organization Settings**
