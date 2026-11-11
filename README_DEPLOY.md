# Pictures of a Broken Mind — Telegram Mini App (Cloudflare Pages)

این پروژه به صورت ۱۰۰٪ Serverless و رایگان روی **Cloudflare Pages + Functions + KV** آماده شده است و نیاز به روشن بودن کامپیوتر یا خرید VPS ندارد.

## ساختار نهایی پروژه
- [public/index.html](public/index.html) — رابط کاربری مینی‌اپ (۵۹ کیلوبایت)
- [public/data/catalog.json](public/data/catalog.json) — دیتابیس کامل ۲,۳۴۷ قطعه + کاورهای آلبوم + تصاویر آرتیست‌ها
- [functions/api/stream.js](functions/api/stream.js) — موتور استریم مستقیم صدا از تلگرام با پشتیبانی کامل از جلو/عقب بردن (Range Headers) و کش دائم `file_id` در KV
- [functions/api/send-track.js](functions/api/send-track.js) — ارسال فایل کامل به پی‌وی کاربر برای قطعات بالای ۲۰ مگابایت
- [functions/api/webhook.js](functions/api/webhook.js) — هندل کردن دستور `/start` ربات، استخراج آیدی با `/id` و ثبت خودکار آهنگ‌های جدید کانال
- [functions/api/health.js](functions/api/health.js) — تست سلامت تنظیمات و اتصال ربات

---

## مراحل دیپلوی (۵ دقیقه)

### ۱. آماده‌سازی ربات و کانال کش در تلگرام
1. یک کانال خصوصی جدید بسازید (مثلاً `POABM Vault`).
2. رباتتان (مثلاً `@TheSongDropBot` یا یک ربات جدید از `@BotFather`) را در هر دو کانال ادمین کنید:
   - در `@PicturesOfABrokenMind` (دسترسی حداقلی کافیست)
   - در `POABM Vault` (دسترسی ارسال و حذف پیام)

### ۲. آپلود روی GitHub
محتویات همین پوشه را به یک ریپازیتوری جدید در GitHub پوش کنید (فایل `.gitignore` طوری تنظیم شده که فایل‌های موقتی و محرمانه پوش نشوند).

### ۳. دیپلوی روی Cloudflare Pages
1. در پنل Cloudflare وارد بخش **Workers & Pages** شوید.
2. گزینه **Storage & Databases -> Workers KV** را باز کرده و یک Namespace جدید به نام **`POABM_KV`** بسازید.
3. برگردید به **Workers & Pages -> Create -> Pages -> Connect to Git** و ریپوی خود را وصل کنید:
   - **Framework preset:** `None`
   - **Build command:** خالی بگذارید
   - **Build output directory:** `public`
4. پس از اولین دیپلوی، وارد **Settings** پروژه شوید:
   - بخش **Environment variables** (برای Production):
     - `BOT_TOKEN` = توکن رباتتان (Type: Secret)
     - `CHANNEL_ID` = `@PicturesOfABrokenMind`
     - `VAULT_CHAT_ID` = آیدی عددی کانال `POABM Vault` (مثل `-100...`)
   - بخش **Functions -> KV namespace bindings**:
     - Variable name: `POABM_KV` -> متصل به KV که در مرحله ۲ ساختید.
5. از تب **Deployments** یک بار **Retry deployment** بزنید.

### ۴. فعال‌سازی Webhook و دکمه Mini App
1. آدرس زیر را در مرورگر باز کنید (مقادیر داخل `<>` را جایگزین کنید):
   `https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook?url=https://<YOUR_SITE>.pages.dev/api/webhook`
2. اگر هنوز `VAULT_CHAT_ID` را ندارید، در کانال `POABM Vault` پیام `/id` را بفرستید تا ربات آیدی را نمایش دهد؛ آن را در تنظیمات Cloudflare وارد کرده و یک بار Retry deploy بزنید.
3. وضعیت نهایی را با باز کردن `https://<YOUR_SITE>.pages.dev/api/health` چک کنید.
4. در `@BotFather` دستور `/setmenubutton` را بزنید و لینک `https://<YOUR_SITE>.pages.dev` را برای باز شدن همیشگی مینی‌اپ روی ربات تنظیم کنید!
