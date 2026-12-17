/*  render.js – Baut aus einem Datenobjekt das fertige Dokument.
 *
 *  Einstieg: RickCVRender.render(document, data)
 *
 *  Reihenfolge im DOM ist bewusst gewaehlt: Name und Kontakt stehen vor dem
 *  Werdegang. Chrome exportiert getaggte PDFs, deren Leserichtung der
 *  DOM-Reihenfolge folgt – wer den Lebenslauf maschinell ausliest, bekommt
 *  damit die Stammdaten zuerst.
 */
(function (global) {
  "use strict";

  var Icons = global.RickCVIconLib;
  var Ats = global.RickCVAts;
  var I18n = global.RickCVI18n;

  /* ---------------------------------------------------------------- Helfer */

  function esc(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // Nur unbedenkliche Schemata zulassen – blockt javascript: URLs.
  function safeUrl(value) {
    var url = String(value || "").trim();
    if (!url) return "";
    if (/^(https?:|mailto:|tel:|data:image\/|#|\.|\/)/i.test(url)) return esc(url);
    return "";
  }

  //  Bilder nur, wenn sie ohne Netz auskommen (RickCVModel.isLocalImage).
  //  Eine fremde Adresse stuende sonst als kaputtes Bild samt Alternativtext
  //  im PDF – geladen wuerde sie nicht, das verbietet die Content-Security-
  //  Policy von cv.html.
  function safeImage(value) {
    var Model = global.RickCVModel;
    var src = String(value || "").trim();
    if (!src || (Model && !Model.isLocalImage(src))) return "";
    return esc(src);
  }

  //  Wohin im Editor ein Stueck des Dokuments gehoert: der Pfad in den Daten
  //  ("events.3", "skills.items.2"). Die Vorschau bietet damit an, genau
  //  dort weiterzubearbeiten (js/preview.js). Im PDF bewirkt das Attribut
  //  nichts.
  function edit(path) {
    return ' data-edit="' + esc(path) + '"';
  }

  function nl2br(value) {
    return esc(value).replace(/\n/g, "<br>");
  }

  function items(section) {
    return section && Array.isArray(section.items) ? section.items : [];
  }

  function isOn(section) {
    return !!(section && section.show && items(section).length);
  }

  /* ---------------------------------------------------------------- Seiten */

  //  Ein Block liegt genau dann auf Seite 2, wenn es ueberhaupt eine zweite
  //  Seite gibt. Sonst wandert er zurueck auf Seite 1, statt zu verschwinden –
  //  wer die zweite Seite wieder abschaltet, soll nichts verlieren.
  function pageOf(block, pages) {
    return pages > 1 && Number(block && block.page) === 2 ? 2 : 1;
  }

  function onPage(block, page, pages) {
    return pageOf(block, pages) === page;
  }

  function pageCount(data) {
    return data.settings.pageMode === "two" ? 2 : 1;
  }

  /* -------------------------------------------------------------- Zeitraum */

  function formatDate(date, format) {
    var parts = String(date || "").split("/");
    if (parts.length < 2 || !parts[0] || !parts[1]) return String(date || "");
    if (format === "short" && parts[1].length === 4) return parts[0] + "/" + parts[1].slice(-2);
    return parts[0] + "/" + parts[1];
  }

  //  Monatsnamen ausgeschrieben – fuer das Datum ueber einem Anschreiben und
  //  unter dem Lebenslauf. Eigene Listen statt toLocaleDateString: die
  //  Ausgabe haengt sonst an der Spracheinstellung des Rechners, nicht an
  //  der des Dokuments.
  var MONTH_NAMES = {
    de: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August",
         "September", "Oktober", "November", "Dezember"],
    en: ["January", "February", "March", "April", "May", "June", "July", "August",
         "September", "October", "November", "December"],
  };

  //  Das Datum von heute. Leer gelassen heisst "immer aktuell": ein Dokument,
  //  das man in vier Wochen wieder oeffnet, traegt dann nicht mehr das Datum
  //  von damals.
  function today(locale) {
    var now = new Date();
    var names = MONTH_NAMES[locale === "en" ? "en" : "de"];
    var day = now.getDate();
    var month = names[now.getMonth()];
    var year = now.getFullYear();
    if (locale === "en") return day + " " + month + " " + year;
    return (day < 10 ? "0" + day : day) + ". " + month + " " + year;
  }

  //  "12345 Musterstadt" ist eine Anschrift, "Musterstadt" ein Ort. Die
  //  Postleitzahl steht je nach Land davor oder dahinter; was Ziffern
  //  enthaelt, ist keine Ortsangabe.
  function placeOf(data) {
    var city = String((data.contact && data.contact.city) || "").trim();
    city = city.replace(/^\d{4,5}\s+/, "");
    city = city.replace(/,\s*[^,]*\d[^,]*$/, "");
    return city.trim();
  }

  //  "Musterstadt, 21. September 2026" – die Zeile steht im Anschreiben
  //  ueber der Betreffzeile und unter dem Lebenslauf ueber der Unterschrift.
  //  Beide holen sie hier, damit niemand dasselbe Datum zweimal eintragen
  //  muss und die beiden Blaetter einer Bewerbung nicht verschieden datiert
  //  sind.
  function dateLine(data) {
    var settings = data.settings || {};
    return [settings.place || placeOf(data),
            settings.date || today(data.locale)].filter(Boolean).join(", ");
  }

  //  Die Rechnung mit Monaten steht in model.js, fuer Renderer und
  //  Textfassung gemeinsam: "04/2019", "2019" und "bis heute".
  var Dates = global.RickCVModel;

  //  Gesamtspanne einer Zeitleiste in Monaten, vom fruehesten Beginn bis
  //  zum spaetesten Ende. "bis heute" zaehlt bis heute – frueher endete
  //  eine laufende Stelle fuer diese Rechnung, bevor sie angefangen hatte.
  function spanMonths(events) {
    var earliest = null, latest = null;
    events.forEach(function (event) {
      var start = Dates.eventStart(event);
      var end = Dates.eventEnd(event);
      if (start !== null && (earliest === null || start < earliest)) earliest = start;
      if (end !== null && (latest === null || end > latest)) latest = end;
    });
    return earliest === null || latest === null ? 1 : Math.max(1, latest - earliest);
  }

  function durationMonths(event) {
    var start = Dates.eventStart(event);
    var end = Dates.eventEnd(event);
    return start === null || end === null ? 0 : Math.max(0, end - start);
  }

  /* ------------------------------------------------------------ CSS-Styling */

  var FONT_STACK = {
    "Open Sans": "'Open Sans', sans-serif",
    Roboto: "'Roboto', sans-serif",
    Lato: "'Lato', sans-serif",
    Inter: "'Inter', sans-serif",
    Ubuntu: "'Ubuntu', sans-serif",
    "Source Sans 3": "'Source Sans 3', sans-serif",
    "IBM Plex Sans": "'IBM Plex Sans', sans-serif",
    Merriweather: "'Merriweather', Georgia, serif",
    "EB Garamond": "'EB Garamond', Garamond, serif",
  };

  /*  Frueher wurde hier zur Laufzeit ein Stylesheet von fonts.googleapis.com
   *  nachgeladen. Alle neun Familien liegen jetzt lokal in fonts/fonts.css,
   *  das cv.html fest einbindet – der Browser holt daraus nur die Datei der
   *  tatsaechlich benutzten Schrift. Kein Nachladen, keine Verbindung zu
   *  Google, und die Vorschau funktioniert auch offline.
   */

  /*  Lucide misst in Pixeln auf einem 24er Raster, Material Symbols in
   *  Schriftgewicht. Die beiden Skalen haben nichts miteinander zu tun, also
   *  wurde die Gerade ausgemessen statt geschaetzt: gleiche Symbole beider
   *  Saetze in gleicher Groesse gerendert und der Schwarzanteil verglichen.
   *
   *      Lucide 1,50  ~  wght 305
   *      Lucide 1,75  ~  wght 345
   *      Lucide 2,00  ~  wght 375
   *      Lucide 2,25  ~  wght 448
   *
   *  Daraus dieser Zusammenhang. Die frueheren Werte (1,75 entsprach wght
   *  200) stammten aus einem Augenmass und lagen durchweg zu leicht –
   *  Material wirkte neben Lucide duenn.
   */
  function strokeToWeight(stroke) {
    var weight = Math.round(345 + (Number(stroke) - 1.75) * 190);
    return Math.max(100, Math.min(700, weight));
  }

  function sidebarColor(style) {
    if (style.sidebarMode === "custom") return style.sidebarColor;
    if (style.sidebarMode === "dark") {
      return "color-mix(in oklab, " + style.accentColor + ", #181818 88%)";
    }
    return "color-mix(in oklab, " + style.accentColor + ", white 80%)";
  }

  var PHOTO_SHAPES = ["band", "rounded", "circle"];

  function applyStyle(doc, data) {
    var style = data.style;
    var photo = data.photo;
    var root = doc.documentElement;
    var set = function (name, value) { root.style.setProperty(name, value); };

    set("--font-family", FONT_STACK[style.fontFamily] || "'Open Sans', sans-serif");
    set("--base-font-size", style.baseFontSize + "px");
    set("--accent-color", style.accentColor);
    set("--font-color", style.fontColor);
    set("--background-color", style.backgroundColor);
    set("--sidebar-color", sidebarColor(style));
    set("--sidebar-font-color",
      style.sidebarMode === "dark" ? (style.sidebarFontColor || "#f5f5f5")
                                   : (style.sidebarFontColor || style.fontColor));
    set("--color-empty", style.emptyColor);
    set("--sidebar-width", style.sidebarWidth + "%");
    set("--title-size", style.titleSize + "px");
    set("--headline-size", style.headlineSize + "px");
    set("--headline-size-main",
      (style.mainHeadlineSize === undefined ? 21 : style.mainHeadlineSize) + "px");
    set("--title-gap", (style.titleGap === undefined ? 5 : style.titleGap) + "px");
    set("--border", style.border + "mm");
    set("--left-margin", style.leftMargin + "cm");
    set("--right-margin", style.rightMargin + "cm");
    set("--bottom-margin", style.bottomMargin + "cm");
    set("--header-height", style.headerHeight + "em");

    set("--img-position-x", photo.posX + "%");
    set("--img-position-y", photo.posY + "%");
    set("--img-scale", String(photo.scale));
    set("--img-height", photo.height + "cm");
    // Ein randloses Band ueber die volle Sidebarbreite bleibt eckig –
    // eine Rundung dort schnitte die Seitenkante an.
    set("--img-radius",
      photo.shape === "circle" ? "50%" :
      photo.shape === "rounded" ? photo.radius + "px" : "0");

    // Symbolstil: eine Strichstaerke, zwei Sets.
    set("--icon-stroke", String(style.iconStroke));
    set("--icon-weight", String(strokeToWeight(style.iconStroke)));
    set("--icon-scale", String(style.iconScale));
    set("--icon-color",
      style.iconColor === "text" ? style.fontColor
      : style.iconColor === "custom" ? style.iconColorCustom
      : style.accentColor);
    set("--page-bottom", (style.pageBottom === undefined ? 0.5 : style.pageBottom) + "cm");
    set("--icon-bg", style.iconBg === "none" ? "transparent" : style.iconBgColor);
    set("--icon-bg-radius", style.iconBg === "circle" ? "50%" : "0.28em");
    set("--icon-bg-pad", style.iconBg === "none" ? "0" : "0.3em");

    applyPageSize(doc, data);
    root.lang = data.locale || "de"; // landet als /Lang im PDF

    var body = doc.body;

    //  Selbst gewaehlte Farben stehen am <body> und gewinnen damit gegen die
    //  Palette des Themes, die genau dorthin zielt. Alles, was im Editor
    //  unberuehrt geblieben ist, bleibt am :root – dort darf das Theme es
    //  ueberschreiben. Ohne diese Trennung waere entweder die Farbwahl
    //  wirkungslos oder jedes Theme farblos.
    var own = style.ownColors || {};
    [["accent", "--accent-color", style.accentColor],
     ["font", "--font-color", style.fontColor],
     ["background", "--background-color", style.backgroundColor],
     ["sidebar", "--sidebar-color", sidebarColor(style)],
     ["sidebarFont", "--sidebar-font-color",
      style.sidebarMode === "dark" ? (style.sidebarFontColor || "#f5f5f5")
                                   : (style.sidebarFontColor || style.fontColor)],
     ["empty", "--color-empty", style.emptyColor],
    ].forEach(function (entry) {
      if (own[entry[0]]) body.style.setProperty(entry[1], entry[2]);
      else body.style.removeProperty(entry[1]);
    });

    //  Die Bündigkeit des Profiltexts ist die eine Einstellung, die ein Theme
    //  sinnvoll selbst setzt – eine schmale Spalte liest sich zentriert, eine
    //  breite nicht. Deshalb steht sie bei "auto" nirgends, und das Theme
    //  entscheidet. Waehlt jemand etwas anderes, landet der Wert am <body>:
    //  dort gewinnt er gegen die Regel des Themes, die genau dorthin zielt.
    body.style.removeProperty("--profile-align");
    if (style.profileAlign && style.profileAlign !== "auto") {
      body.style.setProperty("--profile-align", style.profileAlign);
    }

    //  Name mittig, Ueberschriften unterstrichen: Schalter im Editor statt
    //  CSS. Sie stehen als Attribut am <body>; die Regeln dazu liegen in
    //  styles.css ausserhalb der Ebenen und gewinnen so gegen jedes Theme.
    [["data-name-align", style.nameAlign], ["data-heading-style", style.headingStyle]]
      .forEach(function (entry) {
        if (entry[1] && entry[1] !== "auto") body.setAttribute(entry[0], entry[1]);
        else body.removeAttribute(entry[0]);
      });
    //  Firma / Schule unter dem Titel oder in seiner Zeile – fuer jedes
    //  Theme gleich, die Regeln stehen in styles.css ausserhalb der Ebenen.
    body.setAttribute("data-company", style.companyLine === "inline" ? "inline" : "below");

    //  Die Fassung des Vertrags, gegen den dieses Markup geschrieben ist.
    //  Ein Theme darf sich daran festhalten – und spaeter daran merken,
    //  dass es fuer eine aeltere Fassung gedacht war.
    body.setAttribute("data-contract", String(CONTRACT));
    body.setAttribute("data-template", themeSlug(data));
    body.setAttribute("data-icon-set", (data.style && data.style.iconSet) || "lucide");
    applyTheme(doc, data);
    body.className = body.className.split(/\s+/).filter(function (name) {
      //  "template-…" steht mit in der Liste, damit alte Klassen von einer
      //  frueheren Fassung verschwinden; gesetzt wird sie nicht mehr. Welches
      //  Theme laeuft, sagt data-template.
      return name && !/^(template-|photo-|pages-)/.test(name);
    }).join(" ");
    body.classList.add("photo-" + (PHOTO_SHAPES.indexOf(photo.shape) !== -1 ? photo.shape : "band"));
    var mode = data.settings.pageMode || "single";
    body.classList.add(
      mode === "flow" ? "pages-flow" : mode === "two" ? "pages-two" : "pages-fixed");
  }

  /* ----------------------------------------------------------- CV-Bausteine */

  function contactBlock(contact) {
    var out = "";
    if (contact.address || contact.city) {
      var lines = '<div class="contact-info">' + esc(contact.address) + "</div>" +
        '<div class="contact-info">' + esc(contact.city) + "</div>";

      //  Auf Wunsch zeigt die Anschrift auf OpenStreetMap. Im PDF wird
      //  daraus ein anklickbarer Bereich; sichtbar aendert sich nichts, die
      //  Adresse bleibt schlicht schwarz.
      if (contact.mapLink) {
        //  Die Suche findet die meisten Anschriften, aber nicht jede. Wer
        //  eine eigene Adresse hinterlegt – etwa den Permalink aus der
        //  Karte –, bekommt genau die.
        var custom = safeUrl(contact.mapUrl);
        var query = [contact.address, contact.city]
          .filter(function (part) { return part; }).join(", ");
        var href = custom || ("https://www.openstreetmap.org/search?query=" +
          encodeURIComponent(query));

        lines = '<a class="map-link" href="' + esc(href) +
          '" target="_blank" rel="noopener noreferrer">' + lines + "</a>";
      }

      out += '<div class="resume_subinfo">' +
        Icons.html({ set: "lucide", name: "map-pin" }) +
        '<div class="address-wrapper">' + lines + "</div></div>";
    }
    if (contact.email) {
      out += '<div class="resume_subinfo">' +
        Icons.html({ set: "lucide", name: "mail" }) +
        '<div class="contact-info"><a href="mailto:' + esc(contact.email) + '">' +
        esc(contact.email) + "</a></div></div>";
    }
    if (contact.phone) {
      var dial = String(contact.phone).replace(/\s+/g, "");
      out += '<div class="resume_subinfo">' +
        Icons.html({ set: "lucide", name: "phone" }) +
        '<div class="contact-info"><a href="tel:' + esc(dial) + '">' +
        esc(contact.phone) + "</a></div></div>";
    }
    return out;
  }

  function iconRows(list, path) {
    return list.map(function (item, index) {
      return '<div class="resume_subinfo"' + edit(path + "." + index) + ">" +
        Icons.html(item.icon) + esc(item.name) + "</div>";
    }).join("");
  }

  function sidebarItem(title, body, extraClass, block) {
    return '<div class="resume_item ' + (extraClass || "") + '"' +
      (block ? ' data-block="' + block + '"' : "") + ">" +
      '<div class="resume_title">' + esc(title) + "</div>" +
      '<div class="resume_info">' + body + "</div></div>";
  }

  //  Der Balken traegt seine Stufe im Inneren – das passt fuer "B2" und
  //  "C1", nicht aber fuer "verhandlungssicher": laengerer Text wird dort
  //  beschnitten und steht auf halber Fuellung ohne Kontrast. Ab einer
  //  Handvoll Zeichen wandert er deshalb unter den Balken.

  //  Wo die Stufe steht, gilt fuer alle Sprachen gleich: im Balken (kurz),
  //  darunter (beliebig lang) oder gar nicht. Frueher entschied die Laenge
  //  des Wortes darueber, und dann stand "B2" im Balken und
  //  "Muttersprache" darunter – in derselben Liste.
  function languageBlock(list, mode) {
    var where = mode === "below" || mode === "none" ? mode : "inside";

    return list.map(function (language, index) {
      var width = Math.max(0, Math.min(100, Number(language.percentage) || 0));
      var level = String(language.level || "");
      var inside = where === "inside" ? esc(level) : "";
      var below = where === "below" && level
        ? '<div class="language_note">' + esc(level) + "</div>" : "";

      return '<div class="language_entry"' + edit("languages.items." + index) + ">" +
        '<div class="language_list">' +
        '<div class="language_left">' + esc(language.name) + "</div>" +
        '<div class="language_bar"><p><span style="width:' + width + '%">' +
        inside + "</span></p></div></div>" + below + "</div>";
    }).join("");
  }

  function projectBlock(list) {
    return list.map(function (project, index) {
      var url = safeUrl(project.url);
      var img = safeImage(project.img);
      var picture = img
        ? '<div class="project-img-holder">' + (url ? '<a href="' + url + '">' : "") +
          '<img src="' + img + '" alt="' + esc(project.name) + '">' + (url ? "</a>" : "") + "</div>"
        : "";
      var title = url
        ? '<a href="' + url + '"><h3 class="project-title">' + esc(project.name) + "</h3></a>"
        : '<h3 class="project-title">' + esc(project.name) + "</h3>";
      return '<div class="resume_info project"' + edit("projects.items." + index) + ">" + picture +
        '<div class="project-txt">' + title + "<span>" + esc(project.description) + "</span></div></div>";
    }).join("");
  }

  /*  Fuenf Punkte als SVG.
   *
   *  Frueher standen hier fuenf Zeichen "●" (U+25CF). Das Zeichen fehlt in
   *  den Textschriften – jeder Browser griff zu einer anderen Ersatzschrift,
   *  in Firefox kamen die Punkte dadurch deutlich groesser heraus als in
   *  Chrome und ueberlappten sich. Als Vektor sind sie ueberall gleich, und
   *  sie landen als Grafik im PDF statt als Zeichenfolge im ausgelesenen
   *  Text.
   *
   *  Der Anteil bleibt stufenlos: der gefuellte Satz liegt ueber dem leeren
   *  und wird auf die Breite des Anteils beschnitten.
   */
  var RANK_DOTS = 5;
  var RANK_RADIUS = 8;
  var RANK_STEP = 21;

  function rankDots(ratio, key) {
    var width = RANK_STEP * (RANK_DOTS - 1) + RANK_RADIUS * 2;
    var height = RANK_RADIUS * 2;
    var circles = "";
    for (var i = 0; i < RANK_DOTS; i++) {
      circles += '<circle cx="' + (RANK_RADIUS + i * RANK_STEP) +
        '" cy="' + RANK_RADIUS + '" r="' + RANK_RADIUS + '"/>';
    }
    var clip = "rank-clip-" + key;
    return '<svg class="rank-dots" viewBox="0 0 ' + width + " " + height +
      '" role="img" aria-label="' + Math.round(ratio / 20) + " / " + RANK_DOTS + '">' +
      '<g class="rank-empty">' + circles + "</g>" +
      //  Die Beschneidung reicht einen Punkt ueber oben und unten hinaus: an
      //  der Kante liegt die Glaettung der Kreise, und genau die fiel sonst
      //  in einer verkleinerten Vorschau weg – die Punkte sahen unten
      //  abgeflacht aus.
      '<clipPath id="' + clip + '"><rect x="-1" y="-1" width="' +
      (width * ratio / 100 + 1) + '" height="' + (height + 2) + '"/></clipPath>' +
      '<g class="rank-full" clip-path="url(#' + clip + ')">' + circles + "</g></svg>";
  }

  //  Rang 0 heisst "nicht angegeben" (AGENTS.md): dann steht nur der Name da,
  //  ohne fuenf leere Punkte, die wie "kann ich gar nicht" aussaehen. Die
  //  Kenntnis traegt data-unrated, damit ein Theme sie anders setzen kann.
  function skillBlock(list) {
    return list.map(function (skill, index) {
      var rank = Math.max(0, Math.min(5, Number(skill.rank) || 0));
      var dots = rank > 0 ? '<li class="rank">' + rankDots((rank / 5) * 100, index) + "</li>" : "";
      return '<ul class="skills"' + (rank > 0 ? "" : " data-unrated") + edit("skills.items." + index) + ">" +
        '<li class="skill-description">' + esc(skill.name) + "</li>" + dots + "</ul>";
    }).join("");
  }

  /* --------------------------------------------------------- Link-Fusszeile */

  //  Auf welchem Blatt die Leiste steht. "last" ist die Vorgabe: bei einer
  //  Seite ist das die einzige, bei zweien die hintere.
  function footerOnPage(footer, page, pages) {
    if (!footer || !footer.show) return false;
    if (!(footer.links || []).length && !footer.dateLine) return false;
    var where = footer.page || "last";
    if (where === "all") return true;
    if (where === "last") return page === pages;
    return Number(where) === page;
  }

  //  Symbol und Text kommen aus dem normalen Icon-Katalog; freies HTML gibt
  //  es hier bewusst nicht, sonst haette eine importierte Datei einen Hebel.
  function footerLinks(footer) {
    var iconsOnly = footer.mode === "icons";

    return (footer.links || []).map(function (link) {
      var text = String(link.text || "").trim();
      var mark = Icons.html(link.icon, "resume-footer-icon");
      if (!mark && !text) return "";

      var body = mark + (!iconsOnly && text
        ? '<span class="resume-footer-text">' + esc(text) + "</span>"
        : "");

      var url = safeUrl(link.url);
      var label = String(link.label || "").trim() || text || String(link.url || "");
      if (!url) return '<span class="resume-footer-link">' + body + "</span>";

      return '<a class="resume-footer-link" href="' + url + '" ' +
        'target="_blank" rel="noopener noreferrer" ' +
        'title="' + esc(label) + '" aria-label="' + esc(label) + '">' + body + "</a>";
    }).join("");
  }

  function footerBlock(footer, sideClass, page, pages, data) {
    if (!footerOnPage(footer, page, pages)) return "";
    var links = footerLinks(footer);
    //  "Ort, Datum" unter dem Lebenslauf ist in deutschen Bewerbungen
    //  ueblich – und steht dort, wo sonst die Links stehen.
    var dated = footer.dateLine ? dateLine(data) : "";
    if (!links && !dated) return "";
    var intro = String(footer.intro || "").trim();

    return '<footer class="resume-link-footer ' + sideClass +
      " resume-footer-mode-" + esc(footer.mode || "iconText") + '"' +
      edit(sideClass === "resume-link-footer-left" ? "footers.left" : "footers.right") + ">" +
      (intro ? '<div class="resume-footer-intro">' + nl2br(intro) + "</div>" : "") +
      (links ? '<div class="resume-footer-links">' + links + "</div>" : "") +
      (dated ? '<div class="resume-footer-date">' + esc(dated) + "</div>" : "") +
      "</footer>";
  }

  function pageNumber(data, page, pages) {
    if (pages < 2 || !data.settings.page2.pageNumbers) return "";
    var label = I18n.t("doc", "pageOf", data.locale)
      .replace("{page}", page).replace("{pages}", pages);
    return '<div class="resume-page-number">' + esc(label) + "</div>";
  }

  //  Derselbe Block, zwei moegliche Spalten: der Bauplan steht nur einmal.
  //  Im Hauptteil traegt die Ueberschrift ein h2 wie die anderen Abschnitte
  //  dort; in der Seitenspalte bleibt es ein div wie bei ihren Nachbarn.
  function projectsBlock(data, inMain) {
    var tag = inMain ? "h2" : "div";
    return '<div class="resume_item resume_projects" data-block="projects">' +
      "<" + tag + ' class="resume_title">' + esc(data.projects.title) + "</" + tag + ">" +
      '<div class="resume_info projects_container">' + projectBlock(items(data.projects)) + "</div></div>";
  }

  function buildSidebar(data, page, pages) {
    var blocks = "";
    var page2 = data.settings.page2;

    if (data.profile.show && data.profile.text && onPage(data.profile, page, pages)) {
      blocks += '<div class="resume_item resume_profile" data-block="profile">' +
        '<div class="resume_title">' + esc(data.profile.title) + "</div>" +
        '<div class="resume_info profile-container"' + edit("profile.text") + ">" +
        nl2br(data.profile.text) + "</div></div>";
    }

    //  Der Kontaktblock gehoert immer auf die erste Seite; auf der zweiten ist
    //  er eine Wiederholung, damit das Blatt fuer sich zuordenbar bleibt.
    if (page === 1 || page2.repeatContact) {
      blocks += '<div class="resume_item resume_contact" data-block="contact">' +
        '<div class="resume_title">' + esc(data.contactTitle) + "</div>" +
        '<div class="resume_info"><div class="contact_container"' + edit("contact") + ">" +
        contactBlock(data.contact) + "</div></div></div>";
    }

    if (isOn(data.languages) && onPage(data.languages, page, pages)) {
      blocks += '<div class="resume_item resume_language" data-block="languages">' +
        '<div class="resume_title">' + esc(data.languages.title) + "</div>" +
        '<div class="language_container">' +
        languageBlock(items(data.languages), data.languages.levelMode) + "</div></div>";
    }
    if (isOn(data.mobilitySB) && onPage(data.mobilitySB, page, pages)) {
      blocks += sidebarItem(data.mobilitySB.title,
        '<div class="mobilitySB_container">' + iconRows(items(data.mobilitySB), "mobilitySB.items") + "</div>",
        "resume_mobilitySB", "mobilitySB");
    }
    if (isOn(data.interests) && onPage(data.interests, page, pages)) {
      blocks += sidebarItem(data.interests.title,
        '<div class="interests_container">' + iconRows(items(data.interests), "interests.items") + "</div>",
        "resume_interests", "interests");
    }
    if (data.settings.projectsColumn !== "main" &&
        isOn(data.projects) && onPage(data.projects, page, pages)) {
      blocks += projectsBlock(data, false);
    }

    var showPhoto = data.photo.show && safeImage(data.photo.src) &&
      (page === 1 || page2.repeatPhoto);
    var photo = showPhoto
      ? '<div class="resume_image profile-image-container" data-block="photo"' + edit("photo") +
        '><img src="' + safeImage(data.photo.src) +
        '" alt="' + esc(I18n.t("doc", "photoAlt", data.locale)) + '"></div>'
      : "";

    return '<div class="resume_left" data-column="sidebar">' + photo +
      '<div class="resume_bottom">' + blocks + "</div>" +
      footerBlock(data.footers.left, "resume-link-footer-left", page, pages, data) + "</div>";
  }

  function buildMain(data, grouped, page, pages) {
    var out = "";
    var page2 = data.settings.page2;

    //  Auf Seite 2 ist die Kopfzeile eine Wiederholung: kleiner gesetzt,
    //  damit sie den Blick nicht ein zweites Mal einfaengt.
    if (page === 1 || page2.repeatHeader) {
      out += '<div class="resume_item resume_namerole' +
        (page > 1 ? " resume_namerole-repeat" : "") + '" data-block="namerole">' +
        '<h1 class="name"' + edit("contact.name") + ">" + esc(data.contact.name) + "</h1>" +
        '<div class="role"' + edit("contact.role") + ">" + esc(data.contact.role) + "</div></div>";
    }

    (data.sections || []).forEach(function (section) {
      if (section.show === false) return;
      if (!onPage(section, page, pages)) return;
      if (!grouped[section.id] || !grouped[section.id].length) return;
      out += '<div class="resume_item timeline-container" data-block="section"' +
        ' data-section-id="' + esc(section.id) + '"' +
        ' data-role="' + esc(section.atsRole || "experience") + '">' +
        '<h2 class="resume_title"' + edit("sections") + ">" + Icons.html(section.icon) +
        esc(section.title) + "</h2>" +
        '<div class="timeline" data-timeline="' + esc(section.id) + '"></div></div>';
    });

    if (data.settings.projectsColumn === "main" &&
        isOn(data.projects) && onPage(data.projects, page, pages)) {
      out += projectsBlock(data, true);
    }

    if (isOn(data.skills) && onPage(data.skills, page, pages)) {
      out += '<div class="resume_item resmue_skills" data-block="skills">' +
        '<h2 class="resume_title">' + Icons.html(data.skills.icon) + esc(data.skills.title) + "</h2>" +
        '<div class="resume_info skills-container">' + skillBlock(items(data.skills)) + "</div></div>";
    }
    if (isOn(data.mobility) && onPage(data.mobility, page, pages)) {
      out += '<div class="resume_item resmue_mobility" data-block="mobility">' +
        '<h2 class="resume_title">' + Icons.html(data.mobility.icon) + esc(data.mobility.title) + "</h2>" +
        '<div class="resume_info mobility-container"' + edit("mobility.items") + ">" +
        items(data.mobility).map(function (item) { return esc(item.name); }).join("<br>") +
        "</div></div>";
    }
    if (isOn(data.references) && onPage(data.references, page, pages)) {
      out += '<div class="resume_item resume_references" data-block="references">' +
        '<h2 class="resume_title">' + Icons.html(data.references.icon) + esc(data.references.title) + "</h2>" +
        '<div class="resume_info references-container">' +
        items(data.references).map(function (reference, index) {
          var line = [esc(reference.role), esc(reference.company)].filter(Boolean).join(", ");
          return '<div class="reference"' + edit("references.items." + index) + ">" +
            '<span class="reference-name">' + esc(reference.name) + "</span>" +
            (line ? '<span class="reference-role">' + line + "</span>" : "") +
            (reference.contact ? '<span class="reference-contact">' + esc(reference.contact) + "</span>" : "") +
            "</div>";
        }).join("") + "</div></div>";
    }

    //  Fusszeile und Seitenzahl haengen am unteren Rand der Spalte – der
    //  Container schiebt sich per margin-top:auto nach unten.
    var bottom = footerBlock(data.footers.right, "resume-link-footer-right", page, pages, data) +
      pageNumber(data, page, pages);

    return '<div class="resume_right" data-column="main">' + out +
      (bottom ? '<div class="resume-column-bottom">' + bottom + "</div>" : "") +
      "</div>";
  }

  /* ------------------------------------------------------------- Zeitleiste */

  //  Ein Eintrag ohne Enddatum soll keinen Gedankenstrich ins Leere
  //  ziehen. "auto" entscheidet das anhand der Eintraege selbst; wer es
  //  anders will, stellt den Modus fest ein.
  function dateMode(event) {
    var mode = event.dateMode || "auto";
    if (mode !== "auto") return mode;
    if (!event.start && !event.end && !event.present) return "none";
    if (!event.end && !event.present) return "start";
    return "range";
  }

  function dateHtml(event, format, present) {
    var mode = dateMode(event);
    if (mode === "none") return "";

    var start = esc(formatDate(event.start, format));
    if (mode === "start") return start;

    var endLabel = event.present ? present : formatDate(event.end, format);
    //  Das Leerzeichen hinter dem Umbruch ist am Zeilenanfang unsichtbar –
    //  blendet ein Theme den Umbruch aus ("07/21 – 05/22" in einer Zeile),
    //  steht es dort, wo es hingehoert.
    return start + "<br> &ndash; " + esc(endLabel);
  }

  function fillTimeline(doc, events, timeline, data) {
    if (!timeline || !events.length) return;
    var span = spanMonths(events);
    var format = data.settings.dateFormat;
    var present = I18n.t("doc", "present", data.locale);

    events.forEach(function (event) {
      var node = doc.createElement("div");
      node.className = "event";
      node.setAttribute("data-date-mode", dateMode(event));
      //  Die Stelle in den Daten, nicht in der sortierten Zeitleiste.
      var at = (data.events || []).indexOf(event);
      if (at !== -1) node.setAttribute("data-edit", "events." + at);

      var date = doc.createElement("div");
      date.className = "date";
      date.innerHTML = dateHtml(event, format, present);
      node.appendChild(date);

      var dot = doc.createElement("div");
      dot.className = "dot";
      dot.innerHTML = Icons.html(event.icon);
      dot.style.backgroundColor = event.color;
      node.appendChild(dot);

      var content = doc.createElement("div");
      content.className = "content";
      var html = "<h3>" + esc(event.title) + "</h3>";

      var where = [];
      if (event.company) where.push('<span class="event-company">' + esc(event.company) + "</span>");
      if (event.place) where.push('<span class="event-place">' + esc(event.place) + "</span>");
      if (where.length) html += "<p>" + where.join(", ") + "</p>";

      [["event-description", event.description], ["event-list", event.list]].forEach(function (pair) {
        var lines = (pair[1] || []).filter(function (line) { return String(line).trim(); });
        if (!lines.length) return;
        html += '<span class="' + pair[0] + '"><ul>' +
          lines.map(function (line) { return "<li>" + nl2br(line) + "</li>"; }).join("") +
          "</ul></span>";
      });

      content.innerHTML = html;
      node.appendChild(content);

      node.style.setProperty("--color", event.color);
      node.style.setProperty("--months-duration", String(durationMonths(event) / span));
      //  Die Feinjustierung (Einrueckung, Hoehe) gibt es nicht mehr; Themes
      //  rechnen noch mit der Variable, also steht sie auf null.
      node.style.setProperty("--offset", "0px");

      timeline.appendChild(node);
    });
  }

  //  Die farbigen Verbindungslinien brauchen fertige Layoutpositionen und
  //  werden deshalb erst nach dem Rendern gezeichnet.
  function drawLines(doc, events, timeline, data) {
    if (!timeline || !events.length) return;
    var nodes = timeline.querySelectorAll(".event");
    var span = spanMonths(events);

    var first = Dates.eventStart(events[0]);

    nodes.forEach(function (node, index) {
      var event = events[index];
      var start = node.offsetTop;
      var finish = Dates.eventEnd(event);
      var end = first === null || finish === null ? 0
        : ((finish - first) / span) * timeline.offsetHeight;

      //  Die Linie reicht bis zur naechsten Station, die nach dieser
      //  beginnt. Verglichen wird mit dem Anfang des letzten Monats oder
      //  Jahres – "2018–2019" und danach "2019–2021" schliessen aneinander
      //  an. Was sich nicht vergleichen laesst, gilt als Nachfolger.
      var until = event.present ? finish : Dates.monthIndex(event.end, false);
      for (var j = index + 1; j < events.length; j++) {
        var next = Dates.eventStart(events[j]);
        if (until === null || next === null || next - until >= 0) {
          end = nodes[j].offsetTop;
          break;
        }
      }

      var line = doc.createElement("div");
      line.className = "line";
      line.style.height = Math.max(0, end - start) + "px";
      node.appendChild(line);
    });
  }

  /* ------------------------------------------------------------- Anschreiben */

  function buildCoverLetter(data) {
    var letter = data.coverLetter;
    //  Der Wert landet in einem style-Attribut. Nur was der Editor anbietet,
    //  kommt dort hinein – ein Dokument aus einem Link koennte sonst mit
    //  einem Anfuehrungszeichen aus dem Attribut ausbrechen.
    var align = data.settings.alignText === "justify" ? "justify" : "left";
    var signature = safeImage(letter.signatureImg);

    var paragraphs = (letter.paragraphs || [])
      .map(function (text, index) {
        if (!String(text || "").trim()) return "";
        return '<div class="cover-letter-body textblock" style="text-align:' + align + '"' +
          edit("coverLetter.paragraphs." + index) + "><p>" + nl2br(text) + "</p></div>";
      }).join("");

    var stamp = dateLine(data);

    return '<div class="cover-letter"><div class="cover-letter_wrapper">' +
      '<div class="cover-letter-header"><div class="cover-letter-sender">' +
      '<div class="resume_item resume_namerole"><h1>' + esc(data.contact.name) + "</h1>" +
      '<div class="cover-letter-role">' + esc(data.contact.role) + "</div></div>" +
      '<div class="header-contact-section"' + edit("contact") + ">" +
      contactBlock(data.contact) + "</div></div></div>" +
      '<div class="cover-letter-content">' +
      '<div class="cover-letter-recipient"' + edit("coverLetter.recipient") + ">" +
      nl2br(letter.recipient) + "</div>" +
      '<div class="cover-letter-date"' + edit("settings.date") + ">" + esc(stamp) + "</div>" +
      '<div class="cover-letter-regard textblock" style="text-align:' + align + '"' +
      edit("coverLetter.subject") + ">" + esc(letter.subject) + "</div>" +
      '<div class="cover-letter-salutation textblock" style="text-align:' + align + '"' +
      edit("coverLetter.salutation") + ">" + esc(letter.salutation) + "</div>" + paragraphs +
      '<div class="cover-letter-closing textblock" style="text-align:' + align + '"' +
      edit("coverLetter.closing") + ">" +
      esc(letter.closing) + "<br>" +
      (signature ? '<div class="signature"><img src="' + signature + '" alt="' +
        esc(I18n.t("doc", "signatureAlt", data.locale)) + '" style="height:' +
        (Number(letter.signatureHeight) || 2) + 'rlh"></div>' : "") +
      "<span>" + esc(data.contact.name) + "</span></div></div></div></div>";
  }

  /* ------------------------------------------- Seitenumbruch des Anschreibens */

  /*  Der Lebenslauf weiss, wieviele Blaetter er hat: dort ordnet man jeden
   *  Block von Hand einer Seite zu. Ein Anschreiben ist Fließtext – wo es
   *  umbricht, ergibt erst der Satz. Also wird gemessen: erst steht alles in
   *  einem Blatt, dann wandern die Bloecke der Reihe nach auf echte
   *  A4-Blaetter, und der Absatz, der die Grenze kreuzt, wird an der letzten
   *  Zeile geteilt, die noch passt.
   *
   *  Ein gestrecktes Blatt waere einfacher zu bauen, aber falsch: die
   *  eingestellten Raender gaelten dann nur einmal ganz oben und ganz unten,
   *  und der Browser saehe beim Drucken nur einen langen Kasten, den er
   *  irgendwo zerschneidet. Jedes Blatt ist deshalb ein eigener Kasten mit
   *  eigenen Raendern – genauso, wie es der Lebenslauf haelt.
   */

  //  Hoehe des Blattes in px bei 96 dpi – haengt am gewaehlten Format und
  //  wird vor jedem Umbruch neu gesetzt.
  var LETTER_PAGE_HEIGHT = (29.7 / 2.54) * 96;

  //  Beim Teilen bleiben mindestens so viele Zeilen auf jeder Seite stehen.
  //  Eine einzelne Zeile am Seitenanfang oder -ende liest sich wie ein
  //  Versehen; der Schriftsatz nennt sie Hurenkind und Schusterjunge.
  var LETTER_MIN_LINES = 2;

  function letterSettings(data) {
    return data.settings.letterPages || {};
  }

  function letterPageLabel(data, page, pages) {
    var settings = letterSettings(data);
    if (pages < 2 || settings.pageNumbers === false) return "";

    //  Eigener Text schlaegt die Vorgabe. {page} und {pages} werden ersetzt,
    //  alles andere bleibt stehen – so kommt man von "Seite 1 von 2" ueber
    //  "S. 1/2" bis "p\u00e1gina 1".
    var format = String(settings.numberFormat || "").trim() ||
      I18n.t("doc", "pageOf", data.locale);
    return format.replace(/\{page\}/g, page).replace(/\{pages\}/g, pages);
  }

  //  Ein leeres Blatt. Das Kopfband steht nach DIN 5008 nur auf der ersten
  //  Seite; wer es trotzdem durchlaufen lassen will, schaltet es ein.
  function letterSheet(doc, data, header, page) {
    var sheet = doc.createElement("div");
    sheet.className = "cover-letter_wrapper" + (page > 1 ? " is-continued" : "");
    sheet.setAttribute("data-letter-page", String(page));

    if (header && (page === 1 || letterSettings(data).repeatHeader)) {
      sheet.appendChild(header.cloneNode(true));
    }

    var content = doc.createElement("div");
    content.className = "cover-letter-content";
    sheet.appendChild(content);
    return sheet;
  }

  //  Alle Textknoten eines Absatzes als eine durchgehende Zeichenkette, damit
  //  sich ein Offset in einen Punkt im Baum zurueckuebersetzen laesst.
  function textMap(root) {
    var map = { nodes: [], text: "", total: 0 };
    var walker = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
    var node;
    while ((node = walker.nextNode())) {
      map.nodes.push({ node: node, start: map.total });
      map.text += node.nodeValue;
      map.total += node.nodeValue.length;
    }
    return map;
  }

  function setRangeEnd(range, map, offset) {
    for (var i = map.nodes.length - 1; i >= 0; i--) {
      var entry = map.nodes[i];
      if (offset >= entry.start) {
        range.setEnd(entry.node,
          Math.min(offset - entry.start, entry.node.nodeValue.length));
        return true;
      }
    }
    return false;
  }

  /*  Teilt einen Absatz an der letzten Zeile, die noch in die Resthoehe
   *  passt. Gemessen wird am Satz selbst, nicht an der Zeichenzahl: wo seine
   *  Zeilen umbrechen, weiss nur der Browser. Gibt null zurueck, wenn sich
   *  das Teilen nicht lohnt – dann wandert der ganze Absatz weiter.
   */
  function splitLetterBlock(doc, node, room) {
    var paragraph = node.firstElementChild;
    if (!paragraph) return null;

    var map = textMap(paragraph);
    if (!map.total) return null;

    var range = doc.createRange();
    range.selectNodeContents(paragraph);
    var lines = range.getClientRects().length;
    if (lines < LETTER_MIN_LINES * 2) return null;

    //  Groesster Textoffset, dessen Zeilen alle noch oberhalb der Grenze
    //  bleiben. Der Rand des Bereichs waechst in Zeilenspruengen, deshalb
    //  findet die Halbierung genau die letzte passende Zeile.
    var top = node.getBoundingClientRect().top;
    var low = 0;
    var high = map.total;
    range.setStart(paragraph, 0);
    while (low < high) {
      var mid = Math.ceil((low + high) / 2);
      setRangeEnd(range, map, mid);
      if (range.getBoundingClientRect().bottom - top <= room) low = mid;
      else high = mid - 1;
    }
    if (!low) return null;

    //  Nicht mitten im Wort trennen. Ein einzelnes Wort, das laenger als die
    //  Resthoehe ist, gibt es nicht – dann steht low ohnehin am Wortanfang.
    var cut = low;
    while (cut > 0 && !/\s/.test(map.text.charAt(cut - 1))) cut--;
    if (!cut) cut = low;

    setRangeEnd(range, map, cut);
    var headLines = range.getClientRects().length;
    if (headLines < LETTER_MIN_LINES || lines - headLines < LETTER_MIN_LINES) return null;

    var head = node.cloneNode(false);
    var headParagraph = paragraph.cloneNode(false);
    headParagraph.appendChild(range.extractContents());
    head.appendChild(headParagraph);

    //  Der Rest faengt eine Seite an – ohne den Leerraum, an dem getrennt
    //  wurde, denn der stuende sonst als Einzug am Zeilenanfang.
    var first = paragraph.firstChild;
    if (first && first.nodeType === 3) {
      first.nodeValue = first.nodeValue.replace(/^\s+/, "");
    }

    node.parentNode.insertBefore(head, node);
    return { head: head, tail: node };
  }

  /*  Verteilt das Anschreiben auf Blaetter und gibt deren Zahl zurueck.
   *  Laeuft direkt nach dem Zeichnen, damit das Dokument fertig ist, bevor
   *  jemand die Seitenzahl liest oder druckt.
   */
  function paginateLetter(doc, data) {
    var letter = doc.querySelector(".cover-letter");
    if (!letter) return 0;

    var draft = letter.firstElementChild;
    var content = draft && draft.querySelector(".cover-letter-content");
    if (!content) return 0;

    var view = doc.defaultView || global;
    var header = draft.querySelector(".cover-letter-header");

    //  Waehrend gemessen wird, darf das Blatt wachsen – sonst schnitte die
    //  feste Hoehe genau das ab, was verteilt werden soll.
    draft.style.height = "auto";

    var wrapStyle = view.getComputedStyle(draft);
    var contentStyle = view.getComputedStyle(content);

    //  Unterkante des Textbereichs, gemessen ab Blattoberkante. Der untere
    //  Rand und der Abstand der Textspalte bleiben auf jeder Seite frei.
    var limit = LETTER_PAGE_HEIGHT -
      (parseFloat(wrapStyle.paddingBottom) || 0) -
      (parseFloat(contentStyle.paddingBottom) || 0) -
      (parseFloat(contentStyle.marginBottom) || 0);

    var sheetTop = draft.getBoundingClientRect().top;
    var items = [];
    var previousBottom = null;
    Array.prototype.forEach.call(content.children, function (node) {
      var rect = node.getBoundingClientRect();
      items.push({
        node: node,
        height: rect.height,
        //  Der Abstand zum Vorgaenger steckt in den Aussenabstaenden und
        //  gilt nur, solange beide auf derselben Seite stehen.
        gap: previousBottom === null ? 0 : rect.top - previousBottom,
        top: rect.top - sheetTop,
      });
      previousBottom = rect.bottom;
    });

    if (!items.length) {
      draft.style.height = "";
      return 1;
    }

    //  Wo der Text auf einem Folgeblatt beginnt, sagt das Folgeblatt selbst:
    //  ob dort ein Kopfband steht und wieviel Luft darueber bleibt, haengt an
    //  Einstellung und Stylesheet. Ein leeres Probeblatt beantwortet beides,
    //  ohne dass die Rechnung es zum zweiten Mal wissen muss.
    var probe = letterSheet(doc, data, header, 2);
    var mark = doc.createElement("div");
    probe.querySelector(".cover-letter-content").appendChild(mark);
    letter.appendChild(probe);
    var startNext = mark.getBoundingClientRect().top - probe.getBoundingClientRect().top;
    letter.removeChild(probe);

    var pages = [];
    var target = null;
    var cursor = 0;
    var fresh = true;

    function nextPage() {
      var sheet = letterSheet(doc, data, header, pages.length + 1);
      pages.push(sheet);
      target = sheet.querySelector(".cover-letter-content");
      cursor = pages.length === 1 ? items[0].top : startNext;
      fresh = true;
    }

    nextPage();

    var queue = items.slice();
    var guard = 0;
    while (queue.length && guard++ < 500) {
      var item = queue.shift();
      var gap = fresh ? 0 : item.gap;
      var room = limit - cursor - gap;

      if (item.height <= room) {
        target.appendChild(item.node);
        cursor += gap + item.height;
        fresh = false;
        continue;
      }

      var parts = splitLetterBlock(doc, item.node, room);
      if (parts) {
        target.appendChild(parts.head);
        nextPage();
        queue.unshift({
          node: parts.tail,
          height: parts.tail.getBoundingClientRect().height,
          gap: 0,
        });
        continue;
      }

      //  Passt auf kein Blatt und laesst sich nicht teilen – ein sehr hohes
      //  Bild etwa. Dann lieber ueberstehen lassen als eine leere Seite
      //  davorschieben.
      if (fresh) {
        target.appendChild(item.node);
        cursor += item.height;
        fresh = false;
        continue;
      }

      nextPage();
      queue.unshift(item);
    }

    letter.removeChild(draft);
    pages.forEach(function (sheet, index) {
      var label = letterPageLabel(data, index + 1, pages.length);
      if (label) {
        var number = doc.createElement("div");
        number.className = "cover-letter-page-number";
        number.textContent = label;
        sheet.appendChild(number);
      }
      letter.appendChild(sheet);
    });

    return pages.length;
  }

  /* -------------------------------------------------------- Maschinenfassung */

  function buildAts(data) {
    var mode = data.ats.mode;
    if (mode === "off") return "";

    var text = Ats.effectiveText(data);
    if (!text.trim()) return "";

    if (mode === "hidden") {
      // Bewusst schlichtes, unsichtbares Textfeld – siehe Warnung in ats.js.
      return '<div class="ats-hidden" aria-hidden="true">' + nl2br(text) + "</div>";
    }

    var blocks = data.ats.custom
      ? '<pre class="ats-raw">' + esc(text) + "</pre>"
      : Ats.buildBlocks(data).map(function (block) {
          return '<section class="ats-block"><h2>' + esc(block.title) + "</h2><ul>" +
            block.lines.map(function (line) { return "<li>" + nl2br(line) + "</li>"; }).join("") +
            "</ul></section>";
        }).join("");

    return '<div class="ats-appendix"><div class="ats-appendix_wrapper">' +
      "<h1>" + esc(I18n.t("doc", "atsHeading", data.locale)) + "</h1>" +
      '<p class="ats-intro">' + esc(I18n.t("doc", "atsIntro", data.locale)) + "</p>" +
      blocks + "</div></div>";
  }

  /* ------------------------------------------------------------ Hauptrender */

  function groupEvents(data) {
    var grouped = {};
    (data.sections || []).forEach(function (section) { grouped[section.id] = []; });

    (data.events || []).forEach(function (event) {
      var id = grouped[event.sectionId] ? event.sectionId : (data.sections[0] || {}).id;
      if (grouped[id]) grouped[id].push(event);
    });

    // Innerhalb einer Sektion immer aufsteigend rechnen; die Anzeigerichtung
    // uebernimmt danach das Flex-Layout.
    Object.keys(grouped).forEach(function (id) {
      grouped[id].sort(Dates.compareStart);
    });
    return grouped;
  }

  function documentTitle(data) {
    var name = String(data.contact.name || "").trim();
    //  Mit Anschreiben ist es eine Bewerbung, kein Lebenslauf allein – und
    //  der Dateiname soll das sagen.
    var letter = data.settings && data.settings.showCoverLetter;
    var kind = I18n.t("doc", letter ? "applicationTitle" : "cvTitle", data.locale);
    return name ? kind + " – " + name : kind;
  }

  //  Zwei Blattmasse. Mehr braucht ein Lebenslauf nicht: A4 ueberall,
  //  Letter in Nordamerika. Die Masse stehen als Variablen am <html> und
  //  zusaetzlich in einer @page-Regel – die versteht keine Variablen,
  //  entscheidet aber darueber, was der Druckdialog anbietet.
  var PAGE_SIZES = {
    a4: { width: "21cm", height: "29.7cm", css: "A4", heightPx: (29.7 / 2.54) * 96 },
    letter: { width: "21.59cm", height: "27.94cm", css: "letter", heightPx: 11 * 96 },
  };

  function pageSize(data) {
    return PAGE_SIZES[(data.settings && data.settings.pageSize) || "a4"] || PAGE_SIZES.a4;
  }

  function applyPageSize(doc, data) {
    var size = pageSize(data);
    var root = doc.documentElement;
    root.style.setProperty("--page-width", size.width);
    root.style.setProperty("--page-height", size.height);

    var node = doc.getElementById("rickcv-page");
    if (!node) {
      node = doc.createElement("style");
      node.id = "rickcv-page";
      doc.head.appendChild(node);
    }
    var rule = "@page { size: " + size.css + "; margin: 0; }";
    if (node.textContent !== rule) node.textContent = rule;
  }

  /*  Echte Blaetter statt eines wachsenden Bogens.
   *
   *  Gezeichnet wird zuerst ein Blatt mit allem darauf. Dann wird gemessen:
   *  was unter die Blattkante geraet, zieht mitsamt allem Folgenden auf ein
   *  neues Blatt um – Spalte fuer Spalte, Block fuer Block. Ein Block wird
   *  dabei nie zerschnitten: eine Station, ein Kenntnisblock, ein Absatz
   *  gehoeren zusammen.
   *
   *  Ein neues Blatt entsteht nur, wenn wirklich etwas umziehen muss, und
   *  der erste Block eines Blattes bleibt immer stehen – sonst entstuende
   *  ein leeres Blatt davor.
   */
  function paginateResume(doc, data) {
    var host = doc.querySelector("#CV");
    if (!host) return 1;

    var sheets = Array.prototype.slice.call(host.querySelectorAll(".resume_wrapper"));
    if (!sheets.length) return 1;
    if ((data.settings.pageMode || "flow") !== "flow") return sheets.length;

    var view = doc.defaultView || global;
    var height = pageSize(data).heightPx;
    var guard = 0;

    function spread(from) {
      for (var index = from; index < sheets.length && guard++ < 16; index++) {
        var extra = moveOverflow(doc, data, sheets[index], view, height);
        if (!extra) continue;
        host.insertBefore(extra, sheets[index].nextSibling);
        sheets.splice(index + 1, 0, extra);
      }
    }

    spread(0);

    //  Die Fusszeilen gehoeren ans Ende des Dokuments. Sie umzuhaengen kann
    //  das letzte Blatt wieder zum Ueberlaufen bringen – also danach noch
    //  einmal von dort aus verteilen.
    moveFooters(data, sheets);
    spread(sheets.length - 1);
    moveFooters(data, sheets);
    pullBack(doc, data, sheets, view, height);
    finishSheets(doc, data, sheets);

    //  Beim Aufraeumen kann ein leeres Blatt wegfallen – dann zieht die
    //  Fussleiste auf ein volleres Blatt zurueck und braucht dort Platz, den
    //  vorher die Rechnung fuer das andere Blatt hatte. Also noch einmal
    //  hinsehen und notfalls das letzte Stueck weiterschieben.
    var again = sheets.length;
    spread(sheets.length - 1);
    if (sheets.length !== again) finishSheets(doc, data, sheets);

    return sheets.length;
  }

  //  Die beiden Spalten eines Blattes, jede mit ihrem eigenen Fluss.
  function columnsOf(sheet) {
    return [
      { key: "main", node: sheet.querySelector('[data-column="main"]') },
      { key: "side", node: sheet.querySelector('[data-column="sidebar"] .resume_bottom') },
    ].filter(function (part) { return part.node; });
  }

  function targetColumn(sheet, key) {
    if (key === "main") return sheet.querySelector('[data-column="main"]');
    return sheet.querySelector('[data-column="sidebar"] .resume_bottom') ||
      sheet.querySelector('[data-column="main"]');
  }

  //  Was am unteren Rand mitlaeuft und deshalb Platz braucht: die
  //  Linkleisten und die Seitenzahl. Sie stehen ausserhalb des Flusses,
  //  wuerden aber vom Inhalt hinausgedrueckt – sichtbar als Fussleiste, die
  //  unter der Blattkante klebt.
  function reservedHeight(sheet, key) {
    var node = key === "main"
      ? sheet.querySelector(".resume-column-bottom")
      : sheet.querySelector(".resume-link-footer-left");
    if (!node) return 0;
    var rect = node.getBoundingClientRect();
    return rect.height ? rect.height + 8 : 0;
  }

  function moveOverflow(doc, data, sheet, view, height) {
    var top = sheet.getBoundingClientRect().top;
    var next = null;

    columnsOf(sheet).forEach(function (part) {
      var style = view.getComputedStyle(part.node);
      //  Der untere Rand der Spalte bleibt frei: dort endet das Papier,
      //  nicht erst an der Blattkante.
      var limit = top + height - (parseFloat(style.paddingBottom) || 0) -
        reservedHeight(sheet, part.key);

      var blocks = Array.prototype.filter.call(part.node.children, function (node) {
        return !node.classList.contains("resume-column-bottom");
      });
      if (!blocks.length) return;

      //  Erst alles messen, dann verschieben: jeder Umzug verschiebt die
      //  Nachbarn.
      var bottoms = blocks.map(function (node) {
        return node.getBoundingClientRect().bottom;
      });

      var cut = -1;
      for (var i = 0; i < blocks.length; i++) {
        if (bottoms[i] > limit + 1) { cut = i; break; }
      }
      if (cut === -1) return;
      //  Ein Block, der fuer sich schon zu hoch ist, bleibt auf diesem Blatt
      //  und laeuft ueber – ein leeres Blatt davor waere schlimmer.
      if (cut === 0) cut = 1;
      if (cut >= blocks.length) return;

      next = next || newSheet(doc, data, sheet);
      var target = targetColumn(next, part.key);
      for (var j = cut; j < blocks.length; j++) target.appendChild(blocks[j]);
    });

    return next;
  }

  //  Eine Wiederholung gehoert zu ihrem Blatt (Kopfzeile, Kontakt, Foto) und
  //  darf beim Zurueckholen nicht als Inhalt gelten.
  function repeat(node) {
    node.setAttribute("data-repeat", "1");
    return node;
  }

  //  Ein leeres Blatt nach dem Vorbild des ersten: gleiche Spalten, gleiche
  //  Klassen. Foto und Kopfzeile erscheinen nur wieder, wenn es so
  //  eingestellt ist – sonst faengt das Folgeblatt direkt mit dem Inhalt an.
  function newSheet(doc, data, like) {
    var sheet = like.cloneNode(false);
    sheet.removeAttribute("style");

    var page2 = data.settings.page2 || {};
    var main = like.querySelector('[data-column="main"]');
    var newMain = main.cloneNode(false);

    //  Ohne Seitenspalte nimmt der Hauptteil das ganze Blatt. Die Bloecke
    //  der Spalte laufen dann dort weiter – sie muessen ja irgendwo hin.
    if (page2.sidebar === "none") {
      sheet.setAttribute("data-sidebar", "none");
      newMain.style.width = "100%";

      //  Ohne Spalte hat der Kontaktblock keinen Platz mehr neben dem Text –
      //  wer ihn wiederholt haben will, bekommt ihn hier im Hauptteil.
      if (page2.repeatContact) {
        var moved = like.querySelector('[data-block="contact"]');
        if (moved) newMain.appendChild(repeat(moved.cloneNode(true)));
      }
    } else {
      var side = like.querySelector('[data-column="sidebar"]');
      var newSide = side.cloneNode(false);

      if (page2.repeatPhoto) {
        var photo = side.querySelector(".resume_image");
        if (photo) newSide.appendChild(repeat(photo.cloneNode(true)));
      }

      var bottom = side.querySelector(".resume_bottom");
      var newBottom = bottom ? bottom.cloneNode(false) : doc.createElement("div");

      //  Die Kontaktangaben auf jedem Blatt: ein einzelnes Blatt soll auch
      //  dann zuzuordnen sein, wenn es aus der Mappe faellt.
      if (page2.repeatContact) {
        var contact = like.querySelector('[data-block="contact"]');
        if (contact) newBottom.appendChild(repeat(contact.cloneNode(true)));
      }

      newSide.appendChild(newBottom);
      sheet.appendChild(newSide);
    }

    if (page2.repeatHeader) {
      var namerole = main.querySelector('[data-block="namerole"]');
      if (namerole) {
        var copy = repeat(namerole.cloneNode(true));
        copy.classList.add("resume_namerole-repeat");
        newMain.appendChild(copy);
      }
    }

    sheet.appendChild(newMain);
    return sheet;
  }

  //  Auf welchem Blatt eine Fussleiste steht, sagt ihre Einstellung:
  //  "last" (Vorgabe), "all", "1" oder "2". Bei einem Blatt ist die Frage
  //  ohnehin beantwortet.
  function footerTargets(setting, count) {
    var where = String(setting || "last");
    if (where === "all") {
      var all = [];
      for (var i = 0; i < count; i++) all.push(i);
      return all;
    }
    if (where === "1") return [0];
    if (where === "2") return count > 1 ? [1] : [count - 1];
    return [count - 1];
  }

  function placeFooter(sheets, node, selector, setting, column) {
    if (!node) return;
    var targets = footerTargets(setting, sheets.length);

    //  Was auf anderen Blaettern liegt, verschwindet – sonst haette man
    //  nach einem Wechsel der Einstellung zwei davon.
    sheets.forEach(function (sheet) {
      var existing = sheet.querySelector(selector);
      if (existing && existing !== node) existing.parentNode.removeChild(existing);
    });

    targets.forEach(function (index, position) {
      var host = sheets[index].querySelector(column) ||
        sheets[index].querySelector('[data-column="main"]');
      if (!host) return;
      host.appendChild(position === 0 ? node : node.cloneNode(true));
    });
  }

  function moveFooters(data, sheets) {
    if (sheets.length < 2) return;

    var footers = data.footers || {};
    placeFooter(sheets, sheets[0].querySelector(".resume-column-bottom"),
      ".resume-column-bottom", (footers.right || {}).page, '[data-column="main"]');
    placeFooter(sheets, sheets[0].querySelector(".resume-link-footer-left"),
      ".resume-link-footer-left", (footers.left || {}).page, '[data-column="sidebar"]');
  }

  //  Die Gegenrichtung zu moveOverflow: was auf dem naechsten Blatt steht und
  //  hier noch Platz haette, kommt zurueck. Gebraucht wird das, weil beim
  //  ersten Durchgang noch die Fussleiste auf Blatt eins liegt und Platz
  //  beansprucht – zieht sie danach ans Ende, bleibt eine Luecke, und ein
  //  Block, der nur um zwanzig Punkte nicht passte, haette ein fast leeres
  //  zweites Blatt fuer sich.
  function pullBack(doc, data, sheets, view, height) {
    for (var index = 0; index < sheets.length - 1; index++) {
      var sheet = sheets[index];
      var next = sheets[index + 1];
      var top = sheet.getBoundingClientRect().top;

      columnsOf(sheet).forEach(function (part) {
        var source = targetColumn(next, part.key);
        if (!source || source === part.node) return;

        var style = view.getComputedStyle(part.node);
        var room = top + height - (parseFloat(style.paddingBottom) || 0);
        var limit = room - reservedHeight(sheet, part.key);

        //  Holt man das letzte Stueck vom naechsten Blatt, faellt jenes weg –
        //  und die Fussleiste kommt hierher zurueck. Dann muss ihr Platz
        //  schon vorher frei bleiben, sonst steht sie nachher unter der Kante.
        var lastLimit = room - Math.max(reservedHeight(sheet, part.key),
                                        reservedHeight(next, part.key));

        for (var guard = 0; guard < 24; guard++) {
          var movable = Array.prototype.filter.call(source.children, function (node) {
            return !node.classList.contains("resume-column-bottom") &&
                   node.getAttribute("data-repeat") !== "1";
          });
          var block = movable[0];
          if (!block) return;

          part.node.appendChild(block);
          //  Zwei Bedingungen: der Block bleibt ueber der Grenze, und die
          //  Spalte selbst waechst nicht ueber die Blattkante hinaus – bei
          //  einspaltigen Themes stehen Kopfblock und Hauptteil untereinander,
          //  da traegt die Spalte ihren eigenen Rand mit.
          var edge = sheet.getBoundingClientRect().bottom;
          var fits = block.getBoundingClientRect().bottom <=
            (movable.length === 1 ? lastLimit : limit) + 1 &&
            part.node.getBoundingClientRect().bottom <= edge + 1;
          if (!fits) {
            //  Zurueck an seinen Platz: vor alles, was dort schon steht,
            //  aber hinter die Wiederholungen des Blattes.
            var after = Array.prototype.filter.call(source.children, function (node) {
              return node.getAttribute("data-repeat") === "1";
            }).pop();
            if (after) source.insertBefore(block, after.nextSibling);
            else source.insertBefore(block, source.firstChild);
            return;
          }
        }
      });
    }
  }

  //  Nacharbeit: Seitenzahlen auf jedes Blatt, leere Blaetter weg.
  function finishSheets(doc, data, sheets) {
    var host = sheets[0].parentNode;

    //  Ein Blatt, auf dem nichts gelandet ist, wird wieder entfernt.
    for (var i = sheets.length - 1; i > 0; i--) {
      var empty = columnsOf(sheets[i]).every(function (part) {
        return !Array.prototype.some.call(part.node.children, function (node) {
          return !node.classList.contains("resume-column-bottom");
        });
      });
      if (!empty) continue;
      host.removeChild(sheets[i]);
      sheets.splice(i, 1);
    }

    moveFooters(data, sheets);

    sheets.forEach(function (sheet, index) {
      sheet.setAttribute("data-page", String(index + 1));

      var existing = sheet.querySelector(".resume-page-number");
      if (existing) existing.parentNode.removeChild(existing);
      if (sheets.length < 2 || !data.settings.page2.pageNumbers) return;

      var main = sheet.querySelector('[data-column="main"]');
      var box = main.querySelector(".resume-column-bottom");
      if (!box) {
        box = doc.createElement("div");
        box.className = "resume-column-bottom";
        main.appendChild(box);
      }

      var number = doc.createElement("div");
      number.className = "resume-page-number";
      number.textContent = I18n.t("doc", "pageOf", data.locale)
        .replace("{page}", index + 1).replace("{pages}", sheets.length);
      box.appendChild(number);
    });
  }

  //  Fassung des DOM-Vertrags. Sie steht am <body> und in themes/CONTRACT.md;
  //  wer sie erhoeht, hat Klassennamen oder Haken geaendert.
  var CONTRACT = 1;

  //  Ein Theme ist nichts als CSS, das hinter dem Stylesheet des Dokuments
  //  liegt. Es reist im Dokument mit, deshalb wirkt es auch dann, wenn
  //  cv.html direkt geoeffnet wird – ohne Baukasten drumherum.
  //  Mitgeliefert oder eigen? Beides traegt denselben Namen am <body>,
  //  damit ein Theme sich darauf beziehen kann – noetig ist es nicht.
  function themeSlug(data) {
    var theme = data.theme || {};
    if (theme.slug) return theme.slug;
    return theme.css ? "custom" : (data.settings.template || "clean");
  }

  function applyTheme(doc, data) {
    var theme = data.theme || {};
    var css = global.RickCVThemes
      ? global.RickCVThemes.resolve(theme)
      : (typeof theme.css === "string" ? theme.css : "");
    var node = doc.getElementById("rickcv-theme");

    if (!css) {
      if (node) node.parentNode.removeChild(node);
      doc.body.removeAttribute("data-theme-name");
      return;
    }

    if (!node) {
      node = doc.createElement("style");
      node.id = "rickcv-theme";
      doc.head.appendChild(node);
    }
    //  In der oberen Ebene: damit gewinnt jede Theme-Regel gegen die
    //  Grundstile, ohne dass sie deren Selektoren nachbauen muss.
    var layered = "@layer theme {\n" + css + "\n}";
    if (node.textContent !== layered) node.textContent = layered;
    doc.body.setAttribute("data-theme-name", theme.name || "eigenes");
  }

  //  Wieviele Blaetter das Anschreiben zuletzt gebraucht hat. Der Baukasten
  //  warnt damit, sobald es mehr als eines ist.
  var letterPages = 0;

  //  Wieviele Blaetter der Lebenslauf zuletzt gebraucht hat.
  var resumeSheets = 1;

  //  Alle Stationen einer Zeitleiste sollen ihr Datum in derselben Breite
  //  tragen. Themes mit stehendem Datum geben jeder Station ein eigenes
  //  Raster – "05/23 – heute" ist dort breiter als "09/15 – 07/21", und der
  //  Eintrag daneben ruecke ein. Gemessen statt geraten, weil die Laenge an
  //  der Sprache, am Datumsformat und an der Schrift haengt.
  function sizeDateColumn(doc) {
    var root = doc.documentElement;
    var dates = doc.querySelectorAll("#CV .event .date");
    if (!dates.length) {
      root.style.removeProperty("--date-column");
      return;
    }

    //  Erst freigeben, sonst misst man die zuletzt gesetzte Breite nach.
    root.style.setProperty("--date-column", "max-content");

    var widest = 0;
    Array.prototype.forEach.call(dates, function (node) {
      var width = node.getBoundingClientRect().width;
      if (width > widest) widest = width;
    });

    root.style.setProperty("--date-column", Math.ceil(widest) + "px");
  }

  //  Die Zeitleiste einer Kategorie. Ihre id kommt aus dem Dokument und
  //  gehoert deshalb nicht in einen Selektor: ein Anfuehrungszeichen darin
  //  liesse querySelector werfen.
  function timelineOf(host, id) {
    var nodes = host.querySelectorAll("[data-timeline]");
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getAttribute("data-timeline") === String(id)) return nodes[i];
    }
    return null;
  }

  //  Jeder Durchgang zaehlt hoch. Die Linien werden erst im naechsten Bild
  //  gezeichnet; kommt vorher schon der naechste Durchgang, gehoert das
  //  Bild ihm – sonst stuenden die Linien doppelt oder an Stationen, die es
  //  nicht mehr gibt.
  var generation = 0;

  /*  Eine Kenntnis, deren Name in ihrer Spalte umbricht, bekommt die ganze
   *  Zeile. Vorher quetschte sich "Projektmanagement nach PRINCE2" in eine
   *  halbe Spalte und brach mitten im Wort, waehrend daneben Platz war. Ob
   *  ein Name umbricht, haengt an Schrift, Groesse und Theme – also wird es
   *  gemessen, nicht an der Zeichenzahl geraten. Themes erkennen solche
   *  Eintraege an data-wide (themes/CONTRACT.md).
   */
  function markWideSkills(doc) {
    var names = doc.querySelectorAll('[data-block="skills"] .skill-description');
    Array.prototype.forEach.call(names, function (name) {
      var range = doc.createRange();
      range.selectNodeContents(name);
      var tops = {};
      Array.prototype.forEach.call(range.getClientRects(), function (rect) {
        if (rect.width) tops[Math.round(rect.top)] = true;
      });
      if (Object.keys(tops).length > 1) name.parentNode.setAttribute("data-wide", "");
    });
  }

  /*  Die Stufe im Sprachbalken. Passt sie nicht in die Fuellung – "basic
   *  (A2)" bei einem Drittel –, brach sie frueher darin um und wurde
   *  abgeschnitten. Jetzt steht sie gleich hinter der Fuellung, in der
   *  freien Spur des Balkens und in Schriftfarbe: noch im Balken, wie
   *  eingestellt, und ganz lesbar. Themes erkennen das an data-level.
   */
  //
  //  Passt sie weder hinein noch dahinter – "Muttersprache" bei voller
  //  Fuellung in einem schmalen Balken –, werden die Balken des Blocks
  //  breiter, soweit die Zeile neben dem Sprachnamen Platz hat. Alle gleich
  //  breit, sonst liessen sich die Stufen nicht mehr vergleichen.
  function fitLanguageLevels(doc) {
    var view = doc.defaultView || global;
    Array.prototype.forEach.call(doc.querySelectorAll('[data-block="languages"]'), function (block) {
      var fills = Array.prototype.slice.call(block.querySelectorAll(".language_bar span"));
      if (!fills.length) return;
      fills.forEach(function (fill) {
        fill.closest(".language_bar").removeAttribute("data-level");
        fill.parentNode.style.width = "";
      });

      //  Allein geoeffnet verkleinert sich cv.html selbst (transform). Was
      //  getBoundingClientRect misst, ist dann verkleinert, die Breite, die
      //  hier gesetzt wird, nicht – also in Satz-Pixel zurueckrechnen.
      var first = fills[0].parentNode;
      var scale = first.offsetWidth ? first.getBoundingClientRect().width / first.offsetWidth : 1;
      var size = function (rect) { return rect.width / (scale || 1); };

      var needs = fills.map(function (fill) { return levelFit(doc, view, fill, size); });
      var wanted = Math.max.apply(null, needs.map(function (need) { return need.width || 0; }));
      if (wanted > 0) {
        var room = Math.min.apply(null, fills.map(function (fill) { return widestBar(doc, view, fill, size); }));
        var width = Math.min(wanted, room);
        if (width > first.offsetWidth + 0.5) {
          fills.forEach(function (fill) { fill.parentNode.style.width = width.toFixed(2) + "px"; });
          needs = fills.map(function (fill) { return levelFit(doc, view, fill, size); });
        }
      }

      fills.forEach(function (fill, index) {
        if (needs[index].outside) fill.closest(".language_bar").setAttribute("data-level", "outside");
      });
    });
  }

  //  Fuer eine Stufe: passt sie in die Fuellung, dahinter in die freie Spur,
  //  oder wie breit muesste der Balken dafuer sein?
  function levelFit(doc, view, fill, size) {
    if (!fill.textContent.trim()) return {};
    //  Gemessen am Text selbst: die Fuellung ist ein Flex-Kasten in
    //  umgekehrter Richtung, dort laeuft Ueberstehendes nach links hinaus,
    //  und scrollWidth sieht davon nichts.
    var range = doc.createRange();
    range.selectNodeContents(fill);
    var text = size(range.getBoundingClientRect());
    var style = view.getComputedStyle(fill);
    //  Der Innenabstand gehoert dazu: ein Theme, das die Stufe einrueckt
    //  (Einstieg), hat in der Fuellung so viel weniger Platz.
    var padding = parseFloat(style.paddingLeft) || 0;
    var before = padding + (parseFloat(style.textIndent) || 0);
    //  Rechts so viel Luft wie links, sonst klebt die Stufe am Ende der Fuellung.
    var after = Math.max(parseFloat(style.paddingRight) || 0, padding, 2);
    var gap = 0.3 * (parseFloat(style.fontSize) || 10) + 1;
    var filled = size(fill.getBoundingClientRect());
    var bar = size(fill.parentNode.getBoundingClientRect());
    if (!bar) return {};
    var share = filled / bar;

    if (text <= filled - before - after + 0.5) return {};
    //  Dahinter steht sie ab der Kante der Fuellung, um den Innenabstand
    //  und eine kleine Luecke versetzt (styles.css, data-level="outside").
    if (text <= bar - filled - padding - gap) return { outside: true };

    var inside = share > 0 ? (text + before + after + 1) / share : Infinity;
    var behind = share < 1 ? (text + padding + gap) / (1 - share) : Infinity;
    return { width: Math.min(inside, behind) };
  }

  //  Wie breit der Balken hoechstens werden darf: so breit, wie er ist, plus
  //  was die Zeile neben dem Namen der Sprache noch frei hat.
  function widestBar(doc, view, fill, size) {
    var p = fill.parentNode;
    var bar = fill.closest(".language_bar");
    var row = bar.closest(".language_list");
    var name = row && row.querySelector(".language_left");
    var now = size(p.getBoundingClientRect());
    if (!row || !name) return now;
    var rowStyle = view.getComputedStyle(row);
    var nameStyle = view.getComputedStyle(name);
    var range = doc.createRange();
    range.selectNodeContents(name);
    var used = size(range.getBoundingClientRect()) +
      (parseFloat(nameStyle.paddingLeft) || 0) + (parseFloat(nameStyle.paddingRight) || 0) +
      (parseFloat(nameStyle.marginLeft) || 0) + (parseFloat(nameStyle.marginRight) || 0);
    var inner = size(row.getBoundingClientRect()) -
      (parseFloat(rowStyle.paddingLeft) || 0) - (parseFloat(rowStyle.paddingRight) || 0);
    var extra = size(bar.getBoundingClientRect()) - now;
    return Math.max(now, inner - used - extra - 1);
  }

  function render(doc, data) {
    var mine = ++generation;
    var grouped = groupEvents(data);
    applyStyle(doc, data);

    // Der Titel wird von Chrome als PDF-Titel und als Dateiname uebernommen.
    doc.title = documentTitle(data);

    var host = doc.querySelector(".document");
    if (!host) {
      host = doc.createElement("div");
      host.className = "document";
      doc.body.appendChild(host);
    }

    //  Jede Seite ist ein eigenes Blatt im DOM. Das macht die Zuordnung
    //  eindeutig und laesst Chrome an genau diesen Stellen umbrechen, statt
    //  den Umbruch aus der Hoehe zu raten.
    var pages = pageCount(data);
    var sheets = "";
    for (var page = 1; page <= pages; page++) {
      sheets += '<div class="resume_wrapper" data-page="' + page + '">' +
        buildSidebar(data, page, pages) +
        buildMain(data, grouped, page, pages) + "</div>";
    }

    host.innerHTML =
      '<div id="CV">' + sheets + "</div>" +
      (data.settings.showCoverLetter ? buildCoverLetter(data) : "") +
      buildAts(data);

    //  Sofort und nicht erst im naechsten Bild: wer gleich nach dem Zeichnen
    //  druckt oder die Seitenzahl liest, soll das fertige Dokument sehen.
    LETTER_PAGE_HEIGHT = pageSize(data).heightPx;
    letterPages = paginateLetter(doc, data);

    var direction = data.settings.reverseTimeline ? "column-reverse" : "column";
    (data.sections || []).forEach(function (section) {
      var timeline = timelineOf(host, section.id);
      if (timeline) timeline.style.flexDirection = direction;
      fillTimeline(doc, grouped[section.id] || [], timeline, data);
    });

    sizeDateColumn(doc);
    markWideSkills(doc);
    fitLanguageLevels(doc);
    resumeSheets = paginateResume(doc, data);

    (doc.defaultView || global).requestAnimationFrame(function () {
      if (mine !== generation) return;
      (data.sections || []).forEach(function (section) {
        drawLines(doc, grouped[section.id] || [], timelineOf(host, section.id), data);
      });
      if (typeof data.onRendered === "function") data.onRendered();
    });
  }

  global.RickCVRender = {
    documentTitle: documentTitle,
    CONTRACT: CONTRACT,
    pageHeightPx: function (data) { return pageSize(data).heightPx; },
    resumeSheets: function () { return resumeSheets; },
    render: render,
    fonts: Object.keys(FONT_STACK),
    documentTitle: documentTitle,
    letterPages: function () { return letterPages; },
  };
})(typeof window !== "undefined" ? window : this);
