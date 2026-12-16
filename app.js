var KEY = "hesap-takip-v3";
var LEGACY_KEY = "hesap-takip-v2";
var LEGACY_KEY_V1 = "hesap-takip-v1";
var KDF_ITERATIONS = 600000;
var KATEGORILER = ["Market", "Yemek", "Fatura", "Ulaşım", "Eğlence", "Diğer", "Birikim"];
var GUNLER = ["Pz", "Pt", "Sa", "Ça", "Pe", "Cu", "Ct"];
var durum = { baslangic: 0, planlar: [], hareketler: [] };
var tur = "gider";
var donem = "ay";
var sifrelemeAnahtari = null;
var etkinTuz = null;
var kayitSirasi = Promise.resolve();
var eskiDurum = null;
var kimlikDogrulamaModu = "setup";
var metinKodlayici = new TextEncoder();
var metinCozucu = new TextDecoder();

function $(id) { return document.getElementById(id); }
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function para(n) { return n.toLocaleString("tr-TR", { maximumFractionDigits: 2 }) + " ₺"; }
function p2(n) { return n < 10 ? "0" + n : "" + n; }
function tarihStr(d) { return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()); }
function bugun() { return tarihStr(new Date()); }
function yeniId() { return Date.now() + "" + Math.floor(Math.random() * 1000); }

/* ---- Şifreli yerel kayıt ---- */
function baytKodla(baytlar) {
  var ikili = "";
  baytlar.forEach(function (b) { ikili += String.fromCharCode(b); });
  return btoa(ikili);
}
function baytCoz(metin) {
  var ikili = atob(metin), baytlar = new Uint8Array(ikili.length);
  for (var i = 0; i < ikili.length; i++) baytlar[i] = ikili.charCodeAt(i);
  return baytlar;
}
function yeniTuz() { return crypto.getRandomValues(new Uint8Array(16)); }
async function anahtarTuretle(parola, tuz) {
  var malzeme = await crypto.subtle.importKey(
    "raw", metinKodlayici.encode(parola), "PBKDF2", false, ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: tuz, iterations: KDF_ITERATIONS, hash: "SHA-256" },
    malzeme,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}
