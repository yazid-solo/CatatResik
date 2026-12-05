# Master Blueprint Teknis & Eksekusi Sprint: CatatResik (Tim TechVibe)

> [!IMPORTANT]
> **Event:** Jogja AI Innovation Sprint 2026 (Telkom AI Center of Excellence & Danantara Indonesia)  
> **Jadwal Sprint:** Sabtu–Minggu, 5–6 Desember 2026 (2 Hari)  
> **Produk:** **CatatResik** — Web App Mobile-First (PWA) pembukuan berbasis AI untuk **seluruh UMKM Laundry di Yogyakarta**, dengan **UMKM Laundry WF Express** sebagai studi kasus & *pilot user* pertama.  
> **Dokumen Ide Acuan:** [TechVibe](https://docs.google.com/document/d/1o1-sgmx41Xg6WUeHxygFKJZ7-TxJx24k6tpkMnL6TtQ/edit)  
> **Aturan Engineering & Kode:** Lihat [AGENTS.md](./AGENTS.md) sebelum mulai menulis kode.

---

## 1. Pemetaan Masalah Tantangan -> Solusi Teknis -> Bobot Penilaian Juri

| Kriteria Penilaian | Bobot | Masalah Nyata yang Dijawab | Bukti Teknis di CatatResik |
| :--- | :---: | :--- | :--- |
| **Relevansi Problem Statement** | **20%** | Tangan basah/sibuk setrika, nota hilang, tarif campuran rumit, status bayar & laba tidak terlacak, pelanggan sering chat tanya cucian. | Divalidasi langsung dari **Katalog WA Business resmi WF Express** (`R1`, `R2`, `Express Subuh`, harga rentang `Sprei`/`Bed Cover`) & berlaku multi-tenant untuk seluruh laundry Jogja. |
| **Kreativitas & Orisinalitas** | **20%** | Aplikasi kasir POS terlalu rumit dan butuh mengetik di tengah jam ramai. | 2 tombol utama (*Suara* & *Foto*), **Smart QRIS Auto-Matcher** (cegah omzet ganda), **Range Price 1-Tap Picker**, dan **Tutup Kas Harian** (Saldo Laci Tunai vs QRIS). |
| **Pemanfaatan AI Tepat Guna** | **25%** | Suara sehari-hari + singkatan + tulisan tangan nota + *screenshot* QRIS tidak bisa dibaca form biasa. | **AI Multimodal (`gemini-4-hydrogen`)** dengan *Structured Output*, *noise suppression* mikrofon, **Deterministic Pricing Engine** (kode Python menghitung, bukan AI), & **Human-in-the-Loop 1-Tap**. |
| **Kualitas Eksekusi** | **25%** | Solusi harus *mudah dipakai di HP tanpa pelatihan*, *bisa dicoba besok*, dan *aman untuk data usaha*. | Live PWA di **HTTPS Vercel**, **Supabase PostgreSQL + RLS ketat + Private Storage**, *signed URL*, pertahanan berlapis *anti prompt injection* & *magic bytes*, audit `get_advisors`, arsitektur kode modular tanpa data tiruan/duplikasi, + **QR Code aplikasi live** yang bisa langsung didaftari & dicoba di HP juri lewat Google Login. |
| **Presentasi** | **10%** | Menunjukkan dampak nyata dalam waktu singkat. | Presentasi operasional nyata 3 menit memakai akun & tarif asli WF Express, bukti katalog asli, + video rekaman cadangan 60 detik. |

---

## 2. Data Validasi Lapangan: Katalog Asli UMKM Laundry WF Express

*Sumber validasi: Katalog layanan resmi WhatsApp Business UMKM Laundry WF Express Yogyakarta.*

| Layanan Asli WF Express | Kategori | Satuan | Tarif Asli | Jenis Harga | Alias / Singkatan untuk AI |
| :--- | :--- | :---: | :--- | :---: | :--- |
| **One day (R1)** | `kiloan` | `kg` | **Rp8.000** | Tetap | `R1`, `one day`, `1 hari`, `sehari`, `besok jadi` |
| **Two Day (R2)** | `kiloan` | `kg` | **Rp7.000** | Tetap | `R2`, `two day`, `2 hari`, `reguler`, `cuci setrika reguler`, `cuci reguler`, `biasa` |
| **Express Subuh** | `express` | `kg` | **Rp15.000** | Tetap | `express subuh`, `subuh`, `express`, `kilat` |
| **Hanger** | `satuan` | `pcs` | **Rp10.000** | Tetap | `hanger`, `gantung`, `gantungan` |
| **Sprei** | `satuan` | `pcs` | **Rp8.000 – Rp15.000** | **Rentang** | `sprei`, `seprei` *(opsi cepat: 8K, 10K, 12K, 15K)* |
| **Bed Cover** | `satuan` | `pcs` | **Rp25.000 – Rp40.000** | **Rentang** | `bed cover`, `bc`, `bedcover` *(opsi cepat: 25K, 30K, 35K, 40K)* |

**3 Wawasan Kunci dari Validasi Ini:**
1. **Kode lokal tiap laundry berbeda:** WF Express memakai **`R1`**, **`R2`**, **`Express Subuh`** — sehingga tabel harga wajib memiliki kolom `aliases` yang bisa diatur setiap toko.
2. **Harga tidak selalu tunggal (Harga Rentang):** `Sprei (8K–15K)` dan `Bed Cover (25K–40K)` bergantung ukuran — sehingga sistem menyediakan **tombol pilih cepat 1-tap** di Kartu Konfirmasi jika nominal belum disebutkan di suara.
3. **Sudah menggunakan WhatsApp Business:** memvalidasi fitur tombol **1-Klik Kirim Nota / Kabar Selesai ke WA (`wa.me`)** tanpa mengubah kebiasaan toko dan tanpa biaya WhatsApp Business API.

> [!NOTE]
> **2 Data Validasi Lapangan Tambahan yang Perlu Dilengkapi dari WF Express (Untuk Slide *Before–After*):**
> 1) **Angka operasional nyata:** rata-rata jumlah order/nota per hari, lama waktu rekap malam hari saat ini, dan apakah tarif **Antar-Jemput** gratis atau berbayar (sehingga klaim *"memangkas rekap 1–2 jam menjadi beberapa menit"* berdasar data asli, bukan estimasi; selama belum terkonfirmasi, `Antar-Jemput` disimpan sebagai draft non-aktif tanpa harga asumsi di seed WF Express).  
> 2) **1 foto nota tulis tangan / buku catatan asli** *(nama & nomor pelanggan disensor)* untuk bukti *Before–After* saat presentasi.

---

## 3. Langkah 0 — Checklist Persiapan Sebelum Sprint Dimulai

### A. Perangkat & Tools di Laptop Tim
* **Frontend:** **Node.js LTS** (`v20` atau `v22`) & **npm / pnpm**
* **Backend:** **Python 3.11 / 3.12** (`venv` atau `uv`) + **FastAPI / Uvicorn**
* **Git** + **GitHub** (1 monorepo tim `CatatResik` dengan 3 zona paralel `supabase/`, `backend/`, `web/`; pastikan `.env` dan `.env.local` selalu masuk `.gitignore`)
* **2 HP Uji Coba (Android + iPhone jika ada):** untuk mengetes mikrofon (`audio/webm` vs `audio/mp4`), kamera, Google Login, smooth scroll, dan instalasi PWA (*Add to Home Screen*) — **jangan hanya tes di laptop**.

### B. Akun, Layanan Cloud, Google OAuth & API Key

| Kebutuhan | Sumber | Hal yang Perlu Disiapkan |
| :--- | :--- | :--- |
| **AI Multimodal API Key** | Google AI Studio (`aistudio.google.com/apikey`) | Buat **`GEMINI_API_KEY`** utama (`AQ....`) + **`GEMINI_API_KEY_FALLBACK`** cadangan dari akun anggota tim lain (jaga-jaga *rate limit*). Model: **`gemini-4-hydrogen`** via SDK Python `google-genai >= 3.5.0` *(fallback cepat: `gemini-3.5-flash-lite`)*. |
| **Database, Auth & Storage** | **Supabase** | Buat proyek **`catatresik`** di region **`ap-southeast-1` (Singapura)** agar latensi tercepat dari Yogyakarta. Matikan sementara *Confirm Email* selama sprint agar pendaftaran email langsung aktif. |
| **Google Login (OAuth 2.0)** | Google Cloud Console -> Supabase Auth | 1) Buat OAuth Client ID (*Web application*) di Google Cloud Console.<br>2) Isi *Authorized redirect URI*: `https://<project-ref>.supabase.co/auth/v1/callback`.<br>3) Tempel **Client ID & Client Secret** ke **Supabase Dashboard -> Authentication -> Providers -> Google**.<br>4) Tambahkan `http://localhost:3000/auth/callback` & `https://catatresik.vercel.app/auth/callback` di *Redirect URLs* Supabase.<br>5) **Wajib *Publish App*:** di *OAuth Consent Screen*, ubah status dari `Testing` ke **`In Production`** agar juri bisa mencoba Login Google tanpa error `403: access_denied` *(scope dasar `email` & `profile` langsung aktif tanpa review panjang)*. |
| **Hosting HTTPS & CI/CD** | **Vercel** | Deploy 2 layanan (`catatresik` untuk `web/` dan `catatresik-api` dengan Root Directory `backend/`, atau digabung lewat Vercel Services). **HTTPS wajib** agar browser HP mengizinkan mikrofon (`getUserMedia`), kamera, Google OAuth, dan PWA. |

### C. Daftar Environment Variables (Dipisah: Frontend Next.js vs Backend FastAPI)

**1. Frontend (`web/.env.local` & Vercel Frontend Project):**
```env
NEXT_PUBLIC_SUPABASE_URL="https://<project-ref>.supabase.co"
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
NEXT_PUBLIC_API_BASE_URL="https://catatresik-api.vercel.app"
NEXT_PUBLIC_APP_URL="https://catatresik.vercel.app"
```

**2. Backend Python FastAPI (`backend/.env` dari `backend/.env.template` & Vercel Backend Project — SERVER-ONLY):**
```env
SUPABASE_URL="https://<project-ref>.supabase.co"
SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
GEMINI_API_KEY="AQ...."
GEMINI_API_KEY_FALLBACK=""
GEMINI_MODEL="gemini-4-hydrogen"
GEMINI_FALLBACK_MODEL="gemini-3.5-flash-lite"
ALLOWED_ORIGINS="http://localhost:3000,https://catatresik.vercel.app"
```

