# Hesabım

Mobil uyumlu, tarayıcı tabanlı kişisel gelir-gider takip uygulaması.

## Çalıştırma

Uygulamayı GitHub Pages gibi HTTPS üzerinden veya `localhost` üzerinde aç. Web Crypto ile şifreleme, güvenli bağlam gerektirir; doğrudan `file://` ile açmak desteklenmeyebilir.

## Özellikler

- Gelir/gider takibi
- Kategori bazlı aylık limitler
- Planlanan ödemeler
- Tekrarlayan gelir ve giderler
- Birikim hedefleri
- 7 günlük harcama grafiği
- JSON yedekleme ve geri yükleme
- Parola tabanlı yerel veri şifreleme

Uygulama verileri AES-GCM ile şifreler; anahtar, paroladan PBKDF2-SHA-256 kullanılarak türetilir. Şifreli kayıt tarayıcının `localStorage` alanında tutulur ve parola depolanmaz. En az 4 karakter kabul edilir; 4 karakterli parolalar zayıftır, bu yüzden daha uzun ve tahmin edilmesi zor bir parola kullan.

Parolanı unutursan şifreli kayıt geri açılamaz. Düzenli yedek al; indirilen JSON yedekleri şifrelenmemiş düz metindir ve güvenli yerde saklanmalıdır. Şifreleme, cihazın veya tarayıcının ele geçirilmesine, kötü amaçlı eklentilere ya da uygulama açıkken çalışan zararlı yazılımlara karşı koruma sağlamaz.

İlk açılışta eski `hesap-takip-v2` / `hesap-takip-v1` verileri parola belirlenirken şifreli biçime taşınır. Mevcut eski PIN şifreleme parolası olarak kullanılmaz.