async function sifreliKayitOlustur(metin, anahtar, tuz) {
  var iv = crypto.getRandomValues(new Uint8Array(12));
  var sifreli = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, anahtar, metinKodlayici.encode(metin));
  return {
    version: 3,
    kdf: "PBKDF2-SHA-256",
    iterations: KDF_ITERATIONS,
    salt: baytKodla(tuz),
    iv: baytKodla(iv),
    data: baytKodla(new Uint8Array(sifreli))
  };
}
function durumuDogrula(deger) {
  if (!deger || typeof deger !== "object" || !Array.isArray(deger.hareketler)) {
    throw new Error("Kayıt biçimi geçersiz.");
  }
  deger.planlar = Array.isArray(deger.planlar) ? deger.planlar : [];
  delete deger.pin;
  return deger;
}
function v1DurumunuDonustur(eski) {
  var yeni = { baslangic: eski.bakiye || 0, planlar: [], hareketler: [] };
  (eski.giderler || []).forEach(function (g) {
    var plan = { id: yeniId(), ad: g.ad, tutar: g.tutar, odendi: !!g.odendi };
    yeni.planlar.push(plan);
    if (g.odendi) {
      yeni.hareketler.push({ id: yeniId(), tur: "gider", ad: g.ad, tutar: g.tutar,
        kat: "Diğer", tarih: bugun(), planId: plan.id });
    }
  });
  return yeni;
}
function kimlikDogrulamaEkraniniAyarla(mod) {
  kimlikDogrulamaModu = mod;
  var yeniKurulum = mod === "setup";
  $("kilitBaslik").textContent = yeniKurulum ? "Verini şifrele" : "Hesabım";
  $("kilitAciklama").textContent = yeniKurulum
    ? "Verilerin bu cihazda parolanla şifrelenecek. En az 4 karakter kullan; daha uzun parola daha güvenlidir."
    : "Şifreli verini açmak için parolanı gir.";
  $("kilitTekrar").hidden = !yeniKurulum;
  $("kilitDevam").textContent = yeniKurulum ? "Şifrelemeyi başlat" : "Kilidi aç";
  $("kilitParola").autocomplete = yeniKurulum ? "new-password" : "current-password";
}
async function sifreliDurumuAc(kayit, parola) {
  if (kayit.version !== 3 || kayit.kdf !== "PBKDF2-SHA-256" || kayit.iterations !== KDF_ITERATIONS) {
    throw new Error("Şifreli kayıt biçimi desteklenmiyor.");
  }
  var tuz = baytCoz(kayit.salt);
  var anahtar = await anahtarTuretle(parola, tuz);
  var acik = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: baytCoz(kayit.iv) }, anahtar, baytCoz(kayit.data)
  );
  return { durum: durumuDogrula(JSON.parse(metinCozucu.decode(acik))), anahtar: anahtar, tuz: tuz };
}
function uygulamayiBaslat() {
  varsayilan();
  $("kilit").hidden = true;
  $("baslangic").value = durum.baslangic || "";
  turSec("gider");
  tekrarUygula();
  ciz();
  if (!durum.gelir && !durum.gelirSorduldu) gelirSor();
}
async function kimlikDogrula() {
  var parola = $("kilitParola").value;
  var hata = $("kilitHata");
  hata.textContent = "";
  if (!crypto.subtle) {
    hata.textContent = "Bu tarayıcı güvenli şifrelemeyi desteklemiyor. Uygulamayı HTTPS veya localhost üzerinden aç.";
    return;
  }
  if (kimlikDogrulamaModu === "setup" && parola.length < 4) {
    hata.textContent = "Parola en az 4 karakter olmalı.";
    return;
  }
  if (kimlikDogrulamaModu === "setup" && parola !== $("kilitTekrar").value) {
    hata.textContent = "Parolalar eşleşmiyor.";
    return;
  }
  $("kilitDevam").disabled = true;
  try {
    if (kimlikDogrulamaModu === "setup") {
      durum = durumuDogrula(eskiDurum);
      varsayilan();
      etkinTuz = yeniTuz();
      sifrelemeAnahtari = await anahtarTuretle(parola, etkinTuz);
      var yeniKayit = await sifreliKayitOlustur(JSON.stringify(durum), sifrelemeAnahtari, etkinTuz);
      localStorage.setItem(KEY, JSON.stringify(yeniKayit));
      localStorage.removeItem(LEGACY_KEY);
      localStorage.removeItem(LEGACY_KEY_V1);
    } else {
      var mevcut = JSON.parse(localStorage.getItem(KEY));
      var acilmis = await sifreliDurumuAc(mevcut, parola);
      durum = acilmis.durum;
      sifrelemeAnahtari = acilmis.anahtar;
      etkinTuz = acilmis.tuz;
    }
    $("kilitParola").value = "";
    $("kilitTekrar").value = "";
    uygulamayiBaslat();
  } catch (e) {
    console.error(e);
    hata.textContent = kimlikDogrulamaModu === "setup"
      ? "Şifreleme başlatılamadı; veriler eski kayıtta korundu. Tarayıcı depolama alanını kontrol edip tekrar dene."
      : "Parola yanlış olabilir veya kayıt hasarlı. Yedekten geri yükleyebilirsin.";
  } finally {
    $("kilitDevam").disabled = false;
  }
}
function kimlikEkraniniBaslat() {
  try {
    var sakli = localStorage.getItem(KEY);
    if (sakli) {
      var kayit = JSON.parse(sakli);
      if (kayit.version !== 3) throw new Error("Kayıt biçimi geçersiz.");
      kimlikDogrulamaEkraniniAyarla("unlock");
    } else {
      var v2 = localStorage.getItem(LEGACY_KEY);
      var v1 = localStorage.getItem(LEGACY_KEY_V1);
      eskiDurum = v2 ? durumuDogrula(JSON.parse(v2)) : v1 ? v1DurumunuDonustur(JSON.parse(v1))
        : { baslangic: 0, planlar: [], hareketler: [] };
      kimlikDogrulamaEkraniniAyarla("setup");
    }
    $("kilit").hidden = false;
  } catch (e) {
    console.error(e);
    $("kilitBaslik").textContent = "Kayıt açılamadı";
    $("kilitAciklama").textContent = "Yerel kayıt bozuk veya tarayıcı depolamasına erişilemiyor. Yedeğin varsa uygulama açıldıktan sonra geri yükleyebilirsin.";
    $("kilitDevam").disabled = true;
    $("kilitHata").textContent = "Mevcut kayıt korunuyor; uygulama yeni veriyle üzerine yazmayacak.";
    $("kilit").hidden = false;
  }
}
function kaydet() {
  if (!sifrelemeAnahtari || !etkinTuz) {
    $("ayarDurum").textContent = "Kayıt kilitli; değişiklik kaydedilmedi.";
    return;
  }
  var anlikVeri = JSON.stringify(durum);
  kayitSirasi = kayitSirasi.then(async function () {
    var kayit = await sifreliKayitOlustur(anlikVeri, sifrelemeAnahtari, etkinTuz);
    localStorage.setItem(KEY, JSON.stringify(kayit));
    $("ayarDurum").textContent = "Şifreli kayıt kaydedildi.";
  }).catch(function (e) {
    console.error(e);
    $("ayarDurum").textContent = "Kayıt şifrelenemedi veya depolanamadı. Yedek alıp tekrar dene.";
  });
}