> [!CAUTION]
> **Jangan pernah** menaruh `GEMINI_API_KEY`, `GEMINI_API_KEY_FALLBACK`, atau `SUPABASE_SECRET_KEY` di Frontend (`NEXT_PUBLIC_*`) dan **jangan pernah** men-commit file `.env` / `.env.local` ke GitHub. Semua pemanggilan AI dan validasi perhitungan **wajib lewat Backend Python FastAPI**.

### D. Golden Test Pack (Siapkan di Galeri HP Sebelum Hari H)
1. **5 skrip suara uji coba:**
   * Order campuran + kode lokal + harga rentang: *"Mas Andi tiga setengah kilo R1 sama bed cover satu, belum bayar."*
   * Order sebut harga eksplisit + lunas QRIS: *"Mbak Nisa 4 kilo R2 sama sprei 12 ribu, sudah bayar QRIS."*
   * Order express: *"Mas Bagus 2 kilo express subuh sama 2 hanger, tunai lunas."*
   * Pengeluaran bahan: *"Beli pewangi 2 jerigen 70 ribu sama plastik packing 25 ribu."*
   * Uji bising: ucapkan skrip #1 dekat kipas/suara mesin untuk mengetes *noise suppression*.
2. **3 foto nota tulis tangan** (tulisan agak cepat/miring, mencampur kiloan & satuan).
3. **2 foto struk belanja** (struk minimarket/toko kimia deterjen/pewangi).
4. **2 *screenshot* bukti transfer/QRIS** (nominal tepat sama dengan tagihan `BELUM_BAYAR`, misal **Rp58.000** atas nama Andi, untuk menguji *Smart QRIS Auto-Matcher*).

---

## 4. Pemilihan Bahasa Pemrograman & Tech Stack Lengkap

Menggunakan arsitektur terpisah yang bersih untuk deploy Vercel (`catatresik` + `catatresik-api`): **Frontend TypeScript (Next.js PWA)** + **Backend Python (FastAPI)** + **Supabase (Auth Google & Email, PostgreSQL RLS, Private Storage)**.

| Lapisan | Bahasa & Teknologi | Alasan Teknis Memilih Ini |
| :--- | :--- | :--- |
| **Frontend (UI, Motion & PWA)** | **TypeScript** + **Next.js (App Router)** + **React** + **Tailwind CSS** + **Lucide Icons** + **GSAP (`ScrollTrigger`)** + **Lenis** + **`@supabase/ssr`** | Render cepat di HP, desain *Clean Utility Ledger* mobile-first dengan *bottom navigation* & *Split-View* desktop, smooth scroll **Lenis** tersinkron dengan **GSAP ScrollTrigger** (judul muncul per kata, animasi masuk kartu & hover presisi), autentikasi Google OAuth + Email, serta installable **PWA** (`manifest.ts`). |
| **Input Audio & Kamera (Browser Native — Gratis)** | **`MediaDevices.getUserMedia`** (`noiseSuppression: true`, `echoCancellation: true`, `autoGainControl: true`), **`MediaRecorder`** (`audio/webm` Android / `audio/mp4` iPhone), & **Canvas Image Resize** | 100% gratis bawaan browser, bekerja lintas Android & iOS. Kompresi foto di browser ke maks `1280px` (~200–400 KB) membuat upload kilat dan **menghindari batas payload `4.5 MB` Vercel Functions**. |
| **Backend API** | **Python 3.12** + **FastAPI** + **Pydantic v2** + **`python-multipart`** + **`supabase`** (Python SDK) | Validasi skema ketat lewat **Pydantic v2**, dokumentasi Swagger (`/docs`) otomatis untuk QA tim, kalkulasi deterministik di server, dan didukung native oleh **Vercel Python Functions**. |
| **AI Multimodal Engine** | **Google Gemini API** — SDK Python resmi **`google-genai >= 3.5.0`** memakai **Interactions API** (`client.interactions.create`), model **`gemini-4-hydrogen`** (`store=False`, `thinking_level="low"`, tanpa `temperature`/`top_p`/`top_k`), fallback **`gemini-3.5-flash-lite`** + rotasi `GEMINI_API_KEY_FALLBACK` | 1 model menangani **Audio langsung** (bahasa Indonesia sehari-hari + singkatan + kode `R1/R2`) **dan Gambar** (nota tulis tangan, struk, bukti QRIS) dengan *Structured JSON Output*. Opsi `store=False` mencegah retensi data keuangan UMKM di server AI. |
| **Database, Auth & Storage** | **Supabase** (PostgreSQL 17, Auth **Google OAuth + Email/Sandi**, Private Storage Bucket `receipts`, Row Level Security) | Multi-tenant aman per akun pemilik laundry, autentikasi 1-klik Google, isolasi file nota/bukti bayar, dan dapat diaudit otomatis via Supabase Security Advisors. |
| **Integrasi WhatsApp** | **WhatsApp Deep-Link (`https://wa.me/62...` & fallback `https://wa.me/?text=...`)** + Web Clipboard API | Gratis selamanya, legal, langsung bisa dicoba besok tanpa verifikasi Meta maupun biaya per pesan WhatsApp Business API. |
| **Hosting & Observabilitas** | **Vercel** (Frontend Next.js + Backend FastAPI Python Functions — HTTPS otomatis & Runtime Logs) | Deploy cepat dari GitHub, otomatis HTTPS untuk mic/kamera HP, Google OAuth, dan instalasi PWA. |

---

## 5. Arsitektur Sistem, Alur Data & Kontrak API

### A. Diagram Arsitektur Menyeluruh
```mermaid
flowchart TD
    U["Penjaga Laundry di HP / Desktop (PWA Next.js)"]
    U -->|"Login / Daftar Google OAuth & Email"| AUTH["Supabase Auth (JWT Access Token)"]
    U -->|"1a. Rekam Suara (noiseSuppression)"| REC["MediaRecorder (webm Android / mp4 iOS)"]
    U -->|"1b. Foto Nota / Struk / Bukti QRIS"| CAM["Kamera / Galeri + Kompresi Canvas (<500 KB)"]

    REC -->|"POST multipart + Bearer JWT"| API["Python FastAPI Backend (/api/v1/ai/extract)"]
    CAM -->|"POST multipart + Bearer JWT"| API

    AUTH -->|"Verifikasi JWT get_user(token) & Forward ke RLS"| API
    DB[("Supabase PostgreSQL + RLS")] -->|"Daftar Harga Toko + Daftar BELUM_BAYAR"| API

    API -->|"Audio/Gambar + Konteks + Pydantic Schema (store=False)"| AI["Gemini 4 Hydrogen (google-genai Python)"]
    AI -->|"Structured JSON (Items, Expense Items, Status)"| LOGIC["Python Engine: Deterministic Pricing & Smart QRIS Matcher"]

    LOGIC --> HITL["Kartu Konfirmasi 1-Tap (Human-in-the-Loop + Range Price Picker)"]
    HITL -->|"Edit Cepat / Rekam Ulang"| HITL
    HITL -->|"Simpan Baru / Lunasi Tagihan"| SAVE["FastAPI Simpan & Storage Privat (receipts)"]

    SAVE --> DB
    SAVE --> STG[("Supabase Private Storage (Signed URL)")]

    DB --> T1["Tab 1: Ringkasan Hari Ini & Riwayat"]
    DB --> T2["Tab 2: Daftar Belum Bayar + Flag >3 Hari + WA 1-Klik (wa.me)"]
    DB --> T3["Tab 3: Tutup Kas Harian/Mingguan (Tunai vs QRIS) + Edit Harga"]
```

### B. Alur Anti Omzet Ganda: Smart QRIS Auto-Matcher
```mermaid
sequenceDiagram
    participant P as Penjaga Laundry (Next.js PWA)
    participant API as Python FastAPI (/api/v1/ai/extract)
    participant DB as Supabase (RLS aktif via User JWT)
    participant AI as Gemini 4 Hydrogen

    P->>API: Upload foto bukti QRIS (Rp58.000, Andi) + Bearer JWT
    API->>DB: SELECT transaksi status BELUM_BAYAR milik toko
    DB-->>API: [ { id: tx_1, receipt_code: "#CR-014", customer_name: "Mas Andi", total_idr: 58000 } ]
    API->>AI: Ekstrak nominal, nama pengirim, metode & kandidat tagihan cocok (store=False)
    AI-->>API: { doc_type: "BUKTI_BAYAR", amount: 58000, sender: "Andi", matched_tx_id: "tx_1", confidence: 0.96 }
    API-->>P: Tampilkan Kartu Konfirmasi: "Cocok tagihan Mas Andi Rp58.000"
    P->>API: 1-Tap [Lunasi Tagihan Mas Andi] -> PATCH /api/v1/transactions/tx_1/pay
    API->>DB: UPDATE transactions SET payment_status='LUNAS', payment_method='QRIS', paid_at=NOW(), payment_proof_path=...
    DB-->>P: Tagihan lunas, saldo QRIS +Rp58.000, foto nota awal tetap utuh, omzet TIDAK ganda
```

