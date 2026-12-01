/* ==========================================================================
   TalentAI ATS - shared helpers (navigation, flash messages, form rendering,
   pagination, date formatting). Mirrors base.html + _form_fields.html.
   ========================================================================== */
(function () {
  "use strict";

  var DB = window.TalentDB;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function esc(v) {
    return String(v === null || v === undefined ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function pad(n) { return n < 10 ? "0" + n : String(n); }
  function fullName(u) { return u ? (u.first_name + " " + u.last_name).trim() : ""; }
  function plural(n) { return n === 1 ? "" : "s"; }

  /* Django-style date filters */
  function dMonthDY(iso) { var d = new Date(iso); return MONTHS[d.getMonth()] + " " + pad(d.getDate()) + ", " + d.getFullYear(); }
  function dMonthDHi(iso) { var d = new Date(iso); return MONTHS[d.getMonth()] + " " + pad(d.getDate()) + ", " + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function dLong(iso) { var d = new Date(iso); return DAYS[d.getDay()] + ", " + MONTHS[d.getMonth()] + " " + pad(d.getDate()) + ", " + d.getFullYear() + " \u00b7 " + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function dDay(iso) { return pad(new Date(iso).getDate()); }
  function dMon(iso) { return MONTHS[new Date(iso).getMonth()]; }
  function dHi(iso) { var d = new Date(iso); return pad(d.getHours()) + ":" + pad(d.getMinutes()); }

  /* Django `linebreaks` filter */
  function linebreaks(text) {
    var t = String(text || "").replace(/\r\n|\r/g, "\n").trim();
    if (!t) return "";
    return t.split(/\n{2,}/).map(function (p) { return "<p>" + esc(p).replace(/\n/g, "<br>") + "</p>"; }).join("\n\n");
  }

  /* ---------- URLs ---------- */
  var URL = {
    jobList: "index.html",
    login: "login.html",
    register: "register.html",
    dashboard: "dashboard.html",
    jobManage: "job-manage.html",
    myApplications: "my-applications.html",
    jobCreate: "job-form.html",
    job: function (id) { return "job-detail.html?id=" + id; },
    apply: function (id) { return "apply.html?id=" + id; },
    jobEdit: function (id) { return "job-form.html?id=" + id; },
    jobDelete: function (id) { return "job-delete.html?id=" + id; },
    applicants: function (id) { return "job-applicants.html?id=" + id; },
    application: function (id) { return "application-detail.html?id=" + id; }
  };

  function param(name) { return new URLSearchParams(location.search).get(name) || ""; }
  function numParam(name) { var v = parseInt(param(name), 10); return isNaN(v) ? null : v; }

  /* ---------- auth helpers ---------- */
  function requireRole(role) {
    var u = DB.currentUser();
    if (!u || (role && u.role !== role)) {
      if (!u) {
        location.replace(URL.login + "?next=" + encodeURIComponent(location.pathname.split("/").pop() + location.search));
      } else {
        location.replace(URL.jobList);
      }
      return null;
    }
    return u;
  }

  function notFound(root, what) {
    root.innerHTML =
      '<article class="detail-card"><div class="empty-state"><strong>' + esc(what || "Page") + ' not found</strong>' +
      '<span>The page you are looking for does not exist or you do not have access to it.</span>' +
      '<a href="' + URL.jobList + '">Browse open jobs <span aria-hidden="true">\u2192</span></a></div></article>';
  }

  /* ---------- layout: nav + flash (base.html) ---------- */
  function renderNav() {
    var host = document.querySelector(".site-nav__links");
    if (!host) return;
    var u = DB.currentUser();
    var html = '<a href="' + URL.jobList + '">Browse jobs</a>';
    if (u) {
      if (u.role === "recruiter") {
        html += '<a href="' + URL.dashboard + '">Dashboard</a><a href="' + URL.jobManage + '">My postings</a>';
      }
      if (u.role === "candidate") {
        html += '<a href="' + URL.myApplications + '">My applications</a>';
      }
      html += '<div class="site-nav__account"><span class="site-nav__user">' + esc(u.first_name || u.email) + '</span>' +
        '<form id="logout-form" method="post"><button type="submit" class="logout-button">Log out</button></form></div>';
    } else {
      html += '<a href="' + URL.login + '">Log in</a><a class="nav-signup" href="' + URL.register + '">Create account</a>';
    }
    host.innerHTML = html;
    var lf = document.getElementById("logout-form");
    if (lf) lf.addEventListener("submit", function (e) {
      e.preventDefault();
      DB.logout();
      DB.flash("info", "You have been logged out.");
      location.href = URL.jobList;
    });
  }

  function renderFlash() {
    var msgs = DB.takeFlash();
    if (!msgs.length) return;
    var content = document.getElementById("main-content");
    if (!content) return;
    var sec = document.createElement("section");
    sec.className = "flash-stack";
    sec.setAttribute("aria-label", "Notifications");
    sec.setAttribute("aria-live", "polite");
    sec.innerHTML = msgs.map(function (m) {
      return '<div class="flash flash--' + esc(m.tag || "info") + '" role="' + (m.tag === "error" ? "alert" : "status") + '">' + esc(m.text) + "</div>";
    }).join("");
    content.insertBefore(sec, content.firstChild);
  }

  /* ---------- forms (_form_fields.html) ---------- */
  function errorsHTML(field) {
    if (!field.errors || !field.errors.length) return "";
    return '<div id="id_' + field.name + '-errors" class="form-field__errors" role="alert">' +
      field.errors.map(function (e) { return "<small>" + esc(e) + "</small>"; }).join("") + "</div>";
  }

  function controlHTML(f) {
    var id = "id_" + f.name;
    var invalid = f.errors && f.errors.length ? ' aria-invalid="true" aria-describedby="' + id + '-errors"' : "";
    var req = f.required ? " required" : "";
    var val = f.value === undefined || f.value === null ? "" : f.value;
    var attrs = (f.attrs || "") + invalid;
    switch (f.type) {
      case "textarea":
        return '<textarea name="' + f.name + '" id="' + id + '" rows="' + (f.rows || 4) + '"' + (f.maxlength ? ' maxlength="' + f.maxlength + '"' : "") + req + attrs + ">" + esc(val) + "</textarea>";
      case "select":
        return '<select name="' + f.name + '" id="' + id + '"' + req + attrs + ">" + f.options.map(function (o) {
          return '<option value="' + esc(o[0]) + '"' + (String(val) === String(o[0]) ? " selected" : "") + ">" + esc(o[1]) + "</option>";
        }).join("") + "</select>";
      case "file":
        return '<input type="file" name="' + f.name + '" id="' + id + '"' + (f.accept ? ' accept="' + f.accept + '"' : "") + req + attrs + ">";
      case "checkbox":
        return '<input type="checkbox" name="' + f.name + '" id="' + id + '"' + (val ? " checked" : "") + attrs + ">";
      default:
        return '<input type="' + (f.type || "text") + '" name="' + f.name + '" id="' + id + '"' +
          (f.type === "password" ? "" : ' value="' + esc(val) + '"') + (f.min !== undefined ? ' min="' + f.min + '"' : "") +
          (f.maxlength ? ' maxlength="' + f.maxlength + '"' : "") + (f.autocomplete ? ' autocomplete="' + f.autocomplete + '"' : "") + req + attrs + ">";
    }
  }

  function fieldsHTML(fields, nonFieldErrors) {
    var out = "";
    if (nonFieldErrors && nonFieldErrors.length) {
      out += '<div class="form-alert form-alert--error" role="alert" aria-live="assertive"><strong>Please review the form</strong><ul>' +
        nonFieldErrors.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul></div>";
    }
    fields.forEach(function (f) {
      var inv = f.errors && f.errors.length ? " form-field--invalid" : "";
      if (f.type === "checkbox") {
        out += '<div class="form-field form-field--checkbox' + inv + '"><label for="id_' + f.name + '">' + controlHTML(f) + "<span>" + esc(f.label) + "</span></label>" +
          (f.help ? '<small class="form-field__help">' + esc(f.help) + "</small>" : "") + errorsHTML(f) + "</div>";
      } else {
        out += '<div class="form-field' + inv + '"><label for="id_' + f.name + '"><span class="form-field__label">' + esc(f.label) +
          (f.required ? ' <span class="form-field__required" aria-hidden="true">*</span><span class="sr-only">required</span>' : "") +
          "</span>" + controlHTML(f) + "</label>" +
          (f.help ? '<small id="id_' + f.name + '-help" class="form-field__help">' + f.help + "</small>" : "") + errorsHTML(f) + "</div>";
      }
    });
    return out;
  }

  /* read current values from a <form> into a plain object */
  function formValues(form) {
    var o = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name) return;
      if (el.type === "checkbox") o[el.name] = el.checked;
      else if (el.type === "file") o[el.name] = el.files && el.files[0] ? el.files[0] : null;
      else o[el.name] = el.value;
    });
    return o;
  }

  /* ---------- pagination (_job_cards / _applicant_rows) ---------- */
  function paginate(list, page, per) {
    var pages = Math.max(1, Math.ceil(list.length / per));
    page = Math.min(Math.max(1, page || 1), pages);
    return { items: list.slice((page - 1) * per, page * per), page: page, pages: pages, paginated: list.length > per };
  }

  function paginationHTML(p, label, arrows) {
    if (!p.paginated) return "";
    var prev = arrows === "html" ? "&larr;" : "\u2190";
    var next = arrows === "html" ? "&rarr;" : "\u2192";
    return '<nav class="pagination" aria-label="' + label + '"><div class="pagination__previous">' +
      (p.page > 1 ? '<a class="pagination__link" href="#" data-page="' + (p.page - 1) + '"><span aria-hidden="true">' + prev + "</span> Previous</a>" : "") +
      '</div><p class="pagination__status">Page <strong>' + p.page + '</strong> <span aria-hidden="true">of</span> <span class="sr-only">out of</span> <strong>' + p.pages + "</strong></p>" +
      '<div class="pagination__next">' +
      (p.page < p.pages ? '<a class="pagination__link" href="#" data-page="' + (p.page + 1) + '">Next <span aria-hidden="true">' + next + "</span></a>" : "") +
      "</div></nav>";
  }

  function badge(cls, text) { return '<span class="badge badge-' + esc(cls) + '">' + esc(text) + "</span>"; }

  /* ---------- init ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    renderNav();
    renderFlash();
  });

  window.UI = {
    esc: esc, pad: pad, fullName: fullName, plural: plural, linebreaks: linebreaks,
    dMonthDY: dMonthDY, dMonthDHi: dMonthDHi, dLong: dLong, dDay: dDay, dMon: dMon, dHi: dHi,
    URL: URL, param: param, numParam: numParam, requireRole: requireRole, notFound: notFound,
    fieldsHTML: fieldsHTML, formValues: formValues, paginate: paginate, paginationHTML: paginationHTML,
    badge: badge, renderNav: renderNav
  };
})();