/* ---- Hesaplar ---- */
function giderToplam(liste) {
  return liste.reduce(function (a, h) { return h.tur === "gider" ? a + h.tutar : a; }, 0);
}
function bakiyeHesapla() {
  var s = durum.baslangic;
  durum.hareketler.forEach(function (h) { s += h.tur === "gelir" ? h.tutar : -h.tutar; });
  return s;
}

/* ---- Çizim ---- */
function cizOzet() {
  var simdi = bakiyeHesapla();
  var bekleyen = durum.planlar.reduce(function (a, p) { return p.odendi ? a : a + p.tutar; }, 0);
  var kalan = simdi - bekleyen;
  $("simdi").textContent = para(simdi);
  $("planlanan").textContent = para(bekleyen);
  $("kalan").textContent = para(kalan);
  $("kalan").className = kalan < 0 ? "eksi" : "arti";
  $("uyari").hidden = kalan >= 0;
  $("uyari").textContent = "Para yetmiyor, " + para(-kalan) + " eksik kalıyor.";

  var b = bugun(), ay = b.slice(0, 7);
  var bugunG = giderToplam(durum.hareketler.filter(function (h) { return h.tarih === b; }));
  var ayG = giderToplam(durum.hareketler.filter(function (h) { return h.tarih.slice(0, 7) === ay; }));
  $("bugunGider").textContent = para(bugunG);
  $("ayGider").textContent = para(ayG);
  $("gunOrt").textContent = para(ayG / new Date().getDate());
  var gecen = new Date(); gecen.setMonth(gecen.getMonth() - 1, 1);
  var gecenAy = tarihStr(gecen).slice(0, 7);
  var gecenG = giderToplam(durum.hareketler.filter(function (h) { return h.tarih.slice(0, 7) === gecenAy; }));
  $("karsilastirma").textContent = gecenG ? "Geçen ay toplam " + para(gecenG) + " harcadın." : "";
}

function haftaBasi() {
  var d = new Date();
  var fark = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - fark);
  return tarihStr(d);
}