### C. Struktur Folder Proyek (Monorepo 3 Zona Paralel)
```text
CatatResik/
├── README.md
├── AGENTS.md                              # Kontrak aturan engineering, UI/Motion & kualitas kode
├── BLUEPRINT.md                           # Dokumen blueprint ini (referensi tunggal arsitektur)
├── .gitignore
├── web/                                   # FRONTEND (feat/frontend): Next.js App Router PWA
│   ├── public/
│   │   └── icons/                         # icon-192.png, icon-512.png, apple-touch-icon.png
│   └── src/
│       ├── app/
│       │   ├── manifest.ts                # Konfigurasi PWA (installable di HP)
│       │   ├── layout.tsx                 # Font Plus Jakarta Sans, SmoothScrollProvider & metadata
│       │   ├── login/page.tsx             # Login & Daftar nyata (Google OAuth PKCE & Email/Sandi)
│       │   ├── auth/callback/route.ts     # Handler callback OAuth Google Supabase
│       │   ├── onboarding/page.tsx        # Setup 10 Detik (Nama Toko + Preset Generik)
│       │   └── (dashboard)/
│       │       ├── layout.tsx             # Shell 3-Tab Bottom Nav (HP) + Split-View (Desktop)
│       │       ├── page.tsx               # Tab 1: Catat (Ringkasan, Riwayat, Action Dock)
│       │       ├── tunggakan/page.tsx     # Tab 2: Belum Bayar, Status Cucian & WA 1-Klik
│       │       └── laporan/page.tsx       # Tab 3: Tutup Kas Harian/Mingguan & Daftar Harga
│       ├── components/
│       │   ├── SmoothScrollProvider.tsx   # Lenis + sinkronisasi GSAP ScrollTrigger & ticker
│       │   ├── SplitWords.tsx             # Reveal judul/keterangan per kata (once: true, a11y)
│       │   ├── VoiceRecorderButton.tsx    # MediaRecorder + noiseSuppression + bar rekaman
│       │   ├── PhotoCaptureButton.tsx     # Kamera/Galeri + kompresi Canvas (<500 KB)
│       │   ├── ConfirmationSheet.tsx      # Bottom Sheet 1-Tap (data-lenis-prevent) + Range/QRIS
│       │   ├── TransactionCard.tsx        # Kartu riwayat (#CR-001) + tombol status & WA 1-Klik
│       │   └── DailyCloseCard.tsx         # Ringkasan Saldo Laci Tunai vs QRIS vs Laba Bersih
│       └── lib/
│           ├── supabase/                  # client.ts, server.ts, middleware.ts
│           ├── api-client.ts              # Wrapper fetch ke FastAPI (otomatis sisipkan Bearer JWT)
│           ├── format.ts                  # Satu sumber formatter Rupiah, berat kg & tanggal WIB
│           └── whatsapp.ts                # Generator link wa.me + fallback & 3 template pesan
│
├── backend/                               # BACKEND (feat/backend): Python FastAPI
│   ├── requirements.txt                   # fastapi, uvicorn, pydantic, google-genai>=3.5.0, supabase, python-multipart, tzdata
│   ├── requirements-dev.txt               # pytest, httpx
│   ├── vercel.json                        # Konfigurasi routing FastAPI di Vercel (sin1)
│   ├── .env.template                      # Template variabel lingkungan (tanpa secret)
│   ├── app/
│   │   ├── main.py                        # FastAPI, CORSMiddleware ketat, security headers & global handler
│   │   ├── core/
│   │   │   ├── config.py                  # Pydantic Settings (.env, tolak CORS '*')
│   │   │   ├── auth.py                    # Verifikasi Bearer JWT + klien Supabase ber-JWT (RLS)
│   │   │   ├── rate_limit.py              # Sliding-window rate limiter per-user (AI) & per-IP (Auth)
│   │   │   └── utils.py                   # WIB, sanitasi WA, magic bytes, anti prompt-injection helper
│   │   ├── schemas/
│   │   │   ├── ai.py                      # Pydantic v2 Structured Output schema (Gemini)
│   │   │   ├── transactions.py            # Request/Response transaksi, pelunasan & batas audit JSON
│   │   │   └── shop.py                    # Schema auth Google/Email, onboarding, daftar harga & tutup kas
│   │   ├── services/
│   │   │   ├── gemini_service.py          # google-genai (gemini-4-hydrogen, store=False, anti prompt-injection)
│   │   │   ├── pricing_engine.py          # Deterministic Pricing Engine (murni Python, anti manipulasi tarif)
│   │   │   ├── qris_matcher.py            # Pencocokan nominal & nama tagihan BELUM_BAYAR + lookup WA aman
│   │   │   └── onboarding_service.py      # Auto-create toko + preset harga standar generik
│   │   └── routers/
│   │       ├── auth.py                    # /auth/register, /login, /google/url, /google/exchange, /refresh, /me
│   │       ├── onboarding.py              # POST /api/v1/shops/setup & GET /api/v1/shops/me
│   │       ├── ai.py                      # POST /api/v1/ai/extract (Audio / Foto + validasi magic bytes)
│   │       ├── transactions.py            # GET/POST /transactions, PATCH /pay & /status, upload/signed-url
│   │       ├── prices.py                  # CRUD /api/v1/prices (termasuk ?include_inactive=true)
│   │       └── reports.py                 # GET /api/v1/reports/summary?period=daily|weekly|monthly
│   └── tests/                             # 39 unit, kontrak API, & audit keamanan pytest
│
└── supabase/                              # DATABASE (feat/database): PostgreSQL 17 & Storage
    └── migrations/
        ├── 001_schema_and_views.sql       # 4 tabel inti, indeks performa & view v_daily_cashflow
        ├── 002_rls_and_storage.sql        # RLS ketat 4 tabel & private bucket receipts
        └── 003_seed_wf_express.sql        # Seed idempotent katalog asli WF Express (pilot)
```

### D. Kontrak API Backend FastAPI Utama (`/api/v1/...`)

| Method & Endpoint | Fungsi | Keamanan & Validasi |
| :--- | :--- | :--- |
| `GET /health` | Status kesehatan server & kesiapan layanan. | Publik, tidak pernah membocorkan kredensial/API key. |
| `POST /api/v1/auth/register` & `/login` | Daftar akun baru via Email & Sandi (otomatis buat `shops` + 6 preset harga generik bila sesi langsung aktif) & masuk akun nyata (termasuk akun pilot WF Express `wfexpress@gmail.com`). | Rate-limit per-IP, validasi email/sandi ketat, RLS aktif. |
| `POST /api/v1/auth/google/url` & `/google/exchange` | Autentikasi & registrasi Google OAuth 2.0 (PKCE S256) via Supabase Auth, mengembalikan flag `needs_onboarding` untuk pengguna Google baru. | Validasi `redirect_to` ketat terhadap `ALLOWED_ORIGINS` (anti *open redirect*), rate-limit per-IP. |
| `POST /api/v1/auth/refresh` & `GET /api/v1/auth/me` | Perpanjang sesi JWT memakai `refresh_token` & cek profil toko / status onboarding user aktif. | Rate-limit per-IP (`/refresh`), wajib `Bearer JWT` (`/me`). |
| `POST /api/v1/shops/setup` & `GET /api/v1/shops/me` | Dipanggil otomatis setelah daftar (Google OAuth / Email) jika toko belum ada: buat `shops` + salin **preset harga standar generik laundry** (tanpa kode khusus WF Express). | Wajib `Bearer JWT`, idempotent (1 user = 1 toko). |
| `POST /api/v1/ai/extract` | Terima `multipart/form-data` (audio/foto maks 4 MB), validasi *magic bytes*, panggil `gemini-4-hydrogen` (`store=False`, `thinking_level="low"`, anti *prompt injection*), hitung tarif dengan `pricing_engine.py`, cari kandidat cocok di `qris_matcher.py`. | Wajib `Bearer JWT`, validasi MIME + *magic bytes* & ukuran file, rate-limit per user. |
| `GET / POST /api/v1/transactions` | Ambil daftar transaksi (mendukung filter `payment_status`, `laundry_status`, dan **`stale_unpicked_days=3`** untuk cucian `SELESAI` >3 hari sejak `completed_at` tanpa terpotong pagination) / simpan transaksi baru + `ai_audit_logs` + kode nota `#CR-001` + jalur upload & *Signed URL* 5 menit untuk private bucket `receipts` (`_receipt.jpg` vs `_payment.jpg`). | Validasi **Pydantic v2**, hitung ulang total di server Python, RLS aktif lewat JWT user. |
| `PATCH /api/v1/transactions/{id}/pay` | Melunasi tagihan `BELUM_BAYAR` -> `LUNAS`, mencatat `payment_method`, `paid_at`, & `payment_proof_path` (bukti QRIS, tanpa menimpa `receipt_image_path`). | Cek status sebelumnya `BELUM_BAYAR` (idempotent, anti lunas ganda), RLS `USING + WITH CHECK`. |
| `PATCH /api/v1/transactions/{id}/status` | Ubah status cucian (`DIPROSES` -> `SELESAI` [otomatis isi `completed_at`] -> `DIAMBIL`). | Khusus transaksi `PEMASUKAN`, enum validation Pydantic + RLS toko. |
| `GET / POST / PUT / DELETE /api/v1/prices` | Kelola daftar harga layanan toko (tetap maupun rentang `min–max`, `quick_prices`, `aliases`). `GET` mendukung `?include_inactive=true` agar draft non-aktif (misal `Antar-Jemput`) tetap tampil di Tab 3 Daftar Harga. | Multi-tenant: tiap toko bebas atur harga sendiri. |
| `GET /api/v1/reports/summary` | Query `?period=daily`, `weekly`, atau `monthly` (+ opsional `&month=YYYY-MM` untuk melihat Bulan Ini, Bulan Kemarin, maupun bulan sebelumnya WIB) — hitung Tutup Kas berbasis kas (**Saldo Laci Tunai = Masuk Tunai − Keluar Tunai**, Masuk/Keluar QRIS & Transfer, Total Pengeluaran, Laba Bersih Kas via `paid_at`) + snapshot **Total Piutang Aktif** (`BELUM_BAYAR`). | Query view `v_daily_cashflow` (`security_invoker = true`) + partial index `idx_tx_shop_unpaid`. |
| `GET /api/v1/reports/export` | Unduh laporan Excel (`.xlsx`, 2 sheet: `Ringkasan Tutup Kas` + `Rincian Transaksi`) untuk periode `daily`, `weekly`, atau `monthly` (+ `&month=YYYY-MM`) dengan sanitasi anti *Excel Formula Injection*. | Berjalan 100% di bawah RLS JWT user, zero dependensi pihak ketiga. |

---

## 6. Desain AI Layer Profesional (Python `google-genai` — Anti-Halusinasi)

### 4 Lapisan Pengaman Akurasi AI
1. **Lapisan Audio & Gambar (Client Next.js):** aktifkan `noiseSuppression: true`, `echoCancellation: true`, `autoGainControl: true`, batas durasi suara 30 detik, dan kompres foto nota/struk di browser ke `< 500 KB` sebelum dikirim ke FastAPI.
2. **Lapisan Konteks Dinamis & SDK Modern (Python Prompt Builder):** setiap panggilan ke `gemini-4-hydrogen` via `google-genai >= 3.5.0` (`client.interactions.create`) otomatis menyisipkan:
   * Daftar harga aktif milik toko yang sedang login (termasuk `aliases` seperti `R1`, `R2`, `Express Subuh`, `bc`, `antar jemput`, dan rentang harga `Sprei`/`Bed Cover`).
   * Daftar 20 transaksi `BELUM_BAYAR` terakhir (hanya `id`, `receipt_code`, `customer_name`, `total_idr`, `created_at`) jika input berupa foto bukti transfer/QRIS.
   * **Auto-lookup nomor WA pelanggan:** jika `customer_name` terdeteksi, backend mencari `customer_wa` terakhir dari riwayat transaksi toko tersebut agar pelanggan langganan cukup dicatat nomornya sekali saja *(tanpa perlu tabel kontak baru)*.
   * Parameter **`store=False`** agar percakapan, audio, dan foto bukti bayar UMKM tidak disimpan di server AI, serta **`generation_config={"thinking_level": "low"}`** — **tanpa** mengirim parameter deprecated `temperature`, `top_p`, atau `top_k` pada `gemini-4-hydrogen` / `gemini-3.5-flash-lite`.
   * Rotasi otomatis ke `GEMINI_API_KEY_FALLBACK` dan/atau `gemini-3.5-flash-lite` bila terjadi *rate limit* (`429`) atau gangguan sementara (`503`).
