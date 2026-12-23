(function () {
  "use strict";

  var STORAGE_KEY = "ocena.dziennik.v1";
  var THRESHOLDS = [0.5, 0.51, 0.75];
  var PRESETS = [
    { note: "odpowiedź", weight: 1 },
    { note: "kartkówka", weight: 1 },
    { note: "sprawdzian", weight: 2 },
    { note: "praca klasowa", weight: 3 }
  ];

  function emptyState() {
    return { threshold: 0.75, attendanceMin: 50, subjects: [] };
  }

  function uid(prefix) {
    var rnd = (typeof crypto !== "undefined" && crypto.randomUUID)
      ? crypto.randomUUID()
      : String(Date.now()) + Math.random().toString(16).slice(2);
    return prefix + rnd;
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function ceilToHundredth(n) {
    var up = Math.ceil(n * 100 - 1e-8) / 100;
    return round2(up);
  }

  function weightedAverage(grades) {
    var sum = 0;
    var weight = 0;
    var i;
    for (i = 0; i < grades.length; i++) {
      sum += grades[i].value * grades[i].weight;
      weight += grades[i].weight;
    }
    if (weight <= 0) return null;
    return sum / weight;
  }

  function proposedGrade(avg, threshold) {
    var g;
    if (avg == null || !isFinite(avg)) return null;
    for (g = 6; g >= 2; g--) {
      if (avg + 1e-9 >= (g - 1) + threshold) return g;
    }
    return 1;
  }

  function requiredValue(grades, targetAvg, nextWeight) {
    var sum = 0;
    var weight = 0;
    var i;
    if (!(nextWeight > 0)) return null;
    for (i = 0; i < grades.length; i++) {
      sum += grades[i].value * grades[i].weight;
      weight += grades[i].weight;
    }
    return (targetAvg * (weight + nextWeight) - sum) / nextWeight;
  }

  function attendanceRoom(lessons, absences, minPercent) {
    var maxMiss;
    if (!(lessons > 0) || absences < 0 || absences > lessons) return null;
    maxMiss = Math.floor(lessons * (1 - minPercent / 100) + 1e-9);
    return {
      percent: ((lessons - absences) / lessons) * 100,
      present: lessons - absences,
      maxMiss: maxMiss,
      left: maxMiss - absences
    };
  }

  function summarize(subjects, threshold) {
    var avgs = [];
    var props = [];
    var lessons = 0;
    var absences = 0;
    var gaps = [];
    var i;
    var avg;
    var prop;
    var target;
    for (i = 0; i < subjects.length; i++) {
      avg = weightedAverage(subjects[i].grades);
      if (avg != null) {
        avgs.push(avg);
        prop = proposedGrade(avg, threshold);
        props.push(prop);
        if (prop < 6) {
          target = prop + threshold;
          gaps.push({
            name: subjects[i].name || "Przedmiot",
            to: prop + 1,
            gap: target - avg
          });
        }
      }
      if (subjects[i].lessons > 0 && subjects[i].absences >= 0 && subjects[i].absences <= subjects[i].lessons) {
        lessons += subjects[i].lessons;
        absences += subjects[i].absences;
      }
    }
    gaps.sort(function (a, b) { return a.gap - b.gap; });
    return {
      running: avgs.length ? avgs.reduce(function (a, b) { return a + b; }, 0) / avgs.length : null,
      proposed: props.length ? props.reduce(function (a, b) { return a + b; }, 0) / props.length : null,
      attendance: lessons > 0 ? ((lessons - absences) / lessons) * 100 : null,
      counted: avgs.length,
      closest: gaps.length ? gaps[0] : null
    };
  }

  function advice(grades, threshold, nextWeight) {
    var avg = weightedAverage(grades);
    var prop;
    var need;
    var shown;
    var maxAvg;
    if (avg == null) return "Dodaj ocenę, żeby policzyć średnią.";
    if (!(nextWeight > 0)) return "Podaj wagę większą od zera.";
    prop = proposedGrade(avg, threshold);
    if (prop >= 6) return "Średnia " + fmtAvg(avg) + " to już propozycja 6.";
    need = requiredValue(grades, prop + threshold, nextWeight);
    if (need <= 1) {
      return "Do propozycji " + (prop + 1) + " wystarczy nawet ocena 1 przy wadze " + fmtWeight(nextWeight) + ".";
    }
    shown = ceilToHundredth(need);
    if (shown > 6) {
      maxAvg = weightedAverage(grades.concat([{ value: 6, weight: nextWeight }]));
      return "Do propozycji " + (prop + 1) + " nie wystarczy nawet 6. Średnia byłaby " + fmtAvg(maxAvg) + ".";
    }
    return "Do propozycji " + (prop + 1) + " następna ocena o wadze " + fmtWeight(nextWeight) + " musi mieć co najmniej " + fmtGrade(shown) + ".";
  }

  function fmtAvg(n) {
    return n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtGrade(n) {
    var r = round2(n);
    if (Math.abs(r - Math.round(r)) < 1e-9) return String(Math.round(r));
    return r.toLocaleString("pl-PL", { maximumFractionDigits: 2 });
  }

  function fmtWeight(n) {
    return fmtGrade(n);
  }

  function fmtPercent(n) {
    return n.toLocaleString("pl-PL", { maximumFractionDigits: 1 }) + "%";
  }

  function clampGrade(n) {
    if (!isFinite(n)) return null;
    var r = round2(n);
    if (r < 1 || r > 6) return null;
    return r;
  }

  function clampWeight(n) {
    if (!isFinite(n)) return null;
    var r = round2(n);
    if (r < 0.25 || r > 20) return null;
    return r;
  }

  function parseNum(str) {
    if (typeof str !== "string") return NaN;
    var t = str.trim().replace(/\s/g, "").replace(",", ".");
    if (!t) return NaN;
    return Number(t);
  }

  function parseLessons(str) {
    var n = parseNum(str);
    if (!isFinite(n) || n < 0 || n > 2000 || Math.abs(n - Math.round(n)) > 1e-9) return null;
    return Math.round(n);
  }

  function cleanText(value, max) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
  }

  function normalizeSubject(raw) {
    if (!raw || typeof raw !== "object") return null;
    var grades = Array.isArray(raw.grades) ? raw.grades : [];
    var lessons = Number(raw.lessons);
    var absences = Number(raw.absences);
    var nextWeight = clampWeight(Number(raw.nextWeight));
    var subject = {
      id: cleanText(raw.id, 80) || uid("s_"),
      name: cleanText(raw.name, 80) || "Przedmiot",
      lessons: isFinite(lessons) && lessons >= 0 && lessons <= 2000 ? Math.round(lessons) : 0,
      absences: isFinite(absences) && absences >= 0 && absences <= 2000 ? Math.round(absences) : 0,
      nextWeight: nextWeight || 1,
      note: cleanText(raw.note, 40),
      grades: []
    };
    grades.slice(0, 80).forEach(function (g) {
      var value = clampGrade(Number(g && g.value));
      var weight = clampWeight(Number(g && g.weight));
      if (value == null || weight == null) return;
      subject.grades.push({
        id: cleanText(g.id, 80) || uid("g_"),
        value: value,
        weight: weight,
        note: cleanText(g && g.note, 40)
      });
    });
    return subject;
  }

  function normalize(data) {
    var base = emptyState();
    var threshold = Number(data && data.threshold);
    var min = Number(data && data.attendanceMin);
    var subjects = data && Array.isArray(data.subjects) ? data.subjects : [];
    if (THRESHOLDS.indexOf(threshold) !== -1) base.threshold = threshold;
    if (isFinite(min) && min >= 0 && min <= 100) base.attendanceMin = Math.round(min);
    base.subjects = subjects.slice(0, 40).map(normalizeSubject).filter(Boolean);
    return base;
  }

  function exampleSubjects() {
    return [
      {
        id: uid("s_"),
        name: "Matematyka",
        lessons: 40,
        absences: 2,
        nextWeight: 2,
        note: "sprawdzian",
        grades: [
          { id: uid("g_"), value: 5, weight: 2, note: "sprawdzian" },
          { id: uid("g_"), value: 3, weight: 1, note: "kartkówka" },
          { id: uid("g_"), value: 4.5, weight: 2, note: "praca klasowa" }
        ]
      },
      {
        id: uid("s_"),
        name: "Język polski",
        lessons: 38,
        absences: 1,
        nextWeight: 1,
        note: "odpowiedź",
        grades: [
          { id: uid("g_"), value: 4, weight: 1, note: "odpowiedź" },
          { id: uid("g_"), value: 5, weight: 2, note: "wypracowanie" }
        ]
      }
    ];
  }

  var api = {
    weightedAverage: weightedAverage,
    proposedGrade: proposedGrade,
    requiredValue: requiredValue,
    attendanceRoom: attendanceRoom,
    summarize: summarize,
    advice: advice,
    ceilToHundredth: ceilToHundredth,
    normalize: normalize,
    clampGrade: clampGrade,
    clampWeight: clampWeight
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  var store = null;
  try {
    var probe = "__ocena_probe__";
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
    store = localStorage;
  } catch (err) {
    store = null;
  }

  var state = load();
  var list = document.getElementById("list");
  var statusEl = document.getElementById("status");
  var thresholdEl = document.getElementById("threshold");
  var attendanceEl = document.getElementById("attendance-min");
  var newName = document.getElementById("new-name");

  function load() {
    if (!store) return emptyState();
    try {
      var raw = store.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      return normalize(JSON.parse(raw));
    } catch (err) {
      return emptyState();
    }
  }

  function save() {
    if (!store) return;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      setStatus("Brak miejsca w pamięci przeglądarki. Ostatnia zmiana nie została zapisana.", true);
    }
  }

  function setStatus(text, isError) {
    statusEl.textContent = text || "";
    statusEl.className = isError ? "status error" : "status";
  }

  function findSubject(id) {
    var i;
    for (i = 0; i < state.subjects.length; i++) {
      if (state.subjects[i].id === id) return state.subjects[i];
    }
    return null;
  }

  function h(tag, props) {
    var node = document.createElement(tag);
    var kids = Array.prototype.slice.call(arguments, 2);
    var key;
    props = props || {};
    for (key in props) {
      if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
      if (props[key] == null || props[key] === false) continue;
      if (key === "class") node.className = props[key];
      else if (key === "dataset") Object.keys(props[key]).forEach(function (dk) { node.dataset[dk] = props[key][dk]; });
      else if (key === "ariaLabel") node.setAttribute("aria-label", props[key]);
      else if (key === "role") node.setAttribute("role", props[key]);
      else node[key] = props[key];
    }
    kids.forEach(function (kid) {
      if (Array.isArray(kid)) {
        kid.forEach(function (part) { append(node, part); });
      } else append(node, kid);
    });
    return node;
  }

  function append(node, kid) {
    if (kid == null || kid === false) return;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }

  function syncSettings() {
    thresholdEl.value = String(state.threshold);
    if (document.activeElement !== attendanceEl) attendanceEl.value = String(state.attendanceMin);
  }

  function paintSummary() {
    var sum = summarize(state.subjects, state.threshold);
    var avgEl = document.getElementById("stat-avg");
    var propEl = document.getElementById("stat-prop");
    var attEl = document.getElementById("stat-att");
    var avgNote = document.getElementById("stat-avg-note");
    var propNote = document.getElementById("stat-prop-note");
    var attNote = document.getElementById("stat-att-note");
    var closest = document.getElementById("closest");
    avgEl.textContent = sum.running == null ? "—" : fmtAvg(sum.running);
    propEl.textContent = sum.proposed == null ? "—" : fmtAvg(sum.proposed);
    attEl.textContent = sum.attendance == null ? "—" : fmtPercent(sum.attendance);
    avgNote.textContent = sum.counted
      ? "Z " + sum.counted + " " + (sum.counted === 1 ? "przedmiotu" : "przedmiotów") + " z ocenami."
      : "Średnia ze średnich przedmiotów.";
    propNote.textContent = "Próg od ," + (state.threshold === 0.5 ? "50" : state.threshold === 0.51 ? "51" : "75") + ".";
    attNote.textContent = sum.attendance == null
      ? "Uzupełnij godziny przy przedmiotach."
      : (sum.attendance + 1e-9 >= state.attendanceMin ? "Próg " + state.attendanceMin + "% spełniony." : "Poniżej progu " + state.attendanceMin + "%.");
    attEl.className = sum.attendance != null && sum.attendance + 1e-9 < state.attendanceMin ? "stat bad" : "stat";
    if (!sum.closest) {
      closest.textContent = sum.counted ? "Żaden przedmiot nie ma już wyższej propozycji do osiągnięcia." : "Dodaj oceny, żeby zobaczyć, czego brakuje do wyższej propozycji.";
    } else {
      closest.textContent = "Najbliżej wyższej oceny: " + sum.closest.name + ". Brakuje " + fmtAvg(ceilToHundredth(Math.max(sum.closest.gap, 0))) + " do propozycji " + sum.closest.to + ".";
    }
  }

  function resultNodes(subject) {
    var avg = weightedAverage(subject.grades);
    var main = "Brak ocen.";
    var next = advice(subject.grades, state.threshold, subject.nextWeight);
    var attend = "Frekwencję policzę, gdy podasz liczbę przeprowadzonych godzin.";
    var attendBad = false;
    var room;
    var prop;
    if (avg != null) {
      prop = proposedGrade(avg, state.threshold);
      main = "Średnia " + fmtAvg(avg) + " · propozycja " + prop;
    }
    if (subject.lessons > 0 && subject.absences > subject.lessons) {
      attend = "Nieobecności nie mogą być większe niż liczba godzin.";
      attendBad = true;
    } else {
      room = attendanceRoom(subject.lessons, subject.absences, state.attendanceMin);
      if (room) {
        attend = "Obecność " + fmtPercent(room.percent) + " (" + room.present + " z " + subject.lessons + "). ";
        if (room.left >= 0) {
          attend += room.left === 0
            ? "Każda kolejna nieobecność spadnie poniżej progu " + state.attendanceMin + "%."
            : "Do progu " + state.attendanceMin + "% " + leftPhrase(room.left) + ".";
        } else {
          attend += "Próg przekroczony o " + Math.abs(room.left) + " " + godziny(Math.abs(room.left), "acc") + ".";
          attendBad = true;
        }
        if (room.percent + 1e-9 < state.attendanceMin) attendBad = true;
      }
    }
    return { main: main, next: next, attend: attend, attendBad: attendBad };
  }

  function leftPhrase(n) {
    if (n === 1) return "została 1 godzina";
    return "zostało " + n + " " + godziny(n, "gen");
  }

  function godziny(n, form) {
    var mod10 = n % 10;
    var mod100 = n % 100;
    var few = mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14);
    if (n === 1) return form === "nom" ? "godzina" : "godzinę";
    if (few) return "godziny";
    return "godzin";
  }

  function renderSubject(subject) {
    var nameId = "name-" + subject.id;
    var lessonId = "les-" + subject.id;
    var absId = "abs-" + subject.id;
    var weightId = "w-" + subject.id;
    var noteId = "note-" + subject.id;
    var gradeId = "grade-" + subject.id;
    var results = resultNodes(subject);
    var article = h("article", { class: "card", dataset: { id: subject.id } },
      h("div", { class: "card-head" },
        h("div", { class: "field grow" },
          h("label", { class: "sr", htmlFor: nameId }, "Nazwa przedmiotu"),
          h("input", {
            id: nameId,
            type: "text",
            value: subject.name,
            maxLength: 80,
            autocomplete: "off",
            dataset: { field: "name" },
            ariaLabel: "Nazwa przedmiotu"
          })
        ),
        h("button", {
          type: "button",
          class: "ghost danger",
          dataset: { action: "remove-subject" }
        }, "Usuń")
      ),
      subject.grades.length
        ? h("ul", { class: "grades" }, subject.grades.map(function (g) {
          var label = fmtGrade(g.value) + ", waga " + fmtWeight(g.weight) + (g.note ? ", " + g.note : "");
          return h("li", { class: "grade" },
            h("span", null, h("b", null, fmtGrade(g.value)), " · waga " + fmtWeight(g.weight) + (g.note ? " · " + g.note : "")),
            h("button", {
              type: "button",
              class: "text-btn danger",
              dataset: { action: "remove-grade", gradeId: g.id },
              ariaLabel: "Usuń ocenę " + label
            }, "Usuń")
          );
        }))
        : h("p", { class: "empty" }, "Brak ocen. Wybierz wagę i stuknij ocenę."),
      h("div", { class: "presets" }, PRESETS.map(function (p) {
        return h("button", {
          type: "button",
          dataset: { action: "preset", weight: String(p.weight), note: p.note }
        }, p.note + " ×" + fmtWeight(p.weight));
      })),
      h("div", { class: "grid-2" },
        h("div", { class: "field" },
          h("label", { htmlFor: weightId }, "Waga następnej oceny"),
          h("input", {
            id: weightId,
            type: "text",
            inputMode: "decimal",
            value: String(subject.nextWeight).replace(".", ","),
            autocomplete: "off",
            dataset: { field: "weight" }
          })
        ),
        h("div", { class: "field" },
          h("label", { htmlFor: noteId }, "Opis"),
          h("input", {
            id: noteId,
            type: "text",
            maxLength: 40,
            value: subject.note,
            placeholder: "sprawdzian, kartkówka…",
            autocomplete: "off",
            dataset: { field: "note" }
          })
        )
      ),
      h("div", { class: "quick", role: "group", ariaLabel: "Dodaj ocenę od 1 do 6" },
        [1, 2, 3, 4, 5, 6].map(function (n) {
          return h("button", {
            type: "button",
            dataset: { action: "quick", value: String(n) },
            ariaLabel: "Dodaj ocenę " + n
          }, String(n));
        }),
        h("label", { class: "sr", htmlFor: gradeId }, "Inna ocena"),
        h("input", {
          id: gradeId,
          type: "text",
          inputMode: "decimal",
          placeholder: "4,5",
          autocomplete: "off",
          dataset: { field: "custom" },
          ariaLabel: "Inna ocena od 1 do 6"
        }),
        h("button", { type: "button", class: "primary", dataset: { action: "add-custom" } }, "Dodaj")
      ),
      h("div", { class: "grid-2" },
        h("div", { class: "field" },
          h("label", { htmlFor: lessonId }, "Przeprowadzone godziny"),
          h("input", {
            id: lessonId,
            type: "number",
            inputMode: "numeric",
            min: "0",
            max: "2000",
            step: "1",
            value: String(subject.lessons),
            dataset: { field: "lessons" }
          })
        ),
        h("div", { class: "field" },
          h("label", { htmlFor: absId }, "Nieobecności"),
          h("input", {
            id: absId,
            type: "number",
            inputMode: "numeric",
            min: "0",
            max: "2000",
            step: "1",
            value: String(subject.absences),
            dataset: { field: "absences" }
          })
        )
      ),
      h("div", { class: "results" },
        h("p", { class: "result-main" }, results.main),
        h("p", { class: "result-next" }, results.next),
        h("p", { class: results.attendBad ? "result-attend bad" : "result-attend" }, results.attend)
      )
    );
    return article;
  }

  function renderAll() {
    var frag = document.createDocumentFragment();
    if (!state.subjects.length) {
      frag.append(h("p", { class: "empty" }, "Nie masz jeszcze przedmiotów. Dodaj pierwszy poniżej albo wstaw przykład."));
    }
    state.subjects.forEach(function (subject) {
      frag.append(renderSubject(subject));
    });
    list.replaceChildren(frag);
    paintSummary();
    syncSettings();
  }

  function paintCard(card, subject) {
    var results = resultNodes(subject);
    var main = card.querySelector(".result-main");
    var next = card.querySelector(".result-next");
    var attend = card.querySelector(".result-attend");
    if (!main) return;
    main.textContent = results.main;
    next.textContent = results.next;
    attend.textContent = results.attend;
    attend.className = results.attendBad ? "result-attend bad" : "result-attend";
  }

  function addGrade(subject, value, card) {
    var weight = clampWeight(parseNum(card.querySelector("[data-field=weight]").value));
    var note = cleanText(card.querySelector("[data-field=note]").value, 40);
    if (weight == null) {
      setStatus("Waga musi być od 0,25 do 20.", true);
      card.querySelector("[data-field=weight]").focus();
      return;
    }
    if (subject.grades.length >= 80) {
      setStatus("W jednym przedmiocie zmieści się 80 ocen.", true);
      return;
    }
    subject.nextWeight = weight;
    subject.note = note;
    subject.grades.unshift({ id: uid("g_"), value: value, weight: weight, note: note });
    save();
    setStatus("Dodano ocenę " + fmtGrade(value) + " z przedmiotu " + (subject.name || "Przedmiot") + ".");
    renderAll();
  }

  list.addEventListener("click", function (event) {
    var button = event.target.closest("button");
    var card;
    var subject;
    var action;
    if (!button || !list.contains(button)) return;
    card = button.closest(".card");
    subject = card ? findSubject(card.dataset.id) : null;
    action = button.dataset.action;
    if (!subject) return;
    if (action === "remove-subject") {
      if (!window.confirm("Usunąć przedmiot „" + (subject.name || "Przedmiot") + "” razem z ocenami?")) return;
      state.subjects = state.subjects.filter(function (item) { return item.id !== subject.id; });
      save();
      setStatus("Usunięto przedmiot.");
      renderAll();
      return;
    }
    if (action === "remove-grade") {
      subject.grades = subject.grades.filter(function (g) { return g.id !== button.dataset.gradeId; });
      save();
      setStatus("Usunięto ocenę.");
      renderAll();
      return;
    }
    if (action === "preset") {
      subject.nextWeight = clampWeight(Number(button.dataset.weight)) || 1;
      subject.note = button.dataset.note;
      card.querySelector("[data-field=weight]").value = String(subject.nextWeight);
      card.querySelector("[data-field=note]").value = subject.note;
      save();
      paintCard(card, subject);
      setStatus("Ustawiono " + subject.note + ", waga " + fmtWeight(subject.nextWeight) + ". Teraz wybierz ocenę.");
      return;
    }
    if (action === "quick") {
      addGrade(subject, Number(button.dataset.value), card);
      return;
    }
    if (action === "add-custom") {
      var custom = clampGrade(parseNum(card.querySelector("[data-field=custom]").value));
      if (custom == null) {
        setStatus("Ocena musi być liczbą od 1 do 6.", true);
        card.querySelector("[data-field=custom]").focus();
        return;
      }
      addGrade(subject, custom, card);
    }
  });

  list.addEventListener("input", function (event) {
    var input = event.target;
    var card = input.closest(".card");
    var subject = card ? findSubject(card.dataset.id) : null;
    var field = input.dataset.field;
    if (!subject || !field) return;
    if (field === "name") {
      subject.name = input.value.slice(0, 80);
      save();
      paintSummary();
      return;
    }
    if (field === "note") {
      subject.note = input.value.slice(0, 40);
      save();
      return;
    }
    if (field === "weight") {
      var weight = clampWeight(parseNum(input.value));
      if (weight != null) {
        subject.nextWeight = weight;
        save();
        paintCard(card, subject);
      }
      return;
    }
    if (field === "lessons" || field === "absences") {
      var parsed = parseLessons(input.value);
      if (parsed == null) return;
      subject[field] = parsed;
      save();
      paintCard(card, subject);
      paintSummary();
    }
  });

  list.addEventListener("focusout", function (event) {
    var input = event.target;
    var card = input.closest ? input.closest(".card") : null;
    var subject = card ? findSubject(card.dataset.id) : null;
    var field = input.dataset ? input.dataset.field : "";
    if (!subject) return;
    if (field === "name") {
      var name = cleanText(input.value, 80);
      subject.name = name || "Przedmiot";
      input.value = subject.name;
      save();
      paintSummary();
      return;
    }
    if (field === "note") {
      subject.note = cleanText(input.value, 40);
      input.value = subject.note;
      save();
      return;
    }
    if (field === "weight") {
      var weight = clampWeight(parseNum(input.value));
      if (weight == null) weight = subject.nextWeight || 1;
      subject.nextWeight = weight;
      input.value = String(weight).replace(".", ",");
      save();
      paintCard(card, subject);
      return;
    }
    if (field === "lessons" || field === "absences") {
      var parsed = parseLessons(input.value);
      if (parsed == null) input.value = String(subject[field]);
    }
  });

  list.addEventListener("keydown", function (event) {
    var card;
    var subject;
    var custom;
    if (event.key !== "Enter") return;
    if (!event.target.dataset || (event.target.dataset.field !== "custom" && event.target.dataset.field !== "note")) return;
    card = event.target.closest(".card");
    subject = card ? findSubject(card.dataset.id) : null;
    if (!subject) return;
    event.preventDefault();
    custom = clampGrade(parseNum(card.querySelector("[data-field=custom]").value));
    if (custom == null) {
      setStatus("Wpisz ocenę od 1 do 6 albo stuknij przycisk 1–6.", true);
      return;
    }
    addGrade(subject, custom, card);
  });

  document.getElementById("add-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var name = cleanText(newName.value, 80);
    if (!name) {
      setStatus("Wpisz nazwę przedmiotu.", true);
      newName.focus();
      return;
    }
    if (state.subjects.length >= 40) {
      setStatus("Dziennik mieści 40 przedmiotów.", true);
      return;
    }
    state.subjects.push({
      id: uid("s_"),
      name: name,
      lessons: 0,
      absences: 0,
      nextWeight: 1,
      note: "",
      grades: []
    });
    newName.value = "";
    save();
    setStatus("Dodano przedmiot " + name + ".");
    renderAll();
    var cards = list.querySelectorAll(".card");
    var focusName = cards.length ? cards[cards.length - 1].querySelector("input") : null;
    if (focusName) focusName.focus();
  });

  thresholdEl.addEventListener("change", function () {
    var value = Number(thresholdEl.value);
    if (THRESHOLDS.indexOf(value) === -1) return;
    state.threshold = value;
    save();
    renderAll();
    setStatus("Zmieniono próg propozycji.");
  });

  attendanceEl.addEventListener("input", function () {
    var value = parseLessons(attendanceEl.value);
    if (value == null || value > 100) return;
    state.attendanceMin = value;
    save();
    paintSummary();
    list.querySelectorAll(".card").forEach(function (card) {
      var subject = findSubject(card.dataset.id);
      if (subject) paintCard(card, subject);
    });
  });

  document.getElementById("example").addEventListener("click", function () {
    if (state.subjects.length >= 39) {
      setStatus("Zostało za mało miejsca na dwa przykładowe przedmioty.", true);
      return;
    }
    state.subjects = exampleSubjects().concat(state.subjects);
    save();
    setStatus("Dodano matematykę i język polski jako przykład. Możesz je usunąć.");
    renderAll();
  });

  document.getElementById("clear").addEventListener("click", function () {
    if (!state.subjects.length) {
      setStatus("Dziennik jest już pusty.");
      return;
    }
    if (!window.confirm("Usunąć cały dziennik z tej przeglądarki?")) return;
    state.subjects = [];
    save();
    setStatus("Dziennik wyczyszczony.");
    renderAll();
  });

  document.getElementById("export").addEventListener("click", function () {
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    var link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "ocena-dziennik.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
    setStatus("Pobrano plik ocena-dziennik.json.");
  });

  document.getElementById("import").addEventListener("change", function (event) {
    var file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var next;
      try {
        next = normalize(JSON.parse(String(reader.result)));
      } catch (err) {
        setStatus("Nie udało się odczytać pliku. Wybierz JSON z tej aplikacji.", true);
        return;
      }
      if (!next.subjects.length) {
        setStatus("W pliku nie ma przedmiotów.", true);
        return;
      }
      if (state.subjects.length && !window.confirm("Zastąpić obecny dziennik danymi z pliku?")) return;
      state = next;
      save();
      setStatus("Wczytano dziennik z pliku.");
      renderAll();
    };
    reader.onerror = function () {
      setStatus("Nie udało się odczytać pliku.", true);
    };
    reader.readAsText(file);
  });

  if (!store) setStatus("Ta przeglądarka nie zapisze dziennika po zamknięciu karty.", true);
  renderAll();
})();
