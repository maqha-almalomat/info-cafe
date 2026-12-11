// إعدادات الاتصال بمشروع Supabase الخاص بمقهى المعلومات.
// المفتاح التالي هو المفتاح العام (anon) — مصمم للظهور في كود المتصفح.
// المفتاح السري (service_role) لا يوضع هنا أبدًا.
export const SUPABASE_URL = 'https://fvxilelcgpbowqgwwsjq.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ2eGlsZWxjZ3Bib3dxZ3d3c2pxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5OTcxNTQsImV4cCI6MjExMjU3MzE1NH0.IHYcK7Ne11Y5GuNlBrLoWmjB7NWSMPbdciHVbjctIbg';

// الحساب في Supabase يعتمد على بريد إلكتروني، والواجهة تسأل عن الاسم فقط.
// فنشتق بريدًا ثابتًا من الاسم: نفس الاسم يعطي نفس البريد في التسجيل والدخول.
export const AUTH_EMAIL_DOMAIN = 'info-cafe.app';