function cizGelir() {
  var kutu = $("gelirIcerik");
  kutu.innerHTML = "";
  var g = durum.gelir;
  if (!g) {
    kutu.appendChild(el("div", "bos", "Gelirini girmedin."));
    $("gelirDegistir").textContent = "Gir";
    return;
  }
  $("gelirDegistir").textContent = "Değiştir";
  var haftalik = g.donem === "hafta";
  $("gelirBaslik").textContent = haftalik ? "Haftalık gelirim" : "Aylık gelirim";
  var basla = haftalik ? haftaBasi() : bugun().slice(0, 7) + "-01";
  var harcanan = giderToplam(durum.hareketler.filter(function (h) { return h.tarih >= basla; }));
  var kalan = g.tutar - harcanan;
  var n = new Date();
  var gunKalan = haftalik ? 7 - ((n.getDay() + 6) % 7)
    : new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate() - n.getDate() + 1;
  var satirlar = [
    ["Gelir", para(g.tutar), ""],
    [haftalik ? "Bu hafta harcanan" : "Bu ay harcanan", para(harcanan), ""],
    ["Dönem sonuna kalan", para(kalan), kalan < 0 ? " eksi" : " arti"],
    ["Bugün en fazla", para(Math.max(0, kalan) / gunKalan), ""]
  ];
  satirlar.forEach(function (s) {
    var r = el("div", "gelir-satir" + s[2]);
    r.append(el("span", "", s[0]), el("b", "", s[1]));
    kutu.appendChild(r);
  });
}

function cizGrafik() {
  var kutu = $("grafik");
  kutu.innerHTML = "";
  var gunler = [], max = 1, i;
  for (i = 6; i >= 0; i--) {
    var d = new Date();
    d.setDate(d.getDate() - i);
    var t = tarihStr(d);
    var top = giderToplam(durum.hareketler.filter(function (h) { return h.tarih === t; }));
    gunler.push({ ad: GUNLER[d.getDay()], top: top, bugun: i === 0 });
    if (top > max) max = top;
  }
  gunler.forEach(function (g) {
    var s = el("div", "sutun");
    var c = el("div", "cubuk" + (g.bugun ? " bugun" : ""));
    c.style.height = Math.round((g.top / max) * 90) + "%";
    s.append(c, el("span", "", g.ad));
    s.title = para(g.top);
    kutu.appendChild(s);
  });
}

function cizKategori() {
  var kutu = $("kategoriler");
  kutu.innerHTML = "";
  var ay = bugun().slice(0, 7), top = {};
  durum.hareketler.forEach(function (h) {
    if (h.tur === "gider" && h.tarih.slice(0, 7) === ay) top[h.kat] = (top[h.kat] || 0) + h.tutar;
  });
  var enCok = Math.max.apply(null, KATEGORILER.map(function (k) { return top[k] || 0; }).concat(1));
  KATEGORILER.forEach(function (k) {
    var harcanan = top[k] || 0, lim = durum.limitler[k];
    var satir = el("div", "kat");
    satir.onclick = function () {
      var v = prompt(k + " için aylık limit (₺). Kaldırmak için boş bırak:", lim || "");
      if (v === null) return;
      var n = parseFloat(v);
      if (n > 0) durum.limitler[k] = n; else delete durum.limitler[k];
      kaydet(); cizKategori();
    };
    var ust = el("div", "ust");
    ust.append(el("span", "", k), el("span", "", para(harcanan) + (lim ? " / " + para(lim) : "")));
    var yol = el("div", "yol"), d = el("div", "dolgu" + (lim && harcanan > lim ? " asildi" : ""));
    d.style.width = Math.min(100, Math.round((lim ? harcanan / lim : harcanan / enCok) * 100)) + "%";
    yol.appendChild(d);
    satir.append(ust, yol);
    kutu.appendChild(satir);
  });
}

function cizHedef() {
  var h = durum.hedef, k = $("hedefIcerik");
  k.innerHTML = "";
  $("hedefEkle").hidden = !h;
  $("hedefBtn").textContent = h ? "Değiştir" : "Hedef koy";
  if (!h) { k.appendChild(el("div", "bos", "Bir birikim hedefi koy.")); return; }
  var u = el("div", "gelir-satir");
  u.append(el("span", "", h.ad), el("b", "", para(h.biriken) + " / " + para(h.tutar)));
  var yol = el("div", "yol"), d = el("div", "dolgu");
  d.style.width = Math.min(100, Math.round(h.biriken / h.tutar * 100)) + "%";
  yol.appendChild(d);
  k.append(u, yol);
}

