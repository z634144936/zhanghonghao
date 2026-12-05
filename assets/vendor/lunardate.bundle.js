"use strict";
var LunarDate = (() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };

  // dist/util.js
  var require_util = __commonJS({
    "dist/util.js"(exports) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      function INT(input) {
        return Math.floor(input);
      }
      exports.INT = INT;
    }
  });

  // dist/lib/julian-date.js
  var require_julian_date = __commonJS({
    "dist/lib/julian-date.js"(exports) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      var util_1 = require_util();
      function jdFromDate(dd, mm, yy) {
        const a = util_1.INT((14 - mm) / 12);
        const y = yy + 4800 - a;
        const m = mm + 12 * a - 3;
        let jd = dd + util_1.INT((153 * m + 2) / 5) + 365 * y + util_1.INT(y / 4) - util_1.INT(y / 100) + util_1.INT(y / 400) - 32045;
        if (jd < 2299161) {
          jd = dd + util_1.INT((153 * m + 2) / 5) + 365 * y + util_1.INT(y / 4) - 32083;
        }
        return jd;
      }
      exports.jdFromDate = jdFromDate;
      function jdToDate(jd) {
        let a;
        let b;
        let c;
        if (jd > 2299160) {
          a = jd + 32044;
          b = util_1.INT((4 * a + 3) / 146097);
          c = a - util_1.INT(b * 146097 / 4);
        } else {
          b = 0;
          c = jd + 32082;
        }
        const d = util_1.INT((4 * c + 3) / 1461);
        const e = c - util_1.INT(1461 * d / 4);
        const m = util_1.INT((5 * e + 2) / 153);
        const day = e - util_1.INT((153 * m + 2) / 5) + 1;
        const month = m + 3 - 12 * util_1.INT(m / 10);
        const year = b * 100 + d - 4800 + util_1.INT(m / 10);
        return new Array(day, month, year);
      }
      exports.jdToDate = jdToDate;
    }
  });

  // dist/model.js
  var require_model = __commonJS({
    "dist/model.js"(exports) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      var julian_date_1 = require_julian_date();
      var LunarDate = class {
        constructor(year, month, day, isLeafYear) {
          this.year = year;
          this.month = month;
          this.day = day;
          this.isLeafYear = isLeafYear;
        }
        get toDate() {
          return new Date(this.year, this.month, this.day);
        }
        get toJd() {
          return julian_date_1.jdFromDate(this.day, this.month, this.year);
        }
      };
      exports.LunarDate = LunarDate;
      exports.PI = Math.PI;
    }
  });

  // dist/lib/new-moon.js
  var require_new_moon = __commonJS({
    "dist/lib/new-moon.js"(exports) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      var model_1 = require_model();
      var util_1 = require_util();
      function newMoon(k) {
        const t = k / 1236.85;
        const t2 = t * t;
        const t3 = t2 * t;
        const dr = model_1.PI / 180;
        let jd1 = 241502075933e-5 + 29.53058868 * k + 1178e-7 * t2 - 155e-9 * t3;
        jd1 = jd1 + 33e-5 * Math.sin((166.56 + 132.87 * t - 9173e-6 * t2) * dr);
        const m = 359.2242 + 29.10535608 * k - 333e-7 * t2 - 347e-8 * t3;
        const mpr = 306.0253 + 385.81691806 * k + 0.0107306 * t2 + 1236e-8 * t3;
        const f = 21.2964 + 390.67050646 * k - 16528e-7 * t2 - 239e-8 * t3;
        let c1 = (0.1734 - 393e-6 * t) * Math.sin(m * dr) + 21e-4 * Math.sin(2 * dr * m);
        c1 = c1 - 0.4068 * Math.sin(mpr * dr) + 0.0161 * Math.sin(dr * 2 * mpr);
        c1 = c1 - 4e-4 * Math.sin(dr * 3 * mpr);
        c1 = c1 + 0.0104 * Math.sin(dr * 2 * f) - 51e-4 * Math.sin(dr * (m + mpr));
        c1 = c1 - 74e-4 * Math.sin(dr * (m - mpr)) + 4e-4 * Math.sin(dr * (2 * f + m));
        c1 = c1 - 4e-4 * Math.sin(dr * (2 * f - m)) - 6e-4 * Math.sin(dr * (2 * f + mpr));
        c1 = c1 + 1e-3 * Math.sin(dr * (2 * f - mpr)) + 5e-4 * Math.sin(dr * (2 * mpr + m));
        let deltat;
        if (t < -11) {
          deltat = 1e-3 + 839e-6 * t + 2261e-7 * t2 - 845e-8 * t3 - 81e-9 * t * t3;
        } else {
          deltat = -278e-6 + 265e-6 * t + 262e-6 * t2;
        }
        const jdNew = jd1 + c1 - deltat;
        return jdNew;
      }
      function getNewMoonDay(k, timeZone) {
        return util_1.INT(newMoon(k) + 0.5 + timeZone / 24);
      }
      exports.getNewMoonDay = getNewMoonDay;
    }
  });

  // dist/lib/sun-longitude.js
  var require_sun_longitude = __commonJS({
    "dist/lib/sun-longitude.js"(exports) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      var model_1 = require_model();
      var util_1 = require_util();
      function sunLongitude(jdn) {
        const T = (jdn - 2451545) / 36525;
        const T2 = T * T;
        const dr = model_1.PI / 180;
        const M = 357.5291 + 35999.0503 * T - 1559e-7 * T2 - 48e-8 * T * T2;
        const L0 = 280.46645 + 36000.76983 * T + 3032e-7 * T2;
        let DL = (1.9146 - 4817e-6 * T - 14e-6 * T2) * Math.sin(dr * M);
        DL = DL + (0.019993 - 101e-6 * T) * Math.sin(dr * 2 * M) + 29e-5 * Math.sin(dr * 3 * M);
        let L = L0 + DL;
        L = L * dr;
        L = L - model_1.PI * 2 * util_1.INT(L / (model_1.PI * 2));
        return L;
      }
      exports.sunLongitude = sunLongitude;
      function getSunLongitude(dayNumber, timeZone) {
        return util_1.INT(sunLongitude(dayNumber - 0.5 - timeZone / 24) / model_1.PI * 6);
      }
      exports.getSunLongitude = getSunLongitude;
    }
  });

  // dist/lib/get-lunar-month11.js
  var require_get_lunar_month11 = __commonJS({
    "dist/lib/get-lunar-month11.js"(exports) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      var util_1 = require_util();
      var julian_date_1 = require_julian_date();
      var new_moon_1 = require_new_moon();
      var sun_longitude_1 = require_sun_longitude();
      function getLunarMonth11(year, timeZone) {
        const off = julian_date_1.jdFromDate(31, 12, year) - 2415021;
        const k = util_1.INT(off / 29.530588853);
        let nm = new_moon_1.getNewMoonDay(k, timeZone);
        const sunLong = sun_longitude_1.getSunLongitude(nm, timeZone);
        if (sunLong >= 9) {
          nm = new_moon_1.getNewMoonDay(k - 1, timeZone);
        }
        return nm;
      }
      exports.getLunarMonth11 = getLunarMonth11;
    }
  });

  // dist/lib/leap-year.js
  var require_leap_year = __commonJS({
    "dist/lib/leap-year.js"(exports) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      var util_1 = require_util();
      var sun_longitude_1 = require_sun_longitude();
      var new_moon_1 = require_new_moon();
      function getLeapMonthOffset(a11, timeZone) {
        const k = util_1.INT((a11 - 2415021076998695e-9) / 29.530588853 + 0.5);
        let last = 0;
        let i = 1;
        let arc = sun_longitude_1.getSunLongitude(new_moon_1.getNewMoonDay(k + i, timeZone), timeZone);
        do {
          last = arc;
          i++;
          arc = sun_longitude_1.getSunLongitude(new_moon_1.getNewMoonDay(k + i, timeZone), timeZone);
        } while (arc !== last && i < 14);
        return i - 1;
      }
      exports.getLeapMonthOffset = getLeapMonthOffset;
    }
  });

  // dist/lib/conver-solar-lunar.js
  var require_conver_solar_lunar = __commonJS({
    "dist/lib/conver-solar-lunar.js"(exports) {
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      var model_1 = require_model();
      var util_1 = require_util();
      var get_lunar_month11_1 = require_get_lunar_month11();
      var julian_date_1 = require_julian_date();
      var leap_year_1 = require_leap_year();
      var new_moon_1 = require_new_moon();
      function convertLunar2Solar(lunarDay, lunarMonth, lunarYear, lunarLeap, timeZone) {
        let a11;
        let b11;
        let leapOff;
        let leapMonth;
        if (lunarMonth < 11) {
          a11 = get_lunar_month11_1.getLunarMonth11(lunarYear - 1, timeZone);
          b11 = get_lunar_month11_1.getLunarMonth11(lunarYear, timeZone);
        } else {
          a11 = get_lunar_month11_1.getLunarMonth11(lunarYear, timeZone);
          b11 = get_lunar_month11_1.getLunarMonth11(lunarYear + 1, timeZone);
        }
        const k = util_1.INT(0.5 + (a11 - 2415021076998695e-9) / 29.530588853);
        let off = lunarMonth - 11;
        if (off < 0) {
          off += 12;
        }
        if (b11 - a11 > 365) {
          leapOff = leap_year_1.getLeapMonthOffset(a11, timeZone);
          leapMonth = leapOff - 2;
          if (leapMonth < 0) {
            leapMonth += 12;
          }
          if (lunarLeap !== 0 && lunarMonth !== leapMonth) {
            return new Array(0, 0, 0);
          } else if (lunarLeap !== 0 || off >= leapOff) {
            off += 1;
          }
        }
        const monthStart = new_moon_1.getNewMoonDay(k + off, timeZone);
        return julian_date_1.jdToDate(monthStart + lunarDay - 1);
      }
      exports.convertLunar2Solar = convertLunar2Solar;
      function convertSolar2Lunar(day, month, year, timeZone) {
        let k;
        let dayNumber;
        let monthStart;
        let a11;
        let b11;
        let lunarDay;
        let lunarMonth;
        let lunarYear;
        let lunarLeap;
        dayNumber = julian_date_1.jdFromDate(day, month, year);
        k = util_1.INT((dayNumber - 2415021076998695e-9) / 29.530588853);
        monthStart = new_moon_1.getNewMoonDay(k + 1, timeZone);
        if (monthStart > dayNumber) {
          monthStart = new_moon_1.getNewMoonDay(k, timeZone);
        }
        a11 = get_lunar_month11_1.getLunarMonth11(year, timeZone);
        b11 = a11;
        if (a11 >= monthStart) {
          lunarYear = year;
          a11 = get_lunar_month11_1.getLunarMonth11(year - 1, timeZone);
        } else {
          lunarYear = year + 1;
          b11 = get_lunar_month11_1.getLunarMonth11(year + 1, timeZone);
        }
        lunarDay = dayNumber - monthStart + 1;
        const diff = util_1.INT((monthStart - a11) / 29);
        lunarLeap = 0;
        lunarMonth = diff + 11;
        if (b11 - a11 > 365) {
          const leapMonthDiff = leap_year_1.getLeapMonthOffset(a11, timeZone);
          if (diff >= leapMonthDiff) {
            lunarMonth = diff + 10;
            if (diff === leapMonthDiff) {
              lunarLeap = 1;
            }
          }
        }
        if (lunarMonth > 12) {
          lunarMonth = lunarMonth - 12;
        }
        if (lunarMonth >= 11 && diff < 4) {
          lunarYear -= 1;
        }
        return new model_1.LunarDate(lunarYear, lunarMonth, lunarDay, lunarLeap === 1);
      }
      exports.convertSolar2Lunar = convertSolar2Lunar;
    }
  });

  // dist/index.js
  var require_index = __commonJS({
    "dist/index.js"(exports) {
      function __export(m) {
        for (var p in m) if (!exports.hasOwnProperty(p)) exports[p] = m[p];
      }
      Object.defineProperty(exports, "__esModule", { value: true });
      __export(require_conver_solar_lunar());
      __export(require_sun_longitude());
    }
  });
  return require_index();
})();