3. **Lapisan Deterministik & Anti Prompt Injection (Kode Python — `backend/app/services/pricing_engine.py` & `gemini_service.py`):**
   * Konteks toko dibungkus tag data terpisah (`<shop_context>`, `<shop_catalog_data>`, `<unpaid_bills_data>`, `<untrusted_user_hint>`) dengan aturan eksplisit anti *prompt injection*, tanpa *tool calling*, dan detektor pola instruksi mencurigakan.
   * AI **tidak menentukan total tagihan akhir**. Untuk `ORDER_LAUNDRY`, AI hanya mengembalikan `matched_service_id`, `qty`, `explicit_unit_price` (jika pengguna menyebut harga secara lisan/tertulis), serta `written_total_idr` (khusus jika foto nota kertas mencantumkan total manual) tervalidasi oleh **Pydantic v2** dengan batas wajar (`MAX_IDR_AMOUNT`, `MAX_ITEM_QTY`, maks 50 item). Untuk layanan katalog bertipe **`fixed`**, Python selalu menegakkan tarif katalog resmi agar tidak bisa ditimpa diam-diam oleh injeksi teks.
   * **Skema Khusus `PENGELUARAN` (`expense_items`):** untuk suara/struk belanja bahan (misal *"Beli pewangi 2 jerigen 70 ribu sama plastik packing 25 ribu"*), AI mengembalikan array `expense_items` berisi `name` + **`line_total_idr`** (total per baris, **bukan** harga satuan agar *"2 jerigen 70 ribu"* tidak salah dikali menjadi `140.000`) dan `payment_method` (default `'TUNAI'` dari laci jika tidak disebut, bisa diganti 1-tap ke `QRIS`/`TRANSFER`). Kode Python menjumlahkan `total_idr = sum(line_total_idr)`.
   * **Dukungan Item Non-Katalog (*Custom Fallback*):** jika suara/nota menyebut item di luar katalog toko (misal *"jas 1 harga 20 ribu"* atau *"selimut 15 ribu"*), `matched_service_id` bernilai `null` dan sistem tetap menerimanya memakai `explicit_unit_price` atau input 1-tap tanpa error.
   * Kode Python menghitung `subtotal = round(qty * unit_price)` dan `calculated_total = sum(subtotals)`.
   * **Deteksi Selisih Total Nota Kertas:** jika foto nota mencantumkan `written_total_idr` yang berbeda dari `calculated_total`, sistem menampilkan peringatan selisih halus (*"Di nota tertulis Rp25.000, hitungan katalog Rp28.000"*) agar pemilik dapat memilih angka yang benar dalam 1 tap.
   * Untuk layanan **harga rentang** (`Sprei 8K–15K`, `Bed Cover 25K–40K`, `Antar-Jemput`): jika `explicit_unit_price` kosong, sistem menandai `needs_price_pick = True` sehingga Kartu Konfirmasi menampilkan tombol pilih cepat 1-tap (`[25rb] [30rb] [35rb] [40rb]`).
4. **Lapisan Human-in-the-Loop:** penjaga selalu melihat **Kartu Konfirmasi 1-Tap** (beserta teks transkrip suara & usulan nomor WA) sebelum menekan **`Simpan`**, **`Edit`**, atau **`Rekam Ulang`**.

### Format Struktur Output JSON AI (*Structured Output*)
```json
{
  "doc_type": "ORDER_LAUNDRY | PENGELUARAN | BUKTI_BAYAR",
  "transcript_or_summary": "Mas Andi 3,5 kilo R1 sama bed cover satu, belum bayar",
  "customer_name": "Mas Andi",
  "items": [
    {
      "matched_service_id": "uuid-r1",
      "raw_label": "R1",
      "qty": 3.5,
      "unit": "kg",
      "explicit_unit_price": null
    },
    {
      "matched_service_id": "uuid-bed-cover",
      "raw_label": "bed cover",
      "qty": 1,
      "unit": "pcs",
      "explicit_unit_price": null
    }
  ],
  "expense_items": [],
  "written_total_idr": null,
  "payment_status": "BELUM_BAYAR",
  "payment_method": null,
  "matched_unpaid_transaction_id": null,
  "match_confidence": null,
  "warning_note": "Ukuran bed cover belum disebutkan, pilih tarif Rp25.000 - Rp40.000"
}
```

---

## 7. Skema Database PostgreSQL Lengkap (Supabase — Siap Migrasi)

### Diagram Relasi Tabel (ERD)
```mermaid
erDiagram
    SHOPS ||--o{ SERVICE_PRICES : "memiliki daftar harga"
    SHOPS ||--o{ TRANSACTIONS : "mencatat transaksi"
    SHOPS ||--o{ AI_AUDIT_LOGS : "menyimpan log AI"
    TRANSACTIONS ||--o| AI_AUDIT_LOGS : "dievaluasi oleh"

    SHOPS {
        uuid id PK
        uuid user_id FK
        text shop_name
        text wa_number
        timestamptz created_at
    }
    SERVICE_PRICES {
        uuid id PK
        uuid shop_id FK
        text name
        text category
        text unit
        text pricing_type
        int price_idr
        int min_price_idr
        int max_price_idr
        text[] aliases
        boolean is_active
    }
    TRANSACTIONS {
        uuid id PK
        uuid shop_id FK
        text receipt_code
        text type
        text customer_name
        text customer_wa
        jsonb items_json
        int total_idr
        text payment_status
        text payment_method
        text laundry_status
        text source_type
        text ai_transcript
        text receipt_image_path
        text payment_proof_path
        timestamptz created_at
        timestamptz completed_at
        timestamptz paid_at
    }
    AI_AUDIT_LOGS {
        uuid id PK
        uuid shop_id FK
        uuid transaction_id FK
        text source_type
        jsonb raw_ai_json
        boolean was_edited
        int latency_ms
        timestamptz created_at
    }
```

### SQL Skema Inti + Indeks + View Aman (`security_invoker`)
```sql
-- 1. Profil Toko Laundry (Multi-Tenant per Pemilik UMKM; batas peringatan cucian tetap >3 hari)
CREATE TABLE public.shops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  shop_name text NOT NULL DEFAULT 'Laundry Saya',
  wa_number text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Daftar Harga Layanan (Mendukung Harga Tetap & Harga Rentang + Aliases)
CREATE TABLE public.service_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('kiloan', 'satuan', 'express', 'antar_jemput', 'lainnya')),
  unit text NOT NULL CHECK (unit IN ('kg', 'pcs', 'trip')),
  pricing_type text NOT NULL DEFAULT 'fixed' CHECK (pricing_type IN ('fixed', 'range')),
  price_idr integer CHECK (price_idr >= 0),
  min_price_idr integer CHECK (min_price_idr >= 0),
  max_price_idr integer CHECK (max_price_idr >= min_price_idr),
  quick_prices integer[] NOT NULL DEFAULT '{}',
  aliases text[] NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Transaksi Pembukuan (Pemasukan & Pengeluaran + Kode Nota Anti-Tertukar)
CREATE TABLE public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  receipt_code text NOT NULL,
  type text NOT NULL CHECK (type IN ('PEMASUKAN', 'PENGELUARAN')),
  customer_name text,
  customer_wa text,
  items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_idr integer NOT NULL CHECK (total_idr >= 0),
  payment_status text NOT NULL CHECK (payment_status IN ('LUNAS', 'BELUM_BAYAR')),
  payment_method text CHECK (payment_method IN ('TUNAI', 'QRIS', 'TRANSFER')),
  laundry_status text CHECK (laundry_status IN ('DIPROSES', 'SELESAI', 'DIAMBIL')),
  source_type text NOT NULL CHECK (source_type IN ('SUARA', 'FOTO_NOTA', 'FOTO_STRUK', 'BUKTI_QRIS', 'MANUAL')),
  ai_transcript text,
  receipt_image_path text,
  payment_proof_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  paid_at timestamptz,
  UNIQUE (shop_id, receipt_code),
  CHECK (
    (type = 'PEMASUKAN' AND laundry_status IS NOT NULL)
    OR (type = 'PENGELUARAN' AND laundry_status IS NULL)
  )
);

-- 4. Log Audit AI (Bukti Akurasi & Human-in-the-Loop)
CREATE TABLE public.ai_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  source_type text NOT NULL,
  raw_ai_json jsonb NOT NULL,
  was_edited boolean NOT NULL DEFAULT false,
  latency_ms integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Indeks Performa (Harian/Mingguan, Tunggakan, Cucian Selesai >3 Hari & Auto-Lookup WA)
CREATE INDEX idx_prices_shop_active ON public.service_prices (shop_id, is_active);
CREATE INDEX idx_tx_shop_created ON public.transactions (shop_id, created_at DESC);
CREATE INDEX idx_tx_shop_unpaid ON public.transactions (shop_id, payment_status)
  WHERE payment_status = 'BELUM_BAYAR';
CREATE INDEX idx_tx_shop_unpicked ON public.transactions (shop_id, COALESCE(completed_at, created_at))
  WHERE laundry_status = 'SELESAI';
CREATE INDEX idx_tx_shop_paid ON public.transactions (shop_id, paid_at DESC)
  WHERE payment_status = 'LUNAS';
CREATE INDEX idx_tx_shop_cust_wa ON public.transactions (shop_id, lower(customer_name), created_at DESC)
  WHERE customer_wa IS NOT NULL;

-- View Arus Kas Harian Aman (Basis Kas: paid_at + Pisah Keluar Tunai vs Non-Tunai)
-- Wajib security_invoker = true agar TIDAK bypass RLS.
-- Catatan: Piutang aktif (BELUM_BAYAR lintas hari) dihitung terpisah via idx_tx_shop_unpaid.
CREATE VIEW public.v_daily_cashflow WITH (security_invoker = true) AS
SELECT
  shop_id,
  (COALESCE(paid_at, created_at) AT TIME ZONE 'Asia/Jakarta')::date AS tanggal_wib,
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PEMASUKAN' AND payment_status = 'LUNAS' AND payment_method = 'TUNAI'
  ), 0) AS masuk_tunai,
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PEMASUKAN' AND payment_status = 'LUNAS' AND payment_method IN ('QRIS', 'TRANSFER')
  ), 0) AS masuk_non_tunai,
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PENGELUARAN' AND COALESCE(payment_method, 'TUNAI') = 'TUNAI'
  ), 0) AS keluar_tunai,
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PENGELUARAN' AND payment_method IN ('QRIS', 'TRANSFER')
  ), 0) AS keluar_non_tunai,
  COALESCE(SUM(total_idr) FILTER (WHERE type = 'PENGELUARAN'), 0) AS total_pengeluaran,
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PEMASUKAN' AND payment_status = 'LUNAS' AND payment_method = 'TUNAI'
  ), 0) - COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PENGELUARAN' AND COALESCE(payment_method, 'TUNAI') = 'TUNAI'
  ), 0) AS saldo_laci_tunai,
  COALESCE(SUM(total_idr) FILTER (WHERE type = 'PEMASUKAN' AND payment_status = 'LUNAS'), 0)
    - COALESCE(SUM(total_idr) FILTER (WHERE type = 'PENGELUARAN'), 0) AS laba_bersih_kas
FROM public.transactions
WHERE type = 'PENGELUARAN' OR payment_status = 'LUNAS'
GROUP BY shop_id, (COALESCE(paid_at, created_at) AT TIME ZONE 'Asia/Jakarta')::date;
```

