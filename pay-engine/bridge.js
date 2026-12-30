/* Drives the original pay calculator and returns its results. */
(function () {
  function prefixFor(iso) {
    var parts = iso.split("-").map(Number);
    var date = new Date(parts[0], parts[1] - 1, parts[2]);
    return String(date.getFullYear()) + String(date.getMonth() + 1).padStart(2, "0") + String(date.getDate());
  }

  function snapshotPrefix(prefix) {
    var saved = {};
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf(prefix) === 0) saved[key] = localStorage.getItem(key);
    }
    return saved;
  }

  function clearPrefix(prefix) {
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf(prefix) === 0) keys.push(key);
    }
    keys.forEach(function (key) {
      localStorage.removeItem(key);
    });
  }

  function restorePrefix(prefix, saved) {
    clearPrefix(prefix);
    Object.keys(saved).forEach(function (key) {
      localStorage.setItem(key, saved[key]);
    });
  }

  function money(text) {
    if (!text) return null;
    var match = String(text).replace(/,/g, "").match(/-?\$([0-9]+(?:\.[0-9]+)?)/);
    if (!match) return null;
    var value = Number(match[1]);
    return String(text).indexOf("-$") >= 0 || String(text).trim().charAt(0) === "-" ? -value : value;
  }

  function parseTable(table) {
    var rows = [];
    if (!table) return rows;
    var trs = table.querySelectorAll("tr");
    for (var i = 0; i < trs.length; i++) {
      var cells = trs[i].querySelectorAll("td");
      if (cells.length === 4) {
        rows.push({
          name: cells[0].textContent.trim(),
          rate: cells[1].textContent.trim(),
          hours: cells[2].textContent.trim(),
          value: money(cells[3].textContent) || 0,
        });
      }
    }
    return rows;
  }

  function readSummary() {
    var area = document.getElementById("result-area");
    var text = area ? area.innerText : "";
    var gross = null;
    var tax = null;
    var net = null;
    var taxable = null;
    var lines = text.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf("Gross Income:") === 0) gross = money(line);
      else if (line.indexOf("Taxable Income:") === 0) taxable = money(line);
      else if (line.indexOf("Tax") === 0 && line.indexOf("Taxable") !== 0) tax = money(line);
      else if (line.indexOf("Net Income:") === 0) net = money(line);
    }
    var superAmount = 0;
    var taxRows = [];
    var tables = area ? area.querySelectorAll("table.pay-element-table") : [];
    var elements = tables.length ? parseTable(tables[0]) : [];
    if (tables.length > 1) {
      var trs = tables[1].querySelectorAll("tr");
      for (var r = 0; r < trs.length; r++) {
        var cells = trs[r].querySelectorAll("td");
        if (cells.length === 2) {
          var row = { name: cells[0].textContent.trim(), value: money(cells[1].textContent) || 0 };
          taxRows.push(row);
          if (row.name.indexOf("Super Guarantee") === 0) superAmount = row.value;
        }
      }
    }
    return { gross: gross, tax: tax, net: net, taxable: taxable, super: superAmount, elements: elements, taxRows: taxRows, text: text };
  }

  function readDays(commencing) {
    var area = document.getElementById("result-area");
    var days = [];
    for (var i = 0; i < 14; i++) days.push({ index: i, elements: [], total: 0 });
    if (!area) return days;
    var table = area.querySelector("table.pay-element-table");
    if (!table) return days;
    var parts = commencing.split("-").map(Number);
    var start = new Date(parts[0], parts[1] - 1, parts[2]);
    var current = -1;
    var trs = table.querySelectorAll("tr");
    for (var r = 0; r < trs.length; r++) {
      if (trs[r].classList.contains("splitview-title")) {
        var title = trs[r].textContent.trim();
        var match = title.match(/(\d{1,2})\/(\d{1,2})/);
        current = -1;
        if (match) {
          for (var d = 0; d < 14; d++) {
            var date = new Date(start.getTime());
            date.setDate(start.getDate() + d);
            if (date.getDate() === Number(match[1]) && date.getMonth() + 1 === Number(match[2])) current = d;
          }
        }
        if (days[current]) days[current].title = title;
        continue;
      }
      var cells = trs[r].querySelectorAll("td");
      if (current >= 0 && cells.length === 4) {
        var value = money(cells[3].textContent) || 0;
        days[current].elements.push({
          name: cells[0].textContent.trim(),
          rate: cells[1].textContent.trim(),
          hours: cells[2].textContent.trim(),
          value: value,
        });
        days[current].total += value;
      }
    }
    return days;
  }

  function setFlag(day, name, value) {
    if (value === true || value === "true" || value === "nopay") setSaveData("day" + day + name, value === true ? "true" : String(value));
  }

  window.tc4Calculate = function (input) {
    var prefix = prefixFor(input.commencing);
    var saved = snapshotPrefix(prefix);
    try {
      var parts = input.commencing.split("-").map(Number);
      var date = new Date(parts[0], parts[1] - 1, parts[2]);
      $("#week-commencing-date").datepicker("setDate", date);
      setSaveData("agreement", "drivers", false);
      var agreementSel = document.getElementById("agreement-type");
      if (agreementSel) agreementSel.value = "drivers";
      if (typeof updateAgreement === "function") updateAgreement();
      populateGradeSelectList();

      clearPrefix(prefix);
      setSaveData("paygrade", input.grade || "tc4");
      setSaveData("employmenttype", input.employment || "fulltime");
      setSaveData("suburbanGroupWorking", input.suburban ? "true" : "false");
      if (input.day14ph) setSaveData("day14ph", "true");

      (input.days || []).forEach(function (day, index) {
        if (day.start) setSaveData("field" + (index * 2), day.start);
        if (day.end) setSaveData("field" + (index * 2 + 1), day.end);
        setFlag(index, "sick", day.sick);
        setFlag(index, "al", day.al);
        setFlag(index, "ddo", day.ddo);
        setFlag(index, "ph", day.ph);
        setFlag(index, "phxp", day.phxp);
        if (day.phor === "nopay") setSaveData("day" + index + "phor", "nopay");
        else setFlag(index, "phor", day.phor);
        setFlag(index, "bonus", day.bonus);
        if (day.bonusHours) setSaveData("day" + index + "bonusHours", String(day.bonusHours));
        setFlag(index, "bonusDayOff", day.bonusDayOff);
        setFlag(index, "trainingAllowance", day.trainingAllowance);
        setFlag(index, "higherDuties", day.higherDuties);
        if (day.higherDutiesGrade) setSaveData("day" + index + "higherDutiesGrade", day.higherDutiesGrade);
        setFlag(index, "ojt", day.ojt);
      });

      loadSavedData();
      updateDates();
      updateGrade();
      updateShiftTable();
      updateShiftWorkedCount();
      printShiftHours();
      validateTimeFields();
      updateOptionsButtons();
      updateShiftPayTable();

      if (input.confirmedAllowances) {
        var confirmed = input.confirmedAllowances;
        var types = confirmed.map(function (c) { return c.type; });
        shiftPay.forEach(function (day, idx) {
          shiftPay[idx] = day.filter(function (e) { return types.indexOf(e.payType) < 0; });
        });
        var grade = getActiveGrades()[getPayGrade()];
        confirmed.forEach(function (c) {
          var tables = { gradeRates: grade.payRates, earlyShiftRates: grade.earlyShiftRates, afternoonShiftRates: grade.afternoonShiftRates, nightShiftRates: grade.nightShiftRates };
          shiftPay[c.day == null ? 13 : c.day].push(new PayElement(c.type, c.hours, c.day == null ? 13 : c.day, tables, false, false));
        });
      }
      window.tc4BridgeActive = true;

      var grouped = document.querySelector('input[name="resultsView"][value="grouped"]');
      if (grouped) grouped.checked = true;
      updateResults();
      var summary = readSummary();

      var split = document.querySelector('input[name="resultsView"][value="split"]');
      if (split) split.checked = true;
      updateResults();
      var days = readDays(input.commencing);
      if (grouped) grouped.checked = true;
      updateResults();

      if (input.confirmedAllowances) {
        days.forEach(function (d) {
          d.elements = d.elements.filter(function (e) { return !["Early Morning Shift - TPW", "Night Shift - TPW"].includes(e.name); });
          d.total = d.elements.reduce(function (sum, e) { return sum + e.value; }, 0);
        });
      }

      var hours = [];
      var hourNodes = document.querySelectorAll(".shift-hours");
      for (var h = 0; h < 14; h++) hours.push(hourNodes[h] ? hourNodes[h].textContent.trim() : "");

      return {
        ok: true,
        grade: document.getElementById("pay-grade").value,
        agreement: document.getElementById("agreement-type").value,
        gross: summary.gross,
        tax: summary.tax,
        net: summary.net,
        taxable: summary.taxable,
        super: summary.super,
        elements: summary.elements,
        taxRows: summary.taxRows,
        days: days,
        hours: hours,
        warning: (document.getElementById("payClassWarning") || {}).style
          ? document.getElementById("payClassWarning").style.display !== "none" && document.getElementById("payClassWarning").offsetParent !== null
          : false,
      };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    } finally {
      window.tc4BridgeActive = false;
      restorePrefix(prefix, saved);
    }
  };

  $(function () {
    window.tc4EngineReady = true;
  });
})();
