# Trilium Notlar

![GitHub Sponsors](https://img.shields.io/github/sponsors/eliandoran)
![LiberaPay patrons](https://img.shields.io/liberapay/patrons/ElianDoran)\
![Docker Pulls](https://img.shields.io/docker/pulls/triliumnext/trilium)
![GitHub Downloads (all assets, all
releases)](https://img.shields.io/github/downloads/triliumnext/trilium/total)\
[![Translation
status](https://hosted.weblate.org/widget/trilium/svg-badge.svg)](https://hosted.weblate.org/engage/trilium/)

<!-- translate:off -->
<!-- LANGUAGE SWITCHER -->
[Arabic](./README-ar.md) | [Chinese (Simplified Han script)](./README-ZH_CN.md)
| [Chinese (Traditional Han script)](./README-ZH_TW.md) |
[Czech](./README-cs.md) | [English (United Kingdom)](./README-en_GB.md) |
[English](../README.md) | [French](./README-fr.md) | [German](./README-de.md) |
[Greek](./README-el.md) | [Indonesian](./README-id.md) | [Irish](./README-ga.md)
| [Italian](./README-it.md) | [Japanese](./README-ja.md) |
[Korean](./README-ko.md) | [Persian](./README-fa.md) | [Polish](./README-pl.md)
| [Romanian](./README-ro.md) | [Russian](./README-ru.md) |
[Spanish](./README-es.md) | [Turkish](./README-tr.md) |
[Ukrainian](./README-uk.md) | [Urdu](./README-ur.md) | [Uyghur](./README-ug.md)
| [Vietnamese](./README-vi.md)
<!-- translate:on -->

Trilium Notes, büyük kişisel bilgi tabanları oluşturmaya odaklanmış, ücretsiz ve
açık kaynaklı, çapraz platform hiyerarşik bir not alma uygulamasıdır.

"Trillium Notes" mı arıyorsunuz? Projenin doğru yazılışı tek `l` ile "Trilium
Notes"tur.

<img src="./app.png" alt="Trilium Screenshot" width="1000">

## İndir
- [Son sürüm](https://github.com/TriliumNext/Trilium/releases/latest) – stabil
  versiyon, standart kullanıcılar için tavsiye edilir.
- [Nightly build](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  kararsız geliştirme sürümü, son özellikler ve iyileştirmelerle günlük olarak
  güncellenir.

## Dokümantasyon

**Kapsamlı dokümanlarımızı [docs.triliumnotes.org] adresinden ziyaret
edin(https://docs.triliumnotes.org/)**

Dokümantasyonumuz birden fazla formatta mevcuttur:
- **Çevrimiçi Dökümantasyon**: Tüm dökümantasyonu görebilmek için
  [docs.triliumnotes.org](https://docs.triliumnotes.org/)'a uğrayın
- **Uygulama İçi Yardım**: Aynı belgelere doğrudan uygulamanın içinden erişmek
  için Trilium'da `F1` tuşuna basın
- **Github**: Bu repodaki [Kullanıcı Rehberi] sayfasına yönelin

### Hızlı linkler
- [Başlangıç Kılavuzu](https://docs.triliumnotes.org/)
- Kurulum Klavuzu
- Docker kurulumu
- [TrilliumNext Güncelleme]
- Basit Kavramlar ve Özellikler
- [Kişisel Bilgi Tabanı
  Modelleri](https://docs.triliumnotes.org/user-guide/misc/patterns-of-personal-knowledge)

## 🎁 Özellikler

* Notlar hiyerarşik bir kök düzeninde keyfi olarak düzenlenebilir. Tek bir not
  bu hiyerarşik kök yapısında birden fazla yere yerleştirilebilir (bkz.
  [klonlama](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning))
* Tablolar, resimler ve [matematiksel
  formüller](https://docs.triliumnotes.org/user-guide/note-types/text) gibi
  ögeleri barındıran, markdown [otomatik
  formatlama](https://docs.triliumnotes.org/user-guide/note-types/text/markdown-formatting)
  destekli zengin WYSIWYG not editörü
* Söz dizimi vurgulama (syntax highlighting) dahil [kaynak kodlu
  notların](https://docs.triliumnotes.org/user-guide/note-types/code)
  düzenlenmesi için destek
* Notlar arasında hızlı ve kolay
  [gezinme](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation),
  tam metin arama ve [not
  hoisting](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
  (not yükseltme)
* Sorunsuz [not
  versiyonlama](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* [Özellikler](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)
  notları düzenlemek, sorgulamak ve gelişmiş [komut dosyası
  oluşturma](https://docs.triliumnotes.org/user-guide/scripts) işlemleri için
  kullanılabilir
* Arayüz; İngilizce, Almanca, İspanyolca, Fransızca, Rumence ve Çince
  (basitleştirilmiş ve geleneksel) dillerinde mevcuttur
* Daha güvenli oturum açma için [OpenID ve TOTP
  entegrasyonu](https://docs.triliumnotes.org/user-guide/setup/server/mfa)
* Kendi barındırdığınız senkronizasyon sunucusuyla
  [senkronizasyon](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  * [senkronizasyon sunucusunu barındırmak için üçüncü taraf
    hizmetler](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
    var
* Notları herkese açık internette
  [paylaşma](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)
  (yayımlama)
* Not bazında ayrıntı düzeyiyle güçlü [not
  şifreleme](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
* [Excalidraw](https://excalidraw.com/) tabanlı diyagram çizimi ("tuval" not
  türü)
* Notları ve ilişkilerini görselleştirmek için [ilişki
  haritaları](https://docs.triliumnotes.org/user-guide/note-types/relation-map)
  ve [not/bağlantı
  haritaları](https://docs.triliumnotes.org/user-guide/note-types/note-map)
* [Mind Elixir](https://docs.mind-elixir.com/) tabanlı zihin haritaları
* Konum işaretçileri ve GPX izleriyle [coğrafi
  haritalar](https://docs.triliumnotes.org/user-guide/collections/geomap)
* [Betik yazma](https://docs.triliumnotes.org/user-guide/scripts) - bkz.
  [Gelişmiş
  örnekler](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* Otomasyon için [REST
  API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi)
* 100 000 notun üzerinde de hem kullanılabilirlik hem başarım açısından iyi
  ölçeklenir
* Akıllı telefonlar ve tabletler için dokunmaya göre iyileştirilmiş [mobil ön
  yüz](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend)
* Yerleşik [koyu
  tema](https://docs.triliumnotes.org/user-guide/concepts/themes), kullanıcı
  temaları desteği
* [Evernote](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps/evernote.html)
  ve [Markdown içe ve dışa
  aktarma](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown)
* Web içeriğini kolayca kaydetmek için [Web
  Kırpıcı](https://docs.triliumnotes.org/user-guide/setup/web-clipper)
* Özelleştirilebilir arayüz (kenar çubuğu düğmeleri, kullanıcı tanımlı
  widget'lar, ...)
* Grafana Kontrol Paneliyle birlikte
  [ölçümler](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics).

✨ TriliumNext ile ilgili daha fazla güzellik için aşağıdaki üçüncü taraf
kaynaklara/topluluklara göz atın:

- Üçüncü taraf temalar, betikler, eklentiler ve daha fazlası için
  [awesome-trilium](https://github.com/Nriver/awesome-trilium).
- Öğreticiler, rehberler ve çok daha fazlası için
  [TriliumRocks!](https://trilium.rocks/).

## ❓Neden TriliumNext?

Trilium'un özgün geliştiricisi ([Zadam](https://github.com/zadam)), Trilium
deposunu nazikçe https://github.com/TriliumNext adresindeki topluluk projesine
devretti

### ⬆️Zadam/Trilium'dan mı geçiyorsunuz?

Bir zadam/Trilium kurulumundan TriliumNext/Trilium kurulumuna geçmek için özel
bir adım yoktur. [TriliumNext/Trilium'u her zamanki gibi kurun](#-installation);
mevcut veritabanınızı kullanacaktır.

[v0.90.4](https://github.com/TriliumNext/Trilium/releases/tag/v0.90.4) dahil
olmak üzere bu sürüme kadarki sürümler, zadam/trilium'un en son sürümü olan
[v0.63.7](https://github.com/zadam/trilium/releases/tag/v0.63.7) ile uyumludur.
TriliumNext/Trilium'un sonraki sürümlerinde senkronizasyon sürümleri
artırıldığından doğrudan geçiş mümkün değildir.

## 💬 Bizimle konuşun

Resmi sohbetlerimize katılmaktan çekinmeyin. Aklınızdaki özellikleri, önerileri
veya sorunları duymak isteriz!

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org) (Eşzamanlı tartışmalar
  için.)
  - `General` Matrix odası ayrıca
    [XMPP](xmpp:discuss@trilium.thisgreat.party?join) ile köprülenmiştir
- [Github Discussions](https://github.com/TriliumNext/Trilium/discussions)
  (Eşzamansız tartışmalar için.)
- [Github Issues](https://github.com/TriliumNext/Trilium/issues) (Hata
  bildirimleri ve özellik istekleri için.)

## 🏗 Kurulum

### Windows / MacOS

Platformunuza uygun ikili sürümü [en son sürüm
sayfasından](https://github.com/TriliumNext/Trilium/releases/latest) indirin,
paketi açın ve `trilium` yürütülebilir dosyasını çalıştırın.

### Linux

Dağıtımınız aşağıdaki tabloda listeleniyorsa, dağıtımınızın paketini kullanın.

[![Packaging
status](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

Platformunuza uygun ikili sürümü [en son sürüm
sayfasından](https://github.com/TriliumNext/Trilium/releases/latest) da
indirebilir, paketi açıp `trilium` yürütülebilir dosyasını çalıştırabilirsiniz.

TriliumNext bir Flatpak olarak da sunulur, ancak henüz FlatHub'da
yayımlanmamıştır.

### Tarayıcı (herhangi bir işletim sistemi)

Bir sunucu kurulumu kullanıyorsanız (aşağıya bakın), web arayüzüne (masaüstü
uygulamasıyla neredeyse aynıdır) doğrudan erişebilirsiniz.

Şu anda yalnızca Chrome ve Firefox'un en son sürümleri desteklenmektedir (ve
test edilmektedir).

### Mobil

TriliumNext'i bir mobil cihazda kullanmak için, bir sunucu kurulumunun mobil
arayüzüne mobil web tarayıcısıyla erişebilirsiniz (aşağıya bakın).

Mobil uygulama desteği hakkında daha fazla bilgi için
https://github.com/TriliumNext/Trilium/issues/4962 konusuna bakın.

#### TriliumDroid

Yerel bir Android uygulamasını tercih ediyorsanız
[TriliumDroid](https://apt.izzysoft.de/fdroid/index/apk/eu.fliegendewurst.triliumdroid)
kullanabilirsiniz. Hataları ve eksik özellikleri [onların
deposunda](https://github.com/FliegendeWurst/TriliumDroid) bildirin. Not:
Trilium ile TriliumDroid arasında senkronizasyon sürümünün eşleşmesi
gerektiğinden, TriliumDroid kullanırken sunucu kurulumunuzda otomatik
güncellemeleri kapatmanız en iyisidir (aşağıya bakın).

#### Pocket Trilium

Tam özellikli yerel bir Android uygulaması istiyorsanız [Pocket
Trilium](https://github.com/Nriver/pocket-trilium) uygulamasına göz atın.
Telefonunuzda eksiksiz bir Trilium kurulumu çalıştırır, tamamen çevrim dışı
kullanımı destekler ve sunucunuzla senkronize olmanızı sağlar.

#### Trinote

Yerel bir iOS uygulaması istiyorsanız, kendi barındırdığınız Trilium /
TriliumNext sunucusu için açık kaynaklı bir istemci olan
[Trinote](https://apps.apple.com/us/app/trinote/id6761228249) uygulamasını
kullanabilirsiniz. Not ağacınıza göz atmanızı ve onu düzenlemenizi, sunucudaki
notlarda arama yapmanızı, tüm not türlerini (metin, kod, zihin haritası, hesap
tablosu, coğrafi harita, tuval vb.) okuyup düzenlemenizi sağlar ve notları
çevrim dışında da kullanılabilir ve düzenlenebilir tutar. Katkıda bulunmak
isterseniz [depo](https://github.com/StephenArg/Trinote) burada, tartışmak
istediğiniz geri bildirimleriniz veya önerileriniz varsa
[discord](https://discord.com/invite/ghjJG56EUS) sunucusu burada.

### Sunucu

TriliumNext'i kendi sunucunuza kurmak için
([Dockerhub](https://hub.docker.com/r/triliumnext/trilium) üzerinden Docker ile
dahil) [sunucu kurulum
belgelerini](https://docs.triliumnotes.org/user-guide/setup/server) izleyin.


## 💻 Katkıda bulunun

### Çeviriler

Ana diliniz başka bir dilse, [Weblate
sayfamıza](https://hosted.weblate.org/engage/trilium/) giderek Trilium'u
çevirmemize yardım edin.

Şu ana kadarki dil kapsamımız:

[![Translation
status](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### Kod

Depoyu indirin, bağımlılıkları `pnpm` ile kurun ve ardından sunucuyu çalıştırın
(http://localhost:8080 adresinde kullanılabilir):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### Belgeler

Depoyu indirin, bağımlılıkları `pnpm` ile kurun ve ardından belgeleri düzenlemek
için gereken ortamı çalıştırın:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

Ya da Nix kuruluysa:
```shell
# Doğrudan çalıştır
nix run .#edit-docs

# Ya da profilinize kurun
nix profile install .#edit-docs
trilium-edit-docs
```


### Yürütülebilir Dosyayı Derleme
Depoyu indirin, bağımlılıkları `pnpm` ile kurun ve ardından Windows için
masaüstü uygulamasını derleyin:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

Daha fazla ayrıntı için [geliştirme
belgelerine](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide)
bakın.

### Geliştirici Belgeleri

Ayrıntılar için lütfen [belge
rehberine](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)
bakın. Başka sorularınız varsa yukarıdaki "Bizimle konuşun" bölümünde açıklanan
bağlantılardan bize ulaşmaktan çekinmeyin.

## 💖 Sponsorlar

<table>
  <tr>
    <td align="center" width="25%">
      <a href="https://www.netperfect.fr">
        <img src="https://www.netperfect.fr/sites/default/files/Logo%20NetPerfect%20V4%20250px_0.png" width="64" alt="NetPerfect logo" /><br />
        <b>NetPerfect</b>
      </a>
      <br />EV certificate &amp; Windows CI
    </td>
    <td align="center" width="50%">
      <a href="https://ckeditor.com/ckeditor-5/features/">
        <img src="./logo-ck.svg" width="180" alt="CKEditor logo" /><br />
        <b>CKEditor</b>
      </a>
      <br />Premium editor features
    </td>
    <td align="center" width="25%">
      <a href="https://dosu.dev/">
        <img src="https://dosu.dev/hero-new/dosu-icon.svg" width="64" height="64" alt="Dosu logo" /><br />
        <b>Dosu</b>
      </a>
      <br />Automated GitHub support
    </td>
  </tr>
</table>

## 👏 Teşekkürler

* Uygulamanın özgün fikri ve uygulaması için [zadam](https://github.com/zadam).
* Uygulama simgesini tasarladığı için [Sarah
  Hussein](https://github.com/Sarah-Hussein).
* Uluslararasılaştırma üzerindeki çalışmaları için
  [nriver](https://github.com/nriver).
* Tuval üzerindeki özgün çalışması için [Thomas
  Frei](https://github.com/thfrei).
* Özgün sözdizimi vurgulama widget'ı için
  [antoniotejada](https://github.com/nriver).
* Sistem tepsisi simgeleri için [Tabler Icons](https://tabler.io/icons).
*   İçe aktarma penceresindeki uygulama simgeleri şunlardan alınmıştır:
    *   OneNote, Google Keep, Evernote için [Material Design
        Icons](https://pictogrammers.com/library/mdi/).
    *   Notion, Obsidian için [Font Awesome](https://fontawesome.com/).
    *   Anytype için [SVGicons.com](https://svgicons.com/icon/187676/anytype).
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        for Samsung Notes (public domain).
*  LLM sağlayıcı simgeleri [Lobe Icons](https://lobehub.com/icons) kaynaklıdır.

Trilium, arkasındaki teknolojiler olmadan mümkün olmazdı:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - metin notlarının
  arkasındaki görsel düzenleyici.
* [CodeMirror](https://github.com/codemirror/CodeMirror) - çok sayıda dili
  destekleyen kod düzenleyici.
* [Mermaid](https://github.com/mermaid-js/mermaid) - Mermaid notlarının
  diyagramlarını oluşturur; ayrıştırıcıları sözdizimi vurgulamalarının
  modelidir.
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  - Mermaid sözdizimi vurgulamasının temeli.
* [Excalidraw](https://github.com/excalidraw/excalidraw) - Tuval notlarında
  kullanılan sonsuz beyaz tahta.
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) - zihin haritası
  işlevini sağlar.
* [Leaflet](https://github.com/Leaflet/Leaflet) - coğrafi haritaları oluşturmak
  için.
* [Tabulator](https://github.com/olifolkerd/tabulator) - koleksiyonlarda
  kullanılan etkileşimli tablo için.
* [FancyTree](https://github.com/mar10/fancytree) - gerçek bir rakibi olmayan,
  zengin özellikli ağaç kitaplığı.

## 🤝 Destek

Trilium [yüzlerce saatlik
emekle](https://github.com/TriliumNext/Trilium/graphs/commit-activity)
geliştirilip bakımı yapılıyor. Desteğiniz onun açık kaynak kalmasını sağlar,
özellikleri geliştirir ve barındırma gibi masrafları karşılar.

Uygulamanın ana geliştiricisini ([eliandoran](https://github.com/eliandoran)) şu
yollarla desteklemeyi düşünebilirsiniz:

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 Lisans

Telif hakkı 2017-2025 zadam, Elian Doran ve diğer katkıda bulunanlar

Bu program özgür bir yazılımdır: onu Özgür Yazılım Vakfı tarafından yayımlanan
GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (seçiminize bağlı olarak) daha
sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
değiştirebilirsiniz.