function cizTekrar() {
  var l = $("tekrarListe");
  l.innerHTML = "";
  durum.tekrar.forEach(function (t, i) {
    var li = el("li"), s = el("button", "sil", "Sil");
    s.onclick = function () { durum.tekrar.splice(i, 1); kaydet(); cizTekrar(); };
    li.append(el("span", "ad", t.ad + " · her ayın " + t.gun + ". günü"),
      el("span", t.tur === "gelir" ? "gelir" : "", (t.tur === "gelir" ? "+" : "−") + para(t.tutar)), s);
    l.appendChild(li);
  });
}

function tekrarUygula() {
  var d = new Date(), ay = tarihStr(d).slice(0, 7), degisti = false;
  durum.tekrar.forEach(function (t) {
    var k = t.id + "-" + ay;
    if (!durum.uygulanan[k] && d.getDate() >= t.gun) {
      durum.uygulanan[k] = 1; degisti = true;
      durum.hareketler.push({ id: yeniId(), tur: t.tur, ad: t.ad, tutar: t.tutar,
        kat: t.tur === "gelir" ? "Gelir" : "Diğer", tarih: ay + "-" + p2(t.gun) });
    }
  });
  if (degisti) kaydet();
}

function varsayilan() {
  durum.limitler = durum.limitler || {};
  durum.tekrar = durum.tekrar || [];
  durum.uygulanan = durum.uygulanan || {};
}

function cizPlanlar() {
  var liste = $("planListe");
  liste.innerHTML = "";
  if (!durum.planlar.length) liste.appendChild(el("div", "bos", "Henüz plan yok. Yukarıdan ekle."));
  durum.planlar.forEach(function (p, i) {
    var li = el("li", p.odendi ? "odendi" : "");
    var cb = el("input");
    cb.type = "checkbox";
    cb.checked = p.odendi;
    cb.setAttribute("aria-label", p.ad + " ödendi");
    cb.onchange = function () {
      p.odendi = cb.checked;
      if (p.odendi) {
        durum.hareketler.push({ id: yeniId(), tur: "gider", ad: p.ad, tutar: p.tutar,
          kat: "Diğer", tarih: bugun(), planId: p.id });
      } else {
        durum.hareketler = durum.hareketler.filter(function (h) { return h.planId !== p.id; });
      }
      kaydet(); ciz();
    };
    var sil = el("button", "sil", "Sil");
    sil.onclick = function () { durum.planlar.splice(i, 1); kaydet(); ciz(); };
    li.append(cb, el("span", "ad", p.ad), el("span", "", para(p.tutar)), sil);
    liste.appendChild(li);
  });
}

function cizGecmis() {
  var kutu = $("gecmisListe");
  kutu.innerHTML = "";
  if (!durum.hareketler.length) {
    kutu.appendChild(el("div", "bos", "Geçmiş boş. Hesap sekmesinden gider ya da gelir ekle."));
    return;
  }
  var sirali = durum.hareketler.filter(function (h) {
    var q = $("ara").value.trim().toLowerCase();
    return !q || (h.ad + " " + h.kat + " " + h.tarih).toLowerCase().indexOf(q) > -1;
  }).sort(function (a, b) {
    return a.tarih === b.tarih ? (a.id < b.id ? 1 : -1) : (a.tarih < b.tarih ? 1 : -1);
  });
  var gruplar = {}, sira = [];
  sirali.forEach(function (h) {
    if (!gruplar[h.tarih]) { gruplar[h.tarih] = []; sira.push(h.tarih); }
    gruplar[h.tarih].push(h);
  });
  sira.forEach(function (t) {
    var p = t.split("-");
    var adi = new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString("tr-TR",
      { day: "numeric", month: "long", weekday: "long" });
    var kart = el("div", "gun");
    var baslik = el("div", "baslik");
    baslik.append(el("span", "", adi), el("span", "", "−" + para(giderToplam(gruplar[t]))));
    kart.appendChild(baslik);
    gruplar[t].forEach(function (h) {
      var satir = el("div", "hareket");
      var ad = el("span", "ad", h.ad);
      ad.appendChild(el("span", "kat-etiket", h.kat));
      var tutar = el("span", h.tur === "gelir" ? "gelir" : "",
        (h.tur === "gelir" ? "+" : "−") + para(h.tutar));
      var sil = el("button", "sil", "Sil");
      sil.onclick = function () {
        durum.hareketler = durum.hareketler.filter(function (x) { return x.id !== h.id; });
        if (h.planId) {
          durum.planlar.forEach(function (pl) { if (pl.id === h.planId) pl.odendi = false; });
        }
        kaydet(); ciz();
      };
      satir.append(ad, tutar, sil);
      kart.appendChild(satir);
    });
    kutu.appendChild(kart);
  });
}

