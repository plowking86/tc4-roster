/*
 * infra-calc.js
 * Infrastructure EA 2023 pay maths and UI hooks.
 * Driver-EA paths in scripts.js are left in place and used when Agreement = Drivers EA.
 */
"use strict";

const INFRA_MTP_DEFAULT_FROM = (typeof infraMtpDefaultFrom !== "undefined") ? infraMtpDefaultFrom : "2025-12-31";

/**
 * Clause 33.1 reading (see INFRA-NOTES.md):
 * The percentages in cl 33.1 are penalty loadings on top of ordinary time
 * (standard Australian EA drafting). That is consistent with cl 33.5:
 *   Public Holiday Shift 150%  -> ordinary + 150% = double time and a half
 *   Sat/Sun Public Holiday 200% -> ordinary + 200% = triple time
 * Saturday ordinary is +50% (not 150%); Sunday ordinary is +100% (not 200%).
 */

// ---------------------------------------------------------------------------
// Pure rate helpers (Node-safe)
// ---------------------------------------------------------------------------

function infraParseDate(date) {
    if (date instanceof Date) {
        return new Date(date.getFullYear(), date.getMonth(), date.getDate());
    }
    const s = String(date);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(date);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function infraDateGte(date, iso) {
    return infraParseDate(date).getTime() >= infraParseDate(iso).getTime();
}

/**
 * Appendix rate (no MTP) for a dated array aligned to infraRateDates.
 */
function getInfraAppendixRate(date, rates) {
    const dates = (typeof infraRateDates !== "undefined") ? infraRateDates : [];
    const t = infraParseDate(date).getTime();
    for (let i = rates.length - 1; i >= 0; i--) {
        if (t >= infraParseDate(dates[i]).getTime()) return rates[i];
    }
    return 0;
}

/**
 * Apply the cl 32.2 Metro Tunnel 1% when the toggle is on and the date is on
 * or after the default trigger (31 Dec 2025). The 1% is a constant multiplier
 * on the then-current appendix rate, which is equivalent to compounding it
 * into later 1.75% scheduled increases.
 */
function applyInfraMtp(date, rate, mtpEnabled) {
    if (!mtpEnabled) return rate;
    if (infraDateGte(date, INFRA_MTP_DEFAULT_FROM)) return rate * ((typeof infraMtpFactor !== "undefined") ? infraMtpFactor : 1.01);
    return rate;
}

function getInfraDatedRate(date, rates, mtpEnabled) {
    return applyInfraMtp(date, getInfraAppendixRate(date, rates), mtpEnabled);
}

/**
 * All-purpose hourly rate: appendix hourly (+ MTP) plus selected all-purpose allowances (+ MTP).
 * apKey: 'infraWorks' | 'electricalWorks' | 'testing' | 'seniorTesting' | 'none'
 * extras: array of keys in infraAllowanceRates
 */
function getInfraAllPurposeHourly(date, gradeCode, mtpEnabled, apKey, extras) {
    const pay = (typeof infraPayRates !== "undefined") ? infraPayRates[gradeCode] : null;
    if (!pay) return 0;
    let hourly = getInfraDatedRate(date, pay, mtpEnabled);
    const add = (key) => {
        const def = infraAllowanceRates[key];
        if (def && def.allPurpose && def.unit === "hourly") {
            hourly += getInfraDatedRate(date, def.rates, mtpEnabled);
        }
    };
    if (apKey && apKey !== "none") add(apKey);
    if (extras && extras.length) {
        for (const k of extras) add(k);
    }
    return hourly;
}

function hhmmToMinutes(hhmm) {
    const s = String(hhmm).padStart(4, "0");
    const h = parseInt(s.slice(0, 2), 10);
    const m = parseInt(s.slice(2, 4), 10);
    if (Number.isNaN(h) || Number.isNaN(m)) return 0;
    return h * 60 + m;
}

function minutesToHours(mins) {
    return mins / 60;
}

/**
 * Split a shift into calendar-day segments. end can be the next day.
 * Returns [{ offset: 0|1, hours, startMin, endMin }] where start/endMin are minutes from midnight of that segment's day.
 */
function splitShiftByMidnight(startHHMM, endHHMM) {
    const start = hhmmToMinutes(startHHMM);
    let end = hhmmToMinutes(endHHMM);
    if (end <= start) end += 24 * 60; // crosses or equals midnight (00:00 end = 24:00)
    const segments = [];
    if (end <= 24 * 60) {
        segments.push({ offset: 0, hours: minutesToHours(end - start), startMin: start, endMin: end });
    } else {
        const todayMins = (24 * 60) - start;
        segments.push({ offset: 0, hours: minutesToHours(todayMins), startMin: start, endMin: 24 * 60 });
        const tomMins = end - 24 * 60;
        if (tomMins > 0) {
            segments.push({ offset: 1, hours: minutesToHours(tomMins), startMin: 0, endMin: tomMins });
        }
    }
    return segments;
}

function shiftLengthHours(startHHMM, endHHMM) {
    return splitShiftByMidnight(startHHMM, endHHMM).reduce((s, g) => s + g.hours, 0);
}

/**
 * Clause 28 weekday shift classification from rostered start/finish.
 * endMinFromStartDay: finish minutes relative to start midnight (may be > 1440).
 *
 * Documented choice: the weekday penalty that attaches to the shift (early /
 * afternoon / night / permanent night) is paid on ALL ordinary hours of that
 * shift that fall on a Monday–Friday. Hours that fall on Saturday or Sunday
 * take the weekend penalty instead (cl 40.4; cl 33.2 most-beneficial).
 */
function classifyWeekdayShift(startHHMM, endHHMM) {
    const start = hhmmToMinutes(startHHMM);
    let end = hhmmToMinutes(endHHMM);
    if (end <= start) end += 24 * 60;
    // Night: finish after midnight OR start before 04:00
    if (end > 24 * 60 || start < 4 * 60) return "night";
    // Early morning: start at or after 04:00 and before 06:00
    const early = start >= 4 * 60 && start < 6 * 60;
    // Afternoon: finish after 18:00 and at or before midnight
    const afternoon = end > 18 * 60 && end <= 24 * 60;
    if (early && afternoon) return "early"; // both 15%; early is recorded (same money)
    if (early) return "early";
    if (afternoon) return "afternoon";
    return "day";
}

function weekdayPenaltyType(kind, permanentNight) {
    if (kind === "night" && permanentNight) return "shiftPen30";
    if (kind === "night") return "shiftPen25";
    if (kind === "early" || kind === "afternoon") return "shiftPen15";
    return null;
}

function weekdayPenaltyRate(kind, permanentNight) {
    if (kind === "night" && permanentNight) return 0.30;
    if (kind === "night") return 0.25;
    if (kind === "early" || kind === "afternoon") return 0.15;
    return 0;
}

function isWeekendDow(dow) { // 0 Sun .. 6 Sat
    return dow === 0 || dow === 6;
}

/**
 * Hours between previous sign-off and this sign-on.
 * prevEndOffset: 0 if previous shift ended on its start day, 1 if it ran past midnight.
 * dayGap: number of calendar days from previous shift's start date to this shift's start date.
 */
function hoursBetweenShifts(prevStart, prevEnd, thisStart, dayGap) {
    const prevStartMin = hhmmToMinutes(prevStart);
    let prevEndMin = hhmmToMinutes(prevEnd);
    if (prevEndMin <= prevStartMin) prevEndMin += 24 * 60;
    const thisStartMin = hhmmToMinutes(thisStart) + dayGap * 24 * 60;
    return (thisStartMin - prevEndMin) / 60;
}

/**
 * OT meal count (cl 47.2).
 * Attached OT (ordinary shift with overtime): meal if OT hours > 2; second meal if OT hours > 4.
 * Overtime-only shift: meal if length > 10; second if length > 12.
 */
function infraMealCount(ordinaryHoursOnShift, overtimeHours, totalHours, isCallout) {
    if (isCallout || ordinaryHoursOnShift <= 0) {
        // overtime / call-out shift
        if (totalHours > 12) return 2;
        if (totalHours > 10) return 1;
        return 0;
    }
    if (overtimeHours > 4) return 2;
    if (overtimeHours > 2) return 1;
    return 0;
}

/**
 * Compute pay elements for a single shift. Pure; no DOM.
 *
 * @param {object} input
 * @returns {{ elements: Array, hours: object }}
 */
function computeInfraShift(input) {
    const {
        date,
        dow, // 0=Sun
        startHHMM,
        endHHMM,
        gradeCode,
        mtpEnabled = true,
        apKey = "infraWorks",
        extras = [],
        ordinaryHoursCap = 8,
        permanentNight = false,
        phToday = false,
        phTomorrow = false,
        callout = false,
        oncallHours = 0,
        shortBreak = false,
        employmentType = "fulltime",
        leave = null, // 'annualLeave' | 'sickFull' | 'lslFull' | 'lslHalf' | 'phGaz' | 'phCredit' | 'bonusDayOff' | 'edo' | 'unpaid'
        worked = true
    } = input;

    const hourly = getInfraAllPurposeHourly(date, gradeCode, mtpEnabled, apKey, extras);
    const mealRate = getInfraDatedRate(date, infraAllowanceRates.otMeal.rates, mtpEnabled);
    const onCallRate = getInfraDatedRate(date, infraAllowanceRates.onCall.rates, mtpEnabled);
    const elements = [];
    const push = (type, hours, rate, note) => {
        if (hours > 0.00005) {
            elements.push({
                type,
                hours: round4(hours),
                rate: round4(rate),
                value: hours * rate,
                note: note || ""
            });
        }
    };

    // Leave-only / off day (no times, or explicitly not worked)
    const hasTimes = !!(startHHMM && endHHMM && String(startHHMM).length === 4 && String(endHHMM).length === 4 && startHHMM !== endHHMM);
    if (!hasTimes || leave && !worked && !hasTimes) {
        if (leave === "annualLeave") push("annualLeave", ordinaryHoursCap, hourly);
        else if (leave === "sickFull") push("sickFull", ordinaryHoursCap, hourly);
        else if (leave === "lslFull") push("longServiceLeaveFull", ordinaryHoursCap, hourly);
        else if (leave === "lslHalf") push("longServiceLeaveHalf", ordinaryHoursCap / 2, hourly);
        else if (leave === "phGaz") push("phGaz", ordinaryHoursCap, hourly);
        else if (leave === "phCredit") push("phCredit", ordinaryHoursCap, hourly);
        else if (leave === "bonusDayOff") push("bonusDayOff", ordinaryHoursCap, hourly);
        // EDO off is handled as the fortnight ±4 adjustment, not 8 hours here
        if (oncallHours > 0) push("onCall", oncallHours, onCallRate);
        return { elements, hourly, hours: { total: 0, ordinary: 0, overtime: 0 } };
    }

    const segments = splitShiftByMidnight(startHHMM, endHHMM);
    const totalHours = segments.reduce((s, g) => s + g.hours, 0);
    let ordinaryLeft = ordinaryHoursCap;
    if (employmentType === "casual") {
        // Casual: minimum 8 hour engagement (cl 13.2.3)
        // ordinary cap still 8; short shifts are topped up later
    }

    const kind = classifyWeekdayShift(startHHMM, endHHMM);
    const buckets = []; // { hours, dow, ph, ordinary, overtime }

    for (const seg of segments) {
        const segDow = (dow + seg.offset) % 7;
        const isPh = (seg.offset === 0 && phToday) || (seg.offset === 1 && phTomorrow);
        let remaining = seg.hours;
        let ord = 0;
        let ot = 0;
        if (callout || shortBreak) {
            // Entire segment treated as double-time hours (call-out / insufficient break)
            ot = remaining;
        } else {
            ord = Math.min(remaining, ordinaryLeft);
            ordinaryLeft -= ord;
            remaining -= ord;
            ot = remaining;
        }
        buckets.push({ hours: seg.hours, dow: segDow, ph: isPh, ordinary: ord, overtime: ot });
    }

    // Call-out 4 hour minimum at OT (cl 48.1 / 48.3)
    if (callout) {
        const otHours = buckets.reduce((s, b) => s + b.overtime, 0);
        const topUp = Math.max(0, 4 - otHours);
        if (topUp > 0) {
            buckets.push({ hours: topUp, dow: dow, ph: phToday, ordinary: 0, overtime: topUp, topUp: true });
        }
    }

    // Casual 8-hour minimum on ordinary (if they worked a short ordinary shift, not call-out)
    if (employmentType === "casual" && !callout && !shortBreak) {
        const ordHours = buckets.reduce((s, b) => s + b.ordinary, 0);
        if (ordHours < 8) {
            buckets.push({ hours: 8 - ordHours, dow: dow, ph: phToday, ordinary: 8 - ordHours, overtime: 0, casualMin: true });
        }
    }

    const casualLoading = (employmentType === "casual") ? 1.0 : 0; // +100% of ordinary hourly on ordinary hours

    for (const b of buckets) {
        // Public holiday hours: 2.5x weekday / 3x unsubstitutable weekend PH, in lieu of 33.1
        if (b.ph && (b.ordinary + b.overtime) > 0) {
            const phHours = b.ordinary + b.overtime;
            const weekendPh = isWeekendDow(b.dow);
            push("phWorked", phHours, hourly);
            if (weekendPh) push("phPen200", phHours, hourly * 2); // +200% => triple time
            else push("phPen150", phHours, hourly * 1.5); // +150% => double time and a half
            if (casualLoading && b.ordinary > 0) {
                // Casual loading on ordinary-hour component (not on the PH penalty itself) — flagged in notes
                push("casualLoading", b.ordinary, hourly);
            }
            continue;
        }

        if (b.ordinary > 0) {
            push("normal", b.ordinary, hourly);
            if (casualLoading) push("casualLoading", b.ordinary, hourly);
            if (isWeekendDow(b.dow)) {
                if (b.dow === 6) push("wePen50", b.ordinary, hourly * 0.5);
                else push("wePen100", b.ordinary, hourly);
            } else {
                const pen = weekdayPenaltyRate(kind, permanentNight);
                const ptype = weekdayPenaltyType(kind, permanentNight);
                if (pen && ptype) push(ptype, b.ordinary, hourly * pen);
            }
        }
        if (b.overtime > 0) {
            // All overtime at double time, in lieu of cl 33.1 (cl 33.4)
            push("ot200", b.overtime, hourly * 2);
        }
    }

    const ordinaryHours = buckets.reduce((s, b) => s + b.ordinary, 0);
    const overtimeHours = buckets.reduce((s, b) => s + (b.topUp ? 0 : b.overtime), 0);
    const totalWorked = buckets.reduce((s, b) => s + (b.topUp || b.casualMin ? 0 : b.hours), 0);
    const meals = infraMealCount(ordinaryHours, overtimeHours, totalWorked, callout);
    for (let i = 0; i < meals; i++) push("infraMeal", 1, mealRate);

    // Non-all-purpose hourly allowances (e.g. first aid, security) on hours actually worked
    if (extras && extras.length && totalWorked > 0) {
        for (const k of extras) {
            const def = infraAllowanceRates[k];
            if (def && !def.allPurpose && def.unit === "hourly" && k !== "onCall") {
                const r = getInfraDatedRate(date, def.rates, mtpEnabled);
                push("otherAllow", totalWorked, r, def.name);
            }
        }
    }

    if (oncallHours > 0) push("onCall", oncallHours, onCallRate);

    return {
        elements,
        hourly,
        hours: { total: totalWorked, ordinary: ordinaryHours, overtime: overtimeHours },
        kind,
        mealCount: meals
    };
}

function round4(n) {
    return parseFloat(Number(n).toFixed(4));
}

function sumElements(elements) {
    return elements.reduce((s, e) => s + e.value, 0);
}

/**
 * Fortnight-level extras: EDO ±4 hours (full-time with EDO) and traction fortnightly lump.
 */
function computeInfraFortnightExtras(input) {
    const {
        date,
        gradeCode,
        mtpEnabled = true,
        employmentType = "fulltime",
        edoDayIndex = -1, // -1 if no EDO marked in a with-EDO fortnight
        extras = [],
        hourly
    } = input;
    const elementsByDay = {}; // day index -> elements
    const add = (day, el) => {
        if (!elementsByDay[day]) elementsByDay[day] = [];
        elementsByDay[day].push(el);
    };
    if (employmentType === "fulltime") {
        // 10 × 8 = 80 rostered hours vs 76 fortnight ordinary: +4 on EDO day, or −4 if none marked
        if (edoDayIndex < 0) {
            add(0, { type: "edo", hours: -4, rate: hourly, value: -4 * hourly, note: "EDO not marked: 80h minus 4h to average 76h" });
        } else {
            add(edoDayIndex, { type: "edo", hours: 4, rate: hourly, value: 4 * hourly, note: "EDO day: +4h so 9 × 8 + 4 = 76h" });
        }
    }
    if (extras && extras.includes("traction")) {
        const r = getInfraDatedRate(date, infraAllowanceRates.traction.rates, mtpEnabled);
        add(0, { type: "traction", hours: 1, rate: r, value: r, note: "Traction industry registration (fortnightly)" });
    }
    return elementsByDay;
}

// ---------------------------------------------------------------------------
// Browser integration
// ---------------------------------------------------------------------------

function isInfraMode() {
    if (typeof document === "undefined") return false;
    const el = document.getElementById("agreement-type");
    return !!(el && el.value === "infra");
}

function getAgreement() {
    if (typeof document === "undefined") return "infra";
    const el = document.getElementById("agreement-type");
    return el ? el.value : "infra";
}

function getActiveGrades() {
    if (typeof infraGrades !== "undefined" && isInfraMode()) return infraGrades;
    return grades;
}

function getInfraMtpEnabled() {
    if (typeof document === "undefined") return true;
    const el = document.getElementById("infra-mtp");
    return el ? el.checked : true;
}

function getInfraPermanentNight() {
    if (typeof document === "undefined") return false;
    const el = document.getElementById("infra-perm-night");
    return el ? el.checked : false;
}

function getInfraApAllowance() {
    if (typeof document === "undefined") return "infraWorks";
    const el = document.getElementById("infra-ap-allowance");
    return el ? el.value : "infraWorks";
}

function getInfraExtraAllowances() {
    if (typeof document === "undefined") return [];
    const boxes = document.querySelectorAll(".infra-extra-allowance:checked");
    return Array.from(boxes).map((b) => b.value);
}

function updateAgreement() {
    if (typeof document === "undefined") return;
    const agreement = getAgreement();
    const infraRows = document.querySelectorAll(".infra-only");
    infraRows.forEach((row) => {
        row.style.display = (agreement === "infra") ? "" : "none";
    });
    const sgw = document.getElementById("sgw-row");
    if (sgw && agreement === "infra") sgw.style.display = "none";

    const emp = document.getElementById("employment-type");
    if (emp) {
        let casual = emp.querySelector('option[value="casual"]');
        if (agreement === "infra") {
            if (!casual) {
                casual = document.createElement("option");
                casual.value = "casual";
                casual.textContent = "Casual";
                emp.appendChild(casual);
            }
        } else if (casual) {
            if (emp.value === "casual") emp.value = "fulltime";
            casual.remove();
        }
    }

    if (typeof setSaveData === "function") {
        setSaveData("agreement", agreement, false);
        setSaveData("infraMtp", getInfraMtpEnabled() ? "true" : "false", false);
        setSaveData("infraPermNight", getInfraPermanentNight() ? "true" : "false", false);
        setSaveData("infraApAllowance", getInfraApAllowance(), false);
        setSaveData("infraExtras", getInfraExtraAllowances().join(","), false);
    }

    if (typeof populateGradeSelectList === "function") {
        const previous = document.getElementById("pay-grade") && document.getElementById("pay-grade").value;
        populateGradeSelectList();
        const table = getActiveGrades();
        const sel = document.getElementById("pay-grade");
        if (sel) {
            const storedKey = agreement === "infra" ? "lastPaygradeInfra" : "lastPaygradeDrivers";
            let restore = previous;
            if (!table[restore] && typeof getSaveData === "function") {
                restore = getSaveData(storedKey, false);
            }
            if (restore && table[restore]) sel.value = restore;
            else sel.value = "none";
        }
    }
    if (typeof updateGrade === "function") updateGrade();
}

function applyInfraUiState() {
    if (typeof document === "undefined") return;
    const agreement = getAgreement();
    document.querySelectorAll(".infra-only").forEach((row) => {
        row.style.display = (agreement === "infra") ? "" : "none";
    });
    const sgw = document.getElementById("sgw-row");
    if (sgw && agreement === "infra") sgw.style.display = "none";
}

/**
 * Map computeInfraShift output onto PayElement objects in shiftPay[day].
 */
function pushInfraPayElements(day, computed, fcDate) {
    const hourly = computed.hourly;
    const rateTables = { flatRate: hourly, gradeRates: [hourly] };
    if (!shiftPay[day]) shiftPay[day] = [];
    for (const el of computed.elements) {
        if (el.type === "onCall") {
            shiftPay[day].push(new PayElement("onCall", el.hours, day, { flatRate: 0, onCallRate: el.rate, gradeRates: [0] }));
        } else if (el.type === "infraMeal") {
            shiftPay[day].push(new PayElement("infraMeal", el.hours, day, { flatRate: 0, mealRate: el.rate, gradeRates: [0] }));
        } else if (el.type === "traction" || el.type === "otherAllow") {
            shiftPay[day].push(new PayElement(el.type, el.hours, day, { flatRate: el.rate, gradeRates: [el.rate] }));
        } else if (el.type === "casualLoading") {
            shiftPay[day].push(new PayElement("casualLoading", el.hours, day, { flatRate: hourly, gradeRates: [hourly] }));
        } else {
            shiftPay[day].push(new PayElement(el.type, el.hours, day, rateTables));
        }
    }
}

function infraLeaveKind(s) {
    if (s.al) return "annualLeave";
    if (s.sick) return "sickFull";
    if (s.lsl && s.lslHalfPay) return "lslHalf";
    if (s.lsl) return "lslFull";
    if (s.ph && (s.hoursDecimal <= 0)) return "phGaz";
    if (s.phc) return "phCredit";
    if (s.bonusDayOff) return "bonusDayOff";
    return null;
}

function updateShiftPayTableInfra() {
    const gradeKey = getPayGrade();
    const payGrade = getActiveGrades()[gradeKey];
    if (!payGrade) {
        if (gradeKey !== "none") console.error("updateShiftPayTableInfra(): invalid pay grade");
        return;
    }
    const fcDate = $("#week-commencing-date").datepicker("getDate");
    if (!fcDate) return;
    const mtpEnabled = getInfraMtpEnabled();
    const apKey = getInfraApAllowance();
    const extras = getInfraExtraAllowances();
    const permanentNight = getInfraPermanentNight();
    const employmentType = getEmploymentType();
    const hourly = getInfraAllPurposeHourly(fcDate, gradeKey, mtpEnabled, apKey, extras);

    shiftPay = [];
    for (let i = 0; i < 14; i++) shiftPay.push([]);

    // Previous-shift times for 10-hour break detection
    const workedMeta = [];

    for (let day = 0; day < 14; day++) {
        const s = shifts[day];
        const shiftDate = new Date(fcDate);
        shiftDate.setDate(shiftDate.getDate() + day);
        const start = timeField()[day * 2] && timeField()[day * 2].value;
        const end = timeField()[day * 2 + 1] && timeField()[day * 2 + 1].value;
        const hasHours = s.hoursDecimal > 0 && start && end && start.length === 4 && end.length === 4;

        let shortBreak = !!(s.insufficientBreak);
        if (hasHours && workedMeta.length) {
            const prev = workedMeta[workedMeta.length - 1];
            const gap = hoursBetweenShifts(prev.start, prev.end, start, day - prev.day);
            if (gap < 10 && gap > -24) shortBreak = true;
        }

        const phToday = !!s.ph && !s.phOffRosterNoPay;
        let phTomorrow = false;
        if (day === 13) phTomorrow = !!day14ph;
        else phTomorrow = !!(shifts[day + 1].ph && !shifts[day + 1].phOffRosterNoPay);

        const leave = infraLeaveKind(s);
        const computed = computeInfraShift({
            date: shiftDate,
            dow: shiftDate.getDay(),
            startHHMM: hasHours ? start : "",
            endHHMM: hasHours ? end : "",
            gradeCode: gradeKey,
            mtpEnabled,
            apKey,
            extras,
            ordinaryHoursCap: payGrade.ordinaryHours || 8,
            permanentNight,
            phToday: hasHours ? phToday : false,
            phTomorrow: hasHours ? phTomorrow : false,
            callout: !!s.callout,
            oncallHours: s.oncallHours || 0,
            shortBreak,
            employmentType,
            leave: hasHours ? null : leave,
            worked: hasHours
        });

        // PH off-roster with no times: paid leave of absence (already leave=phGaz if s.ph)
        // Off-roster no-pay: leave stays unpaid (infraLeaveKind still returns phGaz if s.ph — fix)
        if (!hasHours && s.ph && s.phOffRosterNoPay) {
            // no pay elements for the PH itself
        } else {
            pushInfraPayElements(day, computed, fcDate);
        }

        // Bonus payment hours at ordinary (existing feature)
        if (s.bonus && s.bonusHours > 0) {
            shiftPay[day].push(new PayElement("bonusPayment", s.bonusHours, day, { flatRate: hourly, gradeRates: [hourly] }));
        }

        if (hasHours) workedMeta.push({ day, start, end });
    }

    // EDO ±4 and traction
    let edoDay = -1;
    if (employmentType === "fulltime") {
        for (let i = 0; i < 14; i++) {
            if (shifts[i].ddo) { edoDay = i; break; }
        }
    }
    const extrasEls = computeInfraFortnightExtras({
        date: fcDate,
        gradeCode: gradeKey,
        mtpEnabled,
        employmentType,
        edoDayIndex: edoDay,
        extras,
        hourly
    });
    for (const [dayStr, els] of Object.entries(extrasEls)) {
        const day = Number(dayStr);
        pushInfraPayElements(day, { elements: els, hourly }, fcDate);
    }
}

function makeInfraToggleButton(label, className, isOn, onClickOn, onClickOff) {
    const btn = document.createElement("a");
    btn.textContent = label;
    btn.setAttribute("class", "button " + className + " shelf-button");
    if (isOn) {
        btn.addEventListener("click", onClickOn);
        btn.style.background = "";
    } else {
        btn.addEventListener("click", onClickOff);
        btn.style.background = buttonBackgroundColour;
    }
    return btn;
}

function appendInfraShiftOptionButtons(shelf, day, reloadPageData, saveToStorage) {
    // Call Out
    const calloutBtn = makeInfraToggleButton(
        "Call Out",
        "wm-button",
        !!shifts[day].callout,
        function () { shifts[day].callout = false; reloadPageData(); saveToStorage("callout", "false"); },
        function () { shifts[day].callout = true; reloadPageData(); saveToStorage("callout", "true"); }
    );

    // On Call + hours textbox (same pattern as bonus payment)
    const onCallWrap = document.createElement("span");
    const onCallText = document.createElement("a");
    const onCallBox = document.createElement("input");
    onCallText.textContent = "On Call";
    onCallText.setAttribute("class", "bonus-button-text");
    onCallWrap.setAttribute("class", "button bonus-button shelf-button");
    onCallBox.setAttribute("type", "text");
    onCallBox.setAttribute("inputmode", "decimal");
    onCallBox.pattern = "\\d{1,2}(\\.\\d{0,2})?";
    onCallBox.maxLength = "5";
    onCallWrap.appendChild(onCallText);
    if (shifts[day].oncallHours && shifts[day].oncallHours > 0) {
        const hrs = document.createElement("a");
        hrs.textContent = "hrs";
        hrs.setAttribute("class", "bonus-button-text");
        onCallBox.value = shifts[day].oncallHours;
        onCallWrap.appendChild(onCallBox);
        onCallWrap.appendChild(hrs);
        onCallText.addEventListener("click", function () {
            shifts[day].oncallHours = 0;
            reloadPageData();
            saveToStorage("oncallHours", "0");
        });
        onCallBox.addEventListener("input", function () {
            if (this.validity.valid && parseFloat(this.value)) {
                shifts[day].oncallHours = parseFloat(this.value);
                saveToStorage("oncallHours", parseFloat(this.value).toString());
            } else {
                shifts[day].oncallHours = 0;
                saveToStorage("oncallHours", "0");
            }
            updateOptionsButtons();
            updateShiftPayTable();
            updateResults();
        });
    } else {
        onCallWrap.addEventListener("click", function () {
            shifts[day].oncallHours = 8;
            reloadPageData();
            saveToStorage("oncallHours", "8");
        });
        onCallWrap.style.background = buttonBackgroundColour;
    }

    // Insufficient 10-hour break (manual, in addition to auto-detect)
    const brkBtn = makeInfraToggleButton(
        "Short Break",
        "sick-button",
        !!shifts[day].insufficientBreak,
        function () { shifts[day].insufficientBreak = false; reloadPageData(); saveToStorage("insufficientBreak", "false"); },
        function () { shifts[day].insufficientBreak = true; reloadPageData(); saveToStorage("insufficientBreak", "true"); }
    );

    shelf.appendChild(calloutBtn);
    shelf.appendChild(onCallWrap);
    shelf.appendChild(brkBtn);
}

function getShiftPayTotal() {
    if (typeof shiftPay === "undefined" || !shiftPay) return 0;
    let total = 0;
    for (let d = 0; d < shiftPay.length; d++) {
        for (let i = 0; i < shiftPay[d].length; i++) {
            total += shiftPay[d][i].value || 0;
        }
    }
    return total;
}

// Node / test export
if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        getInfraAppendixRate,
        applyInfraMtp,
        getInfraDatedRate,
        getInfraAllPurposeHourly,
        splitShiftByMidnight,
        classifyWeekdayShift,
        weekdayPenaltyRate,
        hoursBetweenShifts,
        infraMealCount,
        computeInfraShift,
        computeInfraFortnightExtras,
        sumElements,
        hhmmToMinutes
    };
}