### Seed Data Asli Katalog Laundry WF Express (Akun Pilot) vs Preset Standar Tenant Baru
```sql
-- A) Akun Pilot Studi Kasus WF Express (003_seed_wf_express.sql — wajib idempotent, tanpa UUID hardcode,
--    dan TANPA data transaksi/pelanggan/WA tiruan).
--    6 paket aktif sesuai Katalog WA Business resmi + 1 draft non-aktif Antar-Jemput (menunggu konfirmasi tarif lapangan):
INSERT INTO public.service_prices
  (shop_id, name, category, unit, pricing_type, price_idr, min_price_idr, max_price_idr, quick_prices, aliases, is_active)
VALUES
  ('<wf_shop_id>', 'One day (R1)',   'kiloan',       'kg',   'fixed', 8000,  NULL,  NULL,  '{}',                          ARRAY['r1','one day','1 hari','sehari','besok jadi'], true),
  ('<wf_shop_id>', 'Two Day (R2)',   'kiloan',       'kg',   'fixed', 7000,  NULL,  NULL,  '{}',                          ARRAY['r2','two day','2 hari','reguler','cuci setrika reguler','cuci reguler','biasa'], true),
  ('<wf_shop_id>', 'Express Subuh',  'express',      'kg',   'fixed', 15000, NULL,  NULL,  '{}',                          ARRAY['express subuh','subuh','express','kilat'], true),
  ('<wf_shop_id>', 'Hanger',         'satuan',       'pcs',  'fixed', 10000, NULL,  NULL,  '{}',                          ARRAY['hanger','gantung','gantungan'], true),
  ('<wf_shop_id>', 'Sprei',          'satuan',       'pcs',  'range', NULL,  8000,  15000, ARRAY[8000,10000,12000,15000],  ARRAY['sprei','seprei'], true),
  ('<wf_shop_id>', 'Bed Cover',      'satuan',       'pcs',  'range', NULL,  25000, 40000, ARRAY[25000,30000,35000,40000], ARRAY['bed cover','bc','bedcover'], true),
  ('<wf_shop_id>', 'Antar-Jemput',   'antar_jemput', 'trip', 'range', NULL,  NULL,  NULL,  '{}',                          ARRAY['antar jemput','antar','jemput','ongkir','delivery'], false);

-- B) Preset Generik untuk Tenant Baru (via POST /api/v1/shops/setup — TANPA kode lokal R1/R2 milik WF Express):
--    Cuci Setrika Reguler (kiloan/kg, Rp7.000) · Cuci Express (express/kg, Rp12.000) ·
--    Selimut / Sprei (satuan/pcs, rentang Rp10.000–Rp15.000) · Bed Cover (satuan/pcs, rentang Rp25.000–Rp40.000) ·
--    Jas / Satuan (satuan/pcs, Rp20.000) · Antar-Jemput (antar_jemput/trip, rentang Rp0–Rp10.000)
```

---

## 8. Arsitektur Keamanan Data Usaha (8 Lapisan Nyata)

Kriteria panitia secara eksplisit menuntut **"Aman untuk data usaha (menjaga data pelanggan dan keuangan UMKM)"**. Berikut implementasi keamanan nyata yang memenuhi seluruh *Security Checklist* resmi Supabase, pertahanan *anti prompt injection*, & praktik terbaik aplikasi web modern:

1. **Row Level Security (RLS) Ketat di Semua Tabel:**
   * Semua 4 tabel di schema `public` wajib `ENABLE ROW LEVEL SECURITY` dan mencabut hak akses dari `PUBLIC` & `anon`.
   * Policy memakai klausa **`TO authenticated`** + **`(SELECT auth.uid())`** *(tidak menggunakan `auth.role()` yang sudah deprecated dan tidak menggunakan `user_metadata` untuk otorisasi)*.
   * Semua policy `UPDATE` wajib memiliki **`USING` dan `WITH CHECK`** agar tidak ada celah IDOR/pemindahan `shop_id`, dan `ai_audit_logs` memvalidasi `transaction_id` berasal dari `shop_id` yang sama.
2. **Private Storage Bucket (`receipts`) + Signed URL Sementara:**
   * Foto nota kertas/struk belanja (`{shop_id}/{transaction_id}_receipt.{ext}`) dan *screenshot* bukti transfer/QRIS (`{shop_id}/{transaction_id}_payment.{ext}`) disimpan terpisah di bucket **privat** (`public = false`, batas `4 MB`, MIME `image/jpeg`, `image/png`, `image/webp`) dengan validasi regex UUID ketat — tidak bisa dibuka publik via URL acak, dan pelunasan QRIS **tidak pernah menimpa** foto nota awal.
   * Aplikasi meminta *signed URL* berdurasi singkat (5 menit) hanya untuk pemilik toko terautentikasi, dengan policy Storage tepat 1 level (`{shop_id}/{filename}`) untuk `SELECT`, `INSERT`, `UPDATE`.
3. **Zero Client-Side Secret Exposure:**
   * `GEMINI_API_KEY`, `GEMINI_API_KEY_FALLBACK`, dan kredensial sensitif hanya hidup di **Backend Python FastAPI**. Frontend Next.js hanya menggunakan `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` dan `NEXT_PUBLIC_API_BASE_URL`.
4. **Privasi Data AI (`store=False`) & Anti Prompt Injection Berlapis:**
   * Panggilan ke Gemini Interactions API di Python (`google-genai`) menyetel `store=False` dan tanpa *tool calling*, sehingga rekaman suara, foto nota, dan bukti QRIS pelanggan UMKM tidak disimpan di server AI.
   * Konteks dipisahkan dengan tag data eksplisit (`<shop_context>`, `<shop_catalog_data>`, `<unpaid_bills_data>`, `<untrusted_user_hint>`), dilengkapi kebijakan anti-injeksi tegas, detektor pola teks mencurigakan, proteksi tarif tetap (`fixed`), dan pembatasan bobot saran AI (`0.05`) di `qris_matcher.py`.
5. **Autentikasi Google OAuth (PKCE) + Email & JWT Forwarding ke RLS (Anti Bypass):**
   * Frontend menangani login/registrasi nyata **Google OAuth 2.0 (PKCE S256)** dan **Email/Sandi** via Supabase Auth (`@supabase/ssr` atau endpoint `/api/v1/auth/*`), lalu meneruskan `Authorization: Bearer <access_token>` ke FastAPI.
   * FastAPI memverifikasi token lewat `supabase.auth.get_user(token)` dan menjalankan seluruh query database & storage dengan **klien ber-JWT user tersebut** (tidak memakai `service_role` bypass), sehingga **RLS PostgreSQL tetap 100% aktif**.
   * `CORSMiddleware` di FastAPI dibatasi ketat hanya untuk origin Frontend (`ALLOWED_ORIGINS`, menolak `*`) dan `redirect_to` OAuth divalidasi ketat terhadap `ALLOWED_ORIGINS` (anti *open redirect*).
6. **Validasi Input Ketat, Magic Bytes & Perlindungan Kuota:**
   * Validasi skema **Pydantic v2** dengan batas wajar (`MAX_IDR_AMOUNT`, `MAX_ITEM_QTY`, maks 50 item, `raw_ai_json <= 32 KB`), validasi **magic bytes biner** untuk gambar & audio (anti *MIME spoofing* HTML/SVG/EXE), batas upload `4 MB`, sanitasi nomor WA (`628...`), escape wildcard LIKE PostgREST, serta *rate limit* per-user (`/api/v1/ai/extract`) dan per-IP (`/api/v1/auth/*`).