function ciz() { cizOzet(); cizGelir(); cizGrafik(); cizKategori(); cizHedef(); cizTekrar(); cizPlanlar(); cizGecmis(); }

/* ---- Olaylar ---- */
document.querySelectorAll(".sekmeler button").forEach(function (b) {
  b.onclick = function () {
    document.querySelectorAll(".sekmeler button").forEach(function (x) { x.classList.remove("aktif"); });
    b.classList.add("aktif");
    document.querySelectorAll(".sekme").forEach(function (s) { s.hidden = s.id !== b.dataset.sekme; });
  };
});

function turSec(t) {
  tur = t;
  $("turGider").className = t === "gider" ? "aktif gider" : "";
  $("turGelir").className = t === "gelir" ? "aktif" : "";
  $("hKat").hidden = t === "gelir";
}
$("turGider").onclick = function () { turSec("gider"); };
$("turGelir").onclick = function () { turSec("gelir"); };

KATEGORILER.forEach(function (k) {
  var o = el("option", "", k); o.value = k; $("hKat").appendChild(o);
});
$("hTarih").value = bugun();

$("hEkle").onclick = function () {
  var ad = $("hAd").value.trim(), t = parseFloat($("hTutar").value);
  if (!ad || !(t > 0)) return;
  durum.hareketler.push({ id: yeniId(), tur: tur, ad: ad, tutar: t,
    kat: tur === "gelir" ? "Gelir" : $("hKat").value, tarih: $("hTarih").value || bugun() });
  $("hAd").value = ""; $("hTutar").value = "";
  kaydet(); ciz();
};

$("pEkle").onclick = function () {
  var ad = $("pAd").value.trim(), t = parseFloat($("pTutar").value);
  if (!ad || !(t > 0)) return;
  durum.planlar.push({ id: yeniId(), ad: ad, tutar: t, odendi: false });
  $("pAd").value = ""; $("pTutar").value = "";
  kaydet(); ciz();
};

$("baslangic").oninput = function () {
  durum.baslangic = parseFloat($("baslangic").value) || 0;
  kaydet(); ciz();
};

function donemSec(d) {
  donem = d;
  $("donemHafta").className = d === "hafta" ? "aktif" : "";
  $("donemAy").className = d === "ay" ? "aktif" : "";
}
function gelirSor() {
  donemSec(durum.gelir ? durum.gelir.donem : "ay");
  $("gelirTutar").value = durum.gelir ? durum.gelir.tutar : "";
  $("gelirModal").hidden = false;
  $("gelirTutar").focus();
}
$("donemHafta").onclick = function () { donemSec("hafta"); };
$("donemAy").onclick = function () { donemSec("ay"); };
$("gelirKaydet").onclick = function () {
  var t = parseFloat($("gelirTutar").value);
  if (!(t > 0)) return;
  durum.gelir = { donem: donem, tutar: t };
  durum.gelirSorduldu = true;
  kaydet(); $("gelirModal").hidden = true; ciz();
};
$("gelirGec").onclick = function () {
  durum.gelirSorduldu = true;
  kaydet(); $("gelirModal").hidden = true;
};
$("gelirDegistir").onclick = gelirSor;