7. **HTTP Security Headers & Anti Stack-Trace Leak:**
   * Middleware keamanan menyisipkan `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, dan `Cache-Control: no-store` pada `/api/*`, ditambah *global exception handler* yang tidak pernah membocorkan stack trace maupun kredensial.
8. **Audit Keamanan Otomatis Sebelum Deploy:**
   * Menjalankan **Supabase Advisors (`get_advisors`)** (cek celah RLS, view tanpa `security_invoker`, dan indeks hilang) serta 39 pengujian otomatis `pytest` (termasuk [test_security_audit.py](./backend/tests/test_security_audit.py)) sebelum *Feature Freeze*.

### Ringkasan SQL Policy RLS (Patuh Checklist Keamanan Supabase)
```sql
REVOKE ALL ON TABLE public.shops, public.service_prices, public.transactions, public.ai_audit_logs FROM PUBLIC, anon;
REVOKE ALL ON public.v_daily_cashflow FROM PUBLIC, anon;

ALTER TABLE public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_audit_logs ENABLE ROW LEVEL SECURITY;

-- Policy tabel shops (SELECT, INSERT, UPDATE dengan USING + WITH CHECK)
CREATE POLICY "shops_select_own" ON public.shops
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "shops_insert_own" ON public.shops
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "shops_update_own" ON public.shops
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

-- Policy tabel transactions (terisolasi per shop milik auth.uid())
CREATE POLICY "tx_select_own" ON public.transactions
  FOR SELECT TO authenticated
  USING (shop_id IN (SELECT id FROM public.shops WHERE user_id = (SELECT auth.uid())));

CREATE POLICY "tx_insert_own" ON public.transactions
  FOR INSERT TO authenticated
  WITH CHECK (shop_id IN (SELECT id FROM public.shops WHERE user_id = (SELECT auth.uid())));

CREATE POLICY "tx_update_own" ON public.transactions
  FOR UPDATE TO authenticated
  USING (shop_id IN (SELECT id FROM public.shops WHERE user_id = (SELECT auth.uid())))
  WITH CHECK (shop_id IN (SELECT id FROM public.shops WHERE user_id = (SELECT auth.uid())));

CREATE POLICY "tx_delete_own" ON public.transactions
  FOR DELETE TO authenticated
  USING (shop_id IN (SELECT id FROM public.shops WHERE user_id = (SELECT auth.uid())));

-- Pola identik diterapkan pada service_prices dan ai_audit_logs
-- (khusus ai_audit_logs, validasi tambahan agar transaction_id milik shop_id yang sama).
```

---

## 9. Spesifikasi Lengkap Fitur & Automations (3 Tab HP)

| Layar / Tab | Elemen Antarmuka Utama | Automations di Balik Layar |
| :--- | :--- | :--- |
| **Login, Daftar Google/Email & Onboarding** | - **Tombol "Lanjutkan dengan Google"** (OAuth 2.0 PKCE Supabase).<br>- **Tab Daftar / Masuk Email & Sandi** (cukup 3 kolom: Nama Usaha, Email, Sandi — *Confirm Email* dimatikan saat sprint; termasuk akun pilot resmi **Laundry WF Express** `wfexpress@gmail.com`). | Untuk pendaftar baru via **Google Login**, langsung tampil layar **Onboarding 10 Detik** (isi Nama Usaha Laundry) -> FastAPI otomatis membuat baris `shops` & menyalin preset daftar harga generik laundry sehingga langsung bisa rekam suara tanpa layar kosong. Untuk pendaftar baru via **Email & Sandi**, `POST /api/v1/auth/register` langsung membuat toko & preset harga generik dalam satu langkah. |
| **Tab 1: Catat (Beranda)** | - **1 Kartu Ringkas Terpadu Hari Ini** (*Laba Bersih Kas + split Masuk/Keluar + bar pintas Belum Bayar*).<br>- **2 Tombol Besar** mudah dijangkau jempol: **Rekam Suara** & **Foto Nota/QRIS**.<br>- Daftar transaksi hari ini (`#CR-001`, tanpa prefiks `#` ganda). | - *Noise suppression* + deteksi codec Android/iPhone.<br>- Kompresi gambar otomatis di browser (`< 500 KB`).<br>- **Kartu Konfirmasi 1-Tap (`data-lenis-prevent`):** tampilkan transkrip, kalkulasi otomatis kode Python (termasuk pilihan sumber dana `Tunai` vs `QRIS/Transfer` untuk pengeluaran), **Range Price Picker** (`[25rb][30rb][35rb][40rb]`), dan banner **Smart QRIS Match** (`[Lunasi Tagihan]` vs `[Transaksi Baru]`). |
| **Tab 2: Belum Bayar & Status** | - Filter independen: *Belum Bayar* (`BELUM_BAYAR`, termasuk yang sudah diambil), *Belum Diambil >3 Hari* (`SELESAI` >3 hari sejak `completed_at` via `stale_unpicked_days=3` meski sudah `LUNAS`), & *Diproses*.<br>- Tiap kartu menampilkan **kode nota `#CR-001`**, umur cucian, serta tombol: **Tandai Lunas**, **Tandai Selesai / Diambil**, **Kirim WA**, & **Salin Pesan**. | - **Auto-Flag Merah** terpisah untuk tunggakan bayar maupun cucian selesai yang belum diambil >3 hari.<br>- Saat tombol **Tandai Selesai** ditekan, sistem mengisi `completed_at` & menawarkan 1-tap *Kabar Selesai ke WA*.<br>- **Generator WA 1-Klik (`wa.me`) dengan Fallback:** jika `customer_wa` ada -> `wa.me/62...`; jika kosong (input suara) -> **`wa.me/?text=...`** (langsung pilih kontak di WA). Menyediakan 3 template otomatis: *Nota Digital (`#CR-001`)*, *Kabar Ambil (Sudah Lunas)*, & *Kabar Selesai + Pengingat Bayar*. |
| **Tab 3: Laporan & Daftar Harga** | - **Kartu Tutup Kas Harian / Mingguan** *(Saldo Laci Tunai = Masuk Tunai − Keluar Tunai, Masuk/Keluar QRIS & Transfer, Total Pengeluaran, Laba Bersih Kas, & Total Piutang Aktif)*.<br>- Filter **Hari Ini / 7 Hari (Mingguan)**.<br>- **Manajemen Daftar Harga Toko** (`GET /api/v1/prices?include_inactive=true` untuk tambah/edit harga tetap, rentang, status aktif/draft, dan `aliases`). | - Perubahan harga atau penambahan `aliases` di tab ini **langsung berlaku detik itu juga** pada panggilan AI berikutnya tanpa perlu ubah kode. |

---

## 10. Tooling & Workflow Pendukung Sprint

| Fase Kerja | Tool / Workflow | Cara Pemakaian Maksimal untuk Tim TechVibe |
| :--- | :--- | :--- |
| **1. Referensi UI Mobile** | Mobbin & Figma | Cari pola *bottom sheet*, tombol rekam suara, dan kartu kas terbaik agar UI terasa seperti produk komersial, lalu terapkan secara ketat dengan token *Clean Utility Ledger* dan standar motion GSAP + Lenis. |
| **2. Logo & Ikon PWA** | Generator Aset Grafis | Siapkan ikon aplikasi **CatatResik** (`192x192`, `512x512`, `apple-touch-icon.png`) dan aset visual bersih untuk pitch deck. |
| **3. Dokumentasi SDK Terbaru** | Context7 & Dokumentasi Resmi | Memastikan sintaks Next.js, FastAPI, Python **`google-genai >= 3.5.0`** (`gemini-4-hydrogen`), `gsap`/`lenis`, dan `@supabase/ssr` 100% versi terbaru tanpa bug deprecations. |
| **4. Database & Audit Keamanan** | Supabase SQL Migrations & Advisors | Jalankan 3 migrasi berurutan di `supabase/migrations/`, jalankan **`get_advisors`** (audit keamanan otomatis), & verifikasi tipe data. |
| **5. Kerja Paralel 3 Zona** | Branch `feat/database`, `feat/backend`, `feat/frontend` | Tiap anggota bekerja di folder kepemilikannya sendiri (`supabase/`, `backend/`, `web/`) lalu merge ke `main` lewat Pull Request. |
| **6. Testing HP & Review Kode** | Chrome DevTools (`360px`/`390px`/`768px`/`1280px`) & Code Review | Uji layout viewport HP dan Desktop, cek error konsol, *zero CLS*, lifecycle GSAP/Lenis, serta aksesibilitas. |
| **7. Deploy HTTPS & Logs** | Vercel | Deploy otomatis ke HTTPS, atur Environment Variables terpisah, dan inspeksi *runtime logs* saat tes HP. |

---

## 11. Runbook Eksekusi Sprint 2 Hari (5–6 Desember) & Pembagian Peran Tim

### Pembagian Peran & Zona Folder (3 Orang Paralel)
* **Peran 1 — Database (`feat/database` -> `supabase/`):** Setup proyek Supabase `catatresik` (`ap-southeast-1`), Google OAuth Provider, migrasi `001_schema_and_views.sql`, `002_rls_and_storage.sql`, `003_seed_wf_express.sql` (idempotent, tanpa data tiruan), dan audit `get_advisors`.
* **Peran 2 — Backend (`feat/backend` -> `backend/`):** FastAPI + Pydantic v2, autentikasi nyata (`auth.py`: Google OAuth PKCE & Email/Sandi), verifikasi Bearer JWT & RLS forwarding, `gemini_service.py` (`gemini-4-hydrogen`, `store=False`, `thinking_level="low"`, anti *prompt injection*, fallback key/model), `pricing_engine.py`, `qris_matcher.py`, endpoint transaksi (`stale_unpicked_days=3`), upload/Signed URL `receipts` + *magic bytes*, 39 unit/security test `pytest`, dan deploy Vercel (`catatresik-api`).
* **Peran 3 — Frontend (`feat/frontend` -> `web/`):** Next.js App Router PWA *Clean Utility Ledger* (3-Tab HP + Split-View Desktop), `SmoothScrollProvider` (Lenis + ScrollTrigger), `SplitWords` (word-by-word reveal), animasi kartu & hover presisi, Login & Daftar nyata (Google OAuth + Email/Sandi), Onboarding 10 Detik, `VoiceRecorderButton`, `PhotoCaptureButton` (`< 500 KB`), `ConfirmationSheet`, Tab Tunggakan/WA 1-Klik, Tab Tutup Kas/Daftar Harga, dan deploy Vercel (`catatresik`).

### Jadwal Blok Waktu Sprint

| Waktu | Target Milestone (Definition of Done) |
| :--- | :--- |
| **Hari 1: 09.00 – 11.00** | Buat DB Supabase `catatresik` (`ap-southeast-1`) -> jalankan 3 migrasi (4 tabel + RLS + Private Storage + seed katalog WF Express) -> aktifkan **Google OAuth** (`In Production`) -> inisialisasi `web/` (Next.js + GSAP + Lenis) & `backend/` (FastAPI) + Login Google/Email jalan. |
| **Hari 1: 11.00 – 14.30** | **Jalur Suara End-to-End:** Rekam suara di HP (`noiseSuppression`) -> `POST /api/v1/ai/extract` (FastAPI + `gemini-4-hydrogen`, `store=False`, `thinking_level="low"`) -> `pricing_engine.py` + *Range Price Picker* -> Kartu Konfirmasi 1-Tap -> tersimpan ke DB via JWT RLS. |
| **Hari 1: 14.30 – 17.30** | **Jalur Foto + Smart QRIS Matcher:** Kompresi gambar `<500 KB` -> upload foto nota/struk/QRIS ke Private Storage -> `qris_matcher.py` cocokkan daftar `BELUM_BAYAR` -> tombol **`Lunasi Tagihan`** jalan tanpa omzet ganda & tanpa menimpa foto nota awal. |
| **Hari 1: 17.30 – 20.00** | Tes seluruh *Golden Test Pack*, perbaiki *prompt* & *edge case* error, deploy versi awal `catatresik` & `catatresik-api` ke **Vercel HTTPS** untuk uji langsung di HP sungguhan. |
| **Hari 2: 08.30 – 11.00** | **Tab Belum Bayar & Status (`stale_unpicked_days=3`, `Tandai Selesai/Diambil`) + WA 1-Klik (`wa.me`)** + **Tab Laporan Tutup Kas Harian/Mingguan (`Saldo Laci Tunai` vs QRIS)** + **Edit Daftar Harga Toko (`include_inactive=true`)** (buktikan multi-tenant). |
| **Hari 2: 11.00 – 12.30** | Jalankan audit keamanan **Supabase Advisors** & `pytest`, verifikasi `tsc --noEmit` & seluruh viewport (`360px`, `390px`, `768px`, `1280px`), uji penuh di HP Android & iPhone (mic, kamera, smooth scroll, PWA install), cetak **QR Code Aplikasi Live**. |
| **Hari 2: 12.30 – 14.00** | **FEATURE FREEZE.** Rekam **video cadangan operasional 60 detik**, finalisasi Pitch Deck 7–8 slide, & latihan presentasi + Q&A berdurasi pas. |

---

## 12. Skenario Presentasi Operasional Nyata (3 Menit) & Bank Jawaban 6 Pertanyaan Juri

### A. Skenario Uji Langsung (Memakai Akun & Tarif Asli WF Express)
1. **Hook (30 detik):** Tampilkan **Katalog WA Business resmi WF Express** (`R1`, `R2`, `Express Subuh`, harga rentang `Sprei`/`Bed Cover`) & masalah nyata pencatatan manual saat tangan basah.
2. **Skenario 1 — Suara + Kode Lokal + Harga Rentang (45 detik):** Tekan tombol Rekam Suara di HP, ucapkan: *"Mas Andi 3,5 kilo **R1** sama **bed cover** satu, belum bayar."* Tunjukkan AI mengenali `R1 = Rp8.000/kg` (`Rp28.000`) + memunculkan tombol pilih cepat Bed Cover (`[25rb] [30rb] [35rb] [40rb]`) -> tap **`30rb`** -> total otomatis **`Rp58.000`** -> klik **Simpan**.
3. **Skenario 2 — Smart QRIS Matcher Anti Omzet Ganda (45 detik):** Tekan tombol Foto, pilih *screenshot* bukti QRIS Mas Andi **`Rp58.000`** -> CatatResik otomatis mendeteksi tagihan **Belum Bayar Mas Andi** -> tap **`Lunasi Tagihan`** -> saldo QRIS bertambah Rp58.000, tunggakan lunas, omzet **tidak ganda**.
4. **Skenario 3 — Foto Struk Pengeluaran + Tutup Kas + WA 1-Klik (40 detik):** Foto struk pewangi Rp70.000 -> buka Tab Laporan (*Tutup Kas*: Saldo Laci Tunai vs QRIS vs Laba Bersih langsung berubah *real-time*) -> klik **Kirim Kabar Selesai ke WA (`wa.me`)**.
5. **Penutup (20 detik):** Tampilkan **QR Code Aplikasi Live** di layar — *"Silakan Bapak/Ibu juri scan sekarang untuk langsung masuk dengan akun Google masing-masing dan mencoba pencatatan usaha laundry nyata di HP."*

### B. Bank Jawaban 6 Pertanyaan Terkeras Juri
1. ***"Bagaimana kalau kondisi laundry bising oleh mesin cuci sehingga AI salah dengar?"***  
   Kami mengaktifkan **`noiseSuppression` & `echoCancellation`** bawaan browser saat merekam, ditambah **Kartu Konfirmasi 1-Tap (*Human-in-the-Loop*)** yang menampilkan transkrip dan angka sebelum disimpan — penjaga cukup tap **Edit** atau **Rekam Ulang** 3 detik, dan perkalian total dihitung oleh kode Python (bukan LLM).
2. ***"Bagaimana mencegah pencatatan omzet ganda saat pelanggan membayar belakangan lewat QRIS?"***  
   Saat bukti transfer/QRIS difoto, sistem mencocokkan nominal & nama dengan daftar tagihan `BELUM_BAYAR` aktif milik toko, lalu menawarkan **`Lunasi Tagihan Lama`** (`UPDATE` status) alih-alih membuat transaksi pemasukan baru.
3. ***"Di katalog WF Express, harga Sprei & Bed Cover berupa rentang (8K–15K & 25K–40K). Bagaimana AI menebak harganya?"***  
   AI tidak menebak sembarangan: jika penjaga menyebut ukuran/harga di suara, langsung terisi; jika tidak, sistem memunculkan tombol pilih cepat 1-tap sesuai rentang katalog toko (`[25rb] [30rb] [35rb] [40rb]`).
4. ***"Apa bukti nyata data pelanggan & keuangan UMKM benar-benar aman?"***  
   Setiap tabel di Supabase mengaktifkan **Row Level Security (RLS)** ketat per pemilik akun, foto nota/struk dan bukti bayar QRIS masuk **Private Storage Bucket** terpisah (`_receipt.jpg` vs `_payment.jpg`) dengan *signed URL* sementara 5 menit, API key AI hanya ada di server FastAPI, dan panggilan Gemini menggunakan **`store=False`** agar data keuangan tidak disimpan di server AI.
5. ***"Apakah aplikasi ini cuma bisa dipakai Laundry WF Express saja?"***  
   Tidak — CatatResik dirancang **multi-tenant** untuk seluruh UMKM laundry di Yogyakarta. Setiap pemilik baru yang mendaftar langsung mendapat preset harga standar generik laundry dan bebas mengatur nama toko, daftar harga (tetap/rentang), serta singkatan lokal masing-masing; WF Express menjadi studi kasus dan pengguna uji coba pertama kami.
6. ***"Di kriteria panitia ada dukungan bahasa sehari-hari hingga bahasa Jawa, mengapa skenario utama memakai Bahasa Indonesia sehari-hari?"***  
   Kami mengikuti kebiasaan nyata studi kasus WF Express di kawasan kos mahasiswa yang memakai Bahasa Indonesia santai dan kode lokal seperti `R1`, `R2`, dan `bc`. Namun karena kami menggunakan Gemini multimodal + kolom `aliases` yang bisa diatur tiap toko, istilah Jawa sehari-hari yang umum dipakai penjaga laundry lain di Jogja tetap dapat dipahami secara alami tanpa melatih ulang model.

---

## 13. Sistem Desain, Motion & Spesifikasi UI/UX Anti-AI-Slop (*Clean Utility Ledger*)

Agar **CatatResik** langsung menonjol di depan juri sebagai **produk nyata kelas komersial** — bukan tampilan generik hasil *vibecode* atau *AI slop template* — seluruh pengembangan UI, responsivitas, animasi, dan arsitektur kode wajib mematuhi spesifikasi berikut:

### A. Aturan Keras "Anti-AI-Slop / Anti-Vibecode" (Dilarang Dipakai)
* **Dilarang memakai *dark mode* gradasi ungu/neon-biru + *glassmorphism* buram:** kios laundry beroperasi di bawah lampu neon/cahaya siang yang terang; tampilan gelap justru silau dan melelahkan mata penjaga.
* **Dilarang memakai ikon bintang/sparkle, label *"AI Magic"*, atau animasi *glow/pulse* berlebihan:** untuk urusan uang UMKM, tampilan harus terasa **tenang, jujur, tegas, dan tepercaya** seperti buku kas modern.
* **Dilarang menjejalkan dashboard desktop ke layar HP:** tidak ada grid 4 kotak kecil penuh angka, tidak ada grafik donat dekoratif tanpa aksi, dan tidak ada tabel lebar yang harus digeser kanan-kiri.
* **Dilarang memakai warna pelangi acak:** setiap warna wajib memiliki **arti finansial yang konsisten**.

### B. Design Tokens Resmi (*Daylight-First, High Contrast WCAG AA+*)

| Token | Nilai | Fungsi & Alasan Ergonomi |
| :--- | :--- | :--- |
| **Kanvas Utama (`--bg`)** | `#F7F8F6` *(Warm Paper Off-White)* | Terasa bersih seperti kertas nota baru, jauh lebih nyaman dilihat lama daripada putih pekat `#FFFFFF`. |
| **Permukaan Kartu (`--surface`)** | `#FFFFFF` + border `1px solid #E5E7E2` | Hirarki dibentuk lewat batas tipis rapi dan ruang napas (*whitespace*), bukan *drop-shadow* tebal. |
| **Brand Utama (`--primary`)** | `#0F766E` *(Deep Clean Teal / Resik)*, hover `#115E59`, tint `#F0FDFA` | Segar, bersih seperti cucian *resik*, berwibawa, dan jauh berbeda dari palet ungu/biru template AI. |
| **Teks Utama & Sekunder** | `#111827` *(Ink)* & `#525B65` *(Muted)* | Kontras tinggi (>12:1), sangat terbaca meski layar HP terkena pantulan lampu kios. |
| **Semantik Pemasukan / Lunas** | `#15803D` *(text)* / `#DCFCE7` *(pill bg)* | Seketika dikenali sebagai uang masuk / lunas. |
| **Semantik Belum Bayar / >3 Hari** | `#B45309` (`#FEF3C7` bg) & `#B91C1C` (`#FEE2E2` bg) | Amber untuk piutang normal, merah tenang khusus cucian/tunggakan lewat >3 hari. |
| **Semantik Pengeluaran** | `#334155` / aksen `#BE123C` halus | Tegas dibedakan dari pemasukan tanpa membuat layar terlihat "penuh error". |
| **Aksi WhatsApp** | `#16A34A` *(WA Green)* | Dikenali refleks oleh penjaga laundry dalam sepersekian detik. |
| **Font & Angka** | **`Plus Jakarta Sans`** + wajib **`tabular-nums`** pada semua Rupiah & kg | `Plus Jakarta Sans` terasa modern dan hangat untuk bahasa Indonesia; `tabular-nums` membuat seluruh nominal `Rp58.000` sejajar vertikal sempurna. |
| **Radius & Touch Target** | Kartu `14px`, Tombol `12px`, Pill `999px`; min sentuh `44px`, tombol utama **`56px`** | Nyaman disentuh cepat dengan satu tangan / jari lembap (*fat-finger friendly*). |

### C. Ergonomi Satu Tangan (*Thumb-Zone First*) & Tata Letak Komponen

Semua layar mobile dibagi menjadi **3 zona fisiologis**:
* **Zona Atas *(Baca Saja)*:** nama toko, tanggal, dan 1 kartu ringkas metrik utama.
* **Zona Tengah *(Scrollable Feed)*:** daftar transaksi gaya buku kas bersih (maks 3 potong informasi per baris agar bisa dipindai dalam 1 detik).
* **Zona Bawah *(Jangkauan Jempol)*:** seluruh tombol aksi utama diletakkan di bagian bawah layar, tepat di atas *Bottom Navigation Bar* (`64px` + `env(safe-area-inset-bottom)`).

#### Wireframe Penempatan Komponen — Tab 1 (`Catat`) & Bottom Sheet Konfirmasi
```text
+------------------------------------+   +------------------------------------+
|  Laundry WF Express     [Tutup Kas]|   | === (Bottom Sheet Konfirmasi) ===  |
|  Sabtu, 5 Des 2026                 |   | [Suara] "Mas Andi 3,5 kg R1 + bc"  |
+------------------------------------+   |                         [Rekam Ul.]|
|  LABA BERSIH HARI INI              |   +------------------------------------+
|  Rp 312.000                        |   | [Banner jika QRIS cocok tagihan:]  |
|  --------------------------------  |   | Cocok: Mas Andi - Rp58.000         |
|  Masuk Rp382.000  | Keluar Rp70rb  |   | [ Lunasi Tagihan Ini ]  Baru saja  |
|  [ 3 Belum Bayar - Rp142.000  -> ] |   +------------------------------------+
+------------------------------------+   | Pelanggan: [ Mas Andi           ]  |
|  CATATAN HARI INI                  |   | Status:  [ Lunas ] [*Belum Bayar]  |
|  +------------------------------+  |   +------------------------------------+
|  | #CR-001 Mas Andi   Rp 58.000 |  |   | RINCIAN OTOMATIS (Katalog WF)      |
|  | 3,5 kg R1 - 1 BC  [Blm Bayar]|  |   | One day (R1)  3,5x8rb    Rp 28.000 |
|  +------------------------------+  |   | Bed Cover     1 pcs                |
|  | #CR-002 Pewangi   -Rp 70.000 |  |   |  Pilih tarif:                      |
|  | Struk - 14.10   [Pengeluaran]|  |   |  [25rb] [*30rb] [35rb] [40rb]      |
|  +------------------------------+  |   +------------------------------------+
|                                    |   | Total Tagihan            Rp 58.000 |
| +------------------+ +-----------+ |   | +--------------------------------+ |
| |   Rekam Suara    | |   Foto    | |   | |         Simpan Catatan         | |
| +------------------+ +-----------+ |   | +--------------------------------+ |
+----------+--------------+----------+   +------------------------------------+
|  Catat   | Tunggakan(3) | Laporan  |
+----------+--------------+----------+
```

#### Penempatan Komponen — Tab 2 (`Tunggakan`) & Tab 3 (`Laporan & Harga`)
* **Tab 2 (`Tunggakan & Status`):**
  * **Atas:** 3 *filter pill* horizontal (`Belum Bayar` · `Belum Diambil >3 Hari` · `Diproses`).
  * **Kartu Tagihan & Status:** Nama pelanggan + kode nota (`#CR-001`) + badge umur cucian (dihitung dari `completed_at` saat `SELESAI`, merah jika >3 hari) di kiri; nominal besar (`tabular-nums`) di kanan; rincian singkat di tengah; **baris aksi cepat di bawah kartu**: **`Tandai Selesai / Diambil`** (menjawab masalah pelanggan tanya cucian & langsung menawarkan *Kabar Selesai ke WA*), **`Tandai Lunas`** (tampil jika `BELUM_BAYAR`), dan **`Kirim WA`** (hijau WA, mendukung *fallback* `wa.me/?text=...` jika nomor WA belum tercatat, dengan pilihan cepat *Kirim Nota* / *Kabar Ambil* / *Pengingat Bayar* / *Salin Teks*).
* **Tab 3 (`Laporan & Daftar Harga`):**
  * **Atas:** *Segmented switch* besar **`Tutup Kas`** | **`Daftar Harga`**.
  * **Mode `Tutup Kas`:** pemilih periode (`Hari Ini` · `7 Hari / Mingguan`) -> **Kartu Rekonsiliasi Kas** berdesain seperti struk rapi (`border-dashed`) memisahkan dengan sangat jelas **Saldo Laci Tunai (`Masuk Tunai − Keluar Tunai`)** vs **Masuk & Keluar QRIS / Transfer**, lalu **Total Pengeluaran Bahan**, **Laba Bersih Kas**, dan **Total Piutang Aktif**.
  * **Mode `Daftar Harga`:** memuat data via `GET /api/v1/prices?include_inactive=true` sehingga daftar 6 paket aktif WF Express (`R1`, `R2`, `Express Subuh`, `Hanger`, `Sprei 8K–15K`, `Bed Cover 25K–40K`) + layanan draft `Antar-Jemput` tampil lengkap dengan chip alias/singkatan AI + tombol `+ Tambah Layanan` agar pemilik laundry mana pun bisa langsung menyesuaikan katalognya.

### D. Adaptasi Responsif Lintas Perangkat (Zero Disappearing UI)
Antarmuka wajib tampil utuh, terstruktur, dan rapi di seluruh lebar layar tanpa ada tombol atau informasi yang hilang, terpotong, atau saling menimpa:
* **HP Kecil (`360px`) & HP Standar (`390px`):** full-width mobile PWA dengan *Bottom Navigation* (`64px` + `env(safe-area-inset-bottom)`) & *Sticky Action Dock* (`56px`).
* **Tablet (`768px`):** container proporsional terpusat dengan spasi bernapas, seluruh kontrol tetap berada dalam jangkauan visual dan tidak melebar tak terkendali.
* **Layar Desktop / Proyektor (`>= 1024px`):** **Split-View Terstruktur (`max-w-5xl` terpusat)** — kolom kiri (`380px`) sebagai **Panel Input Cepat (Rekam Suara, Foto, & Ringkasan Kas)**, kolom kanan sebagai **Daftar Transaksi / Tunggakan / Tutup Kas**, dengan navigasi samping tipis yang bersih.

### E. Micro-Interactions yang Membuat Aplikasi Terasa "Matang"
1. **Bar Rekaman Hidup yang Tenang:** saat tombol Rekam Suara ditekan, Action Dock bertransformasi mulus menjadi bar rekaman berlatar `#0F766E` dengan *timer* (`00:04`), indikator gelombang suara halus (bukan berkedip agresif), tombol **Batal**, dan tombol besar **Selesai**.
2. **Progres AI Transparan (Bukan Spinner Polos):** tampilkan label status nyata: *"Mengunggah audio..."* -> *"Mencocokkan tarif Laundry WF Express..."* sehingga jeda 2–3 detik terasa responsif.
3. **Post-Save Smart Toast (1-Tap Langsung Kirim WA):** setelah klik `Simpan Catatan`, muncul *toast* tipis selama 5 detik: **`Tersimpan · Mas Andi Rp58.000`** dengan tombol pintas **`Kirim Nota WA ->`** agar penjaga langsung bisa mengirim nota tanpa berpindah tab.
4. **Empty State Membantu:** ketika daftar masih kosong, tampilkan pesan singkat 1 baris yang mengarahkan langsung ke tombol Rekam Suara / Foto di bawah (tanpa ilustrasi kartun besar yang menghabiskan layar HP).

### F. Standar Motion, Smooth Scroll (`GSAP + ScrollTrigger + Lenis`) & Kualitas Kode Realistis

Seluruh gerakan visual dan struktur kode Frontend wajib mematuhi standar produksi berikut agar antarmuka terasa premium, halus, ringan, dan bebas bug:

1. **Smooth Scroll Global (`Lenis` + `ScrollTrigger` di `SmoothScrollProvider.tsx`):**
   * Pasang `Lenis` di level aplikasi dan sinkronkan langsung dengan `ScrollTrigger`: hubungkan `lenis.on("scroll", ScrollTrigger.update)` serta jalankan loop via `gsap.ticker.add((time) => lenis.raf(time * 1000))` dengan `gsap.ticker.lagSmoothing(0)`.
   * **Wajib** tambahkan atribut `data-lenis-prevent` pada seluruh container scroll internal (seperti *Bottom Sheet* `ConfirmationSheet` atau dialog modal) agar scroll di dalam sheet tetap lancar di layar sentuh HP.
   * Wajib panggil `lenis.destroy()` dan hapus callback `gsap.ticker` saat unmount.
2. **Word-by-Word Scroll Reveal (`SplitWords.tsx` dengan `GSAP + ScrollTrigger`):**
   * Judul halaman, heading section, dan keterangan pendukung muncul **per kata** saat masuk viewport (`y: "100%" -> 0%`, `opacity: 0 -> 1`, `duration: 0.48`, `stagger: 0.04`, `ease: "power3.out"`).
   * Gunakan `ScrollTrigger` dengan **`once: true`** agar teks tidak berkedip atau menghilang ketika pengguna menggulir naik-turun.
   * Bungkus tiap kata sebagai `inline-block` di dalam *mask* `overflow-hidden`, dan wajib pasang `aria-label` berisi kalimat utuh di elemen induk untuk aksesibilitas *screen reader*.
3. **Animasi Masuk Kartu & Micro-Hover Presisi:**
   * Kartu ringkasan kas, kartu transaksi, kartu tunggakan, dan kartu harga masuk dengan *stagger* ringan (`y: 14 -> 0`, `opacity: 0 -> 1`, `duration: 0.35`, `stagger: 0.04`, `ease: "power2.out"`, wajib **`clearProps: "transform"`** setelah selesai agar tidak menciptakan *stacking context* baru yang merusak `position: fixed`).
   * Efek hover halus aktif hanya pada perangkat pointer (`@media (hover: hover) and (pointer: fine)`): elevasi halus `-2px`, aksen border `#0F766E/40`, bayangan tipis realistis, dengan **`CLS = 0`**. Pada perangkat sentuh HP, gunakan umpan balik tekan ringan (`active:scale-[0.985]`).
4. **Keamanan Lifecycle & Aksesibilitas Motion:**
   * Setiap animasi GSAP di komponen React/Next.js **wajib** dibungkus `gsap.context(() => { ... }, containerRef)` dengan cleanup `return () => ctx.revert()` agar kebal React Strict Mode dan elemen tidak pernah macet di `opacity: 0`.
   * Elemen aksi kritis di atas *fold* (*Sticky Action Dock*, *Bottom Navigation*, tombol `Rekam Suara`, tombol `Simpan Catatan`) **tidak boleh** ditunda oleh `ScrollTrigger` — harus langsung interaktif saat halaman terbuka.
   * Hormati `window.matchMedia("(prefers-reduced-motion: reduce)")` — jika pengguna mengaktifkan *reduced motion*, tampilkan seluruh teks dan kartu seketika tanpa animasi.
5. **Kode Realistis Dunia Nyata (Nol Data Tiruan & Nol Duplikasi):**
   * **Dilarang keras** menyimpan array transaksi tiruan, pelanggan fiktif, nomor WA palsu, jalur login demo pintas, atau respon AI tiruan di jalur runtime Frontend maupun Backend. Semua layar wajib menggunakan akun nyata (Google OAuth / Email & Sandi) dan membaca data asli dari Supabase PostgreSQL melalui RLS JWT.
   * Terapkan DRY secara ketat: pusatkan formatter Rupiah/berat/tanggal WIB di `web/src/lib/format.ts`, generator link & template WA di `web/src/lib/whatsapp.ts`, HTTP client di `web/src/lib/api-client.ts`, serta seluruh utilitas, skema & kalkulasi Backend di `backend/app/core/utils.py`, `backend/app/schemas/`, dan `backend/app/services/pricing_engine.py`.