/* ---- Hedef, tekrar, arama ve yedek ---- */
$("hedefBtn").onclick = function () {
  var ad = prompt("Ne için biriktiriyorsun?", durum.hedef ? durum.hedef.ad : "");
  if (!ad) return;
  var t = parseFloat(prompt("Hedef tutar (₺):", durum.hedef ? durum.hedef.tutar : ""));
  if (!(t > 0)) return;
  durum.hedef = { ad: ad, tutar: t, biriken: durum.hedef ? durum.hedef.biriken : 0 };
  kaydet(); ciz();
};
$("hedefEkle").onclick = function () {
  var t = parseFloat(prompt("Birikime ne kadar ekliyorsun? (₺)"));
  if (!(t > 0) || !durum.hedef) return;
  durum.hedef.biriken += t;
  durum.hareketler.push({ id: yeniId(), tur: "gider", ad: "Birikim: " + durum.hedef.ad,
    tutar: t, kat: "Birikim", tarih: bugun() });
  kaydet(); ciz();
};
$("tEkle").onclick = function () {
  var ad = $("tAd").value.trim(), t = parseFloat($("tTutar").value), g = parseInt($("tGun").value, 10);
  if (!ad || !(t > 0) || !(g >= 1 && g <= 28)) return;
  var o = { id: yeniId(), ad: ad, tutar: t, gun: g, tur: $("tTur").value };
  durum.tekrar.push(o);
  if (g < new Date().getDate()) durum.uygulanan[o.id + "-" + bugun().slice(0, 7)] = 1;
  $("tAd").value = ""; $("tTutar").value = ""; $("tGun").value = "";
  tekrarUygula(); kaydet(); ciz();
};
$("ara").oninput = cizGecmis;

$("yedekle").onclick = function () {
  var b = new Blob([JSON.stringify(durum)], { type: "application/json" });
  var a = el("a");
  a.href = URL.createObjectURL(b);
  a.download = "hesabim-yedek-" + bugun() + ".json";
  a.click();
};
$("geriYukle").onchange = function (e) {
  var f = e.target.files[0];
  if (!f) return;
  var r = new FileReader();
  r.onload = function () {
    try {
      var v = JSON.parse(r.result);
      if (!Array.isArray(v.hareketler)) throw 0;
      durum = durumuDogrula(v); varsayilan(); kaydet();
      $("baslangic").value = durum.baslangic || "";
      ciz();
      $("ayarDurum").textContent = "Yedek yüklendi.";
    } catch (x) { $("ayarDurum").textContent = "Bu dosya geçerli bir yedek değil."; }
  };
  r.readAsText(f);
};

$("kilitDevam").onclick = kimlikDogrula;
$("kilitParola").addEventListener("keydown", function (e) {
  if (e.key === "Enter") kimlikDogrula();
});
$("parolaKaydet").onclick = async function () {
  var yeniParola = $("parolaYeni").value;
  if (yeniParola.length < 4) {
    $("ayarDurum").textContent = "Yeni parola en az 4 karakter olmalı.";
    return;
  }
  if (yeniParola !== $("parolaTekrar").value) {
    $("ayarDurum").textContent = "Yeni parola alanları eşleşmiyor.";
    return;
  }
  $("parolaKaydet").disabled = true;
  try {
    var parolaBasarili = false;
    var parolaIslemi = kayitSirasi.then(async function () {
      var yeniTuzDegeri = yeniTuz();
      var yeniAnahtar = await anahtarTuretle(yeniParola, yeniTuzDegeri);
      var yeniKayit = await sifreliKayitOlustur(JSON.stringify(durum), yeniAnahtar, yeniTuzDegeri);
      localStorage.setItem(KEY, JSON.stringify(yeniKayit));
      sifrelemeAnahtari = yeniAnahtar;
      etkinTuz = yeniTuzDegeri;
      parolaBasarili = true;
    });
    kayitSirasi = parolaIslemi.catch(function (e) {
      console.error(e);
      $("ayarDurum").textContent = "Parola değiştirilemedi. Mevcut şifreli kayıt korunuyor.";
    });
    await kayitSirasi;
    if (!parolaBasarili) return;
    $("parolaYeni").value = "";
    $("parolaTekrar").value = "";
    $("ayarDurum").textContent = "Parola değiştirildi; yerel kayıt yeni parolayla şifrelendi.";
  } catch (e) {
    console.error(e);
    $("ayarDurum").textContent = "Parola değiştirilemedi. Mevcut şifreli kayıt korunuyor.";
  } finally {
    $("parolaKaydet").disabled = false;
  }
};
kimlikEkraniniBaslat();
